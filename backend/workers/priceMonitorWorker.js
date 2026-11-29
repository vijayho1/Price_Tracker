/**
 * PRICE MONITOR WORKER
 *
 * The background engine. This is what makes the project more than a website:
 * it keeps running whether or not anybody has a browser open, which is the
 * one requirement the whole idea rests on.
 *
 * ------------------------------------------------------------------------
 * TWO LOOPS
 *
 *   FETCH  (every PRICE_FETCH_INTERVAL_MS, default 1 second)
 *     One request to Binance for every price at once, stored as rows in
 *     price_ticks. Old rows are deleted as it goes.
 *
 *   EVALUATE  (every ALERT_EVAL_INTERVAL_MS, default 60 seconds)
 *     Reads the stored ticks, walks every neighbouring pair of prices, and
 *     records any alert whose condition was crossed.
 *
 * WHY SEPARATE THEM
 *
 * Fetching often makes detection precise: with samples a second apart, a
 * price spike lasting two seconds is still seen. Evaluating less often keeps
 * the database work down, because evaluation means reading alerts and
 * comparing them, while fetching is one HTTP call.
 *
 * The thing that makes this safe is that evaluation examines EVERY pair of
 * samples since it last ran, not just the newest one. Nothing we fetch is
 * discarded unexamined, so evaluating less often costs delay, never accuracy.
 * ------------------------------------------------------------------------
 *
 * WHY setTimeout AND NOT setInterval
 *
 * setInterval fires on a fixed schedule no matter what. If a fetch is slow --
 * Binance hesitating, a timeout, a retry -- the next one starts while the
 * previous is still going. Two runs then insert ticks and evaluate the same
 * alerts at the same time, and the same alert can fire twice.
 *
 * Scheduling the next run only AFTER the current one finishes makes that
 * overlap impossible by construction, rather than something we have to detect
 * and defend against.
 * ------------------------------------------------------------------------
 *
 * Called by: server.js
 * Depends on: services/marketDataService, services/alertEvaluation,
 *             database/connection
 */

const db = require("../database/connection");
const marketData = require("../services/marketDataService");
const evaluation = require("../services/alertEvaluation");

const PRICE_FETCH_INTERVAL_MS = Number(process.env.PRICE_FETCH_INTERVAL_MS) || 1000;
const ALERT_EVAL_INTERVAL_MS = Number(process.env.ALERT_EVAL_INTERVAL_MS) || 60000;
const TICK_RETENTION_MINUTES = Number(process.env.TICK_RETENTION_MINUTES) || 2;

/**
 * Live state, reported by /health.
 *
 * "Make sure the background worker keeps running" is in the project plan with
 * no way to check whether it is. These counters are that check: if
 * lastFetchAt stops moving, the loop has stopped, and you can see it from a
 * browser instead of guessing.
 */
const status = {
  running: false,
  startedAt: null,
  lastFetchAt: null,
  lastFetchOk: null,
  lastFetchError: null,
  lastEvaluationAt: null,
  totalFetches: 0,
  failedFetches: 0,
  totalEvaluations: 0,
  totalTriggers: 0,
};

/** Stops two fetches running at once if one is slow. */
let fetchInProgress = false;
let evaluationInProgress = false;

// ===========================================================================
// FETCH LOOP
// ===========================================================================

/**
 * One fetch cycle: get every price, store it, tidy up old rows.
 *
 * @param {function} done  called when this cycle is completely finished
 */
function runFetchCycle(done) {
  marketData.fetchAllPrices(function (err, pricesBySymbol) {
    status.lastFetchAt = new Date();
    status.totalFetches = status.totalFetches + 1;

    if (err) {
      // A failed fetch is normal and survivable -- the network hiccups, or
      // Binance rate-limits us. We skip this round and try again next time.
      // Crashing, or retrying immediately, would both be worse: retrying into
      // a rate limit is how an IP ban is earned.
      status.lastFetchOk = false;
      status.lastFetchError = err.message;
      status.failedFetches = status.failedFetches + 1;
      return done();
    }

    status.lastFetchOk = true;
    status.lastFetchError = null;

    db.pool.query("SELECT asset_id, symbol FROM assets", function (err, assets) {
      if (err) {
        console.error("worker: could not read assets -- " + err.message);
        return done();
      }

      const fetchedAt = new Date();
      const tickRows = [];
      const priceUpdates = [];

      assets.forEach(function (asset) {
        const price = pricesBySymbol[asset.symbol];
        if (price === undefined) {
          return; // Binance did not list it this time; skip, do not fail
        }
        tickRows.push([asset.asset_id, price, fetchedAt]);
        priceUpdates.push([asset.asset_id, price]);
      });

      if (tickRows.length === 0) {
        return done();
      }

      /**
       * One INSERT carrying every row, rather than ten separate INSERTs.
       *
       * At one fetch per second, ten separate statements would be 864,000
       * round trips to MySQL a day instead of 86,400. The "VALUES ?" form
       * with a nested array is how mysql2 expresses a bulk insert.
       */
      db.pool.query(
        "INSERT INTO price_ticks (asset_id, price, fetched_at) VALUES ?",
        [tickRows],
        function (err) {
          if (err) {
            console.error("worker: tick insert failed -- " + err.message);
            return done();
          }

          updateLastPrices(priceUpdates, fetchedAt, function () {
            pruneOldTicks(done);
          });
        }
      );
    });
  });
}

/**
 * Updates the convenience copy of the newest price on each asset row.
 *
 * price_ticks is the real record; these columns exist so the dashboard can
 * read "current price of all ten coins" without hunting for the newest row
 * per asset in a table of thousands. They are written in the same cycle as
 * the ticks, so the two cannot drift apart.
 *
 * CASE ... WHEN builds one statement that gives each asset a different value,
 * instead of issuing one UPDATE per coin.
 */
function updateLastPrices(priceUpdates, fetchedAt, done) {
  if (priceUpdates.length === 0) {
    return done();
  }

  let sql = "UPDATE assets SET last_price = CASE asset_id ";
  const params = [];

  priceUpdates.forEach(function (pair) {
    sql = sql + "WHEN ? THEN ? ";
    params.push(pair[0], pair[1]);
  });

  sql = sql + "END, last_price_at = ? WHERE asset_id IN (";
  params.push(fetchedAt);

  sql = sql + priceUpdates.map(function () { return "?"; }).join(",") + ")";
  priceUpdates.forEach(function (pair) {
    params.push(pair[0]);
  });

  db.pool.query(sql, params, function (err) {
    if (err) {
      console.error("worker: price update failed -- " + err.message);
    }
    done();
  });
}

/**
 * Deletes price samples older than the retention window.
 *
 * WHY THE WINDOW IS LONGER THAN THE EVALUATION INTERVAL
 *
 * We evaluate the last 60 seconds but keep 120. If we kept exactly 60, the
 * pair of samples straddling the boundary would be split -- the earlier one
 * deleted, the later one left with nothing to compare against -- and a
 * crossing that happened exactly at the join would be missed:
 *
 *     10:00:59   $99,900   deleted with the old window
 *     10:01:00   $100,300  first row of the new window, no previous price
 *
 * Keeping twice as long means there is always an older sample to anchor
 * against. It costs about 600 extra rows and removes a whole class of
 * silently missed alerts.
 */
function pruneOldTicks(done) {
  db.pool.query(
    "DELETE FROM price_ticks WHERE fetched_at < (NOW(3) - INTERVAL ? MINUTE)",
    [TICK_RETENTION_MINUTES],
    function (err) {
      if (err) {
        console.error("worker: tick cleanup failed -- " + err.message);
      }
      done();
    }
  );
}

/**
 * Schedules fetch cycles forever, one after another.
 */
function scheduleFetch() {
  setTimeout(function () {
    if (fetchInProgress) {
      // Belt and braces. The structure already prevents this, but if it ever
      // did happen we would rather skip a round than corrupt the data.
      return scheduleFetch();
    }

    fetchInProgress = true;
    runFetchCycle(function () {
      fetchInProgress = false;
      scheduleFetch(); // only now is the next one booked
    });
  }, PRICE_FETCH_INTERVAL_MS);
}

// ===========================================================================
// EVALUATION LOOP
// ===========================================================================

/**
 * One evaluation cycle: find alerts whose condition was crossed and record them.
 */
function runEvaluationCycle(done) {
  status.lastEvaluationAt = new Date();
  status.totalEvaluations = status.totalEvaluations + 1;

  // Only ACTIVE alerts. Once an alert fires its status becomes TRIGGERED, so
  // it stops being selected here -- which is what prevents the same alert
  // firing over and over while the price stays past its target.
  db.pool.query(
    "SELECT a.alert_id, a.user_id, a.asset_id, a.condition_type, a.target_price, " +
      "       a.percent_change, a.created_at, ast.symbol " +
      "FROM alerts a " +
      "JOIN assets ast ON ast.asset_id = a.asset_id " +
      "WHERE a.status = 'ACTIVE'",
    function (err, alerts) {
      if (err) {
        console.error("worker: could not read alerts -- " + err.message);
        return done();
      }

      if (alerts.length === 0) {
        return done(); // nothing to watch; do not bother reading ticks
      }

      db.pool.query(
        "SELECT asset_id, price, fetched_at FROM price_ticks " +
          "WHERE fetched_at >= (NOW(3) - INTERVAL ? MINUTE) " +
          "ORDER BY asset_id, fetched_at ASC",
        [TICK_RETENTION_MINUTES],
        function (err, tickRows) {
          if (err) {
            console.error("worker: could not read ticks -- " + err.message);
            return done();
          }

          // Group the samples by coin so each alert can be checked against
          // its own coin's run of prices.
          const ticksByAsset = {};
          tickRows.forEach(function (row) {
            if (!ticksByAsset[row.asset_id]) {
              ticksByAsset[row.asset_id] = [];
            }
            ticksByAsset[row.asset_id].push({
              price: Number(row.price),
              fetchedAt: row.fetched_at,
            });
          });

          const triggered = [];

          alerts.forEach(function (alert) {
            const ticks = ticksByAsset[alert.asset_id];
            if (!ticks) {
              return;
            }

            // created_at is passed so an alert is never judged against price
            // movements from before it existed. We keep two minutes of
            // history, so without this an alert made thirty seconds ago could
            // fire for something that happened before the user opened the form.
            const hit = evaluation.findTrigger(alert, ticks, alert.created_at);

            if (hit) {
              triggered.push({ alert: alert, price: hit.price, at: hit.at });
            }
          });

          if (triggered.length === 0) {
            return done();
          }

          console.log("worker: " + triggered.length + " alert(s) triggered");
          recordTriggers(triggered, 0, done);
        }
      );
    }
  );
}

/**
 * Writes each triggered alert to the database, one at a time.
 *
 * This calls itself with the next index rather than looping, because each
 * step has to wait for the database before the next can start. It is the
 * callback equivalent of a for-loop over asynchronous work.
 */
function recordTriggers(triggered, index, done) {
  if (index >= triggered.length) {
    return done();
  }

  const item = triggered[index];

  function next() {
    recordTriggers(triggered, index + 1, done);
  }

  /**
   * ORDER MATTERS: the history row is written FIRST, as PENDING, and only
   * then is the alert marked TRIGGERED.
   *
   * If the server died between the two, we would have a permanent record
   * that the alert fired, and an alert still marked ACTIVE -- so it would
   * fire again and the user would get told twice. Annoying.
   *
   * Doing it the other way round, a crash would leave the alert marked
   * TRIGGERED with no record of why, and the user would never be told at
   * all. Silence is much worse than a duplicate, so we accept the risk that
   * can only produce a duplicate.
   *
   * PENDING is also what the Telegram step (B6) will look for: the trigger
   * is recorded now, the message is sent separately, and the status tracks
   * whether it actually arrived.
   */
  db.pool.query(
    "INSERT INTO alert_history (alert_id, triggered_price, triggered_at, notification_status) " +
      "VALUES (?, ?, ?, 'PENDING')",
    [item.alert.alert_id, item.price, item.at],
    function (err) {
      if (err) {
        console.error("worker: could not record trigger -- " + err.message);
        return next();
      }

      db.pool.query(
        "UPDATE alerts SET status = 'TRIGGERED' WHERE alert_id = ? AND status = 'ACTIVE'",
        [item.alert.alert_id],
        function (err) {
          if (err) {
            console.error("worker: could not update alert status -- " + err.message);
          } else {
            status.totalTriggers = status.totalTriggers + 1;
            console.log(
              "worker: alert " + item.alert.alert_id + " (" + item.alert.symbol + " " +
              item.alert.condition_type + " " + Number(item.alert.target_price) +
              ") fired at " + item.price
            );
          }
          next();
        }
      );
    }
  );
}

/**
 * Schedules evaluation cycles forever, one after another.
 */
function scheduleEvaluation() {
  setTimeout(function () {
    if (evaluationInProgress) {
      return scheduleEvaluation();
    }

    evaluationInProgress = true;
    runEvaluationCycle(function () {
      evaluationInProgress = false;
      scheduleEvaluation();
    });
  }, ALERT_EVAL_INTERVAL_MS);
}

// ===========================================================================
// CONTROL
// ===========================================================================

/**
 * Starts both loops. Called once from server.js at startup.
 */
function start() {
  if (status.running) {
    return;
  }

  status.running = true;
  status.startedAt = new Date();

  console.log(
    "Price worker started -- fetching every " + PRICE_FETCH_INTERVAL_MS + "ms, " +
    "evaluating every " + ALERT_EVAL_INTERVAL_MS + "ms, " +
    "keeping " + TICK_RETENTION_MINUTES + " minutes of history"
  );

  // Run one fetch straight away so there is a price on the dashboard
  // immediately, rather than a blank screen for the first interval.
  fetchInProgress = true;
  runFetchCycle(function () {
    fetchInProgress = false;
    scheduleFetch();
  });

  scheduleEvaluation();
}

/**
 * Current state, for /health.
 */
function getStatus() {
  return {
    running: status.running,
    startedAt: status.startedAt,
    lastFetchAt: status.lastFetchAt,
    lastFetchOk: status.lastFetchOk,
    lastFetchError: status.lastFetchError,
    lastEvaluationAt: status.lastEvaluationAt,
    totalFetches: status.totalFetches,
    failedFetches: status.failedFetches,
    totalEvaluations: status.totalEvaluations,
    totalTriggers: status.totalTriggers,
    fetchIntervalMs: PRICE_FETCH_INTERVAL_MS,
    evaluationIntervalMs: ALERT_EVAL_INTERVAL_MS,
  };
}

/**
 * Runs an evaluation immediately instead of waiting for the next scheduled
 * one. Used by the tests so a trigger can be proven in seconds rather than
 * having to sit through a full interval.
 */
function evaluateNow(callback) {
  if (evaluationInProgress) {
    return callback();
  }
  evaluationInProgress = true;
  runEvaluationCycle(function () {
    evaluationInProgress = false;
    callback();
  });
}

module.exports = {
  start: start,
  getStatus: getStatus,
  evaluateNow: evaluateNow,
};

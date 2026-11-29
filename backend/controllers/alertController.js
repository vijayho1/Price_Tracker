/**
 * ALERT CONTROLLER
 *
 * Everything a user can do with their own alerts: create, list, edit, delete,
 * pause, resume, and read the history of ones that fired.
 *
 * THE RULE THAT MATTERS MOST IN THIS FILE
 *
 * Every single query is filtered by user_id. Not "look it up, then check who
 * owns it" -- the ownership is part of the WHERE clause, so a row belonging
 * to someone else is never fetched in the first place.
 *
 * This matters because alert ids are sequential integers. If alert 41 is
 * yours, alert 42 is probably somebody else's, and a query that only filtered
 * by id would hand it straight over to anyone who changed a number in a URL.
 * That bug has a name -- Insecure Direct Object Reference -- and it is one of
 * the most common serious flaws in real web applications.
 *
 * Because ownership is in the WHERE clause, a request for someone else's
 * alert returns no rows, and we answer 404. We do NOT say "that exists but is
 * not yours", which would confirm the alert is real.
 *
 * Called by: routes/alertRoutes.js
 * Depends on: database/connection, services/marketDataService
 */

const db = require("../database/connection");
const marketData = require("../services/marketDataService");

/** Columns shared by the list and single-alert queries. */
const ALERT_SELECT =
  "SELECT a.alert_id, a.condition_type, a.target_price, a.percent_change, " +
  "       a.baseline_price, a.status, a.created_at, a.updated_at, " +
  "       ast.asset_id, ast.symbol, ast.name AS asset_name, " +
  "       ast.currency, ast.last_price " +
  "FROM alerts a " +
  "JOIN assets ast ON ast.asset_id = a.asset_id ";

/**
 * Converts a database row into the shape the frontend receives.
 *
 * Prices become numbers here only because JSON has no decimal type. This is
 * display data. The alert engine never reads prices through JSON -- it
 * compares them straight out of MySQL, where DECIMAL keeps them exact.
 */
function toAlertResponse(row) {
  return {
    alertId: row.alert_id,
    asset: {
      assetId: row.asset_id,
      symbol: row.symbol,
      name: row.asset_name,
      currency: row.currency,
      currentPrice: row.last_price === null ? null : Number(row.last_price),
    },
    conditionType: row.condition_type,
    targetPrice: Number(row.target_price),
    percentChange: row.percent_change === null ? null : Number(row.percent_change),
    baselinePrice: row.baseline_price === null ? null : Number(row.baseline_price),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Finds a coin by symbol and makes sure we have a current price for it.
 *
 * Both are needed before an alert can be created: the coin must be one we
 * support, and a percentage alert cannot be worked out without knowing what
 * the price is right now.
 *
 * @param {string}   symbol    cleaned, uppercase
 * @param {function} callback  callback(err, assetOrNull)
 */
function loadAssetForAlert(symbol, callback) {
  marketData.ensureFreshPrices(function () {
    db.pool.query(
      "SELECT asset_id, symbol, name, currency, last_price FROM assets WHERE symbol = ?",
      [symbol],
      function (err, rows) {
        if (err) {
          return callback(err);
        }
        callback(null, rows.length === 0 ? null : rows[0]);
      }
    );
  });
}

/**
 * Works out the absolute target price an alert should watch for.
 *
 * THE KEY DESIGN DECISION OF THE WHOLE ALERT SYSTEM
 *
 * A percentage alert is converted into a price the moment it is created.
 * "Tell me if BTC rises 5%" with BTC at 58,000 becomes "tell me when BTC
 * crosses above 60,900", and we remember 58,000 as the baseline so the
 * dashboard can still display it as "+5% from $58,000".
 *
 * The payoff: the alert engine never needs to know percentages exist. There
 * are three conditions in the interface and two comparisons in the code. It
 * also removes a genuine ambiguity -- "up 5%" from WHEN? From creation, from
 * yesterday, from midnight? By fixing the baseline at creation we answer that
 * question once, visibly, instead of leaving it to be guessed later.
 *
 * @returns {object} { targetPrice, baselinePrice, effectiveCondition }
 */
function resolveTarget(input, currentPrice) {
  if (input.conditionType !== "PERCENT_CHANGE") {
    return {
      targetPrice: input.targetPrice,
      baselinePrice: null,
      effectiveCondition: input.conditionType,
    };
  }

  const target = currentPrice * (1 + input.percentChange / 100);

  return {
    targetPrice: target,
    baselinePrice: currentPrice,
    // A rise is a crossing upwards, a fall is a crossing downwards. This is
    // only used to decide the warning below; the stored condition stays
    // PERCENT_CHANGE so the dashboard can display it properly.
    effectiveCondition: input.percentChange > 0 ? "CROSSES_ABOVE" : "CROSSES_BELOW",
  };
}

/**
 * Warns when an alert is created in a state where it cannot fire soon.
 *
 * "Crosses above 50,000" when the price is already 58,000 is not an error --
 * crossing means going from below to above, so it will fire if the price
 * drops and comes back. But most people setting that alert have simply typed
 * the wrong number, and silence is a bad way to find out.
 *
 * @returns {string|null} a message, or null if the alert looks normal
 */
function buildTargetWarning(effectiveCondition, targetPrice, currentPrice) {
  if (currentPrice === null) {
    return null;
  }

  if (effectiveCondition === "CROSSES_ABOVE" && currentPrice >= targetPrice) {
    return "The price is already above your target. This alert fires only if " +
      "the price falls below it and then rises back through it.";
  }

  if (effectiveCondition === "CROSSES_BELOW" && currentPrice <= targetPrice) {
    return "The price is already below your target. This alert fires only if " +
      "the price rises above it and then falls back through it.";
  }

  return null;
}

/**
 * POST /api/alerts
 *
 * Auth:    required
 * Body:    { symbol, conditionType, targetPrice }        for CROSSES_ABOVE/BELOW
 *          { symbol, conditionType, percentChange }      for PERCENT_CHANGE
 * Returns: 201 { alert, warning? }
 *          400 { error, fields } / 404 { error } / 503 { error }
 */
function createAlert(req, res) {
  const input = req.validated;

  loadAssetForAlert(input.symbol, function (err, asset) {
    if (err) {
      console.error("createAlert: asset lookup failed -- " + err.message);
      return res.status(500).json({ error: "Could not create alert" });
    }
    if (!asset) {
      return res.status(404).json({ error: "Unsupported asset: " + input.symbol });
    }

    const currentPrice = asset.last_price === null ? null : Number(asset.last_price);

    // A percentage alert is meaningless without a price to measure from.
    if (input.conditionType === "PERCENT_CHANGE" && currentPrice === null) {
      return res.status(503).json({
        error: "No current price for " + input.symbol + " yet. Try again shortly.",
      });
    }

    const resolved = resolveTarget(input, currentPrice);

    db.pool.query(
      "INSERT INTO alerts " +
        "(user_id, asset_id, condition_type, target_price, percent_change, baseline_price) " +
        "VALUES (?, ?, ?, ?, ?, ?)",
      [
        req.user.user_id,
        asset.asset_id,
        input.conditionType,
        resolved.targetPrice,
        input.percentChange,
        resolved.baselinePrice,
      ],
      function (err, result) {
        if (err) {
          console.error("createAlert: insert failed -- " + err.message);
          return res.status(500).json({ error: "Could not create alert" });
        }

        db.pool.query(
          ALERT_SELECT + "WHERE a.alert_id = ?",
          [result.insertId],
          function (err, rows) {
            if (err || rows.length === 0) {
              // The alert was created; only reading it back failed.
              return res.status(201).json({ alertId: result.insertId });
            }

            const response = { alert: toAlertResponse(rows[0]) };
            const warning = buildTargetWarning(
              resolved.effectiveCondition,
              resolved.targetPrice,
              currentPrice
            );
            if (warning) {
              response.warning = warning;
            }

            res.status(201).json(response);
          }
        );
      }
    );
  });
}

/**
 * GET /api/alerts
 *
 * Lists the logged-in user's alerts, newest first.
 *
 * Auth:    required
 * Query:   status -- optional filter: ACTIVE | TRIGGERED | INACTIVE
 * Returns: 200 { count, alerts: [...] }
 */
function listAlerts(req, res) {
  const statusFilter =
    typeof req.query.status === "string" ? req.query.status.toUpperCase() : null;

  let sql = ALERT_SELECT + "WHERE a.user_id = ? ";
  const params = [req.user.user_id];

  if (statusFilter === "ACTIVE" || statusFilter === "TRIGGERED" || statusFilter === "INACTIVE") {
    sql = sql + "AND a.status = ? ";
    params.push(statusFilter);
  }

  sql = sql + "ORDER BY a.created_at DESC";

  db.pool.query(sql, params, function (err, rows) {
    if (err) {
      console.error("listAlerts: query failed -- " + err.message);
      return res.status(500).json({ error: "Could not load alerts" });
    }

    res.json({ count: rows.length, alerts: rows.map(toAlertResponse) });
  });
}

/**
 * GET /api/alerts/history
 *
 * Every time one of this user's alerts actually fired.
 *
 * Auth:    required
 * Returns: 200 { count, history: [...] }
 *
 * The JOIN through alerts is what keeps this private: alert_history has no
 * user_id of its own, so ownership is established by joining to alerts and
 * filtering there.
 */
function listHistory(req, res) {
  db.pool.query(
    "SELECT h.history_id, h.triggered_price, h.triggered_at, " +
      "       h.notification_status, h.attempts, " +
      "       a.alert_id, a.condition_type, a.target_price, " +
      "       ast.symbol, ast.name AS asset_name, ast.currency " +
      "FROM alert_history h " +
      "JOIN alerts a   ON a.alert_id = h.alert_id " +
      "JOIN assets ast ON ast.asset_id = a.asset_id " +
      "WHERE a.user_id = ? " +
      "ORDER BY h.triggered_at DESC " +
      "LIMIT 200",
    [req.user.user_id],
    function (err, rows) {
      if (err) {
        console.error("listHistory: query failed -- " + err.message);
        return res.status(500).json({ error: "Could not load alert history" });
      }

      res.json({
        count: rows.length,
        history: rows.map(function (row) {
          return {
            historyId: row.history_id,
            alertId: row.alert_id,
            symbol: row.symbol,
            assetName: row.asset_name,
            currency: row.currency,
            conditionType: row.condition_type,
            targetPrice: Number(row.target_price),
            triggeredPrice: Number(row.triggered_price),
            triggeredAt: row.triggered_at,
            notificationStatus: row.notification_status,
            attempts: row.attempts,
          };
        }),
      });
    }
  );
}

/**
 * GET /api/alerts/:id
 *
 * Auth:    required
 * Returns: 200 { alert } / 404 { error }
 */
function getAlert(req, res) {
  db.pool.query(
    ALERT_SELECT + "WHERE a.alert_id = ? AND a.user_id = ?",
    [req.alertId, req.user.user_id],
    function (err, rows) {
      if (err) {
        console.error("getAlert: query failed -- " + err.message);
        return res.status(500).json({ error: "Could not load alert" });
      }
      if (rows.length === 0) {
        return res.status(404).json({ error: "Alert not found" });
      }
      res.json({ alert: toAlertResponse(rows[0]) });
    }
  );
}

/**
 * PUT /api/alerts/:id
 *
 * Replaces an alert's condition and target, and sets it back to ACTIVE so an
 * alert that already fired can be reused with a new target.
 *
 * Auth:    required
 * Returns: 200 { alert, warning? } / 404 { error }
 */
function updateAlert(req, res) {
  const input = req.validated;

  loadAssetForAlert(input.symbol, function (err, asset) {
    if (err) {
      console.error("updateAlert: asset lookup failed -- " + err.message);
      return res.status(500).json({ error: "Could not update alert" });
    }
    if (!asset) {
      return res.status(404).json({ error: "Unsupported asset: " + input.symbol });
    }

    const currentPrice = asset.last_price === null ? null : Number(asset.last_price);

    if (input.conditionType === "PERCENT_CHANGE" && currentPrice === null) {
      return res.status(503).json({
        error: "No current price for " + input.symbol + " yet. Try again shortly.",
      });
    }

    const resolved = resolveTarget(input, currentPrice);

    db.pool.query(
      "UPDATE alerts SET asset_id = ?, condition_type = ?, target_price = ?, " +
        "percent_change = ?, baseline_price = ?, status = 'ACTIVE' " +
        "WHERE alert_id = ? AND user_id = ?",
      [
        asset.asset_id,
        input.conditionType,
        resolved.targetPrice,
        input.percentChange,
        resolved.baselinePrice,
        req.alertId,
        req.user.user_id,
      ],
      function (err, result) {
        if (err) {
          console.error("updateAlert: update failed -- " + err.message);
          return res.status(500).json({ error: "Could not update alert" });
        }

        // affectedRows is 0 when no row matched BOTH the id and the user --
        // so this one check covers "does not exist" and "not yours" together.
        if (result.affectedRows === 0) {
          return res.status(404).json({ error: "Alert not found" });
        }

        db.pool.query(
          ALERT_SELECT + "WHERE a.alert_id = ?",
          [req.alertId],
          function (err, rows) {
            if (err || rows.length === 0) {
              return res.json({ alertId: req.alertId });
            }

            const response = { alert: toAlertResponse(rows[0]) };
            const warning = buildTargetWarning(
              resolved.effectiveCondition,
              resolved.targetPrice,
              currentPrice
            );
            if (warning) {
              response.warning = warning;
            }
            res.json(response);
          }
        );
      }
    );
  });
}

/**
 * PATCH /api/alerts/:id/status
 *
 * Pauses or resumes an alert without deleting it.
 *
 * Auth:    required
 * Body:    { status: "ACTIVE" | "INACTIVE" }
 * Returns: 200 { alert } / 404 { error }
 */
function updateStatus(req, res) {
  db.pool.query(
    "UPDATE alerts SET status = ? WHERE alert_id = ? AND user_id = ?",
    [req.validated.status, req.alertId, req.user.user_id],
    function (err, result) {
      if (err) {
        console.error("updateStatus: update failed -- " + err.message);
        return res.status(500).json({ error: "Could not update alert" });
      }
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: "Alert not found" });
      }

      db.pool.query(
        ALERT_SELECT + "WHERE a.alert_id = ?",
        [req.alertId],
        function (err, rows) {
          if (err || rows.length === 0) {
            return res.json({ alertId: req.alertId, status: req.validated.status });
          }
          res.json({ alert: toAlertResponse(rows[0]) });
        }
      );
    }
  );
}

/**
 * DELETE /api/alerts/:id
 *
 * Auth:    required
 * Returns: 200 { message } / 404 { error }
 *
 * The alert's history rows go with it, because alert_history has
 * ON DELETE CASCADE. The database handles that; we do not have to remember.
 */
function deleteAlert(req, res) {
  db.pool.query(
    "DELETE FROM alerts WHERE alert_id = ? AND user_id = ?",
    [req.alertId, req.user.user_id],
    function (err, result) {
      if (err) {
        console.error("deleteAlert: delete failed -- " + err.message);
        return res.status(500).json({ error: "Could not delete alert" });
      }
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: "Alert not found" });
      }
      res.json({ message: "Alert deleted" });
    }
  );
}

module.exports = {
  createAlert: createAlert,
  listAlerts: listAlerts,
  listHistory: listHistory,
  getAlert: getAlert,
  updateAlert: updateAlert,
  updateStatus: updateStatus,
  deleteAlert: deleteAlert,
};

/**
 * MARKET DATA SERVICE
 *
 * Everything that talks to Binance lives here. No other file in the project
 * knows that Binance exists.
 *
 * Why that matters: if we ever had to switch to a different price provider,
 * only this file would change. Every controller, the alert engine and the
 * frontend all keep working, because they only ever see our own tidy shapes
 * ({ symbol, price, ... }), never Binance's raw response format.
 *
 * It also enforces a rule from the project plan: the browser NEVER calls
 * Binance directly. The frontend calls our backend, and our backend calls
 * Binance. That keeps our traffic under one rate limit we control, and means
 * no API credentials could ever end up in frontend JavaScript.
 *
 * Called by: controllers/assetController.js, and later the price worker.
 * Depends on: utils/httpClient, database/connection
 */

const http = require("../utils/httpClient");
const db = require("../database/connection");

const BINANCE_BASE_URL = process.env.BINANCE_BASE_URL || "https://api.binance.com";

/**
 * How old a stored price may be before we go and fetch a fresh one.
 *
 * Before the background worker exists (phase B5), this is what keeps prices
 * current: a page load with a stale price triggers one refresh. Once the
 * worker is running it updates prices every second, so this check will
 * essentially always find the data fresh and no extra request is made.
 */
const MAX_PRICE_AGE_MS = 5000;

/**
 * Chart time ranges, translated into what Binance actually accepts.
 *
 * "1D" is not a thing Binance understands. It wants a candle size and a
 * count, so a one-day chart becomes "96 candles of 15 minutes each".
 * Doing this translation here means the frontend can keep asking in plain
 * language and stay unaware of Binance's vocabulary.
 */
const CHART_RANGES = {
  "1D": { interval: "15m", limit: 96 },
  "1W": { interval: "1h", limit: 168 },
  "1M": { interval: "4h", limit: 180 },
  "1Y": { interval: "1d", limit: 365 },
};

/**
 * Fetches the current price of EVERY trading pair on Binance in one request.
 *
 * It may look wasteful to ask for thousands of pairs when we only care about
 * ten, but it is the opposite. Binance charges requests by "weight":
 *
 *     asking for one symbol        = weight 2   ->  10 coins = 20
 *     asking for all symbols       = weight 4   ->  10 coins =  4
 *
 * One request for everything is five times cheaper than ten requests for one
 * thing each, and it is less code.
 *
 * @param {function} callback  callback(err, pricesBySymbol)
 *                             pricesBySymbol is { "BTCUSDT": "58357.27", ... }
 */
function fetchAllPrices(callback) {
  const url = BINANCE_BASE_URL + "/api/v3/ticker/price";

  http.getJson(url, function (err, rows) {
    if (err) {
      return callback(err);
    }

    if (!Array.isArray(rows)) {
      return callback(new Error("Unexpected response shape from Binance"));
    }

    // Turn the array into a lookup object so callers can go straight to the
    // symbol they want instead of searching the list every time.
    const pricesBySymbol = {};
    rows.forEach(function (row) {
      pricesBySymbol[row.symbol] = row.price;
    });

    callback(null, pricesBySymbol);
  });
}

/**
 * Fetches fresh prices and writes them into the assets table.
 *
 * Note the "pending" counter below. We fire off one UPDATE per coin, and each
 * finishes whenever it finishes -- they do not run in order. The counter is
 * how we know when the last one is done so we can call back exactly once.
 * This is the standard way to wait for several callbacks to finish.
 *
 * @param {function} callback  callback(err, updatedCount)
 */
function refreshPricesInDb(callback) {
  fetchAllPrices(function (err, pricesBySymbol) {
    if (err) {
      return callback(err);
    }

    db.pool.query("SELECT asset_id, symbol FROM assets", function (err, assets) {
      if (err) {
        return callback(err);
      }

      if (assets.length === 0) {
        return callback(null, 0);
      }

      let pending = assets.length;
      let updated = 0;
      let firstError = null;

      assets.forEach(function (asset) {
        const price = pricesBySymbol[asset.symbol];

        // Binance did not return this symbol -- it may have been delisted.
        // Skip it rather than failing the whole refresh for the other nine.
        if (price === undefined) {
          console.warn("Binance did not return a price for " + asset.symbol);
          pending = pending - 1;
          if (pending === 0) callback(firstError, updated);
          return;
        }

        db.pool.query(
          "UPDATE assets SET last_price = ?, last_price_at = NOW(3) WHERE asset_id = ?",
          [price, asset.asset_id],
          function (err) {
            if (err && !firstError) {
              firstError = err;
            }
            if (!err) {
              updated = updated + 1;
            }

            pending = pending - 1;
            if (pending === 0) {
              callback(firstError, updated);
            }
          }
        );
      });
    });
  });
}

/**
 * Refreshes prices only if what we have stored has gone stale.
 *
 * This is a read-through cache: the database is the fast copy, Binance is the
 * slow source of truth, and we only reach for the slow one when the fast one
 * is out of date. It stops ten people loading the dashboard at once from
 * producing ten identical calls to Binance.
 *
 * A failed refresh is NOT treated as fatal. If Binance is down we would
 * rather show slightly old prices than show the user an error page, so the
 * callback reports success and the caller carries on with stored data. The
 * last_price_at timestamp travels with every response, so the frontend can
 * always tell the user how old the number is.
 *
 * @param {function} callback  callback(err) -- err is null unless the
 *                             database itself is unreachable
 */
function ensureFreshPrices(callback) {
  db.pool.query(
    "SELECT COUNT(*) AS stale FROM assets " +
      "WHERE last_price IS NULL OR last_price_at < (NOW(3) - INTERVAL ? MICROSECOND)",
    [MAX_PRICE_AGE_MS * 1000],
    function (err, rows) {
      if (err) {
        return callback(err);
      }

      if (rows[0].stale === 0) {
        return callback(null); // everything is current, nothing to do
      }

      refreshPricesInDb(function (err) {
        if (err) {
          console.warn("Price refresh failed, serving stored prices: " + err.message);
        }
        callback(null);
      });
    }
  );
}

/**
 * Fetches historical candles for a chart.
 *
 * Binance returns candles as arrays of arrays, where you have to know that
 * position 0 is the open time and position 4 is the closing price:
 *
 *     [ [ 1733000000000, "58000.00", "58500.00", "57900.00", "58400.00", ... ] ]
 *
 * We convert that into named fields. Two reasons: the frontend code becomes
 * readable (candle.close instead of candle[4]), and if a provider ever
 * reorders its array, only this function breaks instead of every chart.
 *
 * The output shape matches what TradingView Lightweight Charts expects, so
 * the frontend can hand it almost straight to the chart library.
 *
 * @param {string}   symbol    e.g. "BTCUSDT"
 * @param {string}   range     one of "1D", "1W", "1M", "1Y"
 * @param {function} callback  callback(err, candles)
 */
function fetchChartHistory(symbol, range, callback) {
  const settings = CHART_RANGES[range];

  if (!settings) {
    return callback(new Error("Unsupported range: " + range));
  }

  const url =
    BINANCE_BASE_URL +
    "/api/v3/klines?symbol=" + encodeURIComponent(symbol) +
    "&interval=" + settings.interval +
    "&limit=" + settings.limit;

  http.getJson(url, function (err, rows) {
    if (err) {
      return callback(err);
    }

    if (!Array.isArray(rows)) {
      return callback(new Error("Unexpected candle data from Binance"));
    }

    const candles = rows.map(function (row) {
      return {
        // Binance gives milliseconds; chart libraries want whole seconds.
        time: Math.floor(row[0] / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
      };
    });

    callback(null, candles);
  });
}

module.exports = {
  fetchAllPrices: fetchAllPrices,
  refreshPricesInDb: refreshPricesInDb,
  ensureFreshPrices: ensureFreshPrices,
  fetchChartHistory: fetchChartHistory,
  CHART_RANGES: CHART_RANGES,
};

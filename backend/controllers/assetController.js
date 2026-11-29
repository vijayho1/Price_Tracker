/**
 * ASSET CONTROLLER
 *
 * Handles every request about coins and prices.
 *
 * A controller's job is deliberately narrow:
 *   1. read what the user asked for (req)
 *   2. ask a service or the database to do the actual work
 *   3. send a reply (res)
 *
 * It contains no Binance knowledge and no business rules. That split is why
 * marketDataService can be reused later by the price worker, which has no
 * req or res at all.
 *
 * Called by: routes/assetRoutes.js
 * Depends on: services/marketDataService, database/connection
 */

const db = require("../database/connection");
const marketData = require("../services/marketDataService");

/**
 * Checks that a symbol looks like a trading pair before we use it.
 *
 * Every query in this file uses ? placeholders, so SQL injection is already
 * impossible. This check is about giving a clear, fast 400 for obvious
 * nonsense instead of a confusing 404, and about not passing junk through to
 * Binance in a URL.
 *
 * @param {string} symbol  raw value from the URL
 * @returns {string|null}  the cleaned uppercase symbol, or null if invalid
 */
function cleanSymbol(symbol) {
  if (typeof symbol !== "string") {
    return null;
  }
  const upper = symbol.toUpperCase().trim();

  // Binance pairs are letters and digits only, and ours are 5-20 characters.
  if (!/^[A-Z0-9]{5,20}$/.test(upper)) {
    return null;
  }
  return upper;
}

/**
 * Converts one database row into the shape we send to the frontend.
 *
 * Doing this in one place means every endpoint returns identical field names.
 * If the column names ever change, only this function changes.
 *
 * On price being a number: MySQL hands us DECIMAL values as strings to keep
 * them exact, and we turn them into numbers here only because JSON has no
 * decimal type -- any receiver would get a double anyway. This is safe
 * because it is for DISPLAY. The alert engine never reads prices through
 * JSON; it compares them straight out of MySQL, where they stay exact.
 */
function toAssetResponse(row) {
  return {
    assetId: row.asset_id,
    symbol: row.symbol,
    name: row.name,
    market: row.market,
    currency: row.currency,
    price: row.last_price === null ? null : Number(row.last_price),
    priceUpdatedAt: row.last_price_at,
  };
}

/**
 * Looks up one coin by symbol.
 *
 * Shared by three of the handlers below, each of which must answer "does this
 * coin exist?" before doing anything else.
 *
 * @param {string}   symbol    a cleaned symbol
 * @param {function} callback  callback(err, assetRowOrNull)
 */
function findAssetBySymbol(symbol, callback) {
  db.pool.query(
    "SELECT asset_id, symbol, name, market, currency, last_price, last_price_at " +
      "FROM assets WHERE symbol = ?",
    [symbol],
    function (err, rows) {
      if (err) {
        return callback(err);
      }
      callback(null, rows.length === 0 ? null : rows[0]);
    }
  );
}

/**
 * GET /api/assets
 *
 * Lists every supported coin with its current price.
 *
 * Auth:    not required
 * Returns: 200 { count, assets: [ { assetId, symbol, name, price, ... } ] }
 *          500 { error }
 *
 * This is what the dashboard calls on page load.
 */
function listAssets(req, res) {
  marketData.ensureFreshPrices(function (err) {
    if (err) {
      console.error("listAssets: database unreachable -- " + err.message);
      return res.status(500).json({ error: "Could not load assets" });
    }

    db.pool.query(
      "SELECT asset_id, symbol, name, market, currency, last_price, last_price_at " +
        "FROM assets ORDER BY asset_id",
      function (err, rows) {
        if (err) {
          console.error("listAssets: query failed -- " + err.message);
          return res.status(500).json({ error: "Could not load assets" });
        }

        res.json({
          count: rows.length,
          assets: rows.map(toAssetResponse),
        });
      }
    );
  });
}

/**
 * GET /api/assets/:symbol
 *
 * Returns details for one coin.
 *
 * Auth:    not required
 * Params:  symbol -- e.g. "BTCUSDT" (case-insensitive)
 * Returns: 200 { assetId, symbol, name, market, currency, price, ... }
 *          400 { error } -- symbol is malformed
 *          404 { error } -- we do not support that coin
 */
function getAsset(req, res) {
  const symbol = cleanSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ error: "Invalid symbol format" });
  }

  marketData.ensureFreshPrices(function () {
    findAssetBySymbol(symbol, function (err, asset) {
      if (err) {
        console.error("getAsset: query failed -- " + err.message);
        return res.status(500).json({ error: "Could not load asset" });
      }
      if (!asset) {
        return res.status(404).json({ error: "Unsupported asset: " + symbol });
      }
      res.json(toAssetResponse(asset));
    });
  });
}

/**
 * GET /api/assets/:symbol/price
 *
 * Returns just the current price. Small and cheap -- meant to be polled by
 * the frontend to keep a displayed number ticking.
 *
 * Auth:    not required
 * Returns: 200 { symbol, price, currency, priceUpdatedAt }
 *          400 { error } / 404 { error } / 503 { error }
 *
 * 503 happens when we support the coin but have never managed to fetch a
 * price for it -- the coin is fine, our data is temporarily missing.
 */
function getPrice(req, res) {
  const symbol = cleanSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ error: "Invalid symbol format" });
  }

  marketData.ensureFreshPrices(function () {
    findAssetBySymbol(symbol, function (err, asset) {
      if (err) {
        console.error("getPrice: query failed -- " + err.message);
        return res.status(500).json({ error: "Could not load price" });
      }
      if (!asset) {
        return res.status(404).json({ error: "Unsupported asset: " + symbol });
      }
      if (asset.last_price === null) {
        return res.status(503).json({ error: "No price available yet for " + symbol });
      }

      res.json({
        symbol: asset.symbol,
        price: Number(asset.last_price),
        currency: asset.currency,
        priceUpdatedAt: asset.last_price_at,
      });
    });
  });
}

/**
 * GET /api/assets/:symbol/history?range=1D
 *
 * Returns historical candles for drawing a chart.
 *
 * Auth:    not required
 * Query:   range -- "1D" | "1W" | "1M" | "1Y" (defaults to "1D")
 * Returns: 200 { symbol, range, count, candles: [ {time,open,high,low,close} ] }
 *          400 { error } -- bad symbol or unsupported range
 *          404 { error } -- unsupported coin
 *          502 { error } -- Binance failed us
 *
 * Unlike prices, candles are NOT stored in our database. A single year-long
 * chart is 365 candles, multiplied by every coin and every time range -- a
 * large pile of data that Binance already serves instantly and for free.
 * The rule we follow is: store state that is ours, pass through data that
 * belongs to someone else.
 *
 * 502 means "Bad Gateway": our server is fine, but a server WE depend on
 * failed. It tells the frontend the problem is not the user's fault and the
 * request is worth retrying.
 */
function getHistory(req, res) {
  const symbol = cleanSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ error: "Invalid symbol format" });
  }

  const range = (req.query.range || "1D").toUpperCase();
  if (!marketData.CHART_RANGES[range]) {
    return res.status(400).json({
      error: "Unsupported range. Use one of: " +
        Object.keys(marketData.CHART_RANGES).join(", "),
    });
  }

  // Check the coin is one of ours BEFORE calling Binance. No reason to spend
  // a request on a symbol we would reject anyway.
  findAssetBySymbol(symbol, function (err, asset) {
    if (err) {
      console.error("getHistory: query failed -- " + err.message);
      return res.status(500).json({ error: "Could not load history" });
    }
    if (!asset) {
      return res.status(404).json({ error: "Unsupported asset: " + symbol });
    }

    marketData.fetchChartHistory(symbol, range, function (err, candles) {
      if (err) {
        console.error("getHistory: Binance failed -- " + err.message);
        return res.status(502).json({ error: "Could not load chart data" });
      }

      res.json({
        symbol: symbol,
        range: range,
        count: candles.length,
        candles: candles,
      });
    });
  });
}

module.exports = {
  listAssets: listAssets,
  getAsset: getAsset,
  getPrice: getPrice,
  getHistory: getHistory,
  findAssetBySymbol: findAssetBySymbol,
  cleanSymbol: cleanSymbol,
};

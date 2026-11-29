/**
 * WATCHLIST CONTROLLER
 *
 * Lets a user pin coins to their dashboard.
 *
 * This feature was listed in the project plan's MVP but had no table and no
 * endpoints anywhere in it -- it existed in the feature list and the page
 * mock-up and nowhere else. The watchlist table was added to the schema to
 * close that gap.
 *
 * Note there is no "watchlist id" anywhere in this file. The table's primary
 * key is the pair (user_id, asset_id), which means the database itself makes
 * it impossible to add the same coin twice. We never have to check for
 * duplicates in code, because the duplicate cannot be stored.
 *
 * Called by: routes/watchlistRoutes.js
 * Depends on: database/connection, services/marketDataService,
 *             controllers/assetController (for symbol cleaning)
 */

const db = require("../database/connection");
const marketData = require("../services/marketDataService");
const assetController = require("./assetController");

/**
 * GET /api/watchlist
 *
 * The logged-in user's pinned coins, with current prices.
 *
 * Auth:    required
 * Returns: 200 { count, watchlist: [ { assetId, symbol, name, price, ... } ] }
 */
function listWatchlist(req, res) {
  marketData.ensureFreshPrices(function () {
    db.pool.query(
      "SELECT a.asset_id, a.symbol, a.name, a.currency, a.last_price, " +
        "       a.last_price_at, w.added_at " +
        "FROM watchlist w " +
        "JOIN assets a ON a.asset_id = w.asset_id " +
        "WHERE w.user_id = ? " +
        "ORDER BY w.added_at DESC",
      [req.user.user_id],
      function (err, rows) {
        if (err) {
          console.error("listWatchlist: query failed -- " + err.message);
          return res.status(500).json({ error: "Could not load watchlist" });
        }

        res.json({
          count: rows.length,
          watchlist: rows.map(function (row) {
            return {
              assetId: row.asset_id,
              symbol: row.symbol,
              name: row.name,
              currency: row.currency,
              price: row.last_price === null ? null : Number(row.last_price),
              priceUpdatedAt: row.last_price_at,
              addedAt: row.added_at,
            };
          }),
        });
      }
    );
  });
}

/**
 * POST /api/watchlist
 *
 * Auth:    required
 * Body:    { symbol }
 * Returns: 201 { message, symbol }
 *          200 { message, symbol } -- already on the list
 *          400 { error } / 404 { error }
 *
 * Adding a coin that is already there is NOT an error. The user asked for it
 * to be on their watchlist, and afterwards it is on their watchlist, so their
 * intention has been satisfied. Returning 200 rather than 201 still tells an
 * interested caller that nothing new was created.
 */
function addToWatchlist(req, res) {
  const symbol = assetController.cleanSymbol(req.body && req.body.symbol);
  if (!symbol) {
    return res.status(400).json({
      error: "Validation failed",
      fields: { symbol: "Choose a valid coin" },
    });
  }

  assetController.findAssetBySymbol(symbol, function (err, asset) {
    if (err) {
      console.error("addToWatchlist: asset lookup failed -- " + err.message);
      return res.status(500).json({ error: "Could not update watchlist" });
    }
    if (!asset) {
      return res.status(404).json({ error: "Unsupported asset: " + symbol });
    }

    /**
     * INSERT IGNORE tells MySQL to quietly skip the row if it would break a
     * key constraint -- here, the composite primary key.
     *
     * The alternative is to SELECT first and INSERT only if absent, but
     * between those two steps another request could insert the same pair.
     * Letting the database decide removes that gap entirely.
     *
     * affectedRows tells us which happened: 1 = inserted, 0 = already there.
     */
    db.pool.query(
      "INSERT IGNORE INTO watchlist (user_id, asset_id) VALUES (?, ?)",
      [req.user.user_id, asset.asset_id],
      function (err, result) {
        if (err) {
          console.error("addToWatchlist: insert failed -- " + err.message);
          return res.status(500).json({ error: "Could not update watchlist" });
        }

        if (result.affectedRows === 0) {
          return res.json({ message: "Already on your watchlist", symbol: symbol });
        }
        res.status(201).json({ message: "Added to watchlist", symbol: symbol });
      }
    );
  });
}

/**
 * DELETE /api/watchlist/:symbol
 *
 * Auth:    required
 * Returns: 200 { message } / 400 { error } / 404 { error }
 *
 * The user_id in the WHERE clause is what stops one user removing a coin
 * from somebody else's watchlist.
 */
function removeFromWatchlist(req, res) {
  const symbol = assetController.cleanSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ error: "Invalid symbol format" });
  }

  db.pool.query(
    "DELETE w FROM watchlist w " +
      "JOIN assets a ON a.asset_id = w.asset_id " +
      "WHERE w.user_id = ? AND a.symbol = ?",
    [req.user.user_id, symbol],
    function (err, result) {
      if (err) {
        console.error("removeFromWatchlist: delete failed -- " + err.message);
        return res.status(500).json({ error: "Could not update watchlist" });
      }
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: symbol + " is not on your watchlist" });
      }
      res.json({ message: "Removed from watchlist", symbol: symbol });
    }
  );
}

module.exports = {
  listWatchlist: listWatchlist,
  addToWatchlist: addToWatchlist,
  removeFromWatchlist: removeFromWatchlist,
};

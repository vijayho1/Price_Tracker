/**
 * WATCHLIST ROUTES
 *
 * Every /api/watchlist URL. All of them require a login, since a watchlist
 * belongs to one person by definition.
 *
 * Called by: server.js
 * Depends on: controllers/watchlistController, middleware/requireLogin
 */

const watchlistController = require("../controllers/watchlistController");
const requireLogin = require("../middleware/requireLogin");

/**
 * @param {object} app  the Express application
 */
function registerWatchlistRoutes(app) {
  app.get("/api/watchlist", requireLogin, watchlistController.listWatchlist);
  app.post("/api/watchlist", requireLogin, watchlistController.addToWatchlist);

  // The coin is identified by symbol rather than by a watchlist row id. The
  // frontend already knows the symbol it is displaying, so this saves it
  // having to track an extra id just to be able to remove something.
  app.delete("/api/watchlist/:symbol", requireLogin, watchlistController.removeFromWatchlist);
}

module.exports = registerWatchlistRoutes;

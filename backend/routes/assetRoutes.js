/**
 * ASSET ROUTES
 *
 * Maps URLs to the controller functions that handle them. This file contains
 * no logic at all -- it is a table of contents for the asset part of the API.
 *
 * It exports one function that takes the Express app and attaches routes to
 * it. That is the same module pattern as our course notes:
 *
 *     // mymodule.js
 *     exports.add = function (a, b) { return a + b; }
 *
 *     // main.js
 *     var dt = require('./mymodule');
 *     dt.add(1, 2);
 *
 * The only difference is that this module exports one function instead of
 * several, and that function happens to take the app as its argument.
 *
 * Called by: server.js
 * Depends on: controllers/assetController
 */

const assetController = require("../controllers/assetController");

/**
 * Attaches every /api/assets route to the application.
 *
 * Note that each route is given the controller function BY NAME --
 * assetController.listAssets, with no brackets after it. We are handing
 * Express the function itself so it can call it later, when a request
 * actually arrives. Writing listAssets() instead would run it immediately,
 * once, at startup, with no request to work on.
 *
 * @param {object} app  the Express application
 */
function registerAssetRoutes(app) {
  // More specific paths are listed first. Express tries routes top to bottom
  // and stops at the first match, so this ordering is a habit worth keeping
  // even where (as here) the paths are different enough not to collide.
  app.get("/api/assets", assetController.listAssets);
  app.get("/api/assets/:symbol/price", assetController.getPrice);
  app.get("/api/assets/:symbol/history", assetController.getHistory);
  app.get("/api/assets/:symbol", assetController.getAsset);
}

module.exports = registerAssetRoutes;

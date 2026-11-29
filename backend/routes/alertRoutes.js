/**
 * ALERT ROUTES
 *
 * Every /api/alerts URL. All of them require a login.
 *
 * Read each line left to right to see the order things run:
 *
 *     app.post("/api/alerts", requireLogin, validateAlert, createAlert)
 *                             \___ 1 ___/  \____ 2 ____/  \___ 3 ___/
 *
 *   1. Is this person logged in?  No -> 401, stop.
 *   2. Is the data sensible?      No -> 400, stop.
 *   3. Do the work.
 *
 * By the time createAlert runs, both questions are already answered, which
 * is why the controller contains no checking code at all.
 *
 * Called by: server.js
 * Depends on: controllers/alertController, middleware/requireLogin,
 *             middleware/validateAlertInput
 */

const alertController = require("../controllers/alertController");
const requireLogin = require("../middleware/requireLogin");
const validate = require("../middleware/validateAlertInput");

/**
 * @param {object} app  the Express application
 */
function registerAlertRoutes(app) {
  app.get("/api/alerts", requireLogin, alertController.listAlerts);

  /**
   * ORDER MATTERS HERE, AND GETTING IT WRONG IS A REAL BUG.
   *
   * This route MUST be registered before "/api/alerts/:id" below.
   *
   * Express tries routes top to bottom and uses the first one that matches.
   * ":id" is a wildcard -- it matches any single path segment, including the
   * literal word "history". If "/api/alerts/:id" came first, a request for
   * /api/alerts/history would be handed to getAlert with id = "history",
   * which is not a number, so the user would get "Invalid id" and the history
   * page would never work.
   *
   * The rule: specific paths before wildcard paths.
   */
  app.get("/api/alerts/history", requireLogin, alertController.listHistory);

  app.post("/api/alerts", requireLogin, validate.validateAlert, alertController.createAlert);

  app.get("/api/alerts/:id", requireLogin, validate.validateIdParam, alertController.getAlert);

  app.put(
    "/api/alerts/:id",
    requireLogin,
    validate.validateIdParam,
    validate.validateAlert,
    alertController.updateAlert
  );

  app.patch(
    "/api/alerts/:id/status",
    requireLogin,
    validate.validateIdParam,
    validate.validateStatusChange,
    alertController.updateStatus
  );

  app.delete(
    "/api/alerts/:id",
    requireLogin,
    validate.validateIdParam,
    alertController.deleteAlert
  );
}

module.exports = registerAlertRoutes;

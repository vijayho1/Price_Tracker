/**
 * AUTH ROUTES
 *
 * Maps the /api/auth URLs to their handlers.
 *
 * Read each line left to right -- it is the order things actually run:
 *
 *     app.post("/api/auth/register", validateRegistration, register)
 *                                    \_____ 1 _______/    \__ 2 __/
 *
 * The validator runs first. If the input is bad it replies 400 and the
 * controller is never reached. The controller can therefore assume its
 * input is already clean, which is why it has no checking code in it.
 *
 * Called by: server.js
 * Depends on: controllers/authController, middleware/validateAuthInput,
 *             middleware/requireLogin
 */

const authController = require("../controllers/authController");
const validate = require("../middleware/validateAuthInput");
const requireLogin = require("../middleware/requireLogin");
const rateLimit = require("../middleware/rateLimit");

/**
 * @param {object} app  the Express application
 */
function registerAuthRoutes(app) {
  // Note the rate limiters sitting in front of register and login.
  //
  // scrypt makes each password guess slow for US, but costs an attacker
  // nothing -- they just keep sending requests. The limiter is what actually
  // makes guessing pointless: five wrong passwords and that address stops
  // answering for fifteen minutes.
  app.post(
    "/api/auth/register",
    rateLimit.registerLimiter,
    validate.validateRegistration,
    authController.register
  );
  app.post(
    "/api/auth/login",
    rateLimit.loginLimiter,
    validate.validateLogin,
    authController.login
  );
  app.post("/api/auth/logout", authController.logout);

  // The only one that needs an existing login. requireLogin either attaches
  // req.user and continues, or replies 401 and stops here.
  app.get("/api/auth/me", requireLogin, authController.me);
}

module.exports = registerAuthRoutes;

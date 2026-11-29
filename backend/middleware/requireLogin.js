/**
 * REQUIRE LOGIN  (middleware)
 *
 * Blocks a request unless it comes from someone who is logged in.
 *
 * Used by putting it in front of a route:
 *
 *     app.get("/api/alerts", requireLogin, alertController.listAlerts);
 *
 * Express runs requireLogin first. If the visitor is logged in it calls
 * next() and the controller runs. If not, it sends 401 and the controller
 * never runs at all.
 *
 * THIS IS WHY EVERY PROTECTED ROUTE IS SAFE BY DEFAULT. The controller never
 * has to ask "is this person allowed?" -- by the time it runs, that has
 * already been decided. Forgetting the check in one controller is impossible,
 * because controllers do not do the checking.
 *
 * When it passes, it leaves the user on req.user, so the controller knows
 * WHO is asking without looking anything up again.
 *
 * Called by: routes that need a logged-in user
 * Depends on: services/sessionService, utils/cookies
 */

const sessionService = require("../services/sessionService");
const cookies = require("../utils/cookies");

/**
 * @param {object}   req   Express request
 * @param {object}   res   Express response
 * @param {function} next  call this to allow the request through
 */
function requireLogin(req, res, next) {
  const sessionId = cookies.readSessionId(req);

  sessionService.findUserBySession(sessionId, function (err, user) {
    if (err) {
      console.error("requireLogin: session lookup failed -- " + err.message);
      return res.status(500).json({ error: "Could not verify your session" });
    }

    if (!user) {
      // 401 Unauthorized means "I do not know who you are".
      // (403 Forbidden would mean "I know who you are, and you may not.")
      //
      // We give the same answer whether the cookie was missing, invalid or
      // expired. Telling the difference would let someone test ids to find
      // out which ones are real.
      return res.status(401).json({ error: "You must be logged in" });
    }

    // Hand the user to whatever runs next.
    req.user = user;
    req.sessionId = sessionId;
    next();
  });
}

module.exports = requireLogin;

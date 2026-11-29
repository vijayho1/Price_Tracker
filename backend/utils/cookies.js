/**
 * COOKIE HELPERS
 *
 * Reads and writes the one cookie this app uses: the session id.
 *
 * WHAT A COOKIE IS DOING HERE
 *
 * HTTP has no memory. Every request arrives completely independent of the
 * last one, so the server has no built-in way to know that two requests came
 * from the same person. A cookie solves that: the server sends a small value
 * once, the browser stores it, and the browser automatically attaches it to
 * every later request to that site.
 *
 * What we put in it is ONLY a random session id. Never the email, never the
 * name, never anything about the user. The id is meaningless on its own --
 * it is just a key we look up in the sessions table.
 *
 * Called by: middleware/requireLogin.js, controllers/authController.js
 * Depends on: nothing
 */

/** The name of our session cookie, used in exactly one place and one place only. */
const SESSION_COOKIE_NAME = "sessionId";

/**
 * Reads the session id out of an incoming request.
 *
 * The browser sends all cookies squashed into one header, like:
 *     "theme=dark; sessionId=a1b2c3d4-...; lang=en"
 *
 * There is a package called cookie-parser that does this for you, but it is
 * genuinely about ten lines of work, so we do it ourselves rather than add a
 * dependency for something this small.
 *
 * @param {object} req  the Express request
 * @returns {string|null}  the session id, or null if there is not one
 */
function readSessionId(req) {
  const header = req.headers.cookie;
  if (!header) {
    return null;
  }

  const parts = header.split(";");

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    const equalsAt = part.indexOf("=");
    if (equalsAt === -1) {
      continue;
    }

    const name = part.slice(0, equalsAt);
    if (name === SESSION_COOKIE_NAME) {
      // decodeURIComponent undoes the encoding the browser applies to
      // characters that are not safe in a header.
      return decodeURIComponent(part.slice(equalsAt + 1));
    }
  }

  return null;
}

/**
 * Sends the session cookie to the browser after a successful login.
 *
 * THE OPTIONS BELOW ARE THE SECURITY OF THIS APP. Each one closes a real
 * attack:
 *
 *   httpOnly: true
 *     JavaScript running on the page cannot read this cookie -- not even our
 *     own. If anyone ever manages to inject a script into our site, it still
 *     cannot steal the session. This is the single most important flag here,
 *     and it is the main reason we keep the session in a cookie rather than
 *     in localStorage, which any script can read.
 *
 *   sameSite: "lax"
 *     The browser will not attach this cookie to requests triggered by other
 *     websites. Without it, a malicious page could quietly make a request to
 *     our API and the browser would helpfully include the user's session,
 *     letting that page act as the logged-in user. That attack is called CSRF.
 *
 *   secure: read from COOKIE_SECURE in .env
 *     This forces the cookie to travel only over HTTPS, so it cannot be read
 *     by anyone watching the network. We develop on plain http://localhost,
 *     where that flag would stop the cookie being set at all -- so it is a
 *     setting rather than a fixed value.
 *
 *     It deliberately is NOT a "TODO: turn this on before deploying" comment.
 *     A comment can be forgotten at exactly the moment it matters. Reading it
 *     from configuration means switching it on at deploy is changing one line
 *     of .env, which is the same thing we already do for the database host.
 *
 *   maxAge
 *     How long the browser keeps it. We match the session's database expiry
 *     so the two cannot disagree.
 *
 * @param {object} res        the Express response
 * @param {string} sessionId  the id to store
 * @param {number} maxAgeMs   lifetime in milliseconds
 */
function setSessionCookie(res, sessionId, maxAgeMs) {
  res.cookie(SESSION_COOKIE_NAME, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: maxAgeMs,
    path: "/",
  });
}

/**
 * Removes the session cookie from the browser, on logout.
 *
 * The path must match the one used when setting it, or the browser treats it
 * as a different cookie and quietly leaves the original in place.
 *
 * @param {object} res  the Express response
 */
function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
}

module.exports = {
  SESSION_COOKIE_NAME: SESSION_COOKIE_NAME,
  readSessionId: readSessionId,
  setSessionCookie: setSessionCookie,
  clearSessionCookie: clearSessionCookie,
};

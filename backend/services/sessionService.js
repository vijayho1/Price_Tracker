/**
 * SESSION SERVICE
 *
 * Creates, looks up and destroys login sessions.
 *
 * HOW LOGIN WORKS HERE, END TO END
 *
 *   1. User posts their email and password.
 *   2. We check the password against the stored hash.
 *   3. We insert a row in the sessions table with a long random id.
 *   4. We send that id to the browser as a cookie.
 *   5. On every later request the browser sends the cookie back, we look the
 *      id up in this table, and that tells us who is asking.
 *   6. On logout we delete the row, which instantly invalidates the cookie.
 *
 * Step 6 is why sessions live in the database rather than being a signed
 * token: a token stays valid until it expires, no matter what, but a row we
 * can delete lets us end a session the moment we want to.
 *
 * This is what express-session would have done for us. Writing it ourselves
 * is about fifty lines, keeps our dependency list at two packages, and means
 * nothing about our auth is hidden inside a library we did not read.
 *
 * Called by: controllers/authController.js, middleware/requireLogin.js
 * Depends on: database/connection, crypto
 */

const crypto = require("crypto");
const db = require("../database/connection");

const SESSION_DURATION_HOURS = Number(process.env.SESSION_DURATION_HOURS) || 24;
const SESSION_DURATION_MS = SESSION_DURATION_HOURS * 60 * 60 * 1000;

/**
 * Starts a new session for a user.
 *
 * The id comes from crypto.randomUUID(), which produces a value with so many
 * possibilities that guessing a valid one is not realistically possible.
 * Using something predictable here -- a counter, a timestamp, Math.random()
 * -- would let an attacker guess their way into another person's account,
 * which is exactly as bad as leaking passwords.
 *
 * @param {number}   userId    who is logging in
 * @param {function} callback  callback(err, { sessionId, expiresAt, maxAgeMs })
 */
function createSession(userId, callback) {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  db.pool.query(
    "INSERT INTO sessions (session_id, user_id, expires_at) VALUES (?, ?, ?)",
    [sessionId, userId, expiresAt],
    function (err) {
      if (err) {
        return callback(err);
      }
      callback(null, {
        sessionId: sessionId,
        expiresAt: expiresAt,
        maxAgeMs: SESSION_DURATION_MS,
      });
    }
  );
}

/**
 * Finds the user that a session id belongs to.
 *
 * The expiry check is part of the SQL, not something we test afterwards in
 * JavaScript. An expired session simply does not come back as a row -- so
 * there is no way to forget the check in one place and leave a hole.
 *
 * Note which columns are selected. The password hash and salt are never
 * fetched. Data you do not load cannot be leaked by accident.
 *
 * @param {string}   sessionId  from the cookie
 * @param {function} callback   callback(err, userOrNull)
 */
function findUserBySession(sessionId, callback) {
  if (!sessionId) {
    return callback(null, null);
  }

  db.pool.query(
    "SELECT u.user_id, u.name, u.email, u.created_at " +
      "FROM sessions s " +
      "JOIN users u ON u.user_id = s.user_id " +
      "WHERE s.session_id = ? AND s.expires_at > NOW()",
    [sessionId],
    function (err, rows) {
      if (err) {
        return callback(err);
      }
      callback(null, rows.length === 0 ? null : rows[0]);
    }
  );
}

/**
 * Ends one session (logout).
 *
 * @param {string}   sessionId  the session to end
 * @param {function} callback   callback(err)
 */
function destroySession(sessionId, callback) {
  if (!sessionId) {
    return callback(null);
  }

  db.pool.query(
    "DELETE FROM sessions WHERE session_id = ?",
    [sessionId],
    function (err) {
      callback(err || null);
    }
  );
}

/**
 * Deletes every session that has already expired.
 *
 * Expired sessions are harmless -- findUserBySession ignores them -- but they
 * accumulate forever if nothing clears them out. We run this once at startup
 * rather than on a timer: it is housekeeping, not something that needs to
 * happen at any particular moment.
 *
 * @param {function} callback  callback(err, deletedCount)
 */
function cleanupExpiredSessions(callback) {
  db.pool.query(
    "DELETE FROM sessions WHERE expires_at <= NOW()",
    function (err, result) {
      if (err) {
        return callback(err);
      }
      callback(null, result.affectedRows);
    }
  );
}

module.exports = {
  createSession: createSession,
  findUserBySession: findUserBySession,
  destroySession: destroySession,
  cleanupExpiredSessions: cleanupExpiredSessions,
};

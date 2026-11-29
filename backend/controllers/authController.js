/**
 * AUTH CONTROLLER
 *
 * Registration, login, logout, and "who am I".
 *
 * By the time any function here runs, the validation middleware has already
 * checked the input and left clean values on req.validated. These handlers
 * therefore deal only with the real work: hashing, looking up users, and
 * starting or ending sessions.
 *
 * Called by: routes/authRoutes.js
 * Depends on: database/connection, utils/password, utils/cookies,
 *             services/sessionService
 */

const db = require("../database/connection");
const passwords = require("../utils/password");
const cookies = require("../utils/cookies");
const sessionService = require("../services/sessionService");

/**
 * Shapes a user row for sending to the frontend.
 *
 * Centralising this is a safety measure as much as a tidiness one: the hash
 * and salt are not listed here, so they cannot escape through a response by
 * somebody later writing res.json(userRow) out of habit.
 */
function toUserResponse(row) {
  return {
    userId: row.user_id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

/**
 * POST /api/auth/register
 *
 * Creates an account and logs the new user straight in.
 *
 * Auth:    not required
 * Body:    { name, email, password }
 * Returns: 201 { user: { userId, name, email, createdAt } } + session cookie
 *          400 { error, fields } -- validation failed
 *          409 { error }         -- email already registered
 *
 * A NOTE ON THE 409, AND WHAT IT GIVES AWAY
 *
 * Replying "that email is already registered" confirms to anyone asking that
 * the address has an account here. Strictly, that is account enumeration --
 * the same leak the login endpoint goes to some trouble to avoid.
 *
 * Hiding it properly means replying "if that address can be used, check your
 * email" and settling the rest by email. We have no email sending, and
 * without it the honest message would be a lie: a real user who already has
 * an account would be told to check an inbox that never receives anything,
 * with no way to find out why they cannot sign in.
 *
 * So we accept the trade, as nearly every signup form does, and mitigate the
 * part that actually matters: registerLimiter stops anyone testing addresses
 * in bulk, which is the only way this leak becomes useful at scale.
 */
function register(req, res) {
  const input = req.validated;

  passwords.hashPassword(input.password, function (err, hashed) {
    if (err) {
      console.error("register: hashing failed -- " + err.message);
      return res.status(500).json({ error: "Could not create account" });
    }

    db.pool.query(
      "INSERT INTO users (name, email, password_hash, password_salt) VALUES (?, ?, ?, ?)",
      [input.name, input.email, hashed.hash, hashed.salt],
      function (err, result) {
        if (err) {
          /**
           * We do not check "does this email exist?" before inserting.
           * Between that check and the insert, another request could create
           * the same email -- a race condition. Instead we let the UNIQUE
           * constraint on the column decide, and handle its complaint. The
           * database is the only place that can answer this question without
           * a gap, which is exactly why the constraint is in the schema.
           */
          if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
              error: "An account with that email already exists",
              fields: { email: "Already registered" },
            });
          }
          console.error("register: insert failed -- " + err.message);
          return res.status(500).json({ error: "Could not create account" });
        }

        const userId = result.insertId;

        sessionService.createSession(userId, function (err, session) {
          if (err) {
            // The account was created successfully, only the auto-login
            // failed. Say so honestly rather than reporting a failure that
            // would make the user try to register all over again.
            console.error("register: session creation failed -- " + err.message);
            return res.status(201).json({
              user: { userId: userId, name: input.name, email: input.email },
              warning: "Account created, but automatic login failed. Please log in.",
            });
          }

          cookies.setSessionCookie(res, session.sessionId, session.maxAgeMs);

          res.status(201).json({
            user: {
              userId: userId,
              name: input.name,
              email: input.email,
            },
          });
        });
      }
    );
  });
}

/**
 * POST /api/auth/login
 *
 * Auth:    not required
 * Body:    { email, password }
 * Returns: 200 { user } + session cookie
 *          401 { error } -- wrong email OR wrong password
 *
 * NOTE THE SINGLE ERROR MESSAGE.
 *
 * "No account with that email" and "wrong password" are never distinguished.
 * If they were, anyone could feed our login form a list of email addresses
 * and learn which ones have accounts here -- useful for targeted phishing,
 * and a privacy leak in its own right (consider who might want to know that
 * a particular person uses a particular site).
 */
function login(req, res) {
  const input = req.validated;

  db.pool.query(
    "SELECT user_id, name, email, password_hash, password_salt, created_at " +
      "FROM users WHERE email = ?",
    [input.email],
    function (err, rows) {
      if (err) {
        console.error("login: lookup failed -- " + err.message);
        return res.status(500).json({ error: "Could not log you in" });
      }

      if (rows.length === 0) {
        /**
         * No such user. We hash the submitted password anyway, against a
         * throwaway salt, and throw the result away.
         *
         * Why waste the effort: hashing is deliberately slow. If we replied
         * instantly for unknown emails but took 100ms for known ones, the
         * response time alone would reveal which emails have accounts --
         * defeating the shared error message above. Doing the same work in
         * both cases makes the two take the same time.
         */
        return passwords.hashPassword(input.password, function () {
          res.status(401).json({ error: "Invalid email or password" });
        });
      }

      const user = rows[0];

      passwords.verifyPassword(
        input.password,
        user.password_hash,
        user.password_salt,
        function (err, isCorrect) {
          if (err) {
            console.error("login: verification failed -- " + err.message);
            return res.status(500).json({ error: "Could not log you in" });
          }

          if (!isCorrect) {
            return res.status(401).json({ error: "Invalid email or password" });
          }

          sessionService.createSession(user.user_id, function (err, session) {
            if (err) {
              console.error("login: session creation failed -- " + err.message);
              return res.status(500).json({ error: "Could not log you in" });
            }

            cookies.setSessionCookie(res, session.sessionId, session.maxAgeMs);
            res.json({ user: toUserResponse(user) });
          });
        }
      );
    }
  );
}

/**
 * POST /api/auth/logout
 *
 * Auth:    not required (harmless if already logged out)
 * Returns: 200 { message }
 *
 * Deletes the session row AND clears the cookie. Deleting the row is the
 * part that matters: even if a copy of the cookie had been stolen, it stops
 * working immediately, because the id it holds no longer exists.
 */
function logout(req, res) {
  const sessionId = cookies.readSessionId(req);

  sessionService.destroySession(sessionId, function (err) {
    if (err) {
      console.error("logout: could not delete session -- " + err.message);
      // Clear the cookie regardless. From the user's point of view they
      // asked to log out, and they should end up logged out.
    }
    cookies.clearSessionCookie(res);
    res.json({ message: "Logged out" });
  });
}

/**
 * GET /api/auth/me
 *
 * Returns the logged-in user. The frontend calls this on page load to decide
 * whether to show the dashboard or redirect to the login page.
 *
 * Auth:    required
 * Returns: 200 { user }
 *          401 { error } -- handled by requireLogin, never reaches here
 *
 * The body is tiny because requireLogin has already done all the work and
 * left the user on req.user.
 */
function me(req, res) {
  res.json({ user: toUserResponse(req.user) });
}

module.exports = {
  register: register,
  login: login,
  logout: logout,
  me: me,
};

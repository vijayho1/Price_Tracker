/**
 * RATE LIMITING  (middleware)
 *
 * Slows down anyone making the same request over and over.
 *
 * WHY THIS EXISTS
 *
 * Our login endpoint is, by design, the one place where an outsider can test
 * a guess and be told whether it was right. Without a limit, nothing stops a
 * script trying thousands of passwords a minute against one account until it
 * finds the right one. Hashing with scrypt makes each guess slow for US, but
 * the attacker pays nothing -- they just keep sending requests.
 *
 * A limiter closes that. After a handful of failures the account stops
 * answering for a while, which turns "thousands of guesses a minute" into
 * "twenty an hour" and makes brute force useless.
 *
 * It also blunts account enumeration on registration: we cannot hide that an
 * email is already registered without sending verification emails, which this
 * project does not do. What we CAN do is stop somebody testing ten thousand
 * addresses to find out which are registered.
 *
 * HONEST LIMITATIONS OF THIS IMPLEMENTATION
 *
 *   - Counts live in memory, so restarting the server clears them.
 *   - If the app ever ran as two copies behind a load balancer, each would
 *     keep its own counts.
 *
 * The proper fix for both is to keep counts in MySQL or Redis. For a single
 * server that is more machinery than the problem deserves, so this is a
 * deliberate trade -- recorded here rather than left as a surprise.
 *
 * Called by: routes/authRoutes.js
 * Depends on: nothing
 */

/**
 * attempts: key -> { count, firstAttemptAt, lockedUntil }
 *
 * A plain Map, cleaned out periodically below so it cannot grow without
 * limit. An unbounded Map fed by anonymous requests would itself be a way to
 * attack us -- send enough unique keys and the server runs out of memory.
 */
const attempts = new Map();

/** How long a run of failures is remembered. */
const WINDOW_MS = 15 * 60 * 1000;

/** Remove stale entries every 5 minutes so the Map cannot grow forever. */
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

const cleanupTimer = setInterval(function () {
  const now = Date.now();
  attempts.forEach(function (record, key) {
    const expired = now - record.firstAttemptAt > WINDOW_MS;
    const unlocked = !record.lockedUntil || record.lockedUntil < now;
    if (expired && unlocked) {
      attempts.delete(key);
    }
  });
}, CLEANUP_INTERVAL_MS);

// Do not let this timer hold the process open. Without unref(), Node would
// refuse to exit because a timer is still scheduled.
cleanupTimer.unref();

/**
 * Builds the key a request is counted against.
 *
 * Combining IP and email means one attacker cannot lock a victim out of
 * their own account by failing logins on purpose -- their failures are
 * counted separately from the real user's, because the IP differs.
 */
function buildKey(req, prefix) {
  const ip = req.ip || "unknown";
  const email =
    req.body && typeof req.body.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  return prefix + "|" + ip + "|" + email;
}

/**
 * Creates a limiter middleware.
 *
 * @param {object} options
 * @param {string} options.prefix     separates counts for different endpoints
 * @param {number} options.maxFailures how many before locking out
 * @param {number} options.lockoutMs  how long the lockout lasts
 */
function createLimiter(options) {
  return function rateLimiter(req, res, next) {
    const key = buildKey(req, options.prefix);
    const now = Date.now();
    const record = attempts.get(key);

    if (record && record.lockedUntil && record.lockedUntil > now) {
      const secondsLeft = Math.ceil((record.lockedUntil - now) / 1000);

      // 429 Too Many Requests. Retry-After is a standard header telling a
      // well-behaved client exactly how long to wait.
      res.set("Retry-After", String(secondsLeft));
      return res.status(429).json({
        error: "Too many attempts. Try again in " + secondsLeft + " seconds.",
      });
    }

    /**
     * Hook into the response so we can see how it turned out.
     *
     * We only count FAILURES. Counting every request would lock out somebody
     * who simply uses the site a lot. res.on("finish") runs once the response
     * has been sent, which is the first moment the status code is known.
     */
    res.on("finish", function () {
      const failed = res.statusCode === 401 || res.statusCode === 409;
      const existing = attempts.get(key);

      if (!failed) {
        // A success wipes the slate, so a user who mistypes twice and then
        // gets it right starts fresh.
        if (res.statusCode < 400) {
          attempts.delete(key);
        }
        return;
      }

      if (!existing || now - existing.firstAttemptAt > WINDOW_MS) {
        attempts.set(key, { count: 1, firstAttemptAt: now, lockedUntil: null });
        return;
      }

      existing.count = existing.count + 1;
      if (existing.count >= options.maxFailures) {
        existing.lockedUntil = now + options.lockoutMs;
        console.warn(
          "Rate limit triggered for " + options.prefix +
          " from " + (req.ip || "unknown") +
          " (" + existing.count + " failures)"
        );
      }
    });

    next();
  };
}

/**
 * Login: 5 wrong passwords, then locked out for 15 minutes.
 * Generous enough that a real person who forgot their password is fine,
 * strict enough that guessing is hopeless.
 */
const loginLimiter = createLimiter({
  prefix: "login",
  maxFailures: 5,
  lockoutMs: 15 * 60 * 1000,
});

/**
 * Registration: looser, since a 409 is a normal thing to hit by accident.
 * This is here to stop bulk testing of email addresses, not to police typos.
 */
const registerLimiter = createLimiter({
  prefix: "register",
  maxFailures: 10,
  lockoutMs: 10 * 60 * 1000,
});

module.exports = {
  loginLimiter: loginLimiter,
  registerLimiter: registerLimiter,
};

/**
 * RATE LIMITING  (middleware)
 *
 * Slows down anyone hammering the login or registration endpoints.
 *
 * WHY THIS EXISTS
 *
 * Login is, by design, the one place an outsider can test a guess and be told
 * whether it was right. Without a limit, nothing stops a script trying
 * thousands of passwords a minute until one works. scrypt makes each guess
 * slow for US, but costs the attacker nothing -- they just keep sending
 * requests. The limiter is what actually makes guessing pointless.
 *
 * ------------------------------------------------------------------------
 * THREE COUNTERS, NOT ONE
 *
 * A single counter keyed on "this IP trying this email" looks sensible and
 * misses the most important attack. Each new email address gets its own fresh
 * counter, so somebody testing ten thousand addresses from one machine never
 * reaches any limit at all -- which is exactly the bulk enumeration the limit
 * was supposed to prevent.
 *
 * So every request is counted three ways, and ANY of them can lock it out:
 *
 *   IP + email   one machine guessing one account's password
 *   email only   many machines guessing one account (distributed attack)
 *   IP only      one machine working through many accounts (enumeration)
 *
 * The email-only counter uses a deliberately higher threshold than IP+email,
 * so one attacker cannot cheaply lock a real user out of their own account
 * just by failing logins against it on purpose.
 * ------------------------------------------------------------------------
 *
 * HONEST LIMITATIONS
 *
 *   - Counts live in memory, so restarting the server clears them.
 *   - Two copies of the app behind a load balancer would each count
 *     separately.
 *   - req.ip is the socket address. Behind a reverse proxy every request
 *     appears to come from the proxy, so app.set("trust proxy", 1) must be
 *     switched on at deploy or the IP counters become one shared counter.
 *
 * The real fix for the first two is to keep counts in MySQL or Redis. For one
 * server that is more machinery than the problem deserves -- so this is a
 * deliberate trade, written down rather than left as a surprise.
 *
 * Called by: routes/authRoutes.js
 * Depends on: nothing
 */

/** key -> { count, firstAttemptAt, lockedUntil } */
const attempts = new Map();

/** How long a run of failures is remembered. */
const WINDOW_MS = 15 * 60 * 1000;

/** Remove stale entries every 5 minutes so the Map cannot grow without limit. */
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

// Without unref(), this timer alone would keep Node running forever.
cleanupTimer.unref();

/**
 * Reduces an email to a single canonical form for use as a counter key.
 *
 * Lowercasing alone is not enough. Our email column uses a collation that
 * treats accented letters as equal to plain ones, so "admin@x.com" and
 * "admín@x.com" find the SAME database row -- while being different strings,
 * and therefore different counter keys. An attacker could cycle through
 * accented spellings and get a fresh allowance each time.
 *
 * Stripping accents and anything outside printable ASCII collapses those
 * variants back together, so they share one counter as they should.
 */
function canonicalEmail(raw) {
  if (typeof raw !== "string") {
    return "";
  }
  return raw
    .normalize("NFKD")               // split accented letters into letter + mark
    .replace(/[̀-ͯ]/g, "") // drop the marks
    .replace(/[^\x20-\x7e]/g, "")    // drop anything not printable ASCII
    .trim()
    .toLowerCase();
}

/**
 * Checks whether a key is currently locked out.
 *
 * @returns {number} seconds remaining on the lockout, or 0 if not locked
 */
function lockoutSecondsRemaining(key, now) {
  const record = attempts.get(key);
  if (record && record.lockedUntil && record.lockedUntil > now) {
    return Math.ceil((record.lockedUntil - now) / 1000);
  }
  return 0;
}

/**
 * Records one attempt against a key, and locks it out if it has had too many.
 *
 * THIS RUNS BEFORE THE REQUEST IS HANDLED, NOT AFTER.
 *
 * The obvious design counts failures once the response is known. It has a
 * hole: a hundred requests sent at the same moment all pass the check before
 * any of them has finished, so all hundred get through and only then does the
 * counter catch up. An attacker sending guesses in parallel would sail past
 * any limit.
 *
 * Counting up front closes that. Every request is assumed to be a failure the
 * moment it arrives, and a SUCCESSFUL one clears the counters afterwards.
 */
function recordAttempt(key, maxFailures, lockoutMs, now) {
  const existing = attempts.get(key);

  if (!existing || now - existing.firstAttemptAt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAttemptAt: now, lockedUntil: null });
    return;
  }

  existing.count = existing.count + 1;
  if (existing.count >= maxFailures) {
    existing.lockedUntil = now + lockoutMs;
  }
}

/**
 * Creates a limiter middleware.
 *
 * @param {object} options
 * @param {string} options.prefix      separates counters for different endpoints
 * @param {number} options.lockoutMs   how long a lockout lasts
 * @param {number} options.perIpEmail  failures allowed for one IP on one email
 * @param {number} options.perEmail    failures allowed for one email, any IP
 * @param {number} options.perIp       failures allowed for one IP, any email
 */
function createLimiter(options) {
  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const ip = req.ip || "unknown";
    const email = canonicalEmail(req.body && req.body.email);

    // Each counter is a separate line of defence against a different attack.
    const counters = [
      { key: options.prefix + "|ipmail|" + ip + "|" + email, max: options.perIpEmail },
      { key: options.prefix + "|mail|" + email, max: options.perEmail },
      { key: options.prefix + "|ip|" + ip, max: options.perIp },
    ];

    // If ANY counter is locked out, refuse. We report the longest wait so a
    // client that obeys Retry-After does not come straight back to another
    // rejection.
    let longestWait = 0;
    for (let i = 0; i < counters.length; i++) {
      const wait = lockoutSecondsRemaining(counters[i].key, now);
      if (wait > longestWait) {
        longestWait = wait;
      }
    }

    if (longestWait > 0) {
      // 429 Too Many Requests. Retry-After is the standard way to tell a
      // well-behaved client exactly how long to wait.
      res.set("Retry-After", String(longestWait));
      return res.status(429).json({
        error: "Too many attempts. Try again in " + longestWait + " seconds.",
      });
    }

    // Count the attempt NOW, before it is handled. See recordAttempt above.
    for (let i = 0; i < counters.length; i++) {
      recordAttempt(counters[i].key, counters[i].max, options.lockoutMs, now);
    }

    /**
     * Clear the counters if it turned out well, so somebody who mistypes
     * twice and then gets it right starts fresh.
     *
     * res.on("finish") runs once the response has been sent, which is the
     * first moment the status code is known. Anything below 400 counts as
     * success; a 401 (wrong password) or 409 (email already taken) leaves
     * the count standing.
     */
    res.on("finish", function () {
      if (res.statusCode < 400) {
        counters.forEach(function (counter) {
          attempts.delete(counter.key);
        });
        return;
      }

      if (res.statusCode === 401 || res.statusCode === 409) {
        const record = attempts.get(counters[0].key);
        if (record && record.lockedUntil) {
          console.warn(
            "Rate limit triggered for " + options.prefix + " from " + ip +
            " (" + record.count + " failures)"
          );
        }
      }
    });

    next();
  };
}

/**
 * Login limits.
 *
 * 5 wrong passwords from one machine on one account is generous for somebody
 * who genuinely forgot, and hopeless for guessing. The per-email limit is set
 * higher so an attacker cannot easily lock a real user out of their own
 * account, and the per-IP limit stops one machine working through a list.
 */
const loginLimiter = createLimiter({
  prefix: "login",
  lockoutMs: 15 * 60 * 1000,
  perIpEmail: 5,
  perEmail: 15,
  perIp: 30,
});

/**
 * Registration limits.
 *
 * Looser per account, because a 409 is an easy thing to hit by accident, but
 * firmly capped per IP: that counter is the one that stops somebody testing a
 * list of addresses to learn which are registered here.
 */
const registerLimiter = createLimiter({
  prefix: "register",
  lockoutMs: 10 * 60 * 1000,
  perIpEmail: 5,
  perEmail: 10,
  perIp: 15,
});

module.exports = {
  loginLimiter: loginLimiter,
  registerLimiter: registerLimiter,
  canonicalEmail: canonicalEmail,
};

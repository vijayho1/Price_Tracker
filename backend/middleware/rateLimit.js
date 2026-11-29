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
 * THREE COUNTERS, AND THEY ARE NOT ALL THE SAME KIND
 *
 * A single counter keyed on "this IP trying this email" looks sensible and
 * misses the most important attack: each new address gets a fresh counter, so
 * someone testing ten thousand addresses from one machine never reaches any
 * limit at all.
 *
 * So every request is counted three ways:
 *
 *   IP + email   one machine guessing one account      -> HARD BLOCK
 *   IP only      one machine working through accounts  -> HARD BLOCK
 *   email only   many machines guessing one account    -> SLOW DOWN, no block
 *
 * THE EMAIL COUNTER DELIBERATELY DOES NOT BLOCK.
 *
 * Blocking on it would hand anyone a way to lock a real user out of their own
 * account: fail a handful of logins against their address every few minutes
 * and they can never get in. The lockout meant to protect them becomes a way
 * to attack them -- a denial of service wearing a security hat.
 *
 * Instead the email counter adds a delay that grows with each failure. A real
 * user signing in from their own machine has a clean IP+email counter and
 * sees at most a short pause. Someone running a distributed attack pays that
 * growing delay on every single guess, which is what makes spreading an
 * attack across many machines stop being cheap.
 * ------------------------------------------------------------------------
 *
 * HONEST LIMITATIONS
 *
 *   - Counts live in memory, so restarting the server clears them.
 *   - Two copies of the app behind a load balancer would each count
 *     separately.
 *   - req.ip is the socket address. Behind a reverse proxy every request
 *     looks like it came from the proxy, so app.set("trust proxy", 1) must be
 *     switched on at deploy or all the IP counters collapse into one.
 *   - On a shared connection (college wifi, where many machines share one
 *     public address) the per-IP counter is shared too. That is why only
 *     genuine FAILURES accumulate against it -- see the success handler.
 *
 * The real fix for the first two is keeping counts in MySQL or Redis. For one
 * server that is more machinery than the problem deserves, so this is a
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

/** Each failure on an email adds this much delay to the next attempt. */
const DELAY_PER_FAILURE_MS = 400;

/** However many failures pile up, never stall a request longer than this. */
const MAX_DELAY_MS = 5000;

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
 * "admín@x.com" find the SAME database row while being different strings --
 * and therefore different counter keys. An attacker could cycle through
 * accented spellings and get a fresh allowance each time.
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

/** Seconds remaining on a lockout, or 0 if the key is not locked. */
function lockoutSecondsRemaining(key, now) {
  const record = attempts.get(key);
  if (record && record.lockedUntil && record.lockedUntil > now) {
    return Math.ceil((record.lockedUntil - now) / 1000);
  }
  return 0;
}

/** How many failures are currently recorded against a key. */
function failureCount(key) {
  const record = attempts.get(key);
  return record ? record.count : 0;
}

/**
 * Records one attempt against a key, locking it out past maxFailures.
 *
 * THIS RUNS BEFORE THE REQUEST IS HANDLED, NOT AFTER.
 *
 * The obvious design counts failures once the response is known. It has a
 * hole: a hundred requests sent at the same moment all pass the check before
 * any has finished, so all hundred get through and only then does the counter
 * catch up. An attacker sending guesses in parallel sails past any limit.
 *
 * Counting up front closes that. Every request is assumed to be a failure the
 * moment it arrives, and a successful one is undone afterwards.
 *
 * @param {number|null} maxFailures  null means count but never lock
 */
function recordAttempt(key, maxFailures, lockoutMs, now) {
  const existing = attempts.get(key);

  if (!existing || now - existing.firstAttemptAt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAttemptAt: now, lockedUntil: null });
    return;
  }

  existing.count = existing.count + 1;
  if (maxFailures !== null && existing.count >= maxFailures) {
    existing.lockedUntil = now + lockoutMs;
  }
}

/**
 * Takes one back off a counter, undoing the pessimistic increment above.
 *
 * Used on the per-IP counter after a SUCCESSFUL login, so that counter ends
 * up holding genuine failures only.
 *
 * Deleting it outright would be wrong in two different directions:
 *
 *   It would hand out a bypass. Somebody with one valid account of their own
 *   could fail twenty-nine times working through other people's addresses,
 *   log into their own account once to wipe the counter, and start again --
 *   forever. The per-IP counter would never fire.
 *
 *   And leaving the increment in place would be wrong too. On a shared
 *   connection like college wifi, everyone looks like one address, so
 *   successful logins alone would eventually trip the limit for everybody.
 *
 * Decrementing is the only option that is right in both situations.
 */
function undoAttempt(key) {
  const record = attempts.get(key);
  if (!record) {
    return;
  }
  record.count = record.count - 1;
  if (record.count <= 0) {
    attempts.delete(key);
  }
}

/**
 * Creates a limiter middleware.
 *
 * @param {object} options
 * @param {string} options.prefix      separates counters for different endpoints
 * @param {number} options.lockoutMs   how long a hard lockout lasts
 * @param {number} options.perIpEmail  failures allowed for one IP on one email
 * @param {number} options.perIp       failures allowed for one IP, any email
 */
function createLimiter(options) {
  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const ip = req.ip || "unknown";
    const email = canonicalEmail(req.body && req.body.email);

    const ipEmailKey = options.prefix + "|ipmail|" + ip + "|" + email;
    const ipKey = options.prefix + "|ip|" + ip;
    const emailKey = options.prefix + "|mail|" + email;

    // Only these two can refuse a request outright. The email counter never
    // does -- see the note at the top about lockout becoming an attack.
    const blocking = [
      { key: ipEmailKey, max: options.perIpEmail },
      { key: ipKey, max: options.perIp },
    ];

    let longestWait = 0;
    for (let i = 0; i < blocking.length; i++) {
      const wait = lockoutSecondsRemaining(blocking[i].key, now);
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

    // Work out the delay BEFORE counting this attempt, so the first failure
    // on a fresh address is not already slowed down.
    const delayMs = Math.min(failureCount(emailKey) * DELAY_PER_FAILURE_MS, MAX_DELAY_MS);

    // Count the attempt now, before it is handled. See recordAttempt.
    recordAttempt(ipEmailKey, options.perIpEmail, options.lockoutMs, now);
    recordAttempt(ipKey, options.perIp, options.lockoutMs, now);
    recordAttempt(emailKey, null, options.lockoutMs, now); // null = never locks

    /**
     * Undo the counting if the attempt turned out to be legitimate.
     *
     * res.on("finish") runs once the response has been sent, which is the
     * first moment the status code is known. Anything below 400 is a success;
     * 401 (wrong password) and 409 (email already registered) leave the
     * counts standing.
     *
     * The two account-specific counters are cleared completely -- somebody
     * who mistypes twice then gets it right should start fresh, and a real
     * user logging in should clear any delay an attacker built up against
     * their address. The per-IP counter is only decremented, for the reasons
     * in undoAttempt.
     */
    res.on("finish", function () {
      if (res.statusCode < 400) {
        attempts.delete(ipEmailKey);
        attempts.delete(emailKey);
        undoAttempt(ipKey);
        return;
      }

      if (res.statusCode === 401 || res.statusCode === 409) {
        const record = attempts.get(ipEmailKey);
        if (record && record.lockedUntil) {
          console.warn(
            "Rate limit triggered for " + options.prefix + " from " + ip +
            " (" + record.count + " failures)"
          );
        }
      }
    });

    if (delayMs > 0) {
      return setTimeout(next, delayMs);
    }
    next();
  };
}

/**
 * Login limits.
 *
 * 5 wrong passwords from one machine on one account is generous for someone
 * who genuinely forgot, and hopeless for guessing. 50 failures from one
 * address across all accounts is far more than normal use produces -- and
 * because successful logins are decremented back off, a busy shared
 * connection does not creep towards it.
 */
const loginLimiter = createLimiter({
  prefix: "login",
  lockoutMs: 15 * 60 * 1000,
  perIpEmail: 5,
  perIp: 50,
});

/**
 * Registration limits.
 *
 * The per-IP counter is the one that matters here: it is what stops somebody
 * working through a list of addresses to learn which are already registered.
 */
const registerLimiter = createLimiter({
  prefix: "register",
  lockoutMs: 10 * 60 * 1000,
  perIpEmail: 5,
  perIp: 15,
});

module.exports = {
  loginLimiter: loginLimiter,
  registerLimiter: registerLimiter,
  canonicalEmail: canonicalEmail,
};

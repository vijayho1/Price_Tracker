/**
 * AUTH INPUT VALIDATION  (middleware)
 *
 * Checks that registration and login data is sensible BEFORE any controller
 * touches it.
 *
 * WHY SERVER-SIDE VALIDATION EXISTS WHEN THE FORM ALREADY VALIDATES
 *
 * The frontend will check these fields too, and that is good -- it gives
 * instant feedback without a round trip. But frontend validation is a
 * convenience, not a defence. Anyone can send a request to our API directly
 * with Thunder Client, curl or a two-line script, and never load our page at
 * all. The only check that actually protects the database is this one.
 *
 * The rule: the frontend validates for the user's benefit, the backend
 * validates for the system's.
 *
 * Every error is collected rather than returning at the first problem, so a
 * user filling in a form badly is told everything that is wrong at once
 * instead of fixing one thing per attempt.
 *
 * Called by: routes/authRoutes.js
 * Depends on: nothing
 */

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
const MAX_EMAIL_LENGTH = 255;
const MIN_NAME_LENGTH = 2;
const MAX_NAME_LENGTH = 100;

/**
 * A deliberately simple email check: something, an @, something, a dot,
 * something, and no spaces anywhere.
 *
 * Fully validating an email address by pattern is famously close to
 * impossible, and strict patterns reject real addresses. The only true test
 * is sending a mail and seeing if it arrives. So this catches typos and
 * obvious nonsense, and does not pretend to do more.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Only plain printable ASCII is accepted in an email address.
 *
 * This is a security rule, not a formatting preference.
 *
 * MySQL compares our email column with a collation that treats a number of
 * different characters as equal. So two spellings that look distinct to
 * JavaScript can resolve to the SAME user row in the database. Anywhere our
 * code and the database disagree about whether two values are "the same",
 * something can be slipped through the gap -- in our case, the rate limiter
 * counts the spellings separately while the query resolves them together,
 * giving an attacker a fresh allowance per spelling.
 *
 * Rather than try to reimplement MySQL's collation rules in JavaScript (a
 * losing game), we refuse the input that creates the disagreement. The same
 * rule is applied in rateLimit.js, so the limiter and the query can never
 * disagree about which account is being addressed.
 *
 * We REJECT rather than silently strip the offending characters, because
 * silently changing what somebody typed is how you end up with two parts of a
 * system quietly disagreeing again.
 */
const ASCII_ONLY = /^[\x20-\x7e]*$/;

/**
 * Validates the body of POST /api/auth/register.
 *
 * Returns 400 with a field-keyed object so the frontend can place each
 * message under the right input box:
 *     { error: "Validation failed", fields: { email: "...", password: "..." } }
 */
function validateRegistration(req, res, next) {
  const body = req.body || {};
  const fields = {};

  // --- name ---
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length === 0) {
    fields.name = "Name is required";
  } else if (name.length < MIN_NAME_LENGTH) {
    fields.name = "Name must be at least " + MIN_NAME_LENGTH + " characters";
  } else if (name.length > MAX_NAME_LENGTH) {
    fields.name = "Name must be " + MAX_NAME_LENGTH + " characters or fewer";
  }

  // --- email ---
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length === 0) {
    fields.email = "Email is required";
  } else if (email.length > MAX_EMAIL_LENGTH) {
    fields.email = "Email is too long";
  } else if (!ASCII_ONLY.test(email)) {
    fields.email = "Email may only contain standard English characters";
  } else if (!EMAIL_PATTERN.test(email)) {
    fields.email = "Enter a valid email address";
  }

  // --- password ---
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length === 0) {
    fields.password = "Password is required";
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    fields.password = "Password must be at least " + MIN_PASSWORD_LENGTH + " characters";
  } else if (password.length > MAX_PASSWORD_LENGTH) {
    // An upper limit is not fussiness. Hashing is deliberately slow, so
    // somebody posting a ten-megabyte "password" would tie up the server
    // doing real work. Capping the length removes that as an attack.
    fields.password = "Password must be " + MAX_PASSWORD_LENGTH + " characters or fewer";
  }

  if (Object.keys(fields).length > 0) {
    return res.status(400).json({ error: "Validation failed", fields: fields });
  }

  // Hand the cleaned values on, so the controller works with trimmed,
  // lowercased data and never has to remember to tidy it up itself.
  req.validated = { name: name, email: email, password: password };
  next();
}

/**
 * Validates the body of POST /api/auth/login.
 *
 * Deliberately looser than registration: we only check that something was
 * sent. Applying the password rules here would tell an attacker which
 * passwords are even possible, and would lock out any user whose password
 * predates a rule change.
 */
function validateLogin(req, res, next) {
  const body = req.body || {};
  const fields = {};

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (email.length === 0) {
    fields.email = "Email is required";
  } else if (!ASCII_ONLY.test(email)) {
    // Enforced on login too, not just registration. If it were only checked
    // at signup, a non-ASCII spelling could still be used at login to reach
    // an existing account's row while being counted under a different
    // rate-limit key -- which is the exact gap this rule closes.
    fields.email = "Email may only contain standard English characters";
  }
  if (password.length === 0) {
    fields.password = "Password is required";
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    fields.password = "Password is too long";
  }

  if (Object.keys(fields).length > 0) {
    return res.status(400).json({ error: "Validation failed", fields: fields });
  }

  req.validated = { email: email, password: password };
  next();
}

module.exports = {
  validateRegistration: validateRegistration,
  validateLogin: validateLogin,
};

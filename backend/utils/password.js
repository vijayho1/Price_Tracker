/**
 * PASSWORD HASHING
 *
 * Turns a password into something safe to store, and later checks a typed
 * password against what was stored.
 *
 * Uses Node's built-in "crypto" module -- nothing to install.
 *
 * THE RULE: we never store the password itself. Not encrypted, not encoded.
 * We store a HASH, which is a one-way transformation: easy to go from
 * password to hash, effectively impossible to go back. To check a login we
 * hash what was typed and compare the two hashes. At no point does the
 * database contain anything that could be turned back into a password.
 *
 * Called by: controllers/authController.js
 * Depends on: crypto (built into Node)
 */

const crypto = require("crypto");

/**
 * Length of the random salt, in bytes.
 *
 * WHAT A SALT IS AND WHY IT MATTERS
 *
 * Hashing alone is not enough. The same password always produces the same
 * hash, so if two users both pick "password123", their stored hashes are
 * identical -- and an attacker who cracks one has cracked both. Worse,
 * attackers keep precomputed tables of hashes for millions of common
 * passwords ("rainbow tables") and can simply look yours up.
 *
 * A salt is a random value generated fresh for each user and mixed into the
 * password before hashing. Now the same password produces a different hash
 * for every user, precomputed tables are useless (they would need rebuilding
 * for every possible salt), and cracking one account tells you nothing about
 * any other.
 *
 * The salt is NOT a secret -- we store it in plain text right next to the
 * hash. It does not need to be secret; it needs to be unique.
 */
const SALT_BYTES = 16;

/** Length of the resulting hash, in bytes. 64 bytes = 512 bits. */
const HASH_BYTES = 64;

/**
 * Hashes a password for storage.
 *
 * We use scrypt, which is deliberately SLOW and memory-hungry. That sounds
 * like a flaw and is actually the whole point: a fast hash lets an attacker
 * who steals the database try billions of guesses per second. scrypt makes
 * each guess cost real time and real memory, so large-scale guessing becomes
 * impractical. The ~100ms it costs us once per login is unnoticeable to a
 * person and devastating to a brute-force attack.
 *
 * @param {string}   plainPassword  the password as typed
 * @param {function} callback       callback(err, { hash, salt }) -- both hex
 */
function hashPassword(plainPassword, callback) {
  // A fresh random salt for this user, from a cryptographically secure
  // source. Math.random() must NEVER be used here -- it is predictable, and
  // a predictable salt is barely better than no salt.
  const salt = crypto.randomBytes(SALT_BYTES).toString("hex");

  crypto.scrypt(plainPassword, salt, HASH_BYTES, function (err, derivedKey) {
    if (err) {
      return callback(err);
    }
    callback(null, {
      hash: derivedKey.toString("hex"),
      salt: salt,
    });
  });
}

/**
 * Checks a typed password against a stored hash and salt.
 *
 * @param {string}   plainPassword  the password as typed at login
 * @param {string}   storedHash     password_hash from the users table
 * @param {string}   storedSalt     password_salt from the users table
 * @param {function} callback       callback(err, isCorrect)
 */
function verifyPassword(plainPassword, storedHash, storedSalt, callback) {
  // Hash the typed password with the SAME salt that was used originally.
  // If the password is the same, the result will be identical.
  crypto.scrypt(plainPassword, storedSalt, HASH_BYTES, function (err, derivedKey) {
    if (err) {
      return callback(err);
    }

    const storedBuffer = Buffer.from(storedHash, "hex");

    // timingSafeEqual needs both sides to be the same length, and throws if
    // they are not. A stored hash of the wrong length means corrupt data, so
    // treat it as a failed login rather than letting it crash the server.
    if (storedBuffer.length !== derivedKey.length) {
      return callback(null, false);
    }

    /**
     * WHY NOT JUST USE === ?
     *
     * Normal string comparison stops at the first character that differs.
     * That means comparing a wrong guess takes slightly less time than a
     * nearly-right one, and an attacker who can measure those tiny
     * differences can work out the correct value one character at a time.
     * This is called a timing attack.
     *
     * timingSafeEqual always compares every byte, so the time it takes
     * reveals nothing about how close the guess was.
     */
    const isCorrect = crypto.timingSafeEqual(storedBuffer, derivedKey);
    callback(null, isCorrect);
  });
}

module.exports = {
  hashPassword: hashPassword,
  verifyPassword: verifyPassword,
};

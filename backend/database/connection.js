/**
 * DATABASE CONNECTION
 *
 * Creates the one connection pool that the whole backend shares, and exports
 * it so any other file can run queries.
 *
 * Every file that talks to MySQL requires this one. Nothing else in the
 * project calls mysql2.createPool, so if the database settings ever change,
 * this is the only file that changes.
 *
 * Called by: every controller, service and worker that runs a query.
 * Depends on: mysql2, and the DB_* values in .env
 */

const mysql = require("mysql2");

/**
 * WHY mysql2 AND NOT mysql
 *
 * Our course notes use the "mysql" package. That package cannot connect to
 * this machine. MySQL 8.4 only accepts the newer "caching_sha2_password"
 * login method, and the old mysql package does not speak it -- it fails with
 * ER_NOT_SUPPORTED_AUTH_MODE before it can even log in.
 *
 * mysql2 is the maintained replacement and uses the SAME commands:
 * createConnection / createPool, .query(sql, callback). Code written from the
 * course notes works here with no change other than this require line.
 */

/**
 * WHY A POOL AND NOT createConnection
 *
 * createConnection opens exactly one line to MySQL. Two problems for us:
 *
 *   1. Our price worker runs a query every second, forever, at the same time
 *      as users are loading pages. With one connection those queries queue up
 *      behind each other.
 *   2. If that single connection drops (MySQL restarts, WAMP is stopped), it
 *      stays dead. Every later query fails until the whole app is restarted.
 *
 * A pool keeps a small set of connections, hands out a free one per query, and
 * quietly replaces any that die. Using it is actually SIMPLER than a single
 * connection, because there is no .connect() step to remember -- the pool
 * connects on demand.
 */
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  // Queue requests instead of erroring when all connections are busy.
  waitForConnections: true,
  // 10 is plenty: one web request and one worker query rarely overlap much.
  connectionLimit: 10,
  // 0 = an unlimited queue. We would rather a query waits than fails.
  queueLimit: 0,

  // Return DECIMAL columns as JavaScript strings rather than numbers.
  //
  // This looks odd but it protects the whole app. A JavaScript number cannot
  // hold every decimal exactly -- 0.1 + 0.2 gives 0.30000000000000004. We
  // chose DECIMAL in the schema specifically to keep prices exact, so letting
  // the driver convert them to imprecise numbers on the way out would throw
  // that away. We convert to a number deliberately, at the moment we compare.
  decimalNumbers: false,
});

/**
 * Checks that the database is reachable and responding.
 *
 * Used by the /health endpoint and on startup, so that a wrong password or a
 * stopped WAMP shows up immediately with a clear message -- instead of
 * appearing much later as a confusing failure inside some unrelated feature.
 *
 * @param {function} callback  called as callback(err) -- err is null if fine
 */
function testConnection(callback) {
  // "SELECT 1" is the standard do-nothing query. If it comes back, the
  // connection, the login and the database selection are all working.
  pool.query("SELECT 1", function (err) {
    if (err) {
      return callback(err);
    }
    callback(null);
  });
}

module.exports = {
  pool: pool,
  testConnection: testConnection,
};

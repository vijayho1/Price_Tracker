// ===========================================================================
// DATABASE CONNECTION
//
// Every file that needs MySQL does:   const db = require("./db");
// and then, inside an async function:
//
//     const [rows] = await db.query(sql, values);
//
// db.query gives back a list of two things: [rows, columnInfo]. We only
// need the rows, so "const [rows] = ..." takes just the first one.
//
// Supports local WAMP MySQL (no SSL) and cloud MySQL like Aiven
// (set DB_SSL=true, and optionally DB_SSL_CA to the provider's CA cert).
// ===========================================================================

const mysql = require("mysql2/promise");

function buildSslConfig() {
  if (process.env.DB_SSL_CA && process.env.DB_SSL_CA.trim()) {
    return {
      ca: process.env.DB_SSL_CA.replace(/\\n/g, "\n"),
      rejectUnauthorized: true,
    };
  }
  if (String(process.env.DB_SSL || "").toLowerCase() === "true") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

const config = {
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
};

const ssl = buildSslConfig();
if (ssl) {
  config.ssl = ssl;
}

const db = mysql.createPool(config);

module.exports = db;
module.exports.buildSslConfig = buildSslConfig;

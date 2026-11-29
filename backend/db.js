// ===========================================================================
// DATABASE CONNECTION
//
// Every file that needs MySQL does:   const db = require("./db");
// and then:                           db.query(sql, values, callback)
//
// We use a "pool" instead of a single connection. A pool keeps a few
// connections open and reconnects by itself if MySQL restarts.
//
// We use the "mysql2" package instead of "mysql", because the old "mysql"
// package cannot log in to MySQL 8. The commands are the same.
// ===========================================================================

const mysql = require("mysql2");

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

module.exports = db;

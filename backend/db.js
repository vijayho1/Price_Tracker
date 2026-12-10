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
// We use a "pool" instead of a single connection. A pool keeps a few
// connections open and reconnects by itself if MySQL restarts.
//
// We use "mysql2/promise" so that queries return Promises, which lets us use
// async/await instead of callbacks.
// ===========================================================================

const mysql = require("mysql2/promise");

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

module.exports = db;

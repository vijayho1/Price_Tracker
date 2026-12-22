// ===========================================================================
// DATABASE SETUP
//
// Creates the database, the tables and the 10 coins by running schema.sql.
// Run it with:   npm run db:setup
// ===========================================================================

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

async function setup() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  let connection;

  try {
    // No "database" option here, because the database may not exist yet --
    // schema.sql creates it.
    // multipleStatements lets us run the whole file in one go.
    connection = await mysql.createConnection({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      multipleStatements: true,
    });

    await connection.query(sql);
    console.log("Database ready! 7 tables created and 10 coins added.");
  } catch (err) {
    console.log("Setup failed: " + err.message);
    console.log("Is MySQL (WAMP) running?");
  } finally {
    // "finally" runs whether it worked or not -- always close the connection.
    if (connection) {
      await connection.end();
    }
  }
}

setup();

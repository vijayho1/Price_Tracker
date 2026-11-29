/**
 * DATABASE SETUP SCRIPT
 *
 * Builds the database from scratch: runs schema.sql (creates all the tables)
 * and then seed.sql (inserts the 10 supported coins).
 *
 * Run it with:   npm run db:setup
 *
 * WARNING: schema.sql starts by DROPPING every table, so this wipes all data.
 * That is intentional and useful while developing -- whenever the schema needs
 * changing, edit schema.sql and re-run this instead of hand-editing tables in
 * phpMyAdmin. It also means any teammate can recreate an identical database
 * with one command.
 *
 * This is a standalone script, not part of the running server. It connects,
 * does its work, and exits.
 *
 * Depends on: mysql2, the .sql files next to it, and DB_* values in .env
 */

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2");

// Read both .sql files off disk as plain text.
// __dirname is the folder THIS file lives in, so the paths work no matter
// which directory the npm command was run from.
const schemaSql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
const seedSql = fs.readFileSync(path.join(__dirname, "seed.sql"), "utf8");

/**
 * Note: no "database" option here.
 *
 * We cannot select price_tracker before connecting, because on a fresh
 * machine it does not exist yet -- schema.sql is the thing that creates it.
 * The .sql files say "USE price_tracker;" themselves once it exists.
 *
 * multipleStatements: true lets one .query() call run a whole file of
 * semicolon-separated statements. It is switched OFF by default because it
 * makes SQL injection far more dangerous, so we enable it ONLY here, in a
 * script that runs our own files and never touches user input.
 */
const connection = mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  multipleStatements: true,
});

console.log("Connecting to MySQL at " + process.env.DB_HOST + ":" + process.env.DB_PORT + " ...");

connection.connect(function (err) {
  if (err) {
    console.error("Could not connect to MySQL: " + err.message);
    console.error("Is WAMP running? Is the icon green?");
    process.exit(1);
  }

  console.log("Connected. Creating tables ...");

  connection.query(schemaSql, function (err) {
    if (err) {
      console.error("schema.sql failed: " + err.message);
      connection.end();
      process.exit(1);
    }

    console.log("Tables created. Inserting the 10 supported coins ...");

    connection.query(seedSql, function (err) {
      if (err) {
        console.error("seed.sql failed: " + err.message);
        connection.end();
        process.exit(1);
      }

      // Read the coins back out, to prove the data really landed rather than
      // just trusting that the insert reported success.
      connection.query(
        "SELECT asset_id, symbol, name FROM price_tracker.assets ORDER BY asset_id",
        function (err, rows) {
          if (err) {
            console.error("Could not read back the assets: " + err.message);
            connection.end();
            process.exit(1);
          }

          console.log("");
          console.log("Database ready. " + rows.length + " coins loaded:");
          rows.forEach(function (row) {
            console.log("   " + String(row.asset_id).padStart(2) + ". " +
                        row.symbol.padEnd(10) + " " + row.name);
          });
          console.log("");

          connection.end();
        }
      );
    });
  });
});

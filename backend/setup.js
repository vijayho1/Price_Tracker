// ===========================================================================
// DATABASE SETUP
//
// Creates the database (if needed), the tables and the 10 coins by running
// schema.sql.
//
// Local (reads .env):     npm run db:setup
// Cloud (uses env vars):  npm run db:setup:prod
// ===========================================================================

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const { buildSslConfig } = require("./db");

async function setup() {
  let sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  const dbName = (process.env.DB_NAME || "").trim();
  const useExistingDb = Boolean(dbName && dbName !== "price_tracker");

  if (useExistingDb) {
    // Cloud providers like Aiven give you a pre-created database (e.g. defaultdb).
    sql = sql
      .replace(/^\s*CREATE DATABASE IF NOT EXISTS\s+`?\w+`?;\s*$/gim, "")
      .replace(/^\s*USE\s+`?\w+`?;\s*$/gim, "");
  }

  const config = {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true,
  };

  if (useExistingDb) {
    config.database = dbName;
  }

  const ssl = buildSslConfig();
  if (ssl) {
    config.ssl = ssl;
  }

  let connection;

  try {
    connection = await mysql.createConnection(config);
    await connection.query(sql);
    console.log(
      "Database ready" +
        (useExistingDb ? " (" + dbName + ")" : "") +
        "! 8 tables created and 10 coins added."
    );
  } catch (err) {
    console.log("Setup failed: " + err.message);
    console.log("Check DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, and DB_SSL.");
    process.exitCode = 1;
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

setup();

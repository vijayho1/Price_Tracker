// ===========================================================================
// SERVER -- the starting point of the backend.
//
// Start it with:   npm run dev
//
// API:
//   GET    /api/assets                        all coins with their latest price
//   GET    /api/assets/:symbol                one coin
//   GET    /api/assets/:symbol/chart?range=1D chart data (1D, 1W, 1M, 1Y)
//
//   GET    /api/alerts                        all alerts
//   POST   /api/alerts                        create an alert
//   DELETE /api/alerts/:id                    delete an alert
//
// Every route is an "async" function, so it can "await" database queries.
// Each one is wrapped in try/catch: if a query fails, we land in "catch",
// print the real error in the terminal, and send a short error to the browser.
// ===========================================================================

const path = require("path");
const express = require("express");
const db = require("./db");
const binance = require("./binance");
const priceChecker = require("./priceChecker");
const telegram = require("./telegram");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Reads JSON sent by the browser and puts it on req.body.
app.use(express.json());

// Serves the HTML, CSS and JS files in the frontend folder.
app.use(express.static(path.join(__dirname, "..", "frontend")));


// ---------------------------------------------------------------------------
// ASSETS (coins)
// ---------------------------------------------------------------------------

app.get("/api/assets", async function (req, res) {
  try {
    const [rows] = await db.query("SELECT * FROM assets ORDER BY asset_id");
    res.json(rows);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/assets/:symbol", async function (req, res) {
  const symbol = req.params.symbol.toUpperCase();

  try {
    const [rows] = await db.query("SELECT * FROM assets WHERE symbol = ?", [symbol]);

    if (rows.length === 0) {
      return res.status(404).json({ error: "Coin not found: " + symbol });
    }
    res.json(rows[0]);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/assets/:symbol/chart", async function (req, res) {
  const symbol = req.params.symbol.toUpperCase();
  const range = (req.query.range || "1D").toUpperCase();

  if (!binance.CHART_RANGES[range]) {
    return res.status(400).json({ error: "range must be 1D, 1W, 1M or 1Y" });
  }

  try {
    const candles = await binance.getChart(symbol, range);
    res.json(candles);
  } catch (err) {
    console.log("Chart error: " + err.message);
    res.status(502).json({ error: "Could not load chart from Binance" });
  }
});


// ---------------------------------------------------------------------------
// ALERTS
// ---------------------------------------------------------------------------

app.get("/api/alerts", async function (req, res) {
  try {
    const [rows] = await db.query(
      "SELECT alerts.*, assets.symbol, assets.name, assets.last_price " +
      "FROM alerts JOIN assets ON assets.asset_id = alerts.asset_id " +
      "ORDER BY alerts.created_at DESC"
    );
    res.json(rows);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

/**
 * Create an alert. The browser sends JSON like:
 *   { "symbol": "BTCUSDT", "direction": "ABOVE", "targetPrice": 60000 }
 */
app.post("/api/alerts", async function (req, res) {
  const symbol = String(req.body.symbol || "").toUpperCase();
  const direction = String(req.body.direction || "").toUpperCase();
  const targetPrice = Number(req.body.targetPrice);

  // Check the input before touching the database.
  if (direction !== "ABOVE" && direction !== "BELOW") {
    return res.status(400).json({ error: "direction must be ABOVE or BELOW" });
  }
  if (!(targetPrice > 0)) {
    return res.status(400).json({ error: "targetPrice must be a number greater than 0" });
  }

  try {
    const [rows] = await db.query("SELECT * FROM assets WHERE symbol = ?", [symbol]);

    if (rows.length === 0) {
      return res.status(404).json({ error: "Coin not found: " + symbol });
    }

    const asset = rows[0];
    const currentPrice = Number(asset.last_price);

    // If the price is already past the target, the alert would fire straight
    // away, which is not useful -- so tell the user instead.
    if (asset.last_price !== null) {
      if (direction === "ABOVE" && currentPrice >= targetPrice) {
        return res.status(400).json({
          error: "The price is already above " + targetPrice + " (it is " + currentPrice + " now)",
        });
      }
      if (direction === "BELOW" && currentPrice <= targetPrice) {
        return res.status(400).json({
          error: "The price is already below " + targetPrice + " (it is " + currentPrice + " now)",
        });
      }
    }

    const [result] = await db.query(
      "INSERT INTO alerts (asset_id, direction, target_price) VALUES (?, ?, ?)",
      [asset.asset_id, direction, targetPrice]
    );

    console.log(
      "New alert #" + result.insertId + ": " + asset.name + " " + direction +
      " $" + priceChecker.formatPrice(targetPrice)
    );
    res.status(201).json({ message: "Alert created", alertId: result.insertId });
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.delete("/api/alerts/:id", async function (req, res) {
  try {
    const [result] = await db.query("DELETE FROM alerts WHERE alert_id = ?", [req.params.id]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Alert not found" });
    }
    console.log("Alert #" + req.params.id + " deleted");
    res.json({ message: "Alert deleted" });
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});


// ---------------------------------------------------------------------------
// TELEGRAM TEST
// ---------------------------------------------------------------------------

app.post("/api/telegram/test", async function (req, res) {
  if (!telegram.isConfigured()) {
    return res.status(400).json({
      error: "Telegram is not configured. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env.",
    });
  }

  try {
    await telegram.sendTestMessage();
    res.json({ message: "Test message sent to Telegram!" });
  } catch (err) {
    console.log("Telegram test failed: " + err.message);
    res.status(502).json({ error: err.message });
  }
});


// ---------------------------------------------------------------------------
// START
// ---------------------------------------------------------------------------

async function startServer() {
  try {
    // Make sure MySQL is reachable before starting.
    await db.query("SELECT 1");
  } catch (err) {
    console.log("Cannot connect to MySQL: " + err.message);
    console.log("Is WAMP running? Did you run 'npm run db:setup'?");
    process.exit(1);
  }

  app.listen(PORT, function () {
    console.log("Server running at http://localhost:" + PORT);
    priceChecker.start();
  });
}

startServer();

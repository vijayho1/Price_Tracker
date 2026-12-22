// ===========================================================================
// SERVER -- the starting point of the backend.
//
// Start it with:   npm run dev
//
// API:
//   POST   /api/register                      create user account
//   POST   /api/login                         sign in (sets session cookie)
//   POST   /api/logout                        sign out
//   GET    /api/me                            current logged-in user (if any)
//
//   GET    /api/assets                        all coins with their latest price
//   GET    /api/assets/:symbol                one coin
//   GET    /api/assets/:symbol/chart?range=1D chart data (1D, 1W, 1M, 1Y)
//
//   GET    /api/watchlist                     current user's watchlist
//   POST   /api/watchlist                     add coin to watchlist
//   DELETE /api/watchlist/:symbol             remove coin from watchlist
//
//   GET    /api/alerts                        current user's alerts
//   POST   /api/alerts                        create an alert
//   PATCH  /api/alerts/:id                    toggle alert ACTIVE / INACTIVE
//   DELETE /api/alerts/:id                    delete an alert
//
//   GET    /api/history                       current user's triggered history
//
//   GET    /api/telegram/status               user's Telegram link status
//   POST   /api/telegram/connect              generate personal deep link
//   POST   /api/telegram/check                poll Telegram for /start link now
//   DELETE /api/telegram/disconnect           unlink user's Telegram chat
//   POST   /api/telegram/test                 send a test Telegram message
// ===========================================================================

const crypto = require("crypto");
const path = require("path");
const express = require("express");
const db = require("./db");
const binance = require("./binance");
const priceChecker = require("./priceChecker");
const telegram = require("./telegram");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  secure: IS_PROD,
};

// Trust Render's reverse proxy so secure cookies work over HTTPS.
app.set("trust proxy", 1);

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "frontend")));

// Lightweight health check for Render.
app.get("/health", function (req, res) {
  res.json({ status: "ok" });
});


// ---------------------------------------------------------------------------
// HELPERS & AUTH
// ---------------------------------------------------------------------------

function hashPassword(password, salt) {
  return new Promise(function (resolve, reject) {
    crypto.scrypt(password, salt, 64, function (err, key) {
      if (err) reject(err);
      else resolve(key.toString("hex"));
    });
  });
}

function verifyPassword(password, salt, storedHash) {
  return hashPassword(password, salt).then(function (computed) {
    const a = Buffer.from(computed, "hex");
    const b = Buffer.from(storedHash, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  });
}

function getSessionId(req) {
  const match = /(?:^|;\s*)session_id=([^;]+)/.exec(req.headers.cookie || "");
  return match ? match[1] : "";
}

function isDuplicate(err) {
  return err && err.code === "ER_DUP_ENTRY";
}

async function findAsset(symbol) {
  const [rows] = await db.query(
    "SELECT * FROM assets WHERE symbol = ?",
    [String(symbol || "").toUpperCase()]
  );
  return rows[0];
}

async function getSessionUser(req) {
  const sessionId = getSessionId(req);
  if (!sessionId) return null;

  const [rows] = await db.query(
    "SELECT u.user_id, u.name, u.email FROM sessions s " +
    "JOIN users u ON u.user_id = s.user_id " +
    "WHERE s.session_id = ? AND s.expires_at > NOW()",
    [sessionId]
  );
  return rows[0] || null;
}

async function requireLogin(req, res, next) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return res.status(401).json({ error: "Please log in" });
    }
    req.user = user;
    next();
  } catch (err) {
    console.log("Auth error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
}


// ---------------------------------------------------------------------------
// REGISTER, LOGIN, LOGOUT, ME
// ---------------------------------------------------------------------------

app.post("/api/register", async function (req, res) {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!name || !email || !password) {
    return res.status(400).json({ error: "name, email and password are required" });
  }

  try {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await hashPassword(password, salt);

    const [result] = await db.query(
      "INSERT INTO users (name, email, password_hash, password_salt) VALUES (?, ?, ?, ?)",
      [name, email, hash, salt]
    );
    res.status(201).json({ message: "Registered", userId: result.insertId });
  } catch (err) {
    if (isDuplicate(err)) {
      return res.status(409).json({ error: "Email already registered" });
    }
    console.log("Register error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/login", async function (req, res) {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  try {
    const [rows] = await db.query("SELECT * FROM users WHERE email = ?", [email]);
    const user = rows[0];

    if (!user || !(await verifyPassword(password, user.password_salt, user.password_hash))) {
      return res.status(401).json({ error: "Wrong email or password" });
    }

    const sessionId = crypto.randomUUID();
    await db.query(
      "INSERT INTO sessions (session_id, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL 24 HOUR)",
      [sessionId, user.user_id]
    );
    res.cookie("session_id", sessionId, COOKIE_OPTIONS);
    res.json({ message: "Logged in", name: user.name });
  } catch (err) {
    console.log("Login error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/logout", requireLogin, async function (req, res) {
  try {
    await db.query("DELETE FROM sessions WHERE session_id = ?", [getSessionId(req)]);
    res.clearCookie("session_id", COOKIE_OPTIONS);
    res.json({ message: "Logged out" });
  } catch (err) {
    console.log("Logout error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/me", async function (req, res) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return res.json({ loggedIn: false, user: null });
    }
    res.json({ loggedIn: true, user: user });
  } catch (err) {
    console.log("Session check error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});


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
    const asset = await findAsset(symbol);
    if (!asset) {
      return res.status(404).json({ error: "Coin not found: " + symbol });
    }
    res.json(asset);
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
// WATCHLIST
// ---------------------------------------------------------------------------

app.get("/api/watchlist", requireLogin, async function (req, res) {
  try {
    const [rows] = await db.query(
      "SELECT a.symbol, a.name, a.last_price, w.added_at FROM watchlist w " +
      "JOIN assets a ON a.asset_id = w.asset_id " +
      "WHERE w.user_id = ? ORDER BY w.added_at DESC",
      [req.user.user_id]
    );
    res.json(rows);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/watchlist", requireLogin, async function (req, res) {
  try {
    const asset = await findAsset(req.body && req.body.symbol);
    if (!asset) {
      return res.status(404).json({ error: "Coin not found" });
    }
    await db.query(
      "INSERT INTO watchlist (user_id, asset_id) VALUES (?, ?)",
      [req.user.user_id, asset.asset_id]
    );
    res.status(201).json({ message: "Added to watchlist" });
  } catch (err) {
    if (isDuplicate(err)) {
      return res.status(409).json({ error: "Already in your watchlist" });
    }
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.delete("/api/watchlist/:symbol", requireLogin, async function (req, res) {
  try {
    const asset = await findAsset(req.params.symbol);
    const [result] = await db.query(
      "DELETE FROM watchlist WHERE user_id = ? AND asset_id = ?",
      [req.user.user_id, asset ? asset.asset_id : 0]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Not in your watchlist" });
    }
    res.json({ message: "Removed from watchlist" });
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});


// ---------------------------------------------------------------------------
// ALERTS
// ---------------------------------------------------------------------------

app.get("/api/alerts", requireLogin, async function (req, res) {
  try {
    const [rows] = await db.query(
      "SELECT al.*, a.symbol, a.name, a.last_price " +
      "FROM alerts al JOIN assets a ON a.asset_id = al.asset_id " +
      "WHERE al.user_id = ? ORDER BY al.created_at DESC, al.alert_id DESC",
      [req.user.user_id]
    );
    res.json(rows);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/alerts", requireLogin, async function (req, res) {
  const body = req.body || {};
  const symbol = String(body.symbol || "").toUpperCase();

  // Accept either conditionType (CROSSES_ABOVE / CROSSES_BELOW / PERCENT_CHANGE)
  // or legacy direction (ABOVE / BELOW).
  let conditionType = String(body.conditionType || "").toUpperCase();
  if (!conditionType && body.direction) {
    const dir = String(body.direction).toUpperCase();
    if (dir === "ABOVE") conditionType = "CROSSES_ABOVE";
    else if (dir === "BELOW") conditionType = "CROSSES_BELOW";
  }

  if (!["CROSSES_ABOVE", "CROSSES_BELOW", "PERCENT_CHANGE"].includes(conditionType)) {
    return res.status(400).json({
      error: "conditionType must be CROSSES_ABOVE, CROSSES_BELOW or PERCENT_CHANGE",
    });
  }

  try {
    const asset = await findAsset(symbol);
    if (!asset) {
      return res.status(404).json({ error: "Coin not found: " + symbol });
    }

    const currentPrice = asset.last_price === null ? null : Number(asset.last_price);
    let targetPrice = Number(body.targetPrice);
    let percentChange = null;
    let baselinePrice = null;

    if (conditionType === "PERCENT_CHANGE") {
      percentChange = Number(body.percentChange);
      if (!Number.isFinite(percentChange) || percentChange === 0 || currentPrice === null) {
        return res.status(400).json({
          error: "Need a non-zero percentChange and a known current price",
        });
      }
      baselinePrice = currentPrice;
      targetPrice = currentPrice * (1 + percentChange / 100);
    }

    if (!(targetPrice > 0)) {
      return res.status(400).json({ error: "Target price must be greater than 0" });
    }

    if (currentPrice !== null && conditionType !== "PERCENT_CHANGE") {
      if (conditionType === "CROSSES_ABOVE" && currentPrice >= targetPrice) {
        return res.status(400).json({
          error: "The price is already above " + targetPrice + " (it is " + currentPrice + " now)",
        });
      }
      if (conditionType === "CROSSES_BELOW" && currentPrice <= targetPrice) {
        return res.status(400).json({
          error: "The price is already below " + targetPrice + " (it is " + currentPrice + " now)",
        });
      }
    }

    const [result] = await db.query(
      "INSERT INTO alerts (user_id, asset_id, condition_type, target_price, percent_change, baseline_price) " +
      "VALUES (?, ?, ?, ?, ?, ?)",
      [req.user.user_id, asset.asset_id, conditionType, targetPrice, percentChange, baselinePrice]
    );

    console.log(
      "New alert #" + result.insertId + " (" + req.user.name + "): " +
      asset.name + " " + conditionType + " $" + priceChecker.formatPrice(targetPrice)
    );
    res.status(201).json({
      message: "Alert created",
      alertId: result.insertId,
      targetPrice: targetPrice,
    });
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.patch("/api/alerts/:id", requireLogin, async function (req, res) {
  const status = String((req.body && req.body.status) || "").toUpperCase();
  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return res.status(400).json({ error: "status must be ACTIVE or INACTIVE" });
  }

  try {
    const [result] = await db.query(
      "UPDATE alerts SET status = ? WHERE alert_id = ? AND user_id = ? AND status <> 'TRIGGERED'",
      [status, req.params.id, req.user.user_id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Active/inactive alert not found" });
    }
    res.json({ message: "Alert updated" });
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.delete("/api/alerts/:id", requireLogin, async function (req, res) {
  try {
    const [result] = await db.query(
      "DELETE FROM alerts WHERE alert_id = ? AND user_id = ?",
      [req.params.id, req.user.user_id]
    );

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
// ALERT HISTORY
// ---------------------------------------------------------------------------

app.get("/api/history", requireLogin, async function (req, res) {
  try {
    const [rows] = await db.query(
      "SELECT h.*, a.symbol, a.name FROM alert_history h " +
      "JOIN alerts al ON al.alert_id = h.alert_id " +
      "JOIN assets a ON a.asset_id = al.asset_id " +
      "WHERE al.user_id = ? ORDER BY h.triggered_at DESC, h.history_id DESC",
      [req.user.user_id]
    );
    res.json(rows);
  } catch (err) {
    console.log("Database error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});


// ---------------------------------------------------------------------------
// TELEGRAM LINKING & TEST
// ---------------------------------------------------------------------------

async function getTelegramStatusForUser(userId) {
  const botEnabled = telegram.hasBotToken();
  const [rows] = await db.query(
    "SELECT chat_id, telegram_user, link_token, connected_at " +
    "FROM telegram_connections WHERE user_id = ?",
    [userId]
  );
  const row = rows[0];

  if (!row) {
    return {
      botEnabled: botEnabled,
      connected: false,
      pending: false,
      telegramUser: null,
      connectedAt: null,
      deepLink: null,
    };
  }

  let deepLink = null;
  if (botEnabled && row.link_token && !row.connected_at) {
    try {
      const botUsername = await telegram.getBotUsername();
      deepLink = "https://t.me/" + botUsername + "?start=" + row.link_token;
    } catch (err) {
      console.log("Could not fetch bot username: " + err.message);
    }
  }

  return {
    botEnabled: botEnabled,
    connected: Boolean(row.chat_id && row.connected_at),
    pending: Boolean(row.link_token && !row.connected_at),
    telegramUser: row.telegram_user || null,
    connectedAt: row.connected_at || null,
    deepLink: deepLink,
  };
}

app.get("/api/telegram/status", requireLogin, async function (req, res) {
  try {
    const status = await getTelegramStatusForUser(req.user.user_id);
    res.json(status);
  } catch (err) {
    console.log("Telegram status error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/telegram/connect", requireLogin, async function (req, res) {
  if (!telegram.hasBotToken()) {
    return res.status(400).json({
      error: "Telegram bot is not configured on this server. Add TELEGRAM_BOT_TOKEN in .env.",
    });
  }

  try {
    const linkToken = crypto.randomUUID().replace(/-/g, "");
    const botUsername = await telegram.getBotUsername();

    await db.query(
      "INSERT INTO telegram_connections (user_id, chat_id, telegram_user, link_token, connected_at) " +
      "VALUES (?, NULL, NULL, ?, NULL) " +
      "ON DUPLICATE KEY UPDATE chat_id = NULL, telegram_user = NULL, link_token = VALUES(link_token), connected_at = NULL",
      [req.user.user_id, linkToken]
    );

    res.json({
      botEnabled: true,
      connected: false,
      pending: true,
      botUsername: botUsername,
      deepLink: "https://t.me/" + botUsername + "?start=" + linkToken,
    });
  } catch (err) {
    console.log("Telegram connect error: " + err.message);
    res.status(502).json({ error: err.message });
  }
});

app.post("/api/telegram/check", requireLogin, async function (req, res) {
  try {
    await telegram.syncPendingLinks(db);
    const status = await getTelegramStatusForUser(req.user.user_id);
    res.json(status);
  } catch (err) {
    console.log("Telegram check error: " + err.message);
    res.status(500).json({ error: "Could not check Telegram connection" });
  }
});

app.delete("/api/telegram/disconnect", requireLogin, async function (req, res) {
  try {
    await db.query("DELETE FROM telegram_connections WHERE user_id = ?", [req.user.user_id]);
    res.json({ message: "Telegram disconnected" });
  } catch (err) {
    console.log("Telegram disconnect error: " + err.message);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/telegram/test", async function (req, res) {
  if (!telegram.hasBotToken()) {
    return res.status(400).json({
      error: "Telegram is not configured. Set TELEGRAM_BOT_TOKEN in .env.",
    });
  }

  try {
    let targetChatId = null;
    const user = await getSessionUser(req);
    if (user) {
      const [rows] = await db.query(
        "SELECT chat_id FROM telegram_connections WHERE user_id = ? AND connected_at IS NOT NULL",
        [user.user_id]
      );
      if (rows[0] && rows[0].chat_id) {
        targetChatId = rows[0].chat_id;
      }
    }

    await telegram.sendTestMessage(targetChatId);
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

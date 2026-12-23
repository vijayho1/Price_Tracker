// ===========================================================================
// SERVER (TypeScript)
//
// Single-file backend for Price Tracker, built in the same style as the
// original Simple_Price_Tracker/server.ts using async/await and try/catch.
//
// Runs directly in Node.js 22.18+ / 24+ (no build step needed):
//   npm start       (local, reads .env)
//   npm run start:prod (cloud / Render, uses env vars)
// ===========================================================================

const crypto = require("node:crypto");
const path = require("node:path");
const express = require("express");
const db = require("./db"); // Shared MySQL pool (supports local WAMP + Aiven SSL)


// ---------------------------------------------------------------------------
// Config & constants
// ---------------------------------------------------------------------------

const PORT: number = Number(process.env.PORT) || 3000;
const CHECK_EVERY_SECONDS: number = Number(process.env.CHECK_EVERY_SECONDS) || 5;
const KEEP_TICKS_MINUTES: number = 2; // Rolling price history window
const BINANCE_URL: string = "https://data-api.binance.vision"; // Public mirror
const IS_PROD: boolean = process.env.NODE_ENV === "production";

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: IS_PROD, // HTTPS-only cookies on Render; plain HTTP works locally
};

// The 10 supported coins
const COINS: Record<string, string> = {
  BTCUSDT: "Bitcoin",
  ETHUSDT: "Ethereum",
  SOLUSDT: "Solana",
  ZECUSDT: "Zcash",
  WLFIUSDT: "World Liberty Financial",
  XRPUSDT: "XRP",
  BNBUSDT: "BNB",
  NEARUSDT: "NEAR Protocol",
  HYPEUSDT: "Hyperliquid",
  TRXUSDT: "TRON",
};

// Chart timeframes for /api/assets/:symbol/chart (Binance Spot intervals)
const CHART_RANGES: Record<string, { interval: string; limit: number }> = {
  "1m": { interval: "1m", limit: 120 },
  "5m": { interval: "5m", limit: 120 },
  "15m": { interval: "15m", limit: 120 },
  "1H": { interval: "1h", limit: 120 },
  "4H": { interval: "4h", limit: 120 },
  "1D": { interval: "15m", limit: 96 },
  "1W": { interval: "1h", limit: 168 },
  "1M": { interval: "4h", limit: 180 },
  "1Y": { interval: "1d", limit: 365 },
};


// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

type Prices = Record<string, number>;
type ConditionType = "CROSSES_ABOVE" | "CROSSES_BELOW" | "PERCENT_CHANGE";
type AlertStatus = "ACTIVE" | "TRIGGERED" | "INACTIVE";
type NotificationStatus = "PENDING" | "SENT" | "FAILED" | "ABANDONED";

type BinanceTicker = { symbol: string; price: string };
type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };

type UserRow = {
  user_id: number;
  name: string;
  email: string;
  password_hash?: string;
  password_salt?: string;
};

type AssetRow = {
  asset_id: number;
  symbol: string;
  name: string;
  market: string;
  currency: string;
  last_price: string | null;
  last_price_at: string | null;
};

type AlertRow = {
  alert_id: number;
  user_id: number;
  asset_id: number;
  condition_type: ConditionType;
  target_price: string;
  percent_change: string | null;
  baseline_price: string | null;
  status: AlertStatus;
  symbol: string;
  name: string;
  telegram_chat_id: string | null;
};

type PendingTelegramRow = {
  connection_id: number;
  user_id: number;
  link_token: string;
  name: string;
};

type AddAlertResult =
  | { ok: true; alertId: number; targetPrice: number }
  | { ok: false; status: number; error: string };


// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------

let prices: Prices = {};
let busy: boolean = false;             // Prevents overlapping price checks
let cachedBotUsername: string | null = null;
let lastUpdateId: number = 0;          // Tracks latest Telegram update seen
let isPollingLinks: boolean = false;   // Prevents overlapping Telegram polls


// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function formatPrice(price: number | string): string {
  return Number(price).toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isDuplicate(err: unknown): boolean {
  return Boolean(err && (err as { code?: string }).code === "ER_DUP_ENTRY");
}

function describeCondition(alert: AlertRow): string {
  if (alert.condition_type === "PERCENT_CHANGE") {
    return `${Number(alert.percent_change)}% (target $${formatPrice(alert.target_price)})`;
  }
  const word = alert.condition_type === "CROSSES_BELOW" ? "BELOW" : "ABOVE";
  return `price ${word} $${formatPrice(alert.target_price)}`;
}

// One-line helper to send a 500 JSON error without repeating console.log
function sendDbError(res: any, label: string, err: unknown): void {
  console.log(`${label}: ${errorMessage(err)}`);
  res.status(500).json({ error: "Database error" });
}

// Hash passwords using Node's built-in scrypt (no external package needed)
function hashPassword(password: string, salt: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err: Error | null, key: Buffer) => {
      if (err) reject(err);
      else resolve(key.toString("hex"));
    });
  });
}

async function verifyPassword(password: string, salt: string, storedHash: string): Promise<boolean> {
  const computed = await hashPassword(password, salt);
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getSessionId(req: any): string {
  const match = /(?:^|;\s*)session_id=([^;]+)/.exec(req.headers.cookie || "");
  return match ? match[1] : "";
}

async function findAsset(symbol: unknown): Promise<AssetRow | undefined> {
  const [rows] = await db.query(
    "SELECT * FROM assets WHERE symbol = ?",
    [String(symbol || "").toUpperCase()]
  );
  return (rows as AssetRow[])[0];
}

// Returns the logged-in user for the current cookie, or null if not signed in
async function getSessionUser(req: any): Promise<UserRow | null> {
  const sessionId = getSessionId(req);
  if (!sessionId) return null;

  const [rows] = await db.query(
    "SELECT u.user_id, u.name, u.email FROM sessions s " +
    "JOIN users u ON u.user_id = s.user_id " +
    "WHERE s.session_id = ? AND s.expires_at > NOW()",
    [sessionId]
  );
  return (rows as UserRow[])[0] || null;
}

// Express middleware for routes that require login
async function requireLogin(req: any, res: any, next: any): Promise<void> {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      res.status(401).json({ error: "Please log in" });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    sendDbError(res, "Auth error", err);
  }
}


// ---------------------------------------------------------------------------
// Binance API (prices & candlestick charts)
// ---------------------------------------------------------------------------

async function fetchPrices(): Promise<Prices> {
  const response = await fetch(`${BINANCE_URL}/api/v3/ticker/price`);
  if (!response.ok) throw new Error(`Binance returned HTTP ${response.status}`);

  const rows = (await response.json()) as BinanceTicker[];
  const result: Prices = {};
  for (const row of rows) {
    if (COINS[row.symbol]) {
      result[row.symbol] = Number(row.price);
    }
  }
  return result;
}

async function fetchChart(symbol: string, range: string): Promise<Candle[]> {
  const settings = CHART_RANGES[range];
  const url = `${BINANCE_URL}/api/v3/klines?symbol=${symbol}&interval=${settings.interval}&limit=${settings.limit}`;

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Binance returned HTTP ${response.status}`);

  const rows = (await response.json()) as Array<Array<string | number>>;
  return rows.map((row) => ({
    time: Math.floor(Number(row[0]) / 1000),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

async function fetch24hStats(symbol: string): Promise<Record<string, number>> {
  const response = await fetch(`${BINANCE_URL}/api/v3/ticker/24hr?symbol=${symbol}`);
  if (!response.ok) throw new Error(`Binance returned HTTP ${response.status}`);

  const d = (await response.json()) as Record<string, string>;
  return {
    lastPrice: Number(d.lastPrice),
    priceChange: Number(d.priceChange),
    priceChangePercent: Number(d.priceChangePercent),
    highPrice: Number(d.highPrice),
    lowPrice: Number(d.lowPrice),
    volume: Number(d.volume),
    quoteVolume: Number(d.quoteVolume),
  };
}


// ---------------------------------------------------------------------------
// Telegram Bot API (per-user deep-link setup + optional fallback chat)
// ---------------------------------------------------------------------------

function getTelegramToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || "").trim();
}

function getDefaultChatId(): string {
  return (process.env.TELEGRAM_CHAT_ID || "").trim();
}

function hasBotToken(): boolean {
  return Boolean(getTelegramToken());
}

function hasDefaultChat(): boolean {
  return Boolean(getTelegramToken() && getDefaultChatId());
}

// Calls the Telegram Bot API with 1 automatic retry for transient network resets
async function telegramApi(
  method: string,
  payload?: Record<string, unknown> | null,
  queryParams?: Record<string, string> | null
): Promise<any> {
  const token = getTelegramToken();
  if (!token) throw new Error("Set TELEGRAM_BOT_TOKEN in .env first.");

  let url = `https://api.telegram.org/bot${token}/${method}`;
  if (queryParams) {
    const qs = new URLSearchParams(queryParams).toString();
    if (qs) url += `?${qs}`;
  }

  const options: RequestInit = payload
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
    : { method: "GET" };

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, options);
      const data = (await response.json()) as { ok: boolean; description?: string; result?: any };
      if (!response.ok || !data.ok) {
        throw new Error(`Telegram API error: ${data.description || "HTTP " + response.status}`);
      }
      return data.result;
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && errorMessage(err) === "fetch failed") continue;
      throw err;
    }
  }
  throw lastErr;
}

// Fetches the bot username once via getMe (or reads TELEGRAM_BOT_USERNAME)
async function getBotUsername(): Promise<string> {
  const envName = (process.env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
  if (envName) return envName;
  if (cachedBotUsername) return cachedBotUsername;

  const me = await telegramApi("getMe");
  cachedBotUsername = String(me.username);
  return cachedBotUsername;
}

async function sendTelegramMessage(chatId: string, text: string): Promise<any> {
  return telegramApi("sendMessage", { chat_id: String(chatId).trim(), text });
}

async function sendTelegramAlert(alert: AlertRow, price: number, chatId: string): Promise<boolean> {
  const text = [
    `🔔 PRICE ALERT #${alert.alert_id} TRIGGERED`,
    "",
    `Coin: ${alert.name} (${alert.symbol})`,
    `Condition: ${describeCondition(alert)}`,
    `Price now: $${formatPrice(price)}`,
    `Time: ${new Date().toLocaleString()}`,
  ].join("\n");

  try {
    await sendTelegramMessage(chatId, text);
    console.log(`  -> Telegram notification sent for alert #${alert.alert_id}`);
    return true;
  } catch (err) {
    console.log(`  -> Telegram send failed: ${errorMessage(err)}`);
    return false;
  }
}

// Checks for users who tapped Start on their personal t.me/<bot>?start=<token> link
async function syncPendingTelegramLinks(): Promise<number> {
  if (!hasBotToken() || isPollingLinks) return 0;
  isPollingLinks = true;
  let linkedCount = 0;

  try {
    const [pendingResult] = await db.query(
      "SELECT tc.connection_id, tc.user_id, tc.link_token, u.name " +
      "FROM telegram_connections tc JOIN users u ON u.user_id = tc.user_id " +
      "WHERE tc.link_token IS NOT NULL AND tc.connected_at IS NULL"
    );
    const pendingRows = pendingResult as PendingTelegramRow[];

    // Skip calling Telegram completely when nobody is waiting to link
    if (pendingRows.length === 0) return 0;

    const tokenMap = new Map<string, PendingTelegramRow>();
    for (const row of pendingRows) tokenMap.set(row.link_token, row);

    const query = lastUpdateId ? { offset: String(lastUpdateId + 1) } : null;
    const updates = (await telegramApi("getUpdates", null, query)) as any[];

    for (const update of updates) {
      if (update.update_id > lastUpdateId) lastUpdateId = update.update_id;

      const msg = update.message;
      if (!msg || !msg.text || !msg.chat) continue;

      const match = /^\/start\s+(\S+)/i.exec(String(msg.text).trim());
      if (!match) continue;

      const pending = tokenMap.get(match[1]);
      if (!pending) continue;

      const chatId = String(msg.chat.id);
      const from = msg.from || {};
      const telegramUser = from.username || from.first_name || String(msg.chat.title || "Telegram User");

      await db.query(
        "UPDATE telegram_connections " +
        "SET chat_id = ?, telegram_user = ?, link_token = NULL, connected_at = NOW() " +
        "WHERE connection_id = ?",
        [chatId, telegramUser, pending.connection_id]
      );

      tokenMap.delete(match[1]);
      linkedCount++;
      console.log(`Telegram linked for ${pending.name} -> @${telegramUser} (${chatId})`);

      try {
        await sendTelegramMessage(
          chatId,
          `✅ Connected! Hi ${pending.name}, your Price Tracker alerts will now be sent here.`
        );
      } catch (err) {
        console.log(`Could not send welcome message: ${errorMessage(err)}`);
      }
    }
  } catch (err) {
    console.log(`Telegram link sync failed: ${errorMessage(err)}`);
  } finally {
    isPollingLinks = false;
  }

  return linkedCount;
}


// ---------------------------------------------------------------------------
// Background price checker (savePrices, checkAlerts, addAlert, tick)
// ---------------------------------------------------------------------------

async function savePrices(latestPrices: Prices): Promise<void> {
  const [rows] = await db.query("SELECT asset_id, symbol FROM assets");
  const assets = rows as Array<{ asset_id: number; symbol: string }>;

  for (const asset of assets) {
    const price = latestPrices[asset.symbol];
    if (price === undefined) continue;

    await db.query(
      "UPDATE assets SET last_price = ?, last_price_at = NOW() WHERE asset_id = ?",
      [price, asset.asset_id]
    );
    await db.query(
      "INSERT INTO price_ticks (asset_id, price, fetched_at) VALUES (?, ?, NOW())",
      [asset.asset_id, price]
    );
  }

  // Keep only the last few minutes of ticks so the table stays small
  await db.query(
    "DELETE FROM price_ticks WHERE fetched_at < NOW() - INTERVAL ? MINUTE",
    [KEEP_TICKS_MINUTES]
  );
}

function printAlert(alert: AlertRow, price: number): void {
  const line = "=".repeat(60);
  console.log(`\n${line}`);
  console.log(`  *** PRICE ALERT #${alert.alert_id} TRIGGERED ***\n`);
  console.log(`  Coin:      ${alert.name} (${alert.symbol})`);
  console.log(`  Condition: ${describeCondition(alert)}`);
  console.log(`  Price now: $${formatPrice(price)}`);
  console.log(`  Time:      ${new Date().toLocaleString()}`);
  console.log(`${line}\n`);
}

async function triggerAlert(alert: AlertRow, price: number): Promise<void> {
  await db.query(
    "UPDATE alerts SET status = 'TRIGGERED', triggered_price = ?, triggered_at = NOW() WHERE alert_id = ?",
    [price, alert.alert_id]
  );
  printAlert(alert, price);

  // Send to the alert owner's linked Telegram chat, or fall back to .env chat ID
  let notificationStatus: NotificationStatus = "PENDING";
  let attempts = 0;
  let lastAttemptAt: Date | null = null;
  const targetChatId = alert.telegram_chat_id || (hasDefaultChat() ? getDefaultChatId() : null);

  if (hasBotToken() && targetChatId) {
    attempts = 1;
    const sent = await sendTelegramAlert(alert, price, targetChatId);
    notificationStatus = sent ? "SENT" : "FAILED";
    lastAttemptAt = new Date();
  }

  await db.query(
    "INSERT INTO alert_history (alert_id, triggered_price, notification_status, attempts, last_attempt_at) " +
    "VALUES (?, ?, ?, ?, ?)",
    [alert.alert_id, price, notificationStatus, attempts, lastAttemptAt]
  );
}

async function checkAlerts(): Promise<void> {
  const [rows] = await db.query(
    "SELECT al.alert_id, al.user_id, al.asset_id, al.condition_type, " +
    "       al.target_price, al.percent_change, al.baseline_price, al.status, " +
    "       a.symbol, a.name, tc.chat_id AS telegram_chat_id " +
    "FROM alerts al " +
    "JOIN assets a ON a.asset_id = al.asset_id " +
    "LEFT JOIN telegram_connections tc ON tc.user_id = al.user_id " +
    "WHERE al.status = 'ACTIVE'"
  );

  for (const alert of rows as AlertRow[]) {
    const price = prices[alert.symbol];
    if (price === undefined) continue;

    const target = Number(alert.target_price);
    const goingUp =
      alert.condition_type === "CROSSES_ABOVE" ||
      (alert.condition_type === "PERCENT_CHANGE" && Number(alert.percent_change) > 0);
    const reached = goingUp ? price >= target : price <= target;

    if (reached) {
      await triggerAlert(alert, price);
    }
  }
}

// Validates and saves a new alert (accepts conditionType or legacy direction/UP/DOWN)
async function addAlert(user: UserRow, body: Record<string, unknown>): Promise<AddAlertResult> {
  const symbol = String(body.symbol || "").toUpperCase();
  let conditionType = String(body.conditionType || "").toUpperCase();

  if (!conditionType && body.direction) {
    const dir = String(body.direction).toUpperCase();
    if (dir === "ABOVE" || dir === "UP") conditionType = "CROSSES_ABOVE";
    else if (dir === "BELOW" || dir === "DOWN") conditionType = "CROSSES_BELOW";
  }

  if (!["CROSSES_ABOVE", "CROSSES_BELOW", "PERCENT_CHANGE"].includes(conditionType)) {
    return { ok: false, status: 400, error: "conditionType must be CROSSES_ABOVE, CROSSES_BELOW or PERCENT_CHANGE" };
  }

  const asset = await findAsset(symbol);
  if (!asset) {
    return { ok: false, status: 404, error: `Coin not found: ${symbol}` };
  }

  const currentPrice = asset.last_price === null ? null : Number(asset.last_price);
  let targetPrice = Number(body.targetPrice);
  let percentChange: number | null = null;
  let baselinePrice: number | null = null;

  if (conditionType === "PERCENT_CHANGE") {
    percentChange = Number(body.percentChange);
    if (!Number.isFinite(percentChange) || percentChange === 0 || currentPrice === null) {
      return { ok: false, status: 400, error: "Need a non-zero percentChange and a known current price" };
    }
    baselinePrice = currentPrice;
    targetPrice = currentPrice * (1 + percentChange / 100);
  }

  if (!(targetPrice > 0)) {
    return { ok: false, status: 400, error: "Target price must be greater than 0" };
  }

  // Reject targets that are already reached so the alert doesn't fire immediately
  if (currentPrice !== null && conditionType !== "PERCENT_CHANGE") {
    if (conditionType === "CROSSES_ABOVE" && currentPrice >= targetPrice) {
      return { ok: false, status: 400, error: `The price is already above ${targetPrice} (it is ${currentPrice} now)` };
    }
    if (conditionType === "CROSSES_BELOW" && currentPrice <= targetPrice) {
      return { ok: false, status: 400, error: `The price is already below ${targetPrice} (it is ${currentPrice} now)` };
    }
  }

  const [result] = await db.query(
    "INSERT INTO alerts (user_id, asset_id, condition_type, target_price, percent_change, baseline_price) " +
    "VALUES (?, ?, ?, ?, ?, ?)",
    [user.user_id, asset.asset_id, conditionType, targetPrice, percentChange, baselinePrice]
  );
  const alertId = (result as { insertId: number }).insertId;

  console.log(`New alert #${alertId} (${user.name}): ${asset.name} ${conditionType} $${formatPrice(targetPrice)}`);
  return { ok: true, alertId, targetPrice };
}

// One background cycle: fetch live prices, store in MySQL, check active alerts
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;

  try {
    prices = await fetchPrices();
    await savePrices(prices);
    await checkAlerts();
  } catch (err) {
    console.log(`Price check failed: ${errorMessage(err)}`);
  } finally {
    busy = false;
  }
}


// ---------------------------------------------------------------------------
// Express app & routes
// ---------------------------------------------------------------------------

const app = express();
app.set("trust proxy", 1); // Needed for HTTPS cookies behind Render's proxy
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "frontend")));

// Health check for Render
app.get("/health", function (_req: any, res: any) {
  res.json({ status: "ok" });
});

// ---- Auth: register, login, logout, me ----

app.post("/api/register", async function (req: any, res: any) {
  const name = String(req.body?.name || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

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
    res.status(201).json({ message: "Registered", userId: (result as { insertId: number }).insertId });
  } catch (err) {
    if (isDuplicate(err)) return res.status(409).json({ error: "Email already registered" });
    sendDbError(res, "Register error", err);
  }
});

app.post("/api/login", async function (req: any, res: any) {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  try {
    const [rows] = await db.query("SELECT * FROM users WHERE email = ?", [email]);
    const user = (rows as UserRow[])[0];

    if (
      !user || !user.password_salt || !user.password_hash ||
      !(await verifyPassword(password, user.password_salt, user.password_hash))
    ) {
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
    sendDbError(res, "Login error", err);
  }
});

app.post("/api/logout", requireLogin, async function (req: any, res: any) {
  try {
    await db.query("DELETE FROM sessions WHERE session_id = ?", [getSessionId(req)]);
    res.clearCookie("session_id", COOKIE_OPTIONS);
    res.json({ message: "Logged out" });
  } catch (err) {
    sendDbError(res, "Logout error", err);
  }
});

app.get("/api/me", async function (req: any, res: any) {
  try {
    const user = await getSessionUser(req);
    res.json(user ? { loggedIn: true, user } : { loggedIn: false, user: null });
  } catch (err) {
    sendDbError(res, "Session check error", err);
  }
});

// ---- Assets (coins) ----

app.get("/api/assets", async function (_req: any, res: any) {
  try {
    const [rows] = await db.query("SELECT * FROM assets ORDER BY asset_id");
    res.json(rows);
  } catch (err) {
    sendDbError(res, "Assets error", err);
  }
});

app.get("/api/assets/:symbol", async function (req: any, res: any) {
  const symbol = String(req.params.symbol || "").toUpperCase();
  try {
    const asset = await findAsset(symbol);
    if (!asset) return res.status(404).json({ error: `Coin not found: ${symbol}` });
    res.json(asset);
  } catch (err) {
    sendDbError(res, "Asset error", err);
  }
});

app.get("/api/assets/:symbol/chart", async function (req: any, res: any) {
  const symbol = String(req.params.symbol || "").toUpperCase();
  const rawRange = String(req.query.range || "1D");
  const range = CHART_RANGES[rawRange] ? rawRange : rawRange.toUpperCase();
  if (!CHART_RANGES[range]) {
    return res.status(400).json({ error: "Invalid range. Use 1m, 5m, 15m, 1H, 4H, 1D, 1W, 1M or 1Y" });
  }

  try {
    res.json(await fetchChart(symbol, range));
  } catch (err) {
    console.log(`Chart error: ${errorMessage(err)}`);
    res.status(502).json({ error: "Could not load chart from Binance" });
  }
});

app.get("/api/assets/:symbol/stats", async function (req: any, res: any) {
  const symbol = String(req.params.symbol || "").toUpperCase();
  if (!COINS[symbol]) {
    return res.status(404).json({ error: `Coin not found: ${symbol}` });
  }

  try {
    res.json(await fetch24hStats(symbol));
  } catch (err) {
    console.log(`24h stats error: ${errorMessage(err)}`);
    res.status(502).json({ error: "Could not load 24h stats from Binance" });
  }
});

// ---- Watchlist ----

app.get("/api/watchlist", requireLogin, async function (req: any, res: any) {
  try {
    const [rows] = await db.query(
      "SELECT a.symbol, a.name, a.last_price, w.added_at FROM watchlist w " +
      "JOIN assets a ON a.asset_id = w.asset_id " +
      "WHERE w.user_id = ? ORDER BY w.added_at DESC",
      [req.user.user_id]
    );
    res.json(rows);
  } catch (err) {
    sendDbError(res, "Watchlist error", err);
  }
});

app.post("/api/watchlist", requireLogin, async function (req: any, res: any) {
  try {
    const asset = await findAsset(req.body?.symbol);
    if (!asset) return res.status(404).json({ error: "Coin not found" });

    await db.query("INSERT INTO watchlist (user_id, asset_id) VALUES (?, ?)", [req.user.user_id, asset.asset_id]);
    res.status(201).json({ message: "Added to watchlist" });
  } catch (err) {
    if (isDuplicate(err)) return res.status(409).json({ error: "Already in your watchlist" });
    sendDbError(res, "Watchlist add error", err);
  }
});

app.delete("/api/watchlist/:symbol", requireLogin, async function (req: any, res: any) {
  try {
    const asset = await findAsset(req.params.symbol);
    const [result] = await db.query(
      "DELETE FROM watchlist WHERE user_id = ? AND asset_id = ?",
      [req.user.user_id, asset ? asset.asset_id : 0]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: "Not in your watchlist" });
    }
    res.json({ message: "Removed from watchlist" });
  } catch (err) {
    sendDbError(res, "Watchlist delete error", err);
  }
});

// ---- Alerts ----

app.get("/api/alerts", requireLogin, async function (req: any, res: any) {
  try {
    const [rows] = await db.query(
      "SELECT al.*, a.symbol, a.name, a.last_price " +
      "FROM alerts al JOIN assets a ON a.asset_id = al.asset_id " +
      "WHERE al.user_id = ? ORDER BY al.created_at DESC, al.alert_id DESC",
      [req.user.user_id]
    );
    res.json(rows);
  } catch (err) {
    sendDbError(res, "Alerts error", err);
  }
});

app.post("/api/alerts", requireLogin, async function (req: any, res: any) {
  try {
    const result = await addAlert(req.user, req.body || {});
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ message: "Alert created", alertId: result.alertId, targetPrice: result.targetPrice });
  } catch (err) {
    sendDbError(res, "Alert create error", err);
  }
});

app.patch("/api/alerts/:id", requireLogin, async function (req: any, res: any) {
  const status = String(req.body?.status || "").toUpperCase();
  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return res.status(400).json({ error: "status must be ACTIVE or INACTIVE" });
  }

  try {
    const [result] = await db.query(
      "UPDATE alerts SET status = ? WHERE alert_id = ? AND user_id = ? AND status <> 'TRIGGERED'",
      [status, req.params.id, req.user.user_id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: "Active/inactive alert not found" });
    }
    res.json({ message: "Alert updated" });
  } catch (err) {
    sendDbError(res, "Alert update error", err);
  }
});

app.delete("/api/alerts/:id", requireLogin, async function (req: any, res: any) {
  try {
    const [result] = await db.query(
      "DELETE FROM alerts WHERE alert_id = ? AND user_id = ?",
      [req.params.id, req.user.user_id]
    );
    if ((result as { affectedRows: number }).affectedRows === 0) {
      return res.status(404).json({ error: "Alert not found" });
    }
    console.log(`Alert #${req.params.id} deleted`);
    res.json({ message: "Alert deleted" });
  } catch (err) {
    sendDbError(res, "Alert delete error", err);
  }
});

// ---- Alert history ----

app.get("/api/history", requireLogin, async function (req: any, res: any) {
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
    sendDbError(res, "History error", err);
  }
});

// ---- Telegram linking & test ----

async function getTelegramStatusForUser(userId: number): Promise<Record<string, unknown>> {
  const botEnabled = hasBotToken();
  const [rows] = await db.query(
    "SELECT chat_id, telegram_user, link_token, connected_at FROM telegram_connections WHERE user_id = ?",
    [userId]
  );
  const row = (rows as Array<{
    chat_id: string | null;
    telegram_user: string | null;
    link_token: string | null;
    connected_at: string | null;
  }>)[0];

  if (!row) {
    return { botEnabled, connected: false, pending: false, telegramUser: null, connectedAt: null, deepLink: null };
  }

  let deepLink: string | null = null;
  if (botEnabled && row.link_token && !row.connected_at) {
    try {
      deepLink = `https://t.me/${await getBotUsername()}?start=${row.link_token}`;
    } catch (err) {
      console.log(`Could not fetch bot username: ${errorMessage(err)}`);
    }
  }

  return {
    botEnabled,
    connected: Boolean(row.chat_id && row.connected_at),
    pending: Boolean(row.link_token && !row.connected_at),
    telegramUser: row.telegram_user || null,
    connectedAt: row.connected_at || null,
    deepLink,
  };
}

app.get("/api/telegram/status", requireLogin, async function (req: any, res: any) {
  try {
    res.json(await getTelegramStatusForUser(req.user.user_id));
  } catch (err) {
    sendDbError(res, "Telegram status error", err);
  }
});

app.post("/api/telegram/connect", requireLogin, async function (req: any, res: any) {
  if (!hasBotToken()) {
    return res.status(400).json({ error: "Telegram bot is not configured on this server. Add TELEGRAM_BOT_TOKEN in .env." });
  }

  try {
    const linkToken = crypto.randomUUID().replace(/-/g, "");
    const botUsername = await getBotUsername();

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
      botUsername,
      deepLink: `https://t.me/${botUsername}?start=${linkToken}`,
    });
  } catch (err) {
    console.log(`Telegram connect error: ${errorMessage(err)}`);
    res.status(502).json({ error: errorMessage(err) });
  }
});

app.post("/api/telegram/check", requireLogin, async function (req: any, res: any) {
  try {
    await syncPendingTelegramLinks();
    res.json(await getTelegramStatusForUser(req.user.user_id));
  } catch (err) {
    console.log(`Telegram check error: ${errorMessage(err)}`);
    res.status(500).json({ error: "Could not check Telegram connection" });
  }
});

app.delete("/api/telegram/disconnect", requireLogin, async function (req: any, res: any) {
  try {
    await db.query("DELETE FROM telegram_connections WHERE user_id = ?", [req.user.user_id]);
    res.json({ message: "Telegram disconnected" });
  } catch (err) {
    sendDbError(res, "Telegram disconnect error", err);
  }
});

app.post("/api/telegram/test", async function (req: any, res: any) {
  if (!hasBotToken()) {
    return res.status(400).json({ error: "Telegram is not configured. Set TELEGRAM_BOT_TOKEN in .env." });
  }

  try {
    let targetChatId: string | null = getDefaultChatId() || null;
    const user = await getSessionUser(req);
    if (user) {
      const [rows] = await db.query(
        "SELECT chat_id FROM telegram_connections WHERE user_id = ? AND connected_at IS NOT NULL",
        [user.user_id]
      );
      const row = (rows as Array<{ chat_id: string | null }>)[0];
      if (row && row.chat_id) targetChatId = row.chat_id;
    }

    if (!targetChatId) {
      return res.status(400).json({ error: "Connect your Telegram account first (or set TELEGRAM_CHAT_ID in .env)." });
    }

    await sendTelegramMessage(targetChatId, `✅ Price Tracker Telegram test successful!\nTime: ${new Date().toLocaleString()}`);
    res.json({ message: "Test message sent to Telegram!" });
  } catch (err) {
    console.log(`Telegram test failed: ${errorMessage(err)}`);
    res.status(502).json({ error: errorMessage(err) });
  }
});


// ---------------------------------------------------------------------------
// Start the server
// ---------------------------------------------------------------------------

async function startServer(): Promise<void> {
  try {
    await db.query("SELECT 1");
  } catch (err) {
    console.log(`Cannot connect to MySQL: ${errorMessage(err)}`);
    console.log("Is WAMP running? Did you run 'npm run db:setup'?");
    process.exit(1);
  }

  app.listen(PORT, function () {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Price checker started -- checking prices every ${CHECK_EVERY_SECONDS} seconds`);

    const tgStatus = hasBotToken()
      ? (hasDefaultChat() ? "ENABLED (per-user linking + default chat fallback)" : "ENABLED (per-user linking)")
      : "not configured (add TELEGRAM_BOT_TOKEN in .env to enable)";
    console.log(`Telegram alerts: ${tgStatus}`);

    tick();
    setInterval(tick, CHECK_EVERY_SECONDS * 1000);

    if (hasBotToken()) {
      syncPendingTelegramLinks();
      setInterval(syncPendingTelegramLinks, 3000);
    }
  });
}

startServer();

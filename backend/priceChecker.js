// ===========================================================================
// PRICE CHECKER
//
// Runs in the background for as long as the server is running -- even when
// no browser is open. Every few seconds it:
//
//   1. Gets the latest prices from Binance
//   2. Saves them in assets and price_ticks (pruning old ticks)
//   3. Checks every ACTIVE alert, and if the price has reached the target,
//      marks it TRIGGERED, prints it, sends Telegram (if configured), and
//      logs a row in alert_history
// ===========================================================================

const db = require("./db");
const binance = require("./binance");
const telegram = require("./telegram");

const CHECK_EVERY_SECONDS = Number(process.env.CHECK_EVERY_SECONDS) || 5;
const KEEP_TICKS_MINUTES = 2;

let isChecking = false;

async function checkPrices() {
  if (isChecking) {
    return;
  }
  isChecking = true;

  try {
    const prices = await binance.getAllPrices();
    await savePrices(prices);
    await checkAlerts(prices);
  } catch (err) {
    console.log("Price check failed: " + err.message);
  } finally {
    isChecking = false;
  }
}

async function savePrices(prices) {
  const [assets] = await db.query("SELECT asset_id, symbol FROM assets");

  for (const asset of assets) {
    const price = prices[asset.symbol];
    if (price !== undefined) {
      await db.query(
        "UPDATE assets SET last_price = ?, last_price_at = NOW() WHERE asset_id = ?",
        [price, asset.asset_id]
      );
      await db.query(
        "INSERT INTO price_ticks (asset_id, price, fetched_at) VALUES (?, ?, NOW())",
        [asset.asset_id, price]
      );
    }
  }

  await db.query(
    "DELETE FROM price_ticks WHERE fetched_at < NOW() - INTERVAL ? MINUTE",
    [KEEP_TICKS_MINUTES]
  );
}

async function checkAlerts(prices) {
  const [alerts] = await db.query(
    "SELECT al.alert_id, al.condition_type, al.target_price, al.percent_change, " +
    "       a.symbol, a.name, tc.chat_id AS telegram_chat_id " +
    "FROM alerts al " +
    "JOIN assets a ON a.asset_id = al.asset_id " +
    "LEFT JOIN telegram_connections tc ON tc.user_id = al.user_id " +
    "WHERE al.status = 'ACTIVE'"
  );

  for (const alert of alerts) {
    const price = prices[alert.symbol];
    const target = Number(alert.target_price);

    if (price === undefined) {
      continue;
    }

    const goingUp =
      alert.condition_type === "CROSSES_ABOVE" ||
      (alert.condition_type === "PERCENT_CHANGE" && Number(alert.percent_change) > 0);
    const reached = goingUp ? price >= target : price <= target;

    if (reached) {
      await triggerAlert(alert, price);
    }
  }
}

async function triggerAlert(alert, price) {
  await db.query(
    "UPDATE alerts SET status = 'TRIGGERED', triggered_price = ?, triggered_at = NOW() " +
      "WHERE alert_id = ?",
    [price, alert.alert_id]
  );
  printAlert(alert, price);

  let notificationStatus = "PENDING";
  let attempts = 0;
  let lastAttemptAt = null;

  const targetChatId =
    alert.telegram_chat_id ||
    (telegram.hasDefaultChat() ? process.env.TELEGRAM_CHAT_ID.trim() : null);

  if (telegram.hasBotToken() && targetChatId) {
    attempts = 1;
    const sent = await telegram.sendAlert(alert, price, formatPrice, targetChatId);
    notificationStatus = sent ? "SENT" : "FAILED";
    lastAttemptAt = new Date();
  }

  await db.query(
    "INSERT INTO alert_history (alert_id, triggered_price, notification_status, attempts, last_attempt_at) " +
      "VALUES (?, ?, ?, ?, ?)",
    [alert.alert_id, price, notificationStatus, attempts, lastAttemptAt]
  );
}

function describeCondition(alert) {
  if (alert.condition_type === "PERCENT_CHANGE") {
    return Number(alert.percent_change) + "% (target $" + formatPrice(alert.target_price) + ")";
  }
  const word = alert.condition_type === "CROSSES_BELOW" ? "BELOW" : "ABOVE";
  return "price " + word + " $" + formatPrice(alert.target_price);
}

function printAlert(alert, price) {
  const line = "=".repeat(60);

  console.log("");
  console.log(line);
  console.log("  *** PRICE ALERT #" + alert.alert_id + " TRIGGERED ***");
  console.log("");
  console.log("  Coin:      " + alert.name + " (" + alert.symbol + ")");
  console.log("  Condition: " + describeCondition(alert));
  console.log("  Price now: $" + formatPrice(price));
  console.log("  Time:      " + new Date().toLocaleString());
  console.log(line);
  console.log("");
}

function formatPrice(price) {
  return Number(price).toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function start() {
  console.log("Price checker started -- checking prices every " + CHECK_EVERY_SECONDS + " seconds");
  let tgStatus = "not configured (add TELEGRAM_BOT_TOKEN in .env to enable)";
  if (telegram.hasBotToken()) {
    tgStatus = telegram.hasDefaultChat()
      ? "ENABLED (per-user linking + default chat fallback)"
      : "ENABLED (per-user linking)";
  }
  console.log("Telegram alerts: " + tgStatus);

  checkPrices();
  setInterval(checkPrices, CHECK_EVERY_SECONDS * 1000);
  telegram.startLinkPoller(db);
}

module.exports = {
  start: start,
  formatPrice: formatPrice,
};

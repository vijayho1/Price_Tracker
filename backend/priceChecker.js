// ===========================================================================
// PRICE CHECKER
//
// Runs in the background for as long as the server is running -- even when
// no browser is open. Every few seconds it:
//
//   1. Gets the latest prices from Binance
//   2. Saves them in the assets table
//   3. Checks every ACTIVE alert, and if the price has reached the target,
//      marks it TRIGGERED and prints it in the terminal
// ===========================================================================

const db = require("./db");
const binance = require("./binance");
const telegram = require("./telegram");

const CHECK_EVERY_SECONDS = Number(process.env.CHECK_EVERY_SECONDS) || 5;

// Stops a new check starting while the previous one is still running
// (for example, if Binance is slow to answer).
let isChecking = false;

async function checkPrices() {
  if (isChecking) {
    return;
  }
  isChecking = true;

  try {
    const prices = await binance.getAllPrices();  // step 1
    await savePrices(prices);                     // step 2
    await checkAlerts(prices);                    // step 3
  } catch (err) {
    // If ANY of the three steps throws an error, we land here.
    // We print it and try again on the next tick -- the server keeps running.
    console.log("Price check failed: " + err.message);
  } finally {
    // "finally" always runs, error or not, so the next check can start.
    isChecking = false;
  }
}

// Step 2: save the newest price of each of our coins.
async function savePrices(prices) {
  const [assets] = await db.query("SELECT symbol FROM assets");

  for (const asset of assets) {
    const price = prices[asset.symbol];
    if (price !== undefined) {
      await db.query(
        "UPDATE assets SET last_price = ?, last_price_at = NOW() WHERE symbol = ?",
        [price, asset.symbol]
      );
    }
  }
}

// Step 3: check every active alert against the new prices.
async function checkAlerts(prices) {
  const [alerts] = await db.query(
    "SELECT alerts.alert_id, alerts.direction, alerts.target_price, " +
    "       assets.symbol, assets.name " +
    "FROM alerts JOIN assets ON assets.asset_id = alerts.asset_id " +
    "WHERE alerts.status = 'ACTIVE'"
  );

  for (const alert of alerts) {
    const price = prices[alert.symbol];
    const target = Number(alert.target_price);

    if (price === undefined) {
      continue;
    }

    const wentAbove = alert.direction === "ABOVE" && price >= target;
    const wentBelow = alert.direction === "BELOW" && price <= target;

    if (wentAbove || wentBelow) {
      await triggerAlert(alert, price);
    }
  }
}

// Marks the alert as TRIGGERED so it only fires once, then prints it.
async function triggerAlert(alert, price) {
  await db.query(
    "UPDATE alerts SET status = 'TRIGGERED', triggered_price = ?, triggered_at = NOW() " +
      "WHERE alert_id = ?",
    [price, alert.alert_id]
  );
  printAlert(alert, price);
  await telegram.sendAlert(alert, price, formatPrice);
}

// Prints a big, easy-to-spot box in the terminal.
function printAlert(alert, price) {
  const line = "=".repeat(60);

  console.log("");
  console.log(line);
  console.log("  *** PRICE ALERT #" + alert.alert_id + " TRIGGERED ***");
  console.log("");
  console.log("  Coin:      " + alert.name + " (" + alert.symbol + ")");
  console.log("  Condition: price " + alert.direction + " $" + formatPrice(alert.target_price));
  console.log("  Price now: $" + formatPrice(price));
  console.log("  Time:      " + new Date().toLocaleString());
  console.log(line);
  console.log("");
}

// 60123.4 -> "60,123.4"
function formatPrice(price) {
  return Number(price).toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function start() {
  console.log("Price checker started -- checking prices every " + CHECK_EVERY_SECONDS + " seconds");
  console.log(
    "Telegram alerts: " +
      (telegram.isConfigured() ? "ENABLED" : "not configured (add keys in .env to enable)")
  );

  checkPrices(); // check once straight away
  setInterval(checkPrices, CHECK_EVERY_SECONDS * 1000);
}

module.exports = {
  start: start,
  formatPrice: formatPrice,
};

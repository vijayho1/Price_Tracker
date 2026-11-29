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

const CHECK_EVERY_SECONDS = Number(process.env.CHECK_EVERY_SECONDS) || 5;

// Stops a new check starting while the previous one is still running
// (for example, if Binance is slow to answer).
let isChecking = false;

function checkPrices() {
  if (isChecking) {
    return;
  }
  isChecking = true;

  binance.getAllPrices(function (err, prices) {
    if (err) {
      console.log("Could not get prices from Binance: " + err.message);
      isChecking = false;
      return;
    }

    savePrices(prices);
    checkAlerts(prices);
  });
}

// Step 2: save the newest price of each of our coins.
function savePrices(prices) {
  db.query("SELECT symbol FROM assets", function (err, assets) {
    if (err) {
      console.log("Database error: " + err.message);
      return;
    }

    assets.forEach(function (asset) {
      const price = prices[asset.symbol];
      if (price !== undefined) {
        db.query(
          "UPDATE assets SET last_price = ?, last_price_at = NOW() WHERE symbol = ?",
          [price, asset.symbol]
        );
      }
    });
  });
}

// Step 3: check every active alert against the new prices.
function checkAlerts(prices) {
  const sql =
    "SELECT alerts.alert_id, alerts.direction, alerts.target_price, " +
    "       assets.symbol, assets.name " +
    "FROM alerts JOIN assets ON assets.asset_id = alerts.asset_id " +
    "WHERE alerts.status = 'ACTIVE'";

  db.query(sql, function (err, alerts) {
    isChecking = false;

    if (err) {
      console.log("Database error: " + err.message);
      return;
    }

    alerts.forEach(function (alert) {
      const price = prices[alert.symbol];
      const target = Number(alert.target_price);

      if (price === undefined) {
        return;
      }

      const wentAbove = alert.direction === "ABOVE" && price >= target;
      const wentBelow = alert.direction === "BELOW" && price <= target;

      if (wentAbove || wentBelow) {
        triggerAlert(alert, price);
      }
    });
  });
}

// Marks the alert as TRIGGERED so it only fires once, then prints it.
function triggerAlert(alert, price) {
  db.query(
    "UPDATE alerts SET status = 'TRIGGERED', triggered_price = ?, triggered_at = NOW() " +
      "WHERE alert_id = ?",
    [price, alert.alert_id],
    function (err) {
      if (err) {
        console.log("Could not save triggered alert: " + err.message);
        return;
      }
      printAlert(alert, price);
    }
  );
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

  checkPrices(); // check once straight away
  setInterval(checkPrices, CHECK_EVERY_SECONDS * 1000);
}

module.exports = {
  start: start,
  formatPrice: formatPrice,
};

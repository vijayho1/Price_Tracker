// ===========================================================================
// TELEGRAM
//
// Sends triggered price alerts to a Telegram chat using the free Telegram
// Bot API. Uses Node.js 20+'s built-in fetch() -- no extra packages needed.
//
// Setup (one-time):
//   1. Message @BotFather in Telegram -> /newbot -> copy the bot token
//   2. Start a chat with your bot and send "hi"
//   3. Open https://api.telegram.org/bot<TOKEN>/getUpdates to find your chat ID
//   4. Put TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID into .env
// ===========================================================================

function isConfigured() {
  return Boolean(
    process.env.TELEGRAM_BOT_TOKEN &&
    process.env.TELEGRAM_BOT_TOKEN.trim() &&
    process.env.TELEGRAM_CHAT_ID &&
    process.env.TELEGRAM_CHAT_ID.trim()
  );
}

/**
 * Sends a plain text message to the configured Telegram chat.
 */
async function sendMessage(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID.trim();
  const url = "https://api.telegram.org/bot" + token + "/sendMessage";

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text,
    }),
  });

  const data = await response.json();

  if (!response.ok || !data.ok) {
    throw new Error("Telegram API error: " + (data.description || "HTTP " + response.status));
  }

  return data;
}

/**
 * Sends a formatted price alert notification to Telegram.
 * If Telegram is not configured in .env, skips quietly so the app still works.
 */
async function sendAlert(alert, price, formatPrice) {
  if (!isConfigured()) {
    return false;
  }

  let conditionLabel;
  if (alert.condition_type === "PERCENT_CHANGE") {
    conditionLabel =
      Number(alert.percent_change) + "% move (target $" + formatPrice(alert.target_price) + ")";
  } else {
    const dir =
      alert.direction ||
      (alert.condition_type === "CROSSES_BELOW" ? "BELOW" : "ABOVE");
    conditionLabel = "price " + dir + " $" + formatPrice(alert.target_price);
  }

  const text = [
    "🔔 PRICE ALERT #" + alert.alert_id + " TRIGGERED",
    "",
    "Coin: " + alert.name + " (" + alert.symbol + ")",
    "Condition: " + conditionLabel,
    "Price now: $" + formatPrice(price),
    "Time: " + new Date().toLocaleString(),
  ].join("\n");

  try {
    await sendMessage(text);
    console.log("  -> Telegram notification sent for alert #" + alert.alert_id);
    return true;
  } catch (err) {
    console.log("  -> Telegram send failed: " + err.message);
    return false;
  }
}

/**
 * Sends a quick test message to verify TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.
 */
async function sendTestMessage() {
  if (!isConfigured()) {
    throw new Error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env first.");
  }

  const text =
    "✅ Price Tracker Telegram test successful!\nTime: " +
    new Date().toLocaleString();

  await sendMessage(text);
}

module.exports = {
  isConfigured: isConfigured,
  sendMessage: sendMessage,
  sendAlert: sendAlert,
  sendTestMessage: sendTestMessage,
};

// ===========================================================================
// TELEGRAM
//
// Sends triggered price alerts to Telegram using the free Telegram Bot API.
// Uses Node.js 20+'s built-in fetch() -- no extra packages needed.
//
// Supports:
//   1. Per-user automatic linking via telegram_connections + deep links:
//      https://t.me/<BOT_USERNAME>?start=<link_token>
//      (Only TELEGRAM_BOT_TOKEN is needed in .env!)
//   2. Optional default fallback TELEGRAM_CHAT_ID in .env (for users who
//      haven't linked their own Telegram yet, or for `npm run telegram:test`).
// ===========================================================================

let cachedBotUsername = null;
let lastUpdateId = 0;
let isPollingLinks = false;

function getToken() {
  return (process.env.TELEGRAM_BOT_TOKEN || "").trim();
}

function getDefaultChatId() {
  return (process.env.TELEGRAM_CHAT_ID || "").trim();
}

function hasBotToken() {
  return Boolean(getToken());
}

function hasDefaultChat() {
  return Boolean(getToken() && getDefaultChatId());
}

function isConfigured() {
  return hasBotToken();
}

async function telegramApi(method, payload, queryParams) {
  const token = getToken();
  if (!token) {
    throw new Error("Set TELEGRAM_BOT_TOKEN in .env first.");
  }

  let url = "https://api.telegram.org/bot" + token + "/" + method;
  if (queryParams) {
    const qs = new URLSearchParams(queryParams).toString();
    if (qs) url += "?" + qs;
  }

  const options = payload
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    : { method: "GET" };

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, options);
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(
          "Telegram API error: " + (data.description || "HTTP " + response.status)
        );
      }
      return data.result;
    } catch (err) {
      lastErr = err;
      // Retry once on transient network reset.
      if (attempt === 0 && err && err.message === "fetch failed") {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function getBotUsername() {
  const envName = (process.env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
  if (envName) {
    return envName;
  }
  if (cachedBotUsername) {
    return cachedBotUsername;
  }

  const me = await telegramApi("getMe");
  cachedBotUsername = me.username;
  return cachedBotUsername;
}

async function sendMessageTo(chatId, text) {
  if (!chatId) {
    throw new Error("No Telegram chat ID provided.");
  }
  return telegramApi("sendMessage", {
    chat_id: String(chatId).trim(),
    text: text,
  });
}

async function sendMessage(text) {
  const chatId = getDefaultChatId();
  if (!chatId) {
    throw new Error("Set TELEGRAM_CHAT_ID in .env or connect your account on the Telegram page.");
  }
  return sendMessageTo(chatId, text);
}

function formatAlertText(alert, price, formatPrice) {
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

  return [
    "🔔 PRICE ALERT #" + alert.alert_id + " TRIGGERED",
    "",
    "Coin: " + alert.name + " (" + alert.symbol + ")",
    "Condition: " + conditionLabel,
    "Price now: $" + formatPrice(price),
    "Time: " + new Date().toLocaleString(),
  ].join("\n");
}

/**
 * Sends a triggered alert notification to the provided chatId, or falls back
 * to TELEGRAM_CHAT_ID in .env.
 */
async function sendAlert(alert, price, formatPrice, chatId) {
  if (!hasBotToken()) {
    return false;
  }

  const targetChatId = chatId || getDefaultChatId();
  if (!targetChatId) {
    return false;
  }

  const text = formatAlertText(alert, price, formatPrice);

  try {
    await sendMessageTo(targetChatId, text);
    console.log("  -> Telegram notification sent for alert #" + alert.alert_id);
    return true;
  } catch (err) {
    console.log("  -> Telegram send failed: " + err.message);
    return false;
  }
}

async function sendTestMessage(chatId) {
  if (!hasBotToken()) {
    throw new Error("Set TELEGRAM_BOT_TOKEN in .env first.");
  }

  const targetChatId = chatId || getDefaultChatId();
  if (!targetChatId) {
    throw new Error("Connect your Telegram account first (or set TELEGRAM_CHAT_ID in .env).");
  }

  const text =
    "✅ Price Tracker Telegram test successful!\nTime: " +
    new Date().toLocaleString();

  await sendMessageTo(targetChatId, text);
}

/**
 * Checks Telegram getUpdates for pending `/start <link_token>` messages
 * and links matching users in `telegram_connections`.
 * Only calls Telegram when at least one user is waiting to link.
 */
async function syncPendingLinks(db) {
  if (!hasBotToken() || isPollingLinks) {
    return 0;
  }

  isPollingLinks = true;
  let linkedCount = 0;

  try {
    const [pendingRows] = await db.query(
      "SELECT tc.connection_id, tc.user_id, tc.link_token, u.name " +
      "FROM telegram_connections tc JOIN users u ON u.user_id = tc.user_id " +
      "WHERE tc.link_token IS NOT NULL AND tc.connected_at IS NULL"
    );

    if (pendingRows.length === 0) {
      return 0;
    }

    const tokenMap = new Map();
    for (const row of pendingRows) {
      tokenMap.set(row.link_token, row);
    }

    const query = lastUpdateId ? { offset: String(lastUpdateId + 1) } : null;
    const updates = await telegramApi("getUpdates", null, query);

    for (const update of updates) {
      if (update.update_id > lastUpdateId) {
        lastUpdateId = update.update_id;
      }

      const msg = update.message;
      if (!msg || !msg.text || !msg.chat) {
        continue;
      }

      const match = /^\/start\s+(\S+)/i.exec(msg.text.trim());
      if (!match) {
        continue;
      }

      const token = match[1];
      const pending = tokenMap.get(token);
      if (!pending) {
        continue;
      }

      const chatId = String(msg.chat.id);
      const from = msg.from || {};
      const telegramUser = from.username || from.first_name || String(msg.chat.title || "Telegram User");

      await db.query(
        "UPDATE telegram_connections " +
        "SET chat_id = ?, telegram_user = ?, link_token = NULL, connected_at = NOW() " +
        "WHERE connection_id = ?",
        [chatId, telegramUser, pending.connection_id]
      );

      tokenMap.delete(token);
      linkedCount++;
      console.log("Telegram linked for " + pending.name + " -> @" + telegramUser + " (" + chatId + ")");

      try {
        await sendMessageTo(
          chatId,
          "✅ Connected! Hi " + pending.name + ", your Price Tracker alerts will now be sent here."
        );
      } catch (err) {
        console.log("Could not send Telegram welcome message: " + err.message);
      }
    }
  } catch (err) {
    console.log("Telegram link sync failed: " + err.message);
  } finally {
    isPollingLinks = false;
  }

  return linkedCount;
}

function startLinkPoller(db) {
  if (!hasBotToken()) {
    return;
  }
  syncPendingLinks(db);
  setInterval(function () {
    syncPendingLinks(db);
  }, 3000);
}

module.exports = {
  hasBotToken: hasBotToken,
  hasDefaultChat: hasDefaultChat,
  isConfigured: isConfigured,
  getBotUsername: getBotUsername,
  sendMessage: sendMessage,
  sendMessageTo: sendMessageTo,
  sendAlert: sendAlert,
  sendTestMessage: sendTestMessage,
  syncPendingLinks: syncPendingLinks,
  startLinkPoller: startLinkPoller,
};

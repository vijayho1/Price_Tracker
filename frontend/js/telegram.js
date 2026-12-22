// Personal per-user Telegram linking page.
let pollTimer = null;

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async function () {
    try {
      const status = await api("POST", "/api/telegram/check");
      renderStatus(status);
      if (status.connected) {
        showStatus("Telegram connected successfully!", "success");
        stopPolling();
      }
    } catch (err) {
      stopPolling();
    }
  }, 3000);
}

function pillButton(label, onClick) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "set-alert-btn tg-btn";
  el.textContent = label;
  el.onclick = async function () {
    el.disabled = true;
    try {
      await onClick();
    } catch (err) {
      showStatus(err.message, "error");
    } finally {
      el.disabled = false;
    }
  };
  return el;
}

function renderStatus(status) {
  const summary = document.getElementById("tg-summary");
  const actions = document.getElementById("tg-actions");
  const linkBox = document.getElementById("tg-link-box");

  actions.replaceChildren();
  linkBox.replaceChildren();
  linkBox.hidden = true;

  if (!status.botEnabled) {
    stopPolling();
    summary.textContent =
      "Telegram bot is not configured on this server yet. Ask the host to add TELEGRAM_BOT_TOKEN to .env and restart.";
    return;
  }

  if (status.connected) {
    stopPolling();
    const who = status.telegramUser ? "@" + status.telegramUser : "your Telegram account";
    const when = status.connectedAt
      ? " (connected " + new Date(status.connectedAt).toLocaleString() + ")"
      : "";
    summary.textContent = "Connected to " + who + when + ". Your triggered alerts will be sent there automatically.";

    actions.append(
      pillButton("Send Test Message", async function () {
        const res = await api("POST", "/api/telegram/test");
        showStatus(res.message, "success");
      }),
      pillButton("Disconnect", async function () {
        await api("DELETE", "/api/telegram/disconnect");
        showStatus("Telegram disconnected.", "success");
        await loadStatus();
      })
    );
    return;
  }

  if (status.pending && status.deepLink) {
    summary.textContent =
      "Step 1: Open the bot link below. Step 2: Tap Start in Telegram. This page will detect it automatically.";

    const openLink = document.createElement("a");
    openLink.href = status.deepLink;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.className = "set-alert-btn tg-btn";
    openLink.textContent = "Open in Telegram";

    linkBox.hidden = false;
    const rawLink = document.createElement("code");
    rawLink.textContent = status.deepLink;
    linkBox.append("Bot link: ", rawLink);

    actions.append(
      openLink,
      pillButton("Check Connection", async function () {
        const next = await api("POST", "/api/telegram/check");
        renderStatus(next);
        if (next.connected) {
          showStatus("Telegram connected successfully!", "success");
        } else {
          showStatus("Not linked yet. Make sure you tapped Start in Telegram.", "error");
        }
      }),
      pillButton("New Link", async function () {
        const next = await api("POST", "/api/telegram/connect");
        renderStatus(next);
        startPolling();
      })
    );

    startPolling();
    return;
  }

  stopPolling();
  summary.textContent =
    "Link your own Telegram account in two clicks to receive your price alerts directly — no chat ID lookup needed.";
  actions.append(
    pillButton("Connect Telegram", async function () {
      const next = await api("POST", "/api/telegram/connect");
      showStatus("", "");
      renderStatus(next);
      startPolling();
    })
  );
}

async function loadStatus() {
  try {
    const status = await api("GET", "/api/telegram/status");
    renderStatus(status);
  } catch (err) {
    showStatus(err.message, "error");
  }
}

loadStatus();

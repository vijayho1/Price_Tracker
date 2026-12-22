(function () {
  var state = {
    assets: [],
    alerts: [],
    selectedSymbol: null,
    direction: "ABOVE",
    isFetching: false
  };

  var elements = {};

  function formatUsd(value) {
    if (value === null || value === undefined || value === "") {
      return "--";
    }
    var num = Number(value);
    if (!Number.isFinite(num)) {
      return "--";
    }
    return "$" + num.toLocaleString("en-US", {
      minimumFractionDigits: num >= 1 ? 2 : 4,
      maximumFractionDigits: 8
    });
  }

  function getSelectedAsset() {
    for (var i = 0; i < state.assets.length; i += 1) {
      if (state.assets[i].symbol === state.selectedSymbol) {
        return state.assets[i];
      }
    }
    return null;
  }

  function setStatus(message, type) {
    elements.formStatus.textContent = message || "";
    elements.formStatus.className = "form-status" + (type ? " " + type : "");
  }

  function setDirection(direction) {
    state.direction = direction === "BELOW" ? "BELOW" : "ABOVE";
    elements.btnAbove.classList.toggle("active", state.direction === "ABOVE");
    elements.btnBelow.classList.toggle("active", state.direction === "BELOW");
  }

  function selectAsset(symbol) {
    var code = String(symbol || "").toUpperCase();
    var found = state.assets.find(function (a) {
      return a.symbol === code;
    });
    if (!found) {
      return;
    }
    state.selectedSymbol = found.symbol;
    elements.searchInput.value = found.name + " (" + found.symbol + ")";
    elements.dropdown.classList.remove("open");
    renderCurrentPrice();
    syncPercentFromTarget();
  }

  function renderDropdown(queryText) {
    var q = String(queryText || "").trim().toLowerCase();
    var matches = state.assets.filter(function (asset) {
      return !q || (asset.name + " " + asset.symbol).toLowerCase().indexOf(q) !== -1;
    });

    elements.dropdown.innerHTML = "";
    if (matches.length === 0) {
      var empty = document.createElement("div");
      empty.className = "symbol-option";
      empty.textContent = "No matching symbols";
      elements.dropdown.appendChild(empty);
      return;
    }

    matches.forEach(function (asset) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "symbol-option" + (asset.symbol === state.selectedSymbol ? " selected" : "");
      btn.innerHTML =
        "<span>" + asset.name + " (" + asset.symbol + ")</span>" +
        "<span>" + formatUsd(asset.last_price) + "</span>";
      btn.addEventListener("mousedown", function (event) {
        event.preventDefault();
        selectAsset(asset.symbol);
      });
      elements.dropdown.appendChild(btn);
    });
  }

  function renderCurrentPrice() {
    var asset = getSelectedAsset();
    if (!asset) {
      elements.symbolName.textContent = "Select a symbol";
      elements.symbolCode.textContent = "";
      elements.priceValue.textContent = "--";
      elements.priceUpdatedAt.textContent = "Choose a coin from the search box.";
      return;
    }

    elements.symbolName.textContent = asset.name;
    elements.symbolCode.textContent = asset.symbol;
    elements.priceValue.textContent = formatUsd(asset.last_price);
    elements.priceUpdatedAt.textContent = asset.last_price_at
      ? "Updated: " + new Date(asset.last_price_at).toLocaleTimeString() + " (1s fetch)"
      : "Waiting for price...";
  }

  function syncTargetFromPercent() {
    var asset = getSelectedAsset();
    var pct = Number(elements.percentInput.value);
    if (!asset || asset.last_price === null || elements.percentInput.value.trim() === "" || !Number.isFinite(pct)) {
      return;
    }
    var computed = Number(asset.last_price) * (1 + pct / 100);
    if (computed > 0) {
      var decimals = computed >= 100 ? 2 : computed >= 1 ? 4 : 6;
      elements.targetInput.value = String(Number(computed.toFixed(decimals)));
      setDirection(pct >= 0 ? "ABOVE" : "BELOW");
    }
  }

  function syncPercentFromTarget() {
    var asset = getSelectedAsset();
    var target = Number(elements.targetInput.value);
    if (!asset || asset.last_price === null || elements.targetInput.value.trim() === "" || !Number.isFinite(target) || target <= 0) {
      if (elements.targetInput.value.trim() === "") {
        elements.percentInput.value = "";
      }
      return;
    }
    var livePrice = Number(asset.last_price);
    if (livePrice > 0) {
      elements.percentInput.value = Number((((target - livePrice) / livePrice) * 100).toFixed(2));
    }
  }

  function renderAlerts() {
    elements.alertsCount.textContent = String(state.alerts.length);
    elements.alertsList.innerHTML = "";

    if (state.alerts.length === 0) {
      var emptyRow = document.createElement("tr");
      emptyRow.innerHTML = '<td colspan="4">No alerts yet.</td>';
      elements.alertsList.appendChild(emptyRow);
      return;
    }

    state.alerts.forEach(function (alertItem) {
      var row = document.createElement("tr");

      var coinTd = document.createElement("td");
      coinTd.textContent = alertItem.name + " (" + alertItem.symbol + ")";

      var condTd = document.createElement("td");
      condTd.textContent = alertItem.direction + " " + formatUsd(alertItem.target_price);

      var statusTd = document.createElement("td");
      statusTd.textContent =
        alertItem.status === "TRIGGERED" && alertItem.triggered_price !== null
          ? "TRIGGERED at " + formatUsd(alertItem.triggered_price)
          : alertItem.status;

      var actionTd = document.createElement("td");
      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "alert-delete-btn";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", function () {
        deleteAlert(alertItem.alert_id);
      });
      actionTd.appendChild(delBtn);

      row.appendChild(coinTd);
      row.appendChild(condTd);
      row.appendChild(statusTd);
      row.appendChild(actionTd);
      elements.alertsList.appendChild(row);
    });
  }

  // Gets a URL from our server and turns the reply into JSON.
  // If the server answers with an error code, we throw an error so that the
  // caller's try/catch handles it.
  async function getJson(url) {
    var response = await fetch(url);
    if (!response.ok) {
      throw new Error("Server returned " + response.status);
    }
    return response.json();
  }

  async function fetchAllData() {
    if (state.isFetching) {
      return;
    }
    state.isFetching = true;

    try {
      // Promise.all starts both requests at the same time, and "await"
      // waits until BOTH have finished.
      var results = await Promise.all([
        getJson("/api/assets"),
        getJson("/api/alerts")
      ]);
      state.assets = results[0];
      state.alerts = results[1];

      if (!state.selectedSymbol && state.assets.length > 0) {
        selectAsset(state.assets[0].symbol);
      } else {
        renderCurrentPrice();
      }

      if (elements.dropdown.classList.contains("open")) {
        var current = getSelectedAsset();
        var label = current ? current.name + " (" + current.symbol + ")" : "";
        var q = elements.searchInput.value === label ? "" : elements.searchInput.value;
        renderDropdown(q);
      }

      renderAlerts();
    } catch (err) {
      elements.priceUpdatedAt.textContent = "Server disconnected - retrying...";
    } finally {
      // Always runs, so the next 1-second refresh is allowed to start.
      state.isFetching = false;
    }
  }

  async function createAlert() {
    if (!state.selectedSymbol) {
      setStatus("Please select a symbol first.", "error");
      return;
    }
    var targetPrice = Number(elements.targetInput.value);
    if (!(targetPrice > 0)) {
      setStatus("Enter a target price greater than 0.", "error");
      return;
    }

    elements.setAlertBtn.disabled = true;

    try {
      var response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: state.selectedSymbol,
          direction: state.direction,
          targetPrice: targetPrice
        })
      });
      var data = await response.json();

      // response.ok is false for 400 / 404 / 500 -- the server's "data.error"
      // explains why (for example "The price is already above ...").
      if (!response.ok) {
        setStatus(data.error || "Could not create alert.", "error");
        return;
      }

      setStatus("Alert #" + data.alertId + " saved!", "success");
      elements.targetInput.value = "";
      elements.percentInput.value = "";
      fetchAllData();
    } catch (err) {
      // Only reached if the server could not be contacted at all.
      setStatus("Error saving alert.", "error");
    } finally {
      elements.setAlertBtn.disabled = false;
    }
  }

  async function deleteAlert(alertId) {
    try {
      var response = await fetch("/api/alerts/" + encodeURIComponent(alertId), { method: "DELETE" });

      if (!response.ok) {
        setStatus("Could not delete alert #" + alertId + ".", "error");
        return;
      }

      setStatus("Alert #" + alertId + " deleted.", "success");
      fetchAllData();
    } catch (err) {
      setStatus("Error deleting alert.", "error");
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    elements.searchInput = document.getElementById("symbol-search");
    elements.dropdown = document.getElementById("symbol-dropdown");
    elements.btnAbove = document.getElementById("btn-above");
    elements.btnBelow = document.getElementById("btn-below");
    elements.targetInput = document.getElementById("target-price-input");
    elements.percentInput = document.getElementById("percent-offset-input");
    elements.symbolName = document.getElementById("selected-symbol-name");
    elements.symbolCode = document.getElementById("selected-symbol-code");
    elements.priceValue = document.getElementById("selected-price-value");
    elements.priceUpdatedAt = document.getElementById("price-updated-at");
    elements.setAlertBtn = document.getElementById("set-alert-btn");
    elements.formStatus = document.getElementById("form-status");
    elements.alertsList = document.getElementById("alerts-list");
    elements.alertsCount = document.getElementById("alerts-count");

    var blurTimer = null;

    elements.searchInput.addEventListener("focus", function () {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      elements.searchInput.select();
      renderDropdown("");
      elements.dropdown.classList.add("open");
    });

    elements.searchInput.addEventListener("input", function () {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      renderDropdown(elements.searchInput.value);
      elements.dropdown.classList.add("open");
    });

    elements.searchInput.addEventListener("blur", function () {
      blurTimer = setTimeout(function () {
        elements.dropdown.classList.remove("open");
        var current = getSelectedAsset();
        if (current) {
          elements.searchInput.value = current.name + " (" + current.symbol + ")";
        }
      }, 120);
    });

    elements.btnAbove.addEventListener("click", function () { setDirection("ABOVE"); });
    elements.btnBelow.addEventListener("click", function () { setDirection("BELOW"); });
    elements.targetInput.addEventListener("input", syncPercentFromTarget);
    elements.percentInput.addEventListener("input", syncTargetFromPercent);
    elements.setAlertBtn.addEventListener("click", createAlert);

    fetchAllData();
    setInterval(fetchAllData, 1000);
  });
})();

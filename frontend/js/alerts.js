(function () {
  var state = {
    assets: [],
    alerts: [],
    selectedSymbol: null,
    conditionType: "CROSSES_ABOVE",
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

  function setConditionType(type) {
    if (type === "BELOW" || type === "CROSSES_BELOW") {
      state.conditionType = "CROSSES_BELOW";
    } else if (type === "PERCENT_CHANGE") {
      state.conditionType = "PERCENT_CHANGE";
    } else {
      state.conditionType = "CROSSES_ABOVE";
    }

    elements.btnAbove.classList.toggle("active", state.conditionType === "CROSSES_ABOVE");
    elements.btnBelow.classList.toggle("active", state.conditionType === "CROSSES_BELOW");
    if (elements.btnPercent) {
      elements.btnPercent.classList.toggle("active", state.conditionType === "PERCENT_CHANGE");
    }

    var isPercentMode = state.conditionType === "PERCENT_CHANGE";
    elements.percentInput.placeholder = isPercentMode ? "% Change (e.g. 5 or -5)" : "% Move (opt)";
    elements.targetInput.disabled = isPercentMode;
    if (isPercentMode) {
      syncTargetFromPercent();
    }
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
    if (state.conditionType === "PERCENT_CHANGE") {
      syncTargetFromPercent();
    } else {
      syncPercentFromTarget();
    }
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
      var labelSpan = document.createElement("span");
      labelSpan.textContent = asset.name + " (" + asset.symbol + ")";
      var priceSpan = document.createElement("span");
      priceSpan.textContent = formatUsd(asset.last_price);
      btn.appendChild(labelSpan);
      btn.appendChild(priceSpan);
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
      if (state.conditionType !== "PERCENT_CHANGE") {
        setConditionType(pct >= 0 ? "CROSSES_ABOVE" : "CROSSES_BELOW");
      }
    }
  }

  function syncPercentFromTarget() {
    if (state.conditionType === "PERCENT_CHANGE") {
      return;
    }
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

  function describeAlert(alertItem) {
    if (alertItem.condition_type === "PERCENT_CHANGE") {
      return Number(alertItem.percent_change) + "% (target " + formatUsd(alertItem.target_price) + ")";
    }
    var word = alertItem.condition_type === "CROSSES_BELOW" ? "BELOW" : "ABOVE";
    return word + " " + formatUsd(alertItem.target_price);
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
      condTd.textContent = describeAlert(alertItem);

      var statusTd = document.createElement("td");
      statusTd.textContent =
        alertItem.status === "TRIGGERED" && alertItem.triggered_price !== null
          ? "TRIGGERED at " + formatUsd(alertItem.triggered_price)
          : alertItem.status;

      var actionTd = document.createElement("td");
      var actionWrap = document.createElement("div");
      actionWrap.className = "action-cell";

      if (alertItem.status !== "TRIGGERED") {
        var nextStatus = alertItem.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
        var toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "alert-delete-btn";
        toggleBtn.textContent = nextStatus === "ACTIVE" ? "Turn on" : "Turn off";
        toggleBtn.addEventListener("click", function () {
          toggleAlertStatus(alertItem.alert_id, nextStatus);
        });
        actionWrap.appendChild(toggleBtn);
      }

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "alert-delete-btn";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", function () {
        deleteAlert(alertItem.alert_id);
      });
      actionWrap.appendChild(delBtn);

      actionTd.appendChild(actionWrap);
      row.appendChild(coinTd);
      row.appendChild(condTd);
      row.appendChild(statusTd);
      row.appendChild(actionTd);
      elements.alertsList.appendChild(row);
    });
  }

  async function getJson(url) {
    var response = await fetch(url);
    if (response.status === 401) {
      location.href = "login.html";
      throw new Error("Please log in");
    }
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
      var results = await Promise.all([
        getJson("/api/assets"),
        getJson("/api/alerts")
      ]);
      state.assets = results[0];
      state.alerts = results[1];

      if (!state.selectedSymbol && state.assets.length > 0) {
        var requested = new URLSearchParams(location.search).get("symbol");
        var initial = requested && state.assets.some(function (a) { return a.symbol === requested.toUpperCase(); })
          ? requested.toUpperCase()
          : state.assets[0].symbol;
        selectAsset(initial);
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
      if (err.message !== "Please log in") {
        elements.priceUpdatedAt.textContent = "Server disconnected - retrying...";
      }
    } finally {
      state.isFetching = false;
    }
  }

  async function createAlert() {
    if (!state.selectedSymbol) {
      setStatus("Please select a symbol first.", "error");
      return;
    }

    var body = {
      symbol: state.selectedSymbol,
      conditionType: state.conditionType
    };

    if (state.conditionType === "PERCENT_CHANGE") {
      var pct = Number(elements.percentInput.value);
      if (!elements.percentInput.value.trim() || !Number.isFinite(pct) || pct === 0) {
        setStatus("Enter a non-zero % change (e.g. 5 or -5).", "error");
        return;
      }
      body.percentChange = pct;
    } else {
      var targetPrice = Number(elements.targetInput.value);
      if (!(targetPrice > 0)) {
        setStatus("Enter a target price greater than 0.", "error");
        return;
      }
      body.targetPrice = targetPrice;
    }

    elements.setAlertBtn.disabled = true;

    try {
      var response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      if (response.status === 401) {
        location.href = "login.html";
        return;
      }
      var data = await response.json();

      if (!response.ok) {
        setStatus(data.error || "Could not create alert.", "error");
        return;
      }

      setStatus("Alert #" + data.alertId + " saved!", "success");
      elements.targetInput.value = "";
      elements.percentInput.value = "";
      fetchAllData();
    } catch (err) {
      setStatus("Error saving alert.", "error");
    } finally {
      elements.setAlertBtn.disabled = false;
    }
  }

  async function toggleAlertStatus(alertId, nextStatus) {
    try {
      var response = await fetch("/api/alerts/" + encodeURIComponent(alertId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus })
      });
      if (response.status === 401) {
        location.href = "login.html";
        return;
      }
      if (!response.ok) {
        var data = await response.json();
        setStatus(data.error || "Could not update alert #" + alertId + ".", "error");
        return;
      }
      setStatus("Alert #" + alertId + " set to " + nextStatus + ".", "success");
      fetchAllData();
    } catch (err) {
      setStatus("Error updating alert.", "error");
    }
  }

  async function deleteAlert(alertId) {
    try {
      var response = await fetch("/api/alerts/" + encodeURIComponent(alertId), { method: "DELETE" });
      if (response.status === 401) {
        location.href = "login.html";
        return;
      }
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
    elements.btnPercent = document.getElementById("btn-percent");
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

    elements.btnAbove.addEventListener("click", function () { setConditionType("CROSSES_ABOVE"); });
    elements.btnBelow.addEventListener("click", function () { setConditionType("CROSSES_BELOW"); });
    if (elements.btnPercent) {
      elements.btnPercent.addEventListener("click", function () { setConditionType("PERCENT_CHANGE"); });
    }
    elements.targetInput.addEventListener("input", syncPercentFromTarget);
    elements.percentInput.addEventListener("input", syncTargetFromPercent);
    elements.setAlertBtn.addEventListener("click", createAlert);

    fetchAllData();
    setInterval(fetchAllData, 1000);
  });
})();

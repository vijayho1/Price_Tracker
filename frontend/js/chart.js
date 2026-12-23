// Binance Spot-style candlestick & volume chart with click and drag-range alerts.
// Uses real klines & 24h ticker stats from Binance (data-api.binance.vision).
(function () {
  const state = {
    assets: [],
    symbol: "BTCUSDT",
    range: "1D",
    mode: "click", // "click" or "range"
    loggedIn: false,
    alerts: [],
    lastCandle: null,
    livePrice: null,
    selectedPrice: null,
    direction: "CROSSES_ABOVE", // "CROSSES_ABOVE" | "CROSSES_BELOW" | "BOTH"
    isDragging: false,
    dragStartPrice: null,
    rangeHigh: null,
    rangeLow: null,
    chart: null,
    candleSeries: null,
    volumeSeries: null,
    previewLine: null,
    alertLines: [],
  };

  const el = {};

  function roundPrice(price) {
    const num = Number(price);
    if (!Number.isFinite(num) || num <= 0) return 0;
    const decimals = num >= 100 ? 2 : num >= 1 ? 4 : 6;
    return Number(num.toFixed(decimals));
  }

  function formatCompact(num) {
    if (!Number.isFinite(num)) return "--";
    if (num >= 1e9) return (num / 1e9).toFixed(2) + "B";
    if (num >= 1e6) return (num / 1e6).toFixed(2) + "M";
    if (num >= 1e3) return (num / 1e3).toFixed(2) + "K";
    return num.toFixed(2);
  }

  function formatDelta(target) {
    if (!state.livePrice || !(target > 0)) return "";
    const pct = ((target - state.livePrice) / state.livePrice) * 100;
    const sign = pct >= 0 ? "+" : "";
    return `${sign}${pct.toFixed(2)}% vs live price`;
  }

  function updateLegend(bar, vol) {
    if (!bar) {
      el.ohlcLegend.textContent = "Binance Candlestick Chart · Hover for OHLCV";
      return;
    }
    const cls = bar.close >= bar.open ? "up" : "down";
    el.ohlcLegend.replaceChildren();
    const parts = [
      ["Open: ", money(bar.open)],
      ["  High: ", money(bar.high)],
      ["  Low: ", money(bar.low)],
      ["  Close: ", money(bar.close)],
      ["  Vol: ", formatCompact(Number(vol ?? bar.volume ?? 0))],
    ];
    for (const [label, val] of parts) {
      el.ohlcLegend.append(label);
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = val;
      el.ohlcLegend.append(span);
    }
  }

  // ---- Initialize Binance-styled candlestick + volume chart ----
  function initChart() {
    el.chart = document.getElementById("binance-chart");

    state.chart = LightweightCharts.createChart(el.chart, {
      layout: {
        background: { color: "#161a1e" },
        textColor: "#848e9c",
        attributionLogo: false, // Clean Binance UI without TradingView watermark
      },
      grid: {
        vertLines: { color: "#1f242c" },
        horzLines: { color: "#1f242c" },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: "#848e9c", labelBackgroundColor: "#2b3139" },
        horzLine: { color: "#848e9c", labelBackgroundColor: "#2b3139" },
      },
      rightPriceScale: {
        borderColor: "#2b3139",
        scaleMargins: { top: 0.08, bottom: 0.24 }, // Room for volume bars underneath
      },
      timeScale: {
        borderColor: "#2b3139",
        timeVisible: true,
        secondsVisible: false,
      },
    });

    // Binance Spot candle colors (#0ecb81 green, #f6465d red)
    state.candleSeries = state.chart.addCandlestickSeries({
      upColor: "#0ecb81",
      downColor: "#f6465d",
      borderVisible: false,
      wickUpColor: "#0ecb81",
      wickDownColor: "#f6465d",
    });

    // Volume histogram at bottom (classic Binance Spot style)
    state.volumeSeries = state.chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    state.volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    state.chart.subscribeCrosshairMove(function (param) {
      if (!param || !param.seriesData) return;
      const bar = param.seriesData.get(state.candleSeries);
      const volBar = param.seriesData.get(state.volumeSeries);
      if (bar) {
        updateLegend(bar, volBar ? volBar.value : undefined);
      } else if (state.lastCandle) {
        updateLegend(state.lastCandle, state.lastCandle.volume);
      }
    });

    state.chart.subscribeClick(function (param) {
      if (state.mode !== "click" || !param || !param.point) return;
      const price = state.candleSeries.coordinateToPrice(param.point.y);
      if (price === null || !(price > 0)) return;
      pickSinglePrice(roundPrice(price));
    });

    state.chart.timeScale().subscribeVisibleTimeRangeChange(positionRangeOverlay);

    const resizeObserver = new ResizeObserver(function () {
      state.chart.applyOptions({
        width: el.stage.clientWidth,
        height: el.stage.clientHeight,
      });
      positionRangeOverlay();
    });
    resizeObserver.observe(el.stage);

    setupRangeDragHandlers();
  }

  // ---- Selection modes (Click Price vs Drag Price Range) ----
  function setMode(nextMode) {
    state.mode = nextMode;
    const isRange = nextMode === "range";

    el.modeClickBtn.classList.toggle("active", !isRange);
    el.modeRangeBtn.classList.toggle("range-active", isRange);
    el.stage.classList.toggle("range-mode", isRange);

    state.chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: !isRange,
        horzTouchDrag: !isRange,
        vertTouchDrag: !isRange,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
      },
    });

    el.hint.textContent = isRange
      ? "Drag vertically to highlight a price range, then choose ABOVE, BELOW, or BOTH."
      : "Click any price level to set an alert, or switch to Select Price Range to drag a high/low zone.";
  }

  function clearPreviewLine() {
    if (state.previewLine) {
      state.candleSeries.removePriceLine(state.previewLine);
      state.previewLine = null;
    }
  }

  function clearSelection() {
    state.selectedPrice = null;
    state.rangeHigh = null;
    state.rangeLow = null;
    state.isDragging = false;
    state.dragStartPrice = null;
    clearPreviewLine();
    el.rangeOverlay.hidden = true;
    el.alertControls.hidden = true;
    el.clearBtn.hidden = true;
    el.dirBothBtn.hidden = true;
    el.targetInput.hidden = false;
    el.alertBar.classList.remove("highlight");
    el.selectionLabel.textContent = "Click on the Binance chart (or drag a price range) to pick your alert price.";
    el.selectionDelta.textContent = "";
    showStatus("", "");
  }

  function setDirection(dir) {
    state.direction = dir;
    el.dirAboveBtn.classList.toggle("active", dir === "CROSSES_ABOVE");
    el.dirBelowBtn.classList.toggle("active", dir === "CROSSES_BELOW");
    el.dirBothBtn.classList.toggle("active", dir === "BOTH");

    if (state.rangeHigh !== null && state.rangeLow !== null) {
      if (dir === "CROSSES_ABOVE") {
        el.selectionDelta.textContent = `Triggers ABOVE ${money(state.rangeHigh)} (${formatDelta(state.rangeHigh)})`;
      } else if (dir === "CROSSES_BELOW") {
        el.selectionDelta.textContent = `Triggers BELOW ${money(state.rangeLow)} (${formatDelta(state.rangeLow)})`;
      } else {
        el.selectionDelta.textContent = `Creates 2 alerts: ABOVE ${money(state.rangeHigh)} & BELOW ${money(state.rangeLow)}`;
      }
    }
    updatePreviewLineColor();
  }

  function updatePreviewLineColor() {
    if (!state.previewLine || !state.selectedPrice) return;
    const isAbove = state.direction === "CROSSES_ABOVE";
    state.previewLine.applyOptions({
      color: isAbove ? "#0ecb81" : "#f6465d",
      title: `${isAbove ? "ABOVE" : "BELOW"} ${money(state.selectedPrice)}`,
      price: state.selectedPrice,
    });
  }

  function pickSinglePrice(price) {
    state.rangeHigh = null;
    state.rangeLow = null;
    el.rangeOverlay.hidden = true;
    el.dirBothBtn.hidden = true;
    el.targetInput.hidden = false;

    state.selectedPrice = price;
    el.targetInput.value = String(price);
    el.alertControls.hidden = false;
    el.clearBtn.hidden = false;
    el.alertBar.classList.add("highlight");
    el.selectionLabel.textContent = `Selected target for ${state.symbol}:`;
    el.selectionDelta.textContent = formatDelta(price);

    const suggested = state.livePrice && price < state.livePrice ? "CROSSES_BELOW" : "CROSSES_ABOVE";
    setDirection(suggested);

    clearPreviewLine();
    state.previewLine = state.candleSeries.createPriceLine({
      price: price,
      color: suggested === "CROSSES_ABOVE" ? "#0ecb81" : "#f6465d",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      axisLabelVisible: true,
      title: `${suggested === "CROSSES_ABOVE" ? "ABOVE" : "BELOW"} ${money(price)}`,
    });

    showStatus("", "");
  }

  function positionRangeOverlay() {
    if (state.rangeHigh === null || state.rangeLow === null) {
      el.rangeOverlay.hidden = true;
      return;
    }

    const yHigh = state.candleSeries.priceToCoordinate(state.rangeHigh);
    const yLow = state.candleSeries.priceToCoordinate(state.rangeLow);
    if (yHigh === null || yLow === null) {
      el.rangeOverlay.hidden = true;
      return;
    }

    const top = Math.min(yHigh, yLow);
    const height = Math.max(Math.abs(yLow - yHigh), 6);
    el.rangeOverlay.style.top = `${top}px`;
    el.rangeOverlay.style.height = `${height}px`;
    el.rangeHighTag.textContent = `HIGH ${money(state.rangeHigh)}`;
    el.rangeLowTag.textContent = `LOW ${money(state.rangeLow)}`;
    el.rangeOverlay.hidden = false;
  }

  function finishRangeSelection(p1, p2) {
    const high = roundPrice(Math.max(p1, p2));
    const low = roundPrice(Math.min(p1, p2));
    if (!(high > 0) || !(low > 0)) return;

    if (Math.abs(high - low) / high < 0.0002) {
      pickSinglePrice(high);
      return;
    }

    clearPreviewLine();
    state.selectedPrice = null;
    state.rangeHigh = high;
    state.rangeLow = low;

    el.targetInput.hidden = true;
    el.dirBothBtn.hidden = false;
    el.alertControls.hidden = false;
    el.clearBtn.hidden = false;
    el.alertBar.classList.add("highlight");
    el.selectionLabel.textContent = `Selected range: ${money(low)} – ${money(high)}  ·  Trigger when price goes:`;

    setDirection("BOTH");
    positionRangeOverlay();
    showStatus("", "");
  }

  function setupRangeDragHandlers() {
    function getY(event) {
      const rect = el.stage.getBoundingClientRect();
      return Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    }

    el.stage.addEventListener("mousedown", function (event) {
      if (state.mode !== "range" || event.button !== 0) return;
      const price = state.candleSeries.coordinateToPrice(getY(event));
      if (price === null || !(price > 0)) return;

      state.isDragging = true;
      state.dragStartPrice = price;
      state.rangeHigh = roundPrice(price);
      state.rangeLow = roundPrice(price);
      positionRangeOverlay();
    });

    window.addEventListener("mousemove", function (event) {
      if (!state.isDragging) return;
      const price = state.candleSeries.coordinateToPrice(getY(event));
      if (price === null || !(price > 0)) return;

      state.rangeHigh = roundPrice(Math.max(state.dragStartPrice, price));
      state.rangeLow = roundPrice(Math.min(state.dragStartPrice, price));
      positionRangeOverlay();
    });

    window.addEventListener("mouseup", function (event) {
      if (!state.isDragging) return;
      state.isDragging = false;
      const endPrice = state.candleSeries.coordinateToPrice(getY(event));
      if (endPrice === null || !(endPrice > 0)) {
        positionRangeOverlay();
        return;
      }
      finishRangeSelection(state.dragStartPrice, endPrice);
    });
  }

  // ---- Permanent price lines for active alerts on this coin ----
  function renderAlertLines() {
    for (const line of state.alertLines) {
      state.candleSeries.removePriceLine(line);
    }
    state.alertLines = [];

    const coinAlerts = state.alerts.filter((a) => a.symbol === state.symbol && a.status === "ACTIVE");
    for (const alert of coinAlerts) {
      const isUp =
        alert.condition_type === "CROSSES_ABOVE" ||
        (alert.condition_type === "PERCENT_CHANGE" && Number(alert.percent_change) > 0);
      const line = state.candleSeries.createPriceLine({
        price: Number(alert.target_price),
        color: isUp ? "#0ecb81" : "#f6465d",
        lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Solid,
        axisLabelVisible: true,
        title: `Alert #${alert.alert_id} ${isUp ? "ABOVE" : "BELOW"}`,
      });
      state.alertLines.push(line);
    }
  }

  function renderAlertsTable() {
    el.alertsSymbolLabel.textContent = state.symbol;
    const coinAlerts = state.alerts.filter((a) => a.symbol === state.symbol);
    el.alertsCount.textContent = String(coinAlerts.length);

    if (!state.loggedIn) {
      fillTable([], "Log in to view and manage alerts on the chart.", 3);
      return;
    }

    fillTable(
      coinAlerts.map(function (alert) {
        const desc =
          alert.condition_type === "PERCENT_CHANGE"
            ? `${Number(alert.percent_change)}% (target ${money(alert.target_price)})`
            : `${alert.condition_type === "CROSSES_BELOW" ? "BELOW" : "ABOVE"} ${money(alert.target_price)}`;

        const statusText =
          alert.status === "TRIGGERED" && alert.triggered_price !== null
            ? `TRIGGERED at ${money(alert.triggered_price)}`
            : alert.status;

        const actions = [];
        if (alert.status !== "TRIGGERED") {
          const nextStatus = alert.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
          actions.push(
            button(nextStatus === "ACTIVE" ? "Turn on" : "Turn off", async function () {
              await api("PATCH", `/api/alerts/${alert.alert_id}`, { status: nextStatus });
              showStatus(`Alert #${alert.alert_id} set to ${nextStatus}.`, "success");
              await loadAlerts();
            })
          );
        }
        actions.push(
          button("Delete", async function () {
            await api("DELETE", `/api/alerts/${alert.alert_id}`);
            showStatus(`Alert #${alert.alert_id} deleted.`, "success");
            await loadAlerts();
          })
        );
        return [desc, statusText, actions];
      }),
      `No alerts set for ${state.symbol} yet. Click the chart above to create one.`,
      3
    );
  }

  // ---- Save alert(s) to the same backend /api/alerts route ----
  async function saveChartAlert() {
    if (!state.loggedIn) {
      location.href = "login.html";
      return;
    }

    el.saveBtn.disabled = true;
    try {
      const payloads = [];
      if (state.rangeHigh !== null && state.rangeLow !== null) {
        if (state.direction === "CROSSES_ABOVE" || state.direction === "BOTH") {
          payloads.push({ symbol: state.symbol, conditionType: "CROSSES_ABOVE", targetPrice: state.rangeHigh });
        }
        if (state.direction === "CROSSES_BELOW" || state.direction === "BOTH") {
          payloads.push({ symbol: state.symbol, conditionType: "CROSSES_BELOW", targetPrice: state.rangeLow });
        }
      } else {
        const targetPrice = Number(el.targetInput.value);
        if (!(targetPrice > 0)) {
          showStatus("Pick or enter a target price greater than 0.", "error");
          return;
        }
        payloads.push({
          symbol: state.symbol,
          conditionType: state.direction === "CROSSES_BELOW" ? "CROSSES_BELOW" : "CROSSES_ABOVE",
          targetPrice: targetPrice,
        });
      }

      const createdIds = [];
      for (const body of payloads) {
        const res = await api("POST", "/api/alerts", body);
        createdIds.push("#" + res.alertId);
      }

      clearSelection();
      showStatus(`Alert${createdIds.length > 1 ? "s" : ""} ${createdIds.join(", ")} saved!`, "success");
      await loadAlerts();
    } catch (err) {
      showStatus(err.message, "error");
    } finally {
      el.saveBtn.disabled = false;
    }
  }

  // ---- Data loaders ----
  async function loadAssets() {
    const coins = await api("GET", "/api/assets");
    state.assets = coins;
    el.symbolSelect.replaceChildren();
    for (const coin of coins) {
      el.symbolSelect.appendChild(new Option(`${coin.symbol.replace("USDT", "/USDT")} · ${coin.name}`, coin.symbol));
    }

    const fromUrl = (new URLSearchParams(location.search).get("symbol") || "").toUpperCase();
    state.symbol = fromUrl && coins.some((c) => c.symbol === fromUrl) ? fromUrl : coins[0].symbol;
    el.symbolSelect.value = state.symbol;
  }

  async function loadStats() {
    try {
      const s = await fetch(`/api/assets/${encodeURIComponent(state.symbol)}/stats`).then((r) =>
        r.ok ? r.json() : null
      );
      if (!s) return;

      const isUp = s.priceChangePercent >= 0;
      const sign = isUp ? "+" : "";
      el.statChange.textContent = `${sign}${s.priceChangePercent.toFixed(2)}%`;
      el.statChange.className = `binance-stat-val ${isUp ? "up" : "down"}`;
      el.statHigh.textContent = money(s.highPrice);
      el.statLow.textContent = money(s.lowPrice);
      el.statVol.textContent = formatCompact(s.quoteVolume);
      el.livePrice.classList.toggle("down", !isUp);
    } catch {}
  }

  async function loadCandles() {
    el.liveMeta.textContent = "Binance Spot · Loading...";
    try {
      const candles = await api(
        "GET",
        `/api/assets/${encodeURIComponent(state.symbol)}/chart?range=${encodeURIComponent(state.range)}`
      );
      state.candleSeries.setData(candles);
      state.volumeSeries.setData(
        candles.map((c) => ({
          time: c.time,
          value: Number(c.volume || 0),
          color: c.close >= c.open ? "rgba(14, 203, 129, 0.45)" : "rgba(246, 70, 93, 0.45)",
        }))
      );
      state.lastCandle = candles.length > 0 ? Object.assign({}, candles[candles.length - 1]) : null;
      if (state.lastCandle) updateLegend(state.lastCandle, state.lastCandle.volume);
      state.chart.timeScale().fitContent();
      positionRangeOverlay();
      await Promise.all([loadLivePrice(), loadStats()]);
    } catch (err) {
      el.liveMeta.textContent = "Could not load Binance chart.";
      showStatus(err.message, "error");
    }
  }

  async function loadLivePrice() {
    try {
      const asset = await fetch(`/api/assets/${encodeURIComponent(state.symbol)}`).then((r) =>
        r.ok ? r.json() : null
      );
      if (!asset || asset.last_price === null) return;

      const price = Number(asset.last_price);
      state.livePrice = price;
      el.livePrice.textContent = money(price);
      el.liveMeta.textContent = asset.last_price_at
        ? `Binance Spot · ${new Date(asset.last_price_at).toLocaleTimeString()}`
        : "Binance Spot · Live";

      if (state.lastCandle) {
        state.lastCandle.close = price;
        state.lastCandle.high = Math.max(state.lastCandle.high, price);
        state.lastCandle.low = Math.min(state.lastCandle.low, price);
        state.candleSeries.update(state.lastCandle);
      }

      if (state.selectedPrice) {
        el.selectionDelta.textContent = formatDelta(state.selectedPrice);
      }
    } catch {}
  }

  async function loadAlerts() {
    try {
      const me = await fetch("/api/me").then((r) => (r.ok ? r.json() : null));
      state.loggedIn = Boolean(me && me.loggedIn);
      if (!state.loggedIn) {
        state.alerts = [];
        renderAlertLines();
        renderAlertsTable();
        return;
      }

      state.alerts = await fetch("/api/alerts").then((r) => (r.ok ? r.json() : []));
      renderAlertLines();
      renderAlertsTable();
    } catch {}
  }

  document.addEventListener("DOMContentLoaded", async function () {
    el.symbolSelect = document.getElementById("symbol-select");
    el.livePrice = document.getElementById("live-price");
    el.liveMeta = document.getElementById("live-meta");
    el.statChange = document.getElementById("stat-change");
    el.statHigh = document.getElementById("stat-high");
    el.statLow = document.getElementById("stat-low");
    el.statVol = document.getElementById("stat-vol");
    el.ohlcLegend = document.getElementById("ohlc-legend");
    el.hint = document.getElementById("chart-hint");
    el.stage = document.getElementById("chart-stage");
    el.rangeOverlay = document.getElementById("range-overlay");
    el.rangeHighTag = document.getElementById("range-high-tag");
    el.rangeLowTag = document.getElementById("range-low-tag");
    el.modeClickBtn = document.getElementById("mode-click-btn");
    el.modeRangeBtn = document.getElementById("mode-range-btn");
    el.clearBtn = document.getElementById("clear-selection-btn");
    el.alertBar = document.getElementById("chart-alert-bar");
    el.selectionLabel = document.getElementById("selection-label");
    el.selectionDelta = document.getElementById("selection-delta");
    el.alertControls = document.getElementById("alert-controls");
    el.targetInput = document.getElementById("chart-target-input");
    el.dirAboveBtn = document.getElementById("dir-above-btn");
    el.dirBelowBtn = document.getElementById("dir-below-btn");
    el.dirBothBtn = document.getElementById("dir-both-btn");
    el.saveBtn = document.getElementById("chart-save-alert-btn");
    el.alertsSymbolLabel = document.getElementById("alerts-symbol-label");
    el.alertsCount = document.getElementById("alerts-count");

    initChart();

    el.symbolSelect.addEventListener("change", async function () {
      state.symbol = el.symbolSelect.value;
      const url = new URL(location.href);
      url.searchParams.set("symbol", state.symbol);
      history.replaceState(null, "", url);
      clearSelection();
      await loadCandles();
      await loadAlerts();
    });

    document.querySelectorAll("#range-buttons button").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        state.range = btn.dataset.range;
        document.querySelectorAll("#range-buttons button").forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
        await loadCandles();
      });
    });

    el.modeClickBtn.addEventListener("click", function () { setMode("click"); });
    el.modeRangeBtn.addEventListener("click", function () { setMode("range"); });
    el.clearBtn.addEventListener("click", clearSelection);

    el.dirAboveBtn.addEventListener("click", function () { setDirection("CROSSES_ABOVE"); });
    el.dirBelowBtn.addEventListener("click", function () { setDirection("CROSSES_BELOW"); });
    el.dirBothBtn.addEventListener("click", function () { setDirection("BOTH"); });

    el.targetInput.addEventListener("input", function () {
      const val = Number(el.targetInput.value);
      if (val > 0) {
        state.selectedPrice = val;
        el.selectionDelta.textContent = formatDelta(val);
        updatePreviewLineColor();
      }
    });

    el.saveBtn.addEventListener("click", saveChartAlert);

    await loadAssets();
    await loadCandles();
    await loadAlerts();

    setInterval(loadLivePrice, 3000);
    setInterval(loadStats, 10000);
    setInterval(loadAlerts, 5000);
  });
})();

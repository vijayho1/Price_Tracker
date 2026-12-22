// ===========================================================================
// BINANCE
//
// Gets crypto prices from Binance's free public API. No API key needed.
// Uses fetch(), which is built into Node 18 and newer.
//
// These functions are "async", so they return a Promise. Whoever calls them
// uses "await" to get the result, and try/catch to handle errors.
// If something goes wrong here, we "throw" an error and let the caller
// decide what to do about it.
// ===========================================================================

const BINANCE_URL = "https://data-api.binance.vision";

/**
 * Gets the current price of every coin on Binance.
 *
 * Returns an object like:
 *   { BTCUSDT: 60123.45, ETHUSDT: 3012.10, ... }
 */
async function getAllPrices() {
  const response = await fetch(BINANCE_URL + "/api/v3/ticker/price");

  // fetch() only fails by itself if there is no internet. If Binance answers
  // with an error code (like 429 "too many requests"), we must check it.
  if (!response.ok) {
    throw new Error("Binance returned HTTP " + response.status);
  }

  // Binance sends a list: [{ symbol: "BTCUSDT", price: "60123.45" }, ...]
  // We turn it into an object so we can look prices up by symbol.
  const rows = await response.json();

  const prices = {};
  for (const row of rows) {
    prices[row.symbol] = Number(row.price);
  }
  return prices;
}

/**
 * Gets past prices for drawing a chart.
 *
 * range is one of "1D", "1W", "1M", "1Y".
 * Returns a list like: [{ time, open, high, low, close }, ...]
 */
const CHART_RANGES = {
  "1D": { interval: "15m", limit: 96 },  // 96 x 15 minutes = 1 day
  "1W": { interval: "1h", limit: 168 },  // 168 hours = 1 week
  "1M": { interval: "4h", limit: 180 },  // 180 x 4 hours = 30 days
  "1Y": { interval: "1d", limit: 365 },  // 365 days
};

async function getChart(symbol, range) {
  const settings = CHART_RANGES[range];

  const url = BINANCE_URL + "/api/v3/klines?symbol=" + symbol +
    "&interval=" + settings.interval + "&limit=" + settings.limit;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Binance returned HTTP " + response.status);
  }

  const rows = await response.json();

  // Each row from Binance is a list: [openTime, open, high, low, close, ...]
  return rows.map(function (row) {
    return {
      time: Math.floor(row[0] / 1000), // milliseconds -> seconds
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
    };
  });
}

module.exports = {
  getAllPrices: getAllPrices,
  getChart: getChart,
  CHART_RANGES: CHART_RANGES,
};

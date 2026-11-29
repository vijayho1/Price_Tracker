// ===========================================================================
// BINANCE
//
// Gets crypto prices from Binance's free public API. No API key needed.
// Uses fetch(), which is built into Node 18 and newer.
// ===========================================================================

const BINANCE_URL = "https://api.binance.com";

/**
 * Gets the current price of every coin on Binance.
 *
 * Calls back with an object like:
 *   { BTCUSDT: 60123.45, ETHUSDT: 3012.10, ... }
 */
function getAllPrices(callback) {
  fetch(BINANCE_URL + "/api/v3/ticker/price")
    .then(function (response) {
      return response.json();
    })
    .then(function (rows) {
      // Binance sends a list: [{ symbol: "BTCUSDT", price: "60123.45" }, ...]
      // We turn it into an object so we can look prices up by symbol.
      const prices = {};
      rows.forEach(function (row) {
        prices[row.symbol] = Number(row.price);
      });
      callback(null, prices);
    })
    .catch(function (err) {
      callback(err);
    });
}

/**
 * Gets past prices for drawing a chart.
 *
 * range is one of "1D", "1W", "1M", "1Y".
 * Calls back with a list like: [{ time, open, high, low, close }, ...]
 */
const CHART_RANGES = {
  "1D": { interval: "15m", limit: 96 },  // 96 x 15 minutes = 1 day
  "1W": { interval: "1h", limit: 168 },  // 168 hours = 1 week
  "1M": { interval: "4h", limit: 180 },  // 180 x 4 hours = 30 days
  "1Y": { interval: "1d", limit: 365 },  // 365 days
};

function getChart(symbol, range, callback) {
  const settings = CHART_RANGES[range];

  const url = BINANCE_URL + "/api/v3/klines?symbol=" + symbol +
    "&interval=" + settings.interval + "&limit=" + settings.limit;

  fetch(url)
    .then(function (response) {
      return response.json();
    })
    .then(function (rows) {
      // Each row from Binance is a list: [openTime, open, high, low, close, ...]
      const candles = rows.map(function (row) {
        return {
          time: Math.floor(row[0] / 1000), // milliseconds -> seconds
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
        };
      });
      callback(null, candles);
    })
    .catch(function (err) {
      callback(err);
    });
}

module.exports = {
  getAllPrices: getAllPrices,
  getChart: getChart,
  CHART_RANGES: CHART_RANGES,
};

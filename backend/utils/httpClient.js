/**
 * HTTP CLIENT
 *
 * One small helper for fetching JSON from an outside website (for us, always
 * Binance).
 *
 * THIS IS THE ONLY FILE IN THE PROJECT THAT USES .then()
 *
 * Node's built-in fetch() does not take a callback -- it returns something
 * called a Promise, which you read with .then(). Every other part of this
 * backend uses the callback style from our course notes:
 *
 *     doSomething(input, function (err, result) { ... })
 *
 * Rather than spread two different styles across the codebase, this file
 * converts Promise-style into callback-style once, here. After this, every
 * call to Binance looks exactly like a database query.
 *
 * Called by: services/marketDataService.js
 * Depends on: nothing (fetch is built into Node 18+)
 */

// Give up on a request after 8 seconds. Without a timeout, a request to a
// hanging server waits forever -- and in the price worker that would freeze
// the monitoring loop permanently.
const REQUEST_TIMEOUT_MS = 8000;

/**
 * Fetches a URL and hands back the parsed JSON.
 *
 * @param {string}   url       full URL to fetch
 * @param {function} callback  called as callback(err, data)
 *                             err is null on success, an Error on failure
 *
 * Fails (calls back with an error) when:
 *   - the network is unreachable
 *   - the request takes longer than REQUEST_TIMEOUT_MS
 *   - the server answers with any status other than 2xx
 *   - the response body is not valid JSON
 */
function getJson(url, callback) {
  // "called" guards against calling the callback twice. If the timeout fires
  // at almost the same moment the response arrives, both paths could run.
  // Calling a callback twice causes bugs that are very hard to track down.
  let called = false;
  function done(err, data) {
    if (called) return;
    called = true;
    callback(err, data);
  }

  fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .then(function (response) {
      /**
       * Binance tells us how much of our rate limit we have used, in a
       * response header, on every single request. Logging it means the limit
       * is something we can SEE rather than something we hope about.
       *
       * Our budget is about 6000 "weight" per minute. Asking for every
       * price costs 4. So this number should stay very small -- if it ever
       * climbs, something is fetching far more often than intended.
       */
      const usedWeight = response.headers.get("x-mbx-used-weight-1m");
      if (usedWeight && Number(usedWeight) > 1000) {
        console.warn("Binance rate limit usage is high: " + usedWeight + "/6000 per minute");
      }

      // 429 = "you are asking too often, slow down".
      // 418 = "you ignored the 429s, your IP is temporarily banned".
      // Retrying straight after a 429 is exactly how you earn a 418, so we
      // report the problem and let the caller skip this round instead.
      if (response.status === 429 || response.status === 418) {
        throw new Error("Binance rate limit hit (HTTP " + response.status + ") -- backing off");
      }

      if (!response.ok) {
        throw new Error("Binance returned HTTP " + response.status);
      }

      return response.json();
    })
    .then(function (data) {
      done(null, data);
    })
    .catch(function (err) {
      // A timeout arrives here as a TimeoutError. Rename it to something a
      // person reading the logs at 2am will understand immediately.
      if (err.name === "TimeoutError") {
        return done(new Error("Request timed out after " + REQUEST_TIMEOUT_MS + "ms: " + url));
      }
      done(err);
    });
}

module.exports = {
  getJson: getJson,
};

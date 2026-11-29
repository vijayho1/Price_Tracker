/**
 * ALERT EVALUATION
 *
 * Decides whether a price alert should fire. This is the single most
 * important rule in the whole project.
 *
 * It deliberately touches NOTHING. No database, no network, no Express. You
 * hand it an alert and two prices, it hands back true or false. That makes it
 * trivially testable (see alertEvaluation.test.js), and it means a bug in the
 * core rule can never be caused by something unrelated like a slow query.
 *
 * ------------------------------------------------------------------------
 * WHY WE COMPARE TWO PRICES AND NOT ONE
 *
 * The obvious way to check "alert me above 60,000" is to look at the price
 * and ask "is it above 60,000?". That is wrong, and the reason is worth
 * understanding because it shapes the whole design.
 *
 * If the price is already 65,000 when the alert is created, a one-price check
 * fires instantly -- even though nothing happened. The user wanted to know
 * about an EVENT (the moment it goes past), not a STATE (it happens to be
 * above).
 *
 * So we compare the previous price to the current one:
 *
 *     previous = 59,800   current = 60,200   target = 60,000
 *     previous <  target  AND  current >= target   ->  it crossed
 *
 * This also explains why we never need to witness the exact moment. We do not
 * see every price -- we take samples. But if it was below a second ago and is
 * above now, it MUST have passed through the target in between. We INFER the
 * crossing rather than observing it, and that inference is correct no matter
 * how far apart the samples are.
 *
 * (And it is precisely why "touches exactly 60,000" was dropped. You cannot
 * infer a touch -- the price can reach a value and leave between two samples.
 * Touching has to be witnessed, and we cannot promise to witness it.)
 * ------------------------------------------------------------------------
 *
 * Called by: workers/priceMonitorWorker.js
 * Depends on: nothing
 */

/**
 * Works out which way an alert is watching.
 *
 * Percentage alerts were already turned into an absolute target price when
 * they were created, so all that is left is the direction: a rise is a
 * crossing upwards, a fall is a crossing downwards.
 *
 * This is why there are three conditions in the interface but only two
 * comparisons below.
 *
 * @param {object} alert  a row from the alerts table
 * @returns {string} "ABOVE" or "BELOW"
 */
function resolveDirection(alert) {
  if (alert.condition_type === "CROSSES_ABOVE") {
    return "ABOVE";
  }
  if (alert.condition_type === "CROSSES_BELOW") {
    return "BELOW";
  }

  // PERCENT_CHANGE: positive means the user is waiting for a rise.
  return Number(alert.percent_change) > 0 ? "ABOVE" : "BELOW";
}

/**
 * Has this alert's condition been met between two consecutive prices?
 *
 * @param {object} alert          row from alerts (condition_type, target_price,
 *                                percent_change)
 * @param {number} previousPrice  the earlier sample
 * @param {number} currentPrice   the later sample
 * @returns {boolean} true if the alert should fire
 */
function hasTriggered(alert, previousPrice, currentPrice) {
  const target = Number(alert.target_price);

  // Guard against bad data rather than producing a confidently wrong answer.
  // Any comparison involving NaN is false, so a missing price would quietly
  // mean "did not trigger" with no indication anything was wrong.
  if (!Number.isFinite(previousPrice) || !Number.isFinite(currentPrice) || !Number.isFinite(target)) {
    return false;
  }

  if (resolveDirection(alert) === "ABOVE") {
    // Strictly below before, at or above now.
    //
    // The "strictly" matters. If we used <= here, an alert whose target
    // exactly equals the current price would fire again on every single tick
    // where the price did not move, because "equal then equal" would count
    // as a crossing every time.
    return previousPrice < target && currentPrice >= target;
  }

  return previousPrice > target && currentPrice <= target;
}

/**
 * Walks a run of price samples and reports the first crossing it finds.
 *
 * THIS IS THE PART THAT CATCHES BRIEF MOVES.
 *
 * We fetch prices every second but evaluate once a minute. If we only
 * compared the price now against the price a minute ago, a move like this
 * would be completely missed:
 *
 *     10:00:00   59,000     <- a minute ago
 *     10:00:30   61,000     <- crossed 60,000 here
 *     10:01:00   59,500     <- now
 *
 * First against last: 59,000 -> 59,500, no crossing. But the price really did
 * go above 60,000, and the user really should have been told.
 *
 * Checking every neighbouring pair instead finds it: the 59,000 -> 61,000
 * step crosses. Nothing we fetched is thrown away unexamined.
 *
 * @param {object} alert   the alert being checked
 * @param {Array}  ticks   samples for that coin, OLDEST FIRST, each
 *                         { price:number, fetchedAt:Date }
 * @param {Date}   notBefore  ignore samples at or before this time
 * @returns {object|null}  { price, at } of the crossing, or null
 */
function findTrigger(alert, ticks, notBefore) {
  if (!Array.isArray(ticks) || ticks.length < 2) {
    return null; // a crossing needs two samples to exist
  }

  for (let i = 1; i < ticks.length; i++) {
    const previous = ticks[i - 1];
    const current = ticks[i];

    /**
     * Skip anything that happened before the alert existed.
     *
     * We keep two minutes of price history, so an alert created thirty
     * seconds ago would otherwise be judged against price movements from
     * before the user had even opened the form -- and could fire immediately
     * for something that happened in the past. The alert should only ever
     * respond to what happens AFTER it was created.
     */
    if (notBefore && current.fetchedAt <= notBefore) {
      continue;
    }

    if (hasTriggered(alert, previous.price, current.price)) {
      return { price: current.price, at: current.fetchedAt };
    }
  }

  return null;
}

module.exports = {
  resolveDirection: resolveDirection,
  hasTriggered: hasTriggered,
  findTrigger: findTrigger,
};

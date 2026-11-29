/**
 * TESTS FOR THE ALERT EVALUATION RULE
 *
 * Run with:   npm test
 *
 * Uses node:test, which is built into Node -- no testing library to install.
 *
 * WHY THIS FILE EXISTS WHEN NOTHING ELSE IS TESTED
 *
 * alertEvaluation.js is the one piece of this project where a bug is both
 * most likely and most expensive. It is pure logic with easy-to-get-wrong
 * boundaries (is it < or <=?), and when it is wrong the symptom is SILENCE --
 * an alert that simply never fires. Nobody notices a notification that did
 * not arrive, so this is the last place we want to rely on spotting problems
 * by using the app.
 *
 * It is also the easiest thing here to test, precisely because it touches
 * nothing: no database, no network, no server. Prices in, true or false out.
 * That is not a coincidence -- it was written that way so it could be tested.
 */

const test = require("node:test");
const assert = require("node:assert");

const evaluation = require("./alertEvaluation");

const above60k = { condition_type: "CROSSES_ABOVE", target_price: 60000 };
const below60k = { condition_type: "CROSSES_BELOW", target_price: 60000 };

// ---------------------------------------------------------------------------
// CROSSES_ABOVE
// ---------------------------------------------------------------------------

test("crosses above: fires when the price moves up through the target", function () {
  assert.strictEqual(evaluation.hasTriggered(above60k, 59800, 60200), true);
});

test("crosses above: fires when the price lands exactly on the target", function () {
  // ">= target" is deliberate. Reaching exactly 60,000 is reaching the target,
  // and a user told "alert me at 60,000" expects to hear about 60,000.
  assert.strictEqual(evaluation.hasTriggered(above60k, 59900, 60000), true);
});

test("crosses above: does NOT fire while the price stays below", function () {
  assert.strictEqual(evaluation.hasTriggered(above60k, 59000, 59900), false);
});

test("crosses above: does NOT fire while the price stays above", function () {
  // THE MOST IMPORTANT CASE IN THIS FILE.
  //
  // The price is above the target, but it did not cross during this step --
  // it was already there. Without this rule the alert would fire again on
  // every single tick for as long as the price stayed up, and the user would
  // be notified once a second.
  assert.strictEqual(evaluation.hasTriggered(above60k, 61000, 62000), false);
});

test("crosses above: does NOT fire on a downward move through the target", function () {
  assert.strictEqual(evaluation.hasTriggered(above60k, 61000, 59000), false);
});

test("crosses above: does NOT fire when the price sits exactly on the target", function () {
  // Equal, then equal again. If "previous <= target" had been used instead of
  // "<", this would count as a crossing on every tick with no movement at all.
  assert.strictEqual(evaluation.hasTriggered(above60k, 60000, 60000), false);
});

// ---------------------------------------------------------------------------
// CROSSES_BELOW
// ---------------------------------------------------------------------------

test("crosses below: fires when the price moves down through the target", function () {
  assert.strictEqual(evaluation.hasTriggered(below60k, 60500, 59500), true);
});

test("crosses below: fires when the price lands exactly on the target", function () {
  assert.strictEqual(evaluation.hasTriggered(below60k, 60100, 60000), true);
});

test("crosses below: does NOT fire while the price stays below", function () {
  assert.strictEqual(evaluation.hasTriggered(below60k, 59000, 58000), false);
});

test("crosses below: does NOT fire on an upward move through the target", function () {
  assert.strictEqual(evaluation.hasTriggered(below60k, 59000, 61000), false);
});

// ---------------------------------------------------------------------------
// PERCENT_CHANGE
// ---------------------------------------------------------------------------

test("percent change: a positive percentage behaves as a crossing upwards", function () {
  // Created when ETH was 1600, asking for +5%, so the stored target is 1680.
  const alert = {
    condition_type: "PERCENT_CHANGE",
    target_price: 1680,
    percent_change: 5,
    baseline_price: 1600,
  };

  assert.strictEqual(evaluation.resolveDirection(alert), "ABOVE");
  assert.strictEqual(evaluation.hasTriggered(alert, 1679, 1681), true);
  assert.strictEqual(evaluation.hasTriggered(alert, 1690, 1700), false);
});

test("percent change: a negative percentage behaves as a crossing downwards", function () {
  const alert = {
    condition_type: "PERCENT_CHANGE",
    target_price: 1520,
    percent_change: -5,
    baseline_price: 1600,
  };

  assert.strictEqual(evaluation.resolveDirection(alert), "BELOW");
  assert.strictEqual(evaluation.hasTriggered(alert, 1521, 1519), true);
  assert.strictEqual(evaluation.hasTriggered(alert, 1510, 1500), false);
});

// ---------------------------------------------------------------------------
// BAD DATA
// ---------------------------------------------------------------------------

test("missing or unusable prices never trigger", function () {
  assert.strictEqual(evaluation.hasTriggered(above60k, NaN, 60200), false);
  assert.strictEqual(evaluation.hasTriggered(above60k, 59000, NaN), false);
  assert.strictEqual(evaluation.hasTriggered(above60k, null, undefined), false);
});

// ---------------------------------------------------------------------------
// findTrigger -- walking a run of samples
// ---------------------------------------------------------------------------

function tick(price, secondsFromNow) {
  return { price: price, fetchedAt: new Date(Date.now() + secondsFromNow * 1000) };
}

test("findTrigger catches a spike that happens and reverses between evaluations", function () {
  // THE CASE THAT JUSTIFIES THE WHOLE DESIGN.
  //
  // Comparing only the first and last price (59,000 -> 59,500) finds no
  // crossing, yet the price really did go above 60,000 in the middle and the
  // user really should be told. Checking every neighbouring pair finds it.
  const ticks = [tick(59000, -60), tick(61000, -30), tick(59500, 0)];

  const hit = evaluation.findTrigger(above60k, ticks, null);

  assert.ok(hit, "the spike through 60,000 should have been found");
  assert.strictEqual(hit.price, 61000);

  // And to show the comparison it beats:
  assert.strictEqual(evaluation.hasTriggered(above60k, 59000, 59500), false);
});

test("findTrigger ignores movements from before the alert was created", function () {
  // We keep two minutes of price history, so an alert created moments ago
  // would otherwise be judged against prices from before the user had even
  // opened the form -- and fire immediately for something already over.
  const ticks = [tick(59000, -90), tick(61000, -60), tick(61500, -30)];
  const createdAt = new Date(Date.now() - 45 * 1000); // after the crossing

  assert.strictEqual(evaluation.findTrigger(above60k, ticks, createdAt), null);

  // The same samples with an older alert DO produce a trigger.
  const olderAlert = new Date(Date.now() - 120 * 1000);
  assert.ok(evaluation.findTrigger(above60k, ticks, olderAlert));
});

test("findTrigger needs at least two samples", function () {
  assert.strictEqual(evaluation.findTrigger(above60k, [tick(61000, 0)], null), null);
  assert.strictEqual(evaluation.findTrigger(above60k, [], null), null);
});

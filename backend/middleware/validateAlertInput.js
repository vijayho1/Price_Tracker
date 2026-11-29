/**
 * ALERT INPUT VALIDATION  (middleware)
 *
 * Checks the shape of alert data before any controller uses it.
 *
 * This file only does checks that need no database: are the fields present,
 * are they the right type, are the numbers sane. Looking up the coin and
 * working out the target price needs the database, so that happens in the
 * controller.
 *
 * Called by: routes/alertRoutes.js
 * Depends on: nothing
 */

/**
 * The three conditions we support.
 *
 * The original project plan listed seven. Four were dropped deliberately:
 *
 *   "greater than" / "less than" are the same as crosses-above and
 *   crosses-below for a one-time alert, so they add a choice without adding
 *   a capability.
 *
 *   "touches exactly" cannot be done honestly. We see the price in snapshots,
 *   and a price can reach a value and move away between two of them. Crossing
 *   is different: we INFER it from two snapshots (it was below, now it is
 *   above, so it must have crossed), and that stays correct no matter how far
 *   apart the snapshots are. Touching has to be WITNESSED, and we cannot
 *   promise to witness it. Shipping a condition that silently never fires is
 *   worse than not shipping it.
 *
 * This list must stay in step with the ENUM in schema.sql.
 */
const CONDITION_TYPES = ["CROSSES_ABOVE", "CROSSES_BELOW", "PERCENT_CHANGE"];

/** Largest price we accept. Far above any real coin, and stops silly input. */
const MAX_TARGET_PRICE = 100000000;

/** Percentage limits. -99 because a coin cannot fall by 100% and still exist. */
const MIN_PERCENT = -99;
const MAX_PERCENT = 1000;

/**
 * Validates the body of POST /api/alerts and PUT /api/alerts/:id.
 *
 * Which fields are required depends on the condition:
 *
 *   CROSSES_ABOVE / CROSSES_BELOW  ->  needs targetPrice
 *   PERCENT_CHANGE                 ->  needs percentChange
 *
 * For a percentage alert we do NOT ask for a target price. The controller
 * reads the coin's current price and works out what the target actually is,
 * because "5% up" is meaningless without saying 5% up from what.
 */
function validateAlert(req, res, next) {
  const body = req.body || {};
  const fields = {};

  // --- symbol ---
  const symbol = typeof body.symbol === "string" ? body.symbol.trim().toUpperCase() : "";
  if (symbol.length === 0) {
    fields.symbol = "Choose a coin";
  } else if (!/^[A-Z0-9]{5,20}$/.test(symbol)) {
    fields.symbol = "Invalid coin symbol";
  }

  // --- condition type ---
  const conditionType =
    typeof body.conditionType === "string" ? body.conditionType.trim().toUpperCase() : "";
  if (conditionType.length === 0) {
    fields.conditionType = "Choose a condition";
  } else if (CONDITION_TYPES.indexOf(conditionType) === -1) {
    fields.conditionType = "Condition must be one of: " + CONDITION_TYPES.join(", ");
  }

  // --- the number, which one depends on the condition ---
  let targetPrice = null;
  let percentChange = null;

  if (conditionType === "PERCENT_CHANGE") {
    percentChange = Number(body.percentChange);

    if (body.percentChange === undefined || body.percentChange === null || body.percentChange === "") {
      fields.percentChange = "Enter a percentage";
    } else if (!Number.isFinite(percentChange)) {
      fields.percentChange = "Percentage must be a number";
    } else if (percentChange === 0) {
      // A 0% alert would be triggered by the current price immediately and
      // forever. It is never what anybody means.
      fields.percentChange = "Percentage cannot be zero";
    } else if (percentChange < MIN_PERCENT || percentChange > MAX_PERCENT) {
      fields.percentChange = "Percentage must be between " + MIN_PERCENT + " and " + MAX_PERCENT;
    }
  } else if (conditionType === "CROSSES_ABOVE" || conditionType === "CROSSES_BELOW") {
    targetPrice = Number(body.targetPrice);

    if (body.targetPrice === undefined || body.targetPrice === null || body.targetPrice === "") {
      fields.targetPrice = "Enter a target price";
    } else if (!Number.isFinite(targetPrice)) {
      fields.targetPrice = "Target price must be a number";
    } else if (targetPrice <= 0) {
      fields.targetPrice = "Target price must be greater than zero";
    } else if (targetPrice > MAX_TARGET_PRICE) {
      fields.targetPrice = "Target price is unrealistically high";
    }
  }

  if (Object.keys(fields).length > 0) {
    return res.status(400).json({ error: "Validation failed", fields: fields });
  }

  req.validated = {
    symbol: symbol,
    conditionType: conditionType,
    targetPrice: targetPrice,
    percentChange: percentChange,
  };
  next();
}

/**
 * Validates PATCH /api/alerts/:id/status, used to pause and resume an alert.
 *
 * Only ACTIVE and INACTIVE are allowed. TRIGGERED is not a state a user can
 * set -- it is a fact the alert engine records about what happened, and
 * letting the frontend set it would let a user fake their own alert history.
 */
function validateStatusChange(req, res, next) {
  const body = req.body || {};
  const status = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";

  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return res.status(400).json({
      error: "Validation failed",
      fields: { status: "Status must be ACTIVE or INACTIVE" },
    });
  }

  req.validated = { status: status };
  next();
}

/**
 * Validates an :id taken from the URL.
 *
 * Our ids are AUTO_INCREMENT integers, so anything that is not a positive
 * whole number cannot possibly match a row. Rejecting it here gives a clear
 * 400 instead of a confusing 404, and keeps rubbish out of the query.
 */
function validateIdParam(req, res, next) {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid id" });
  }

  req.alertId = id;
  next();
}

module.exports = {
  CONDITION_TYPES: CONDITION_TYPES,
  validateAlert: validateAlert,
  validateStatusChange: validateStatusChange,
  validateIdParam: validateIdParam,
};

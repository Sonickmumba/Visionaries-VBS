import { z } from "zod";
import { badRequest } from "../utils/httpError.js";
import { decimal } from "./precision.js";

// NUMERIC(14,2). Keep zero available for configuration and optional missed
// declarations, but never post a zero or silently rounded payment.
export const penaltyAmount = z.number().nonnegative().lt(1e12).refine(
  value => Number.isFinite(value) && decimal(value).decimalPlaces() <= 2,
  "Use at most two decimal places for a penalty amount."
);
export const penaltyPayment = penaltyAmount.refine(value => value > 0, "Payment must be greater than zero.");

export function remainingPenalty(penalty) {
  return decimal(penalty.amount_assessed).minus(penalty.amount_paid);
}

// Use the locked register row for both the validation and the status decision.
export function applyPenaltyPayment(penalty, payment) {
  const remaining = remainingPenalty(penalty);
  if (remaining.lt(payment)) {
    throw badRequest(`Payment exceeds outstanding penalty balance of K${remaining.toFixed(2)}`);
  }
  return {
    paid: decimal(penalty.amount_paid).plus(payment).toFixed(2),
    status: remaining.eq(payment) ? "PAID" : "PARTIALLY_PAID",
  };
}

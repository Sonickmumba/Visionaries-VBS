import Decimal from "decimal.js";

// Private context: database NUMERIC values arrive as strings. Never convert an
// intermediate balance to a JS number before the settlement boundary.
const Amount = Decimal.clone({ precision: 40 });
const modes = {
  HALF_UP: Amount.ROUND_HALF_UP,
  HALF_EVEN: Amount.ROUND_HALF_EVEN,
  DOWN: Amount.ROUND_DOWN,
  UP: Amount.ROUND_UP,
};

export function decimal(value) {
  const amount = new Amount(value ?? 0);
  if (!amount.isFinite()) throw new RangeError("Non-finite amount");
  return amount;
}

export function rounded(value, { scale = 2, mode = "HALF_UP" } = {}) {
  return decimal(value).toDecimalPlaces(scale, modes[String(mode).toUpperCase()] ?? Amount.ROUND_HALF_UP);
}

export function precise(value, policy) {
  return rounded(value, { ...policy, scale: 18 }).toFixed();
}

export function currencyPolicy(policy = {}) {
  return { ...policy, scale: Math.min(2, policy.scale ?? 2) };
}

// Carry prior fractions into settlement so repeated sub-ngwee accruals
// eventually post. Never create a negative interest posting.
export function accrue(base, rate, policy, residual = 0) {
  const principal = decimal(base);
  const interest = precise(principal.times(rate ?? 0), policy);
  const closing = precise(principal.plus(interest), policy);
  const payable = decimal(interest).plus(residual);
  const posting = payable.isPositive() ? rounded(payable, currencyPolicy(policy)).toNumber() : 0;
  return { interest, closing, posting };
}

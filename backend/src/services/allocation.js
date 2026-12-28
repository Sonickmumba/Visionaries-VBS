import { decimal } from "./precision.js";

// Split a pool already rounded under the cycle policy in whole currency
// units. Break ties from the end of the stable member order.
export function splitPool(total, count, scale, weights = null) {
  if (!count) return [];
  const factor = 10 ** scale;
  const units = decimal(total).times(factor);
  if (!units.isInteger() || units.lt(0)) throw new RangeError("Invalid allocation pool");

  if (!weights) {
    const lower = units.divToInt(count);
    const extra = units.minus(lower.times(count)).toNumber();
    const low = lower.div(factor).toNumber();
    const high = lower.plus(1).div(factor).toNumber();
    return Array.from({ length: count }, (_, i) => i < count - extra ? low : high);
  }

  // Rank fractional remainders without rounding individual quotas.
  const denominator = weights.reduce((sum, weight) => sum.plus(weight), decimal(0));
  const shares = [];
  let left = units;
  const rank = weights.map((weight, index) => {
    const numerator = units.times(weight);
    const whole = numerator.divToInt(denominator);
    shares.push(whole);
    left = left.minus(whole);
    return { index, remainder: numerator.minus(whole.times(denominator)) };
  });
  if (left.gt(0)) {
    rank.sort((a, b) => b.remainder.cmp(a.remainder) || b.index - a.index);
    const extra = left.toNumber();
    for (let i = 0; i < extra; i++) {
      const index = rank[i].index;
      shares[index] = shares[index].plus(1);
    }
  }
  return shares.map(amount => amount.div(factor).toNumber());
}

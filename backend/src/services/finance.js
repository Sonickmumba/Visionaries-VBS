import { accrue, currencyPolicy, decimal, precise, rounded } from "./precision.js";

export function money(value, policy) {
  return rounded(value, policy).toNumber();
}

export function roundingPolicyFromCycle(cycle = {}) {
  return {
    scale: Number.isInteger(Number(cycle.rounding_scale)) ? Number(cycle.rounding_scale) : 2,
    mode: cycle.rounding_mode || "HALF_UP",
  };
}

export function calculateSavingsInterest({ broughtForward, deposit, rate, roundingPolicy = {} }) {
  const principal = decimal(broughtForward).plus(deposit ?? 0);
  const result = accrue(principal, rate, roundingPolicy);
  return {
    base: money(principal, roundingPolicy),
    interest: result.posting,
    carriedForward: money(result.closing, roundingPolicy),
  };
}

export function loanBase(opening, loan, principal, interest) {
  const balance = decimal(opening).plus(loan ?? 0).minus(principal ?? 0).minus(interest ?? 0);
  return balance.isNegative() ? decimal(0) : balance;
}

export function calculateLoanInterest({ broughtForward, newLoan, principalRepaid, interestRepaid, rate, roundingPolicy = {} }) {
  const base = loanBase(broughtForward, newLoan, principalRepaid, interestRepaid);
  const result = accrue(base, rate, roundingPolicy);
  const interestBase = money(base, roundingPolicy);
  return {
    interestBase,
    interest: result.posting,
    beforeNewLoan: interestBase,
    carriedForward: money(result.closing, roundingPolicy),
  };
}

export function classifyBorrowing(cumulativeBorrowed, minimumBorrowing) {
  const borrowed = Number(cumulativeBorrowed || 0);
  const minimum = Number(minimumBorrowing || 0);
  if (borrowed <= 0) {
    return {
      status: "NEVER_BORROWED",
      shortfall: money(minimum),
    };
  }
  if (borrowed < minimum) {
    return {
      status: "BORROWED_BELOW_MINIMUM",
      shortfall: money(decimal(minimum).minus(borrowed)),
    };
  }
  return {
    status: "AT_OR_ABOVE_MINIMUM",
    shortfall: 0,
  };
}

export function allocateCommonInterest({ members, unborrowedMoney, rate, method, roundingPolicy = {} }) {
  roundingPolicy = currencyPolicy(roundingPolicy);
  const base = rounded(unborrowedMoney, roundingPolicy);
  const commonInterestPool = money(base.times(rate ?? 0), roundingPolicy);
  const eligible = members.filter((member) => {
    if (method === "ONLY_NON_BORROWERS_EQUAL") return member.status === "NEVER_BORROWED";
    if (method === "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL") return member.shortfall > 0;
    return true;
  });

  if (!eligible.length || base <= 0) {
    return { commonInterestPool, allocations: [] };
  }

  const proportional = method === "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL";
  const denominator = proportional
    ? eligible.reduce((total, member) => total.plus(member.shortfall), decimal(0))
    : decimal(eligible.length);
  let assigned = decimal(0);
  let charged = decimal(0);
  const allocations = eligible.map((member, index) => {
    const numerator = decimal(proportional ? member.shortfall : 1);
    const raw = base.times(numerator).div(denominator);
    const last = index === eligible.length - 1;
    const assignedBase = last ? base.minus(assigned) : rounded(raw, roundingPolicy);
    assigned = assigned.plus(assignedBase);
    const charge = last ? decimal(commonInterestPool).minus(charged)
      : rounded(assignedBase.times(rate ?? 0), roundingPolicy);
    charged = charged.plus(charge);
    return {
      ...member, weight: numerator.div(denominator).toNumber(),
      exactAssignedBase: precise(raw, roundingPolicy),
      exactCharge: precise(raw.times(rate ?? 0), roundingPolicy),
      assignedBase: assignedBase.toNumber(), charge: charge.toNumber(),
    };
  });
  return { commonInterestPool, allocations };
}

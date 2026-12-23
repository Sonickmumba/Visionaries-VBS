import { combinedDisplayAmount, hasAmount } from "../../utils/money.js";

export const methods = [
  { value: "ONLY_NON_BORROWERS_EQUAL", label: "Only non-borrowers equal", explanation: "Members who have never borrowed share the charge equally." },
  { value: "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL", label: "Shortfall proportional", explanation: "Members below the minimum share the charge in proportion to their shortfalls, including those who have never borrowed." },
  { value: "ALL_MEMBERS_EQUAL", label: "All members equal", explanation: "All active members share the charge equally, regardless of borrowing." },
];

export function eligibility(member, method) {
  switch (method) {
    case "ONLY_NON_BORROWERS_EQUAL": return member.status === "NEVER_BORROWED" ? "Eligible · Never borrowed" : "Excluded · Has borrowed";
    case "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL": return Number(member.shortfall) > 0 ? "Eligible · Below minimum" : "Excluded · No shortfall";
    case "ALL_MEMBERS_EQUAL": return "Eligible · All active members";
    default: return "Eligibility unavailable";
  }
}

// Sum the supplied currency amounts for display only. Preserve the calculator's residual.
export function reconcile(rows = [], posted = false) {
  let base = "0", charges = "0", negative = 0;
  for (const row of rows) {
    const amount = posted ? row.assigned_base : row.assignedBase;
    const charge = posted ? row.final_charge : row.charge;
    if (Number(amount) < 0 || Number(charge) < 0) negative++;
    base = combinedDisplayAmount(base, amount);
    charges = combinedDisplayAmount(charges, charge);
  }
  return { base, charges, negative };
}

export function interestWarning(summary, pool) {
  if (summary.negative) return "Negative allocation detected. Rounding left a negative base or charge for " + summary.negative + " member(s). Review the amounts before posting.";
  if (!hasAmount(summary.charges) || !hasAmount(pool)) return "Allocation reconciliation unavailable.";
  return Number(summary.charges) !== Number(pool) ? "Allocated charges differ from the interest pool. Review eligibility and rounding." : "";
}

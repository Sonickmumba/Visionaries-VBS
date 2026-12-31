import { decimal } from "./precision.js";

const fields = [
  ["accumulatedSavings", "accumulated_savings", "total_accumulated_savings"],
  ["groupSurplusShare", "group_surplus_share", "total_surplus_allocated"],
  ["outstandingLoanBalance", "outstanding_loan_balance", "total_outstanding_loans"],
  ["unpaidPenalties", "unpaid_penalties", "total_unpaid_penalties"],
  ["unpaidCommonInterest", "unpaid_common_interest", "total_unpaid_common_interest"],
  ["totalDeductions", "total_deductions", "total_deductions"],
  ["netShareout", "net_shareout", "total_net_shareout"],
];

// Compare settled amounts only. Preview rows also carry unrounded SQL fields,
// so always prefer their currency-rounded values, including zero.
export function reconcileShareout(summary, members) {
  const totals = fields.map(() => decimal(0));
  let payable = decimal(0), receivable = decimal(0);
  let positive = 0, negative = 0, zero = 0, inconsistent = 0;
  let lowest = null, highest = null;
  for (const row of members) {
    let missing = false;
    const values = fields.map(([key, column], i) => {
      const raw = row[key] ?? row[column];
      if (raw == null) missing = true;
      const amount = decimal(raw);
      totals[i] = totals[i].plus(amount);
      return amount;
    });
    const [savings, share, loan, penalty, common, deductions, net] = values;
    if (missing || !loan.plus(penalty).plus(common).eq(deductions) ||
        !savings.plus(share).minus(deductions).eq(net)) inconsistent++;
    if (lowest === null || share.lt(lowest)) lowest = share;
    if (highest === null || share.gt(highest)) highest = share;
    if (net.gt(0)) { positive++; payable = payable.plus(net); }
    else if (net.lt(0)) { negative++; receivable = receivable.minus(net); }
    else zero++;
  }
  const differences = fields.flatMap(([, , column], i) =>
    summary[column] != null && totals[i].eq(summary[column]) ? [] : [column]);
  if (members.length !== Number(summary.eligible_member_count)) differences.push("eligible_member_count");
  return {
    positive, negative, zero, inconsistent, differences,
    payable: payable.toFixed(), receivable: receivable.toFixed(),
    net: payable.minus(receivable).toFixed(),
    lowestShare: lowest?.toFixed() ?? null, highestShare: highest?.toFixed() ?? null,
  };
}

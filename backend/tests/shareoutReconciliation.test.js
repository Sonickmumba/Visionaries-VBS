import { expect, it } from "vitest";
import { reconcileShareout } from "../src/services/shareoutReconciliation.js";

const summary = {
  eligible_member_count: 3, total_accumulated_savings:"100.01", total_surplus_allocated:"1",
  total_outstanding_loans:"110", total_unpaid_penalties:"5", total_unpaid_common_interest:"0.34",
  total_deductions:"115.34", total_net_shareout:"-14.33",
};
const row = { accumulatedSavings:0, groupSurplusShare:0.33, unpaidPenalties:0,
  unpaidCommonInterest:0, outstandingLoanBalance:0, totalDeductions:0, netShareout:0 };
const members = [
  { ...row, accumulatedSavings:100.01, accumulated_savings:"100.014", netShareout:100.34 },
  { ...row, outstandingLoanBalance:110, unpaidPenalties:5, totalDeductions:115, netShareout:-114.67 },
  { ...row, groupSurplusShare:0.34, unpaidCommonInterest:0.34, totalDeductions:0.34, net_shareout:9 },
];

it("uses rounded member amounts, separates debts and preserves zero balances", () => {
  expect(reconcileShareout(summary,members)).toEqual({
    payable:"100.34", receivable:"114.67", net:"-14.33", positive:1, negative:1, zero:1,
    highestShare:"0.34", lowestShare:"0.33", inconsistent:0, differences:[],
  });
});

it("detects member errors even if they cancel in the summary", () => {
  const result = reconcileShareout({...summary, eligible_member_count:4, total_unpaid_penalties:"6"},
    members.map((m,i) => ({...m, netShareout:[101.34,-115.67,0][i]})));
  expect(result.inconsistent).toBe(2);
  expect(result.differences).toEqual(["total_unpaid_penalties","eligible_member_count"]);
});

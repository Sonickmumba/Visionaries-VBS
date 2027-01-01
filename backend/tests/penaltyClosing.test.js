import { expect, it, vi } from "vitest";
import { closingPenaltyPlan } from "../src/services/penaltyAssessment.js";

const types = [
  { id: "d", code: "FAILURE_TO_DECLARE", amount: "50.00" },
  { id: "r", code: "AUTO_MISSED_REPAYMENT", amount: "200.00" },
];
it("evaluates independent obligations with two queries regardless of participant count", async () => {
  const query = vi.fn().mockResolvedValueOnce({ rows: types }).mockResolvedValueOnce({
    rows: [{cycle_member_id:"prior", penalty_type_id:"r"}],
  });
  const plan = await closingPenaltyPlan(query, "cycle", "month", true);
  const amounts = (changes, id="member") => plan(id, {
    loanBroughtForward: 100, principalRepaid: 0, interestRepaid: 0,
    declarationStatus: "MISSED", ...changes,
  }).map(type => Number(type.amount));
  expect(amounts({})).toEqual([50,200]);
  expect(amounts({}, "prior")).toEqual([50]);
  for (const declarationStatus of ["APPROVED","DRAFT","REJECTED"]) {
    expect(amounts({declarationStatus})).toEqual([200]);
  }
  expect(amounts({principalRepaid:0.01})).toEqual([50]);
  expect(amounts({interestRepaid:0.01})).toEqual([50]);
  expect(amounts({loanBroughtForward:0,newLoanAmount:500})).toEqual([50]);
  expect(amounts({loanBroughtForward:-1})).toEqual([50]);
  expect(amounts({savingsDeposit:10,commonInterestPaid:10,penaltiesPaid:10})).toEqual([50,200]);
  for (let i=0; i<10000; i++) amounts({}, String(i));
  expect(query).toHaveBeenCalledTimes(2);
});

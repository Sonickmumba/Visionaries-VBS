import { it, expect } from "vitest";
import { penaltyBreakdown } from "../utils/penaltyDisplay.js";
import { memberDashboardTotals } from "../pages/member/MemberDashboardPage.jsx";

it("keeps prior receipts, released amounts and balances separate", () => {
  expect(penaltyBreakdown([
    { status:"REVERSED", amount_assessed:100 },
    { status:"WAIVED", amount_assessed:50, amount_paid:10 },
    { status:"CONVERTED_TO_LOAN", amount_assessed:200, amount_paid:60 },
    { status:"PARTIALLY_PAID", opening_due:100, amount_paid:30, outstanding_amount:70 },
  ])).toEqual({opening:100, assessed:250, paid:100, outstanding:70, converted:140, waived:40});
});

it("respects a zero register balance after conversion", () => {
  const totals = {penalties:200, penalties_paid:60, penalties_outstanding:"0.00"};
  expect(memberDashboardTotals({statement:{totals}}).penaltyDue).toBe(0);
});

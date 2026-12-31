import React from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it } from "vitest";
import { MonthlyBalances } from "../components/ui/MonthlyBalances.jsx";
import { ExpenseTotals } from "../pages/admin/ExpensesPage.jsx";
import { penaltyDue } from "../utils/penaltyDisplay.js";
import { memberLoanSummary } from "../pages/member/MemberLoansPage.jsx";

it("traces both deposit and zero-deposit closing records without rounding exact balances", () => {
  const html = render(<MonthlyBalances snapshots={[
    { cycle_month_id:"b",month_number:2,savings_brought_forward:"39675",savings_deposit:"0",savings_interest:"5951.25",accumulated_savings_carried_forward:"45626.25",exact_accumulated_savings:"45626.250001",exact_savings_interest:"5951.250001" },
    { cycle_month_id:"a",month_number:1,savings_brought_forward:"30000",savings_deposit:"10000",savings_interest:"6000",accumulated_savings_carried_forward:"46000" }
  ]} />);
  for (const value of ["K40,000.00","K6,000.00","K46,000.00","K39,675.00","K0.00","K5,951.25","K45,626.25","K45,626.250001"]) expect(html).toContain(value);
});

it("renders only six months from a large history", () => {
  const snapshots = Array.from({length:10000}, (_,i) => ({month_number:i+1,cycle_month_id:i,loan_carried_forward:37500}));
  const html = render(<MonthlyBalances snapshots={snapshots} loan />);
  expect(html.match(/<details/g)).toHaveLength(6);
  expect(html).toContain("K37,500.00");
  expect(html).not.toContain("Month 7");
  expect(memberLoanSummary({ledger:{summary:{cumulative_borrowed:"100000", outstanding_balance:"37500"}}})).toMatchObject({cumulativeBorrowed:100000,outstandingBalance:37500});
});

it("keeps posted transaction fees and pending costs separate", () => {
  const html = render(<ExpenseTotals rows={[
    {category:"Transaction fees",month_total:"300",cycle_total:"300"},
    {category:"Bank charges",month_total:"0",cycle_total:"50"},
    {category:"Pending",month_total:"200",cycle_total:"200"}
  ]} />);
  expect(html).toContain("K350.00");
  expect(html).not.toContain("K550.00");
  expect(html).not.toContain("loan");
});

it("distinguishes paid, partial and closed penalties", () => {
  for (const status of ["PAID","WAIVED","REVERSED","CONVERTED_TO_LOAN"]) {
    expect(penaltyDue({status,amount_assessed:200, amount_paid:0})).toBe(0);
  }
  expect(penaltyDue({status:"ASSESSED",amount_assessed:200,amount_paid:0})).toBe(200);
  expect(penaltyDue({status:"PARTIALLY_PAID",amount_assessed:200,amount_paid:50})).toBe(150);
});

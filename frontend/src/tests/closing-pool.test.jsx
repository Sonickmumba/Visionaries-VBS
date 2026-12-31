import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ClosingReadiness } from "../pages/admin/ClosingReadiness.jsx";
import { buildReportRows, rawReportRows, matchReportRows } from "../pages/admin/ReportsPage.jsx";

const checks = {
  totalPoolContributions:551920, netPostedExpenses:300, netPoolFunds:"551620.00",
  posted:0, pending:75, totalLoansIssued:551620, unborrowedMoney:0, pool:0,
};

it("distinguishes cumulative expenses from this month's posted and pending amounts", () => {
  const html = renderToStaticMarkup(<ClosingReadiness checks={checks} preview={{}} count={31} exceptions={[]} />);
  expect(html).toContain("Net Pool Funds</dt><dd>K551,620.00");
  expect(html).toContain("Less Group Expenses</dt><dd>K300.00");
  expect(html).toContain("Posted expenses this month</dt><dd>K0.00");
  expect(html).toContain("Pending expenses this month</dt><dd>K75.00");
});

it("keeps monthly and cumulative loans distinct in the table and raw exports", () => {
  const row = { month_number:2, status:"LOCKED", source:"LOCKED",
    total_pool_contributions:"551920.00", net_posted_expenses:"300.00", net_pool_funds:"551620.00",
    cumulative_loans_issued:"551620.00", unborrowed_money:"0.00", common_interest_pool:"0.00",
    total_loans_issued:"15.00", total_penalties_assessed:"50.00" };
  const future = {month_number:3,status:"OPEN",source:"UPCOMING",net_pool_funds:null};
  const rows = [future,row];
  const report = "monthly-pool";
  expect(rawReportRows(rows,report)[1]).toEqual([2,"LOCKED","LOCKED","551920.00","300.00",
    "551620.00","551620.00","0.00","0.00","15.00","50.00"]);
  expect(rawReportRows(rows,report)[0][5]).toBe("");
  expect(buildReportRows(rows,report)[0][5]).toBe("—");
  expect(buildReportRows(rows,report)[1][5]).toBe("K551,620.00");
  expect(matchReportRows(rows,report,"","asc:Net Pool Funds")).toEqual([row,future]);
});

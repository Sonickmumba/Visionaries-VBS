import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PoolFunds } from "../components/PoolFunds.jsx";
import { AdminDashboardPage } from "../pages/admin/AdminDashboardPage.jsx";
import { MemberDashboardPage } from "../pages/member/MemberDashboardPage.jsx";

const position = {
  source: "LIVE", month_number: 1, pool_contributions: "551920.00",
  net_posted_expenses: "300.00", net_pool_funds: "551620.00",
  loans_issued: "551620.00", unborrowed_money: "0.00", common_interest_pool: "0.00",
};

it("shows the same July breakdown for the admin and both member layouts", () => {
  const admin = renderToStaticMarkup(<AdminDashboardPage initialData={{
    cycle: {id:"c"}, cycleMonth:{month_number:1}, financialPosition:position,
  }} />);
  const member = renderToStaticMarkup(<MemberDashboardPage initialPortal={{
    activeMembership:{id:"m"}, statement:{financialPosition:position,transactions:[]}, penalties:[],
  }} />);
  const breakdown = renderToStaticMarkup(<PoolFunds position={position} />);
  expect(admin.split(breakdown)).toHaveLength(2);
  expect(member.split(breakdown)).toHaveLength(3);
  expect(breakdown).toContain("Net Pool Funds</dt><dd>K551,620.00");
  expect(breakdown).toContain("Gross Pool Contributions</dt><dd>K551,920.00");
  expect(breakdown).toContain("Less Group Expenses</dt><dd>K300.00");
});

it.each([
  [null, "—", "unavailable"],
  ["0.00", "K0.00", null],
  ["-10.00", "−K10.00", "exceed contributions"],
])("distinguishes unavailable, zero and negative net funds (%s)", (value, display, message) => {
  const html = renderToStaticMarkup(<PoolFunds position={{...position,source:"LOCKED",net_pool_funds:value}} />);
  expect(html).toContain("Net Pool Funds</dt><dd>"+display);
  if (message) expect(html).toContain(message);
  else expect(html).not.toContain("unavailable");
});

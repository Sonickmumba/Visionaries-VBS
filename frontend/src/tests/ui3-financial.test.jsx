// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReportsPage, rawReportRows, reportTotals } from "../pages/admin/ReportsPage.jsx";
import { MonthlyClosingPage } from "../pages/admin/MonthlyClosingPage.jsx";
import { TransactionFeedback } from "../components/ui";
import { MoneyDisplay } from "../components/ui/FinancialReview.jsx";
import { financialError } from "../utils/financialFeedback.js";
import { dashboardDisplay } from "../pages/member/MemberDashboardPage.jsx";

const cycle = { id:"c", name:"Demo cycle", status:"ACTIVE" };
const cycleMonth = { id:"m", month_number:4, status:"OPEN" };
const period = {initialCycles:[cycle], initialCycleDetail:{ months:[cycleMonth] }};
let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches:true, addEventListener:vi.fn(), removeEventListener:vi.fn() }));
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
const render = node => act(async () => root.render(node));
const button = label => [...document.querySelectorAll("button")].find(node => node.textContent.trim() === label);
const click = label => act(async () => button(label).click());

it("keeps absence distinct from confirmed zero, loading, pending and failure", async () => {
  expect(dashboardDisplay({}).accumulatedSavings).toBeNull();
  expect(reportTotals({rows:[{total_loans_issued:50}], totals:{loans_issued:0}}).loans).toBe(0);
  expect(reportTotals({}).loans).toBeNull();
  await render(<><MoneyDisplay value={0} /><MoneyDisplay state="loading" /><MoneyDisplay state="pending" /><MoneyDisplay state="failed" /></>);
  expect(document.body.textContent).toContain("K0.00PendingUnable to calculate");
  expect(document.querySelector('[aria-label="Loading amount"]')).toBeTruthy();
});

it("exports member identity, exact source decimals and status without mutating input", () => {
  const row = Object.freeze({ first_name:"Test", last_name:"Member", member_code:"M01", accumulated_savings:"1168019.63750", status:"POSTED" });
  expect(rawReportRows([row],"shareout")[0]).toEqual(["Test Member · M01","1168019.63750","","","","POSTED"]);
});

it("searches and orders beyond page one, mounting a single comparison layout", async () => {
  const rows = Array.from({length:61},(_,i) => ({month_number:i+1,total_savings_deposits:i+1,status:"OPEN"}));
  await render(<ReportsPage {...period} initialData={{cycle,cycleMonth,rows, report:"cycle-summary"}} />);
  expect(document.querySelectorAll(".reports-card")).toHaveLength(50);
  expect(document.querySelector("table")).toBeNull();
  await click("Compare in table");
  expect(document.querySelector(".reports-card")).toBeNull();
  const sort = [...document.querySelectorAll("select")].find(s => s.querySelector('[value="desc:Savings"]'));
  await act(async () => {
    sort.value = "desc:Savings";
    sort.dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(document.querySelector("tbody td").textContent).toBe("Month 61");
  const search = document.querySelector(".schedule-tools input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(search,"Month 58");
    search.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(document.querySelector("tbody td").textContent).toBe("Month 58");
});

it("cancels closing without a request and locks duplicate clicks during an uncertain response", async () => {
  let reject;
  const closingApi = vi.fn(() => new Promise((resolve, fail) => { reject = fail; }));
  await render(<MonthlyClosingPage {...period} closingApi={closingApi}
    initialPreview={{cycle,cycleMonth,members:[],totals:{savingsInterest:"152350.3875"}}} />);
  await click("Run Closing");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("K152,350.39");
  await click("Cancel");
  expect(closingApi).not.toHaveBeenCalled();
  await click("Run Closing");
  const confirm = button("Confirm monthly closing");
  await act(async () => {confirm.click(); confirm.click();});
  expect(closingApi).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error("private provider diagnostic")));
  expect(document.body.textContent).toContain("Closing status unconfirmed");
  expect(document.body.textContent).not.toMatch(/private provider|Monthly closing approved/);
  expect(button("Run Closing").disabled).toBe(true);
});

it("uses safe status copy and shows only confirmed transaction metadata", async () => {
  expect(financialError({status:401})).toBe("expired");
  expect(financialError({status:403})).toBe("rejected");
  for (const state of ["pending","failed","processing","expired","accepted","rejected"]) {
    await render(<TransactionFeedback message={{state, title:"private diagnostic", record:{amount:10}}} />);
    expect(document.body.textContent).not.toMatch(/private diagnostic|K10.00|successfully/);
  }
  const done = vi.fn();
  await render(<TransactionFeedback message={{state:"posted", month:"October", operator:"Treasurer", date:"15 October", record:{amount:"80000.405",id:"TX1"}}} onDone={done} />);
  expect(document.body.textContent).toContain("Treasurer");
  await click("View transaction");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("K80,000.405");
});

it("preserves the savings entry on cancel and submits the original payload only on confirmation", async () => {
  const { SavingsContributionPage } = await import("../pages/admin/SavingsContributionPage.jsx");
  const context = { cycle,cycleMonth,members:[{cycle_member_id:"member",first_name:"Demo",savings_cap_remaining:"9999"}] };
  const savingsApi = vi.fn(async path => path === "/savings/deposits" ? {data:{id:"TX",amount:"5000"}} : {data:context});
  await render(<SavingsContributionPage initialContext={context} savingsApi={savingsApi} />);
  const field = document.querySelector('input[aria-label="Savings deposit"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,"5000");
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await click("Post Savings");
  await click("Cancel");
  expect(savingsApi).not.toHaveBeenCalled();
  expect(field.value).toBe("5000");
  await click("Post Savings");
  await click("Confirm savings deposit");
  expect(savingsApi.mock.calls.filter(([path]) => path === "/savings/deposits")).toEqual([
    ["/savings/deposits",{method:"POST",body:{cycleId:"c",cycleMonthId:"m",cycleMemberId:"member",amount:5000,notes:"Posted from admin savings screen"}}],
  ]);
  expect(document.body.textContent).toContain("Savings deposit posted.");
  await click("Done");
  expect(document.body.textContent).not.toContain("Savings deposit posted.");
});

it.each(["PENDING","REJECTED","FAILED","APPROVED"])("requires an approved closing result before success (%s)", async status => {
  const preview = {cycle,cycleMonth,members:[],totals:{}};
  const closingApi = vi.fn(async path => ({data:path.endsWith("/run") ? {run:{id:"run",status},summary:{},snapshots:[]} : preview}));
  await render(<MonthlyClosingPage {...period} closingApi={closingApi} initialPreview={preview} />);
  await click("Run Closing");
  await click("Confirm monthly closing");
  expect(document.body.textContent.includes("Monthly closing approved.")).toBe(status === "APPROVED");
});

it("keeps combined export amounts exact and refuses to assume a missing part is zero", () => {
  const [payment, missing] = rawReportRows([
    {principal_repayment_amount:"0.10", loan_interest_repayment_amount:"0.2000"},
    {principal_repayment_amount:"10", loan_interest_repayment_amount:null},
  ], "declarations");
  expect(payment.at(-1)).toBe("0.3000");
  expect(missing.at(-1)).toBe("");
  const [penalty] = rawReportRows([{penalties:"100.0900",penalties_paid:"100.10"}],"member-statements");
  expect(penalty.at(-1)).toBe("-0.0100");
});

it("keeps a large balance rounded in the table and exact on demand", async () => {
  const rows = [{month_number:1,total_savings_deposits:"1168019.6375",status:"OPEN"}];
  await render(<ReportsPage {...period} initialData={{cycle,cycleMonth,rows, report:"cycle-summary"}} />);
  await click("Compare in table");
  expect(document.querySelector("table").textContent).toContain("K1,168,019.64");
  await click("View Details");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("K1,168,019.6375");
  expect(document.querySelector("tr.selected-row")).toBeTruthy();
});

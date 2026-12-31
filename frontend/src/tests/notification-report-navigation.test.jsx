// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NotificationsPage } from "../pages/NotificationsPage.jsx";
import { MemberReportsPage } from "../pages/member/MemberReportsPage.jsx";
import { matchReportRows } from "../pages/admin/ReportsPage.jsx";

import { NotificationBoundary, NotificationDestination } from "../contexts/NotificationDestination.jsx";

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
const rows = ["A1","B2"].map(member_code => ({member_code,first_name:"Member",last_name:member_code}));

it.each([
  ["DECLARATION_APPROVED","declarations"],
  ["LOAN_DISBURSED","loans"],
  ["SAVINGS_POSTED","savings"],
  ["COMMON_INTEREST_POSTED","common-interest"],
  ["PENALTY_ASSESSED","penalties"],
  ["PENALTY_CONVERTED_TO_LOAN","converted-penalties"],
])("opens %s without a member code, including during loading", async (type,report) => {
  const go = vi.fn();
  const event = {id:"e",type,title:"Activity",message:"Recorded",cycleId:cycle.id,cycleMonthId:cycleMonth.id,
    actionTarget:type==="SAVINGS_POSTED" ? {memberPage:"my-savings"} : {memberPage:"my-reports",report},
    metadata:{memberCode:null}};
  await render(<NotificationsPage role="MEMBER" setPage={go} initialEvents={[event]} notificationsApi={async () => ({})} />);
  await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent.trim()==="View").click());
  const [page,intent] = go.mock.calls[0];
  expect(page).toBe("my-reports");
  expect(intent).toMatchObject({report,cycleId:cycle.id,monthId:cycleMonth.id});
  let finish;
  const api = vi.fn(() => new Promise(resolve => { finish=resolve; }));
  await render(<MemberReportsPage {...period} initialPeriod={intent} requestedReport={intent.report} reportsApi={api} />);
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => finish({data:{cycle,cycleMonth,rows}}));
  expect(document.querySelector('input[type="search"]').value).toBe("");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
});

it.each([null,undefined,"","   ",123,false,{},["A1"]])("ignores invalid search input %j", value => {
  expect(matchReportRows(rows,"loans",value,"")).toEqual(rows);
});

it("keeps a valid notification search and lets members clear it", async () => {
  await render(<MemberReportsPage {...period} initialPeriod={{memberCode:" A1 "}} requestedReport="loans"
    reportsApi={async () => ({data:{cycle,cycleMonth,rows}})} />);
  const input = document.querySelector('input[type="search"]');
  expect(input.value).toBe("A1");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(1);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
});

const click = label => act(async () => {
  const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === label);
  button.click();
});

it.each([
  ["DECLARATION_SUBMITTED","declarations"],
  ["LOAN_DISBURSED","loans"],
  ["SAVINGS_POSTED","savings"],
  ["COMMON_INTEREST_POSTED","common-interest"],
  ["PENALTY_ASSESSED","penalties"],
  ["PENALTY_CONVERTED_TO_LOAN","converted-penalties"],
])("uses the exact cycle membership for %s and restores the full report locally", async (type,report) => {
  const event = {id:"event",type,title:"Activity",message:"Recorded",cycleId:cycle.id,
    cycleMonthId:cycleMonth.id,cycleMemberId:"enrol-1",
    actionTarget:type==="SAVINGS_POSTED" ? {memberPage:"my-savings"} : {memberPage:"my-reports",report},
    metadata:{memberCode:"OLD"}};
  const go = vi.fn();
  await render(<NotificationsPage role="MEMBER" setPage={go} initialEvents={[event]} notificationsApi={async () => ({})} />);
  await click("View");
  const [page,intent] = go.mock.calls[0];
  expect(page).toBe("my-reports");
  expect(intent.cycleMemberId).toBe("enrol-1");
  const entries = ["enrol-10","enrol-1","enrol-1"].map((id,i) => ({
    first_name:"Same",last_name:"Name",cycle_member_id:id, member_code:i===0?"OLD":null,
  }));
  const api = vi.fn(async () => ({data:{cycle,cycleMonth,rows:entries}}));
  await render(<MemberReportsPage {...period} initialPeriod={intent} requestedReport={intent.report} reportsApi={api} />);
  expect(document.body.textContent).toContain("Notification member · Same Name");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
  expect(document.querySelector('input[type="search"]').value).toBe("");
  await click("Run Report");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
  await click("View full report");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(3);
  expect(api).toHaveBeenCalledTimes(2);
});

it("does not guess from a reused code when the original membership is unavailable", async () => {
  await render(<MemberReportsPage {...period} initialPeriod={{cycleId:"c",cycleMemberId:"removed",memberCode:"A1"}}
    requestedReport="loans" reportsApi={async () => ({data:{cycle,cycleMonth,rows}})} />);
  expect(document.body.textContent).toContain("No matching records");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(0);
  await click("View full report");
  expect(document.querySelectorAll(".reports-card")).toHaveLength(2);
});

const contribution = {
  id:"notice", type:"CONTRIBUTION_POSTED", title:"Contribution posted", message:"Social fund payment",
  sourceTable:"contribution_payments",sourceId:"payment",cycleMemberId:"member",
  cycleId:"old",cycleMonthId:"july",actionTarget:{memberPage:"my-savings",adminPage:"savings"},
};
const payment = {id:"payment",first_name:"Test",last_name:"Member",amount:"240.00",
  contribution_type:"SOCIAL_FUND",cycle_name:"Previous cycle",month_number:1,status:"POSTED"};

it("opens another member's historical contribution and preserves the inbox",async () => {
  const go = vi.fn();
  const api = vi.fn(async path => path.endsWith("/detail") ? {data:payment} : {});
  await render(<NotificationsPage role="MEMBER" setPage={go} initialEvents={[contribution]} notificationsApi={api} />);
  expect(api).not.toHaveBeenCalled();
  await click("View");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("Previous cycle · Month 1");
  expect(dialog.textContent).toContain("Test Member");
  expect(dialog.textContent).toContain("K240.00");
  expect(go).not.toHaveBeenCalled();
  expect(api.mock.calls[0][0]).toBe("/notifications/notice/detail");
  await click("Back to notifications");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await click("View");
  await click("Open related page");
  expect(go).toHaveBeenCalledWith("my-reports",expect.objectContaining({
    report:"member-statements",cycleMemberId:"member",cycleId:"old",monthId:"july",
  }));
});

it("keeps missing records unread and never substitutes a different source",async () => {
  const go = vi.fn();
  const api = vi.fn(async () => ({data:{...payment,id:"different"}}));
  await render(<NotificationsPage role="MEMBER" setPage={go} initialEvents={[contribution]} notificationsApi={api} />);
  await click("View");
  expect(document.body.textContent).toContain("Record unavailable");
  expect(document.body.textContent).not.toContain("Test Member");
  expect(go).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});

it("retries failed lookups and identifies the original ledger entry",async () => {
  const api = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
    data:{...payment,status:"REVERSAL",reversed_transaction_id:"original",original_type:"GROUP_EXPENSE"}});
  await render(<NotificationsPage role="ADMIN" initialEvents={[{...contribution,type:"EXPENSE_REVERSED",
    sourceTable:"ledger_transactions",readAt:"2026-07-31"}]} notificationsApi={api} />);
  await click("View");
  await click("Try again");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("Original ledger entryoriginal");
  expect(api).toHaveBeenCalledTimes(2);
});



it("waits for a successful destination load and retries only a failed receipt", async () => {
  const receipt = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  const reports = vi.fn().mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValue({data:{cycle,cycleMonth,rows}});
  await render(<NotificationDestination notificationId="notice" notificationsApi={receipt}>
    <MemberReportsPage {...period} requestedReport="loans" reportsApi={reports} />
  </NotificationDestination>);
  expect(receipt).not.toHaveBeenCalled();
  await click("Run Report");
  expect(receipt).toHaveBeenCalledWith("/notifications/read?includeCount=0",
    {method:"POST",body:{notificationIds:["notice"]}});
  await click("Retry read status");
  await click("Run Report");
  expect(receipt).toHaveBeenCalledTimes(2);
  expect(reports).toHaveBeenCalledTimes(3);
});

it("deduplicates clicks on one notice while another receipt is pending", async () => {
  const resolve = [];
  const api = vi.fn(() => new Promise(done => resolve.push(done)));
  await render(<NotificationsPage initialEvents={[contribution,{...contribution,id:"second"}]}
    role="MEMBER" notificationsApi={api}/>);
  const buttons = [...document.querySelectorAll("button")].filter(b => b.textContent==="Mark read");
  await act(async () => { buttons[0].click(); buttons[0].click(); buttons[1].click(); });
  expect(api.mock.calls.map(([,opts])=>opts.body.notificationIds)).toEqual([["notice"],["second"]]);
  await act(async () => resolve[1]({}));
  expect(document.body.textContent).toContain("Mark read");
  await act(async () => resolve[0]({}));
  expect(document.body.textContent).not.toContain("Mark read");
});

it("keeps a failed receipt visible in the detail without fetching the record twice", async () => {
  const api = vi.fn().mockResolvedValueOnce({data:payment}).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  await render(<NotificationsPage role="MEMBER" setPage={vi.fn()} initialEvents={[contribution]} notificationsApi={api}/>);
  await click("View");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("Retry read status");
  await click("Retry read status");
  expect(api.mock.calls.filter(([path]) => path.endsWith("/detail"))).toHaveLength(1);
  expect(document.body.textContent).not.toContain("Retry read status");
});

it("aborts a dismissed detail without marking it read", async () => {
  let finish;
  const api = vi.fn(() => new Promise(resolve => {finish=resolve;}));
  await render(<NotificationsPage initialEvents={[contribution]} notificationsApi={api}/>);
  await click("View");
  await click("Back to notifications");
  expect(api.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish({data:payment}));
  expect(api).toHaveBeenCalledTimes(1);
});

it("recovers a failed destination render without leaving the app", async () => {
  let fail = true;
  function Broken() {
    if (fail) throw new Error("test render failure");
    return <p>Recovered</p>;
  }
  const error = vi.spyOn(console,"error").mockImplementation(()=>{});
  try {
    await render(<NotificationBoundary onBack={vi.fn()}><Broken /></NotificationBoundary>);
    expect(document.body.textContent).toContain("Back to notifications");
    fail = false;
    await click("Try again");
    expect(document.body.textContent).toContain("Recovered");
  } finally { error.mockRestore(); }
});

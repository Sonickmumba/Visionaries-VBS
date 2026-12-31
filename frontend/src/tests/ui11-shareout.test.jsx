// @vitest-environment jsdom
import React, {act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach, afterEach, expect, it, vi} from "vitest";
import {ShareoutPage} from "../pages/admin/ShareoutPage.jsx";
import {MemberShareoutPage, statementCsv} from "../pages/member/MemberShareoutPage.jsx";
import {AllocationList, payment, settlement} from "../components/ShareoutReview.jsx";

const cycle = {id:"c",name:"June group",common_interest_rate:"0.12"};
vi.mock("../contexts/FinancialPeriod.jsx", async importOriginal => ({
  ...await importOriginal(),
  PeriodWorkspace: ({children}) => children,
  usePeriod: () => ({cycle,cycleId:cycle.id,cycles:[cycle]}),
}));
const row = {cycle_member_id:"m",first_name:"Ada",member_code:"A",net_shareout:"75.38",status:"POSTED",total_deductions:"25.00"};
const readiness = {totalMonths:6,unlockedMonths:0,pendingLoans:0,pendingDeclarations:0,warnings:[]};
const record = {cycle,shareout:{cycle_id:"c",status:"DRAFT",eligible_member_count:1,total_net_shareout:"75.38"},members:[row],readiness};
let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
const render = node => act(async () => root.render(node));
const button = label => [...document.querySelectorAll("button")].find(item => item.textContent.includes(label));
const click = label => act(async () => button(label).click());
function client(checks=readiness) {
  return vi.fn(async path => {
    if (path.startsWith("/shareout/review")) return {data:{readiness:checks}};
    if (path.startsWith("/shareout/surplus")) return {data:{cycle,rows:[]}};
    if (path === "/shareout/preview") return {data:record};
    if (path.startsWith("/reports/center")) return {data:{rows:[row,{...row,first_name:"Ben",cycle_member_id:"b"}]}};
    return {data:{...record,shareout:{...record.shareout,status:path==="/shareout/post"?"POSTED":"DRAFT"}}};
  });
}
it("requires a new draft, permits cancellation and blocks a double click",async () => {
  const api = client();
  await render(<ShareoutPage apiClient={api} />);
  await click("Final review");
  expect(button("Review posting").disabled).toBe(true);
  await click("Generate Preview");
  await click("Final review");
  await click("Review posting");
  expect(document.querySelector('[role="dialog"]').textContent).toContain("June group");
  await click("Cancel");
  expect(api.mock.calls.some(([p])=>p==="/shareout/post")).toBe(false);
  await click("Review posting");
  const submit=button("Post Shareout and Close Cycle");
  await act(async () => {submit.click(); submit.click();});
  expect(api.mock.calls.filter(([p])=>p==="/shareout/post")).toHaveLength(1);
  expect(button("Generate Preview")).toBeUndefined();
});
it("respects pending obligations and the configured rate",async () => {
  await render(<ShareoutPage apiClient={client({...readiness,warnings:["Pending loan"]})} />);
  await click("Surplus");
  expect(document.body.textContent).toContain("12%");
  await click("Generate Preview");
  await click("Final review");
  expect(document.body.textContent).toContain("Pending loan");
  expect(button("Review posting").disabled).toBe(true);
});
it("keeps auditor actions read-only",async () => {
  await render(<ShareoutPage auditor apiClient={client()} />);
  expect(button("Generate Preview")).toBeUndefined();
  await click("Final review");
  expect(button("Review posting")).toBeUndefined();
});
it("separates personal entitlement and group rows, with no payment inferred from posting",async () => {
  const api=client().mockResolvedValueOnce({data:{...record,shareout:{...record.shareout,status:"POSTED"}}});
  await render(<MemberShareoutPage apiClient={api} />);
  expect(document.body.textContent).toContain("K75.38");
  expect(document.body.textContent).toContain("Payment unconfirmed");
  expect(document.body.textContent).not.toContain("Ben");
  await click("View group allocations");
  expect(document.body.textContent).toContain("Ben");
  expect(document.querySelector(".personal-statement").textContent).not.toContain("Ben");
  expect(api.mock.calls.every(([,opts])=>!opts.method)).toBe(true);
  expect(statementCsv(cycle,record.shareout,row)).toContain('"Net shareout","75.38"');
  expect(payment({...row,paid_at:"2026-09-10"})).toContain("2026-09-10");
  expect(settlement({accumulatedSavings:12.34,accumulated_savings:"12.345"},"accumulated_savings")).toBe(12.34);
});
it("bounds rendering for ten thousand members and searches past the first page",async () => {
  const members=Array.from({length:10000},(_,i)=>({...row,cycle_member_id:String(i),member_code:"C"+i}));
  await render(<AllocationList members={members} />);
  expect(document.querySelectorAll("article")).toHaveLength(50);
  const input=document.querySelector("input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"C9999");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(document.querySelectorAll("article")).toHaveLength(1);
  expect(document.body.textContent).toContain("C9999");
});

it("flags an outdated draft and a surplus shortfall before generating a preview", async () => {
  const api = client();
  await render(<ShareoutPage apiClient={async path => {
    if (path.startsWith("/shareout/surplus")) return {data:{
      cycle,rows:[],totals:{closingBalance:-200},warnings:["Group surplus deficit in month 1"]
    }};
    if (path.startsWith("/shareout?")) return {data:{...record,shareout:{...record.shareout,total_group_surplus:"115.00"}}};
    return api(path);
  }} />);
  expect(document.body.textContent).toContain("outdated group surplus");
  expect(document.body.textContent).toContain("Group surplus deficit in month 1");
  await click("Final review");
  expect(button("Review posting").disabled).toBe(true);
});

it("shows excluded balances and limits the eligibility list to one page",async () => {
  const rows = Array.from({length:51},(_,i)=>({cycle_member_id:String(i),first_name:"Enrolment"+i,
    cycle_member_status:"REMOVED",decision:"REVIEW",balances:{social:"240"}}));
  await render(<ShareoutPage apiClient={client({...readiness,entitlement:{
    rows,eligible:0,pending:0,excluded:51,unresolved:51}})} />);
  const section = document.querySelector('[aria-label="Share-out eligibility"]');
  expect(section.textContent).toContain("51 excluded accounts with balances");
  expect(section.querySelectorAll("article")).toHaveLength(50);
  expect(section.textContent).toContain("K240.00");
  expect(section.textContent).not.toContain("Enrolment50");
});

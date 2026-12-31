// @vitest-environment jsdom
import React, {act} from "react";
import {createRoot} from "react-dom/client";
import {renderToStaticMarkup} from "react-dom/server";
import {it, expect, vi, beforeEach, afterEach} from "vitest";
import {CommonInterestPage} from "../pages/admin/CommonInterestPage.jsx";
import {MonthlyClosingPage} from "../pages/admin/MonthlyClosingPage.jsx";
import {methods, eligibility, reconcile} from "../pages/admin/interestReview.js";

const cycle = {id:"c",name:"Cycle",minimum_borrowing_amount:20000};
const cycleMonth = {id:"m",month_number:3,status:"OPEN"};
const period = {initialCycles:[cycle],initialCycleDetail:{months:[cycleMonth]}};
const preview = {cycle,cycleMonth,members:[],totals:{openingSavings:30000,closingSavings:46000},generatedAt:"2026-09-26T10:00:00Z"};
const checks = {negative:1,charges:"0.18",pool:"0.18",posted:"300",pending:"0"};
const reviewer = {id:"admin",email:"reviewer@example.test"};
const receipt = {run:{id:"approved-run",status:"APPROVED",cycle_month_id:"m"},summary:{},snapshotCount:30};
let root;
const button = text => [...document.querySelectorAll("button")].find(node => node.textContent.trim() === text);
const click = text => act(async () => button(text).click());
const mount = api => act(async () => root.render(<MonthlyClosingPage {...period} closingApi={api} reviewer={reviewer}/>));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  sessionStorage.clear();
  document.body.innerHTML='<div id="test"></div>';
  root=createRoot(document.getElementById("test"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("explains all three methods including a zero shortfall", () => {
  const member = {status:"NEVER_BORROWED",shortfall:0};
  expect(methods.map(m => eligibility(member,m.value).split(" ")[0])).toEqual(["Eligible","Excluded","Eligible"]);
  const html = renderToStaticMarkup(<CommonInterestPage {...period} initialPreview={{
    ...preview,members:[member],allocationMethod:methods[1].value,allocations:[],
    unborrowedMoney:166106.20,commonInterestRate:0.15,commonInterestPool:24915.93
  }} />);
  expect(html).toContain("K166,106.20 × 15% = K24,915.93");
  expect(html).toContain("No members qualify");
  expect(html).toContain("Allocated charges differ");
});

it("reconciles the whole schedule and flags negative amounts beyond the visible page", () => {
  const allocations = Array.from({length:500},(_,i) => ({cycle_member_id:i+1,first_name:"Member"+i,assignedBase:0.64,charge:i===499?-1.9:0.1}));
  const html = renderToStaticMarkup(<CommonInterestPage {...period} initialPreview={{
    ...preview,allocations,members:allocations,allocationMethod:methods[2].value,commonInterestPool:48
  }} />);
  expect(html).toContain("Negative allocation detected");
  expect(html).not.toContain("Member499");
  expect(html).toContain("500 / 0");
  expect(reconcile(allocations)).toEqual({negative:1,base:"320.00",charges:"48.0"});
});

it("refreshes before review, names the lock choice and never submits on cancellation", async () => {
  const api=vi.fn(async () => ({data:{...preview,checks}}));
  await mount(api);
  await act(async () => document.querySelector('input[type=checkbox]').click());
  await click("Run Closing");
  expect(button("Close and lock Month 3")).toBeTruthy();
  const text=document.querySelector('[role=dialog]').textContent;
  for (const item of [reviewer.email,"K46,000.00","K300.00","Negative allocation"]) expect(text).toContain(item);
  await click("Cancel");
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls.every(([url]) => url.includes("/preview"))).toBe(true);
});

it("prevents confirmation if a refreshed month is locked", async () => {
  const api=vi.fn().mockResolvedValueOnce({data:preview}).mockResolvedValue({data:{...preview,cycleMonth:{...cycleMonth,status:"LOCKED"}}});
  await mount(api);
  await click("Run Closing");
  expect(button("Run Closing").disabled).toBe(true);
  expect(document.querySelector('[role=dialog]')).toBeNull();
});

it.each(["FAILED","COMPLETED"])("recovers a timed-out job by GET only, ending in %s", async status => {
  let polls=0;
  const api=vi.fn(async (url,options) => {
    if(options?.method==="POST") { options.onClosingJob("job"); throw Error("timeout"); }
    if(url.endsWith("/jobs/job")) return ++polls===1 ? {status:"QUEUED"} : {status,result:receipt};
    return {data:preview};
  });
  await mount(api);
  await click("Run Closing");
  await click("Close Month 3");
  expect(sessionStorage.getItem("vb:closing:admin:m")).toBe("job");
  await act(async () => root.render(null));
  await mount(api);
  await click("Check closing status");
  expect(document.body.textContent).not.toContain("Monthly Closing Posted");
  await click("Check closing status");
  expect(document.body.textContent.includes("Monthly Closing Posted")).toBe(status==="COMPLETED");
  expect(api.mock.calls.filter(([,opts])=>opts?.method==="POST")).toHaveLength(1);
  expect(sessionStorage.getItem("vb:closing:admin:m")).toBeNull();
});

it("shows changed totals before opening the confirmation", async () => {
  const updated={...preview,totals:{...preview.totals, closingSavings:50500}};
  const api=vi.fn().mockResolvedValueOnce({data:preview}).mockResolvedValue({data:updated});
  await mount(api);
  await click("Run Closing");
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(document.body.textContent).toContain("The preview changed");
  expect(document.body.textContent).toContain("K50,500.00");
  await click("Run Closing");
  expect(button("Close Month 3")).toBeTruthy();
});

it("shows the posted original, override and final charge apart from the preview", async () => {
  const run={data:{allocation_method:"ALL_MEMBERS_EQUAL",common_interest_pool:25},
    allocations:[{id:"row",first_name:"Member",assigned_base:100,calculated_charge:15,override_id:"adjustment",final_charge:25}]};
  await act(async () => root.render(<CommonInterestPage {...period}
    initialPreview={{...preview,existingRun:run.data,allocations:[]}} initialRun={run}/>));
  expect(button("Post Allocation").disabled).toBe(true);
  await click("Posted Run");
  expect(document.body.textContent).toContain("K15.00");
  expect(document.body.textContent).toContain("adjustment");
  expect(document.body.textContent).toContain("K25.00");
});

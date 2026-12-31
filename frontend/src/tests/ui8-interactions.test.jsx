// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Approvals } from "../pages/admin/Approvals.jsx";
import { LoanActivity } from "../components/ui/LoanActivity.jsx";
import { SavingsContributionPage } from "../pages/admin/SavingsContributionPage.jsx";
import { MonthlyBalances } from "../components/ui/MonthlyBalances.jsx";

let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const button = text => [...document.querySelectorAll("button")].find(el => el.textContent.includes(text));
const click = text => act(async () => button(text).click());

it("protects self-review, respects cancellation and refreshes a competing decision", async () => {
  const navigate = vi.fn();
  const confirm = vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const item = {id:"one",path:"/ledger/example/reverse",payload:{reason:"Test"},can_review:true};
  let decided = false;
  const api = vi.fn(async (url,options) => {
    if (options?.method === "POST") {
      decided = true;
      throw Object.assign(new Error("Already decided"), {status:409});
    }
    if (url === "/reviews/queues") return {data:{cycle_id:"c", month_id:"m", loans:101}};
    return {enabled:true, data:decided ? [] : [item,{...item,id:"two",can_review:false}]};
  });
  await act(async () => root.render(<Approvals api={api} setPage={navigate} />));
  expect(document.body.textContent.match(/Approve and post/g)).toHaveLength(1);
  await click("Pending loans");
  expect(navigate).toHaveBeenCalledWith("loans",{pendingCycleId:"c"});
  await click("Approve and post");
  expect(decided).toBe(false);
  await click("Approve and post");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain("Already decided");
  expect(button("Approve and post")).toBeUndefined();
  expect(api.mock.calls.filter(([,options]) => options?.method === "POST")).toHaveLength(1);
});

it("pages loan requests and keeps approvals distinct from disbursements", async () => {
  const api = vi.fn(async url => ({data:[{id:"r",requested_at:"2026-07-01",requested_amount:"500",status:"APPROVED",is_disbursed:url.endsWith("2")}],hasMore:url.endsWith("1")}));
  await act(async () => root.render(<LoanActivity api={api} memberId="member" />));
  expect(document.body.textContent).toContain("APPROVED");
  expect(document.body.textContent).not.toContain("Disbursed");
  await click("Next");
  expect(document.body.textContent).toContain("Disbursed");
});

it("cancels the contribution review before any write", async () => {
  const api = vi.fn();
  const context = {cycle:{id:"c",name:"Example",social_fund_amount:240},cycleMonth:{id:"m",month_number:1},
    members:[{cycle_member_id:"member",first_name:"Test",membership_fee_paid:true}]};
  await act(async () => root.render(<SavingsContributionPage initialContext={context} savingsApi={api} />));
  expect(button("Membership Paid").disabled).toBe(true);
  await click("Post Social Fund");
  expect(document.body.textContent).toContain("Confirm social fund");
  await click("Cancel");
  expect(api).not.toHaveBeenCalled();
});

it("keeps large histories bounded while navigating", async () => {
  const rows = Array.from({length:10000},(_,i)=>({cycle_month_id:i,month_number:10000-i}));
  await act(async () => root.render(<MonthlyBalances snapshots={rows} />));
  await click("Older");
  expect(document.querySelectorAll("details")).toHaveLength(6);
  expect(document.body.textContent).toContain("Month 9994");
});

it("reviews a disbursement separately from an approved request", async () => {
  const { LoanScreensPage } = await import("../pages/admin/LoanScreensPage.jsx");
  const api = vi.fn();
  const member = {first_name:"Example",cycle_member_id:"m"};
  const context = {cycle:{id:"c"},cycleMonth:{month_number:1},members:[member]};
  const request = {...member,id:"r",status:"APPROVED",requested_amount:"1500",approved_amount:"1200"};
  await act(async () => root.render(<LoanScreensPage loansApi={api} initialContext={context} initialRequests={[request]} />));
  await click("Review");
  await click("Disburse Loan");
  expect(document.body.textContent).toContain("Confirm loan disbursement");
  expect(document.body.textContent).toContain("K1,200.00");
  await click("Cancel");
  expect(api).not.toHaveBeenCalled();
});

it("requires confirmation before converting an unpaid penalty", async () => {
  const { PenaltyScreensPage } = await import("../pages/admin/PenaltyScreensPage.jsx");
  const api = vi.fn();
  const context = {cycle:{id:"c"},cycleMonth:{month_number:1},members:[]};
  const row = {id:"p",status:"ASSESSED",amount_assessed:"200",amount_paid:"0"};
  await act(async () => root.render(<PenaltyScreensPage penaltiesApi={api} initialContext={context} initialPenalties={[row]} />));
  await click("View Details");
  await click("Convert to Loan");
  expect(document.body.textContent).toContain("Confirm penalty conversion");
  await click("Cancel");
  expect(api).not.toHaveBeenCalled();
});

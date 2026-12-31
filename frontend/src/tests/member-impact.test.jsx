// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemberImpact } from "../pages/admin/MemberImpact.jsx";

let root, api, complete;
const click = node => act(async () => node.click());
const confirm = () => [...document.querySelectorAll("button")].find(b => b.textContent === "Confirm change");
async function choose(action) {
  const select = document.querySelector("select");
  await act(async () => {
    select.value = action;
    select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  const reason = document.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(reason,"Committee decision");
    reason.dispatchEvent(new Event("input",{bubbles:true}));
  });
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  complete = vi.fn();
  api = vi.fn().mockResolvedValue({data:{
    revision:"snapshot",member:{id:"m",first_name:"Ada",role:"MEMBER",is_active:true,login_active:true},
    cycles:[{name:"Used",id:"used",status:"ACTIVE",savings:"100",can_exit:false},
      {name:"Unused",id:"unused",cycle_id:"c",status:"ACTIVE",can_exit:true}],
  }});
  await act(async () => root.render(<MemberImpact memberId="m" memberApi={api} onClose={()=>{}} onComplete={complete} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
it("requires a reason and acknowledgement before deactivation", async () => {
  expect(confirm().disabled).toBe(true);
  expect(document.body.textContent).toContain("K100.00");
  await choose("deactivate");
  expect(confirm().disabled).toBe(true);
  await click(document.querySelector("input[type=checkbox]"));
  await click(confirm());
  expect(api).toHaveBeenLastCalledWith("/members/m/deactivate",{method:"POST",body:{
    revision:"snapshot",reason:"Committee decision",acknowledgeParticipation:true}});
  expect(complete).toHaveBeenCalledOnce();
});
it("offers cycle exit only on unused participation", async () => {
  expect(document.querySelector("option[value=used]")).toBeNull();
  await choose("unused");
  await click(confirm());
  expect(api).toHaveBeenLastCalledWith("/cycles/c/members/unused",{method:"PATCH",body:{
    revision:"snapshot",reason:"Committee decision",status:"INACTIVE"}});
});
it("keeps suspension independent and prevents a stale retry", async () => {
  await choose("suspend-login");
  api.mockRejectedValueOnce(new Error("Review changed"));
  await click(confirm());
  expect(api.mock.calls.at(-1)[0]).toBe("/members/m/suspend-login");
  expect(document.body.textContent).toContain("Review changed");
  expect(confirm().disabled).toBe(true);
  expect(complete).not.toHaveBeenCalled();
});
it("requires a selectable month for rejoining and excludes protected periods",async () => {
  const next = vi.fn().mockResolvedValue({data:{revision:"r",member:{is_active:true},
    cycles:[{id:"prior",cycle_id:"c",name:"Prior",status:"INACTIVE",rejoin_months:["open"],periods:[
      {id:"closed",available:false,period_start:"July"},{id:"open",available:true,period_start:"August"}]}]}});
  await act(async () => root.render(<MemberImpact memberId="new" memberApi={next} onComplete={complete} />));
  await choose("prior");
  expect(confirm().disabled).toBe(true);
  expect(document.querySelector("option[value=closed]")).toBeNull();
  const period = document.querySelectorAll("select")[1];
  await act(async () => {
    period.value="open";
    period.dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(confirm().disabled).toBe(true);
  await click(document.querySelector("input[type=checkbox]"));
  await click(confirm());
  expect(next).toHaveBeenLastCalledWith("/cycles/c/members/prior",{method:"PATCH",body:{
    revision:"r",status:"ACTIVE",acknowledgeParticipation:true,effectiveMonthId:"open",reason:"Committee decision"}});
});

it("requires acknowledgement to withdraw an exit even after the last month locks", async () => {
  const next = vi.fn().mockResolvedValue({data:{revision:"pending",member:{is_active:true},
    cycles:[{id:"held",cycle_id:"c",name:"Prior",status:"ACTIVE",exit_pending_from:2,
      periods:[{id:"closed",available:false,period_start:"July"}]}]}});
  await act(async () => root.render(<MemberImpact memberId="held" memberApi={next} onComplete={complete} />));
  await choose("held");
  expect(confirm().disabled).toBe(true);
  expect(document.body.textContent).toContain("Exit pending settlement from month 2");
  await click(document.querySelector("input[type=checkbox]"));
  await click(confirm());
  expect(next).toHaveBeenLastCalledWith("/cycles/c/members/held",{method:"PATCH",body:{
    revision:"pending",status:"WITHDRAW_EXIT",reason:"Committee decision"}});
});

it("submits a reviewed hold for the first selected month without ending participation",async () => {
  const next = vi.fn().mockResolvedValue({data:{revision:"used",member:{is_active:true},
    cycles:[{id:"loan",cycle_id:"c",name:"Cycle",status:"ACTIVE",can_request_exit:true,
      periods:[{id:"aug",period_start:"August",available:true,participating:true}]}]}});
  await act(async () => root.render(<MemberImpact memberId="loan" memberApi={next} onComplete={complete} />));
  await choose("loan");
  await click(document.querySelector("input[type=checkbox]"));
  expect(confirm().disabled).toBe(true);
  const period = document.querySelectorAll("select")[1];
  await act(async () => {
    period.value="aug";
    period.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await click(confirm());
  expect(next).toHaveBeenLastCalledWith("/cycles/c/members/loan",{method:"PATCH",body:{
    revision:"used",status:"REQUEST_EXIT",effectiveMonthId:"aug",reason:"Committee decision"}});
});

it("reviews group activation independently of cycle return and login suspension",async () => {
  const next = vi.fn().mockResolvedValue({data:{revision:"off",member:{is_active:false,role:"MEMBER",
    user_id:"user",login_active:false,suspended_by_membership:false},cycles:[
    {id:"exited",cycle_id:"c",name:"Earlier",status:"INACTIVE",rejoin_months:[]},
    {id:"removed",cycle_id:"d",name:"Other",status:"REMOVED"}]}});
  await act(async () => root.render(<MemberImpact memberId="off" memberApi={next} onComplete={complete} />));
  expect(document.querySelector("option[value=exited]")).toBeNull();
  expect(document.querySelector("option[value=removed]")).toBeNull();
  await choose("activate");
  expect(document.body.textContent).toContain("Login access stays unchanged");
  expect(confirm().disabled).toBe(true);
  await click(document.querySelector("input[type=checkbox]"));
  await click(confirm());
  expect(next).toHaveBeenLastCalledWith("/members/off/activate",{method:"POST",body:{
    revision:"off",acknowledgeParticipation:true,reason:"Committee decision"}});
});

it("loads reconciliation on demand and opens review without submitting changes",async () => {
  const {MembershipReconciliation} = await import("../pages/admin/MembershipReconciliation.jsx");
  const read = vi.fn().mockResolvedValueOnce({data:[{id:"m",first_name:"Ada",cycles:[
    {name:"July",inactive_group:true,recorded:true,repeated_surname:true}]}],next:"m"}).mockResolvedValue({data:[]});
  const review = vi.fn();
  await act(async () => root.render(<MembershipReconciliation memberApi={read} onReview={review} version={0}/>));
  expect(read).not.toHaveBeenCalled();
  const button = label => [...document.querySelectorAll("button")].find(b => b.textContent===label);
  await click(button("Review memberships"));
  expect(document.body.textContent).toContain("Review existing activity");
  expect(document.body.textContent).toContain("Repeated surname");
  await click(button("Review balances and access"));
  expect(review).toHaveBeenCalledWith("m");
  await click(button("Next"));
  expect(read.mock.calls).toEqual([["/members/reconciliation"],["/members/reconciliation?after=m"]]);
  expect(document.body.textContent).toContain("No more memberships flagged");
});

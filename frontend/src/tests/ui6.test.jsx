// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { MemberManagementPage } from "../pages/admin/MemberManagementPage.jsx";
import { MemberInvitation, MembershipApplications } from "../pages/admin/MembershipAccess.jsx";
import { CycleScreensPage } from "../pages/admin/CycleScreensPage.jsx";
import { WorkspaceRole } from "../contexts/WorkspaceRole.jsx";

let root;
const member = { id:"m", first_name:"Ana", last_name:"Banda", is_active:true, member_code:"A-1" };
const cycle = { id:"c", name:"Spring", status:"DRAFT", start_date:"2026-07-01", end_date:"2026-12-31",
  savings_cap:"30000", minimum_borrowing_amount:"20000", savings_interest_rate:"0.15", loan_interest_rate:"0.15",
  common_interest_rate:"0.15", social_fund_amount:"240", membership_fee_amount:"80", declaration_start_day:28,
  declaration_end_day:3, payout_start_day:4, payout_end_day:5 };
const text = () => document.body.textContent;
const render = node => act(async () => root.render(node));
const click = label => act(async () => {
  const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === label);
  expect(button, label).toBeTruthy();
  button.click();
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main"));
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("pages long histories on demand and keeps login suspension separate from membership", async () => {
  const api = vi.fn().mockResolvedValueOnce({ data:[{transaction_type:"SAVINGS_DEPOSIT",amount:500}], hasMore:true })
    .mockResolvedValueOnce({data:[]});
  await render(<MemberManagementPage memberApi={api} initialMembers={[member]} initialCycles={[]}
    initialDetail={{data:{...member,user_id:"u", membership_state:"APPROVED",email_verified_at:"2026-07-01",login_active:false},
      overview:{savings:"50500"}}} />);
  expect(text()).toContain("K50,500.00");
  await click("Account access");
  expect(text()).toContain("Suspended");
  expect(api).not.toHaveBeenCalled();
  await click("Savings");
  expect(text()).toContain("K500.00");
  await click("Next");
  expect(api).toHaveBeenLastCalledWith("/members/m?section=savings&page=2");
  expect(text()).not.toContain("K500.00");
});

it("compares duplicate names without linking automatically or on cancellation", async () => {
  const item = {id:"u",email:"ana@example.org",profile:{firstName:"Ana",lastName:"Banda"}};
  const api = vi.fn().mockResolvedValueOnce({data:[item]}).mockResolvedValueOnce({data:[member,{...member,id:"m2",member_code:"A-2"}]})
    .mockResolvedValue({data:[]});
  await render(<MembershipApplications api={api} refresh={vi.fn()} />);
  await click("Membership applications");
  await click("Link existing member");
  document.querySelector('[name="term"]').value = "Ana";
  await click("Find profiles");
  expect(document.querySelectorAll("mark")).toHaveLength(4);
  await click("Link Ana · Banda · A-2");
  expect(api).toHaveBeenCalledTimes(2);
  window.confirm.mockReturnValue(true);
  await click("Link Ana · Banda · A-2");
  expect(api).toHaveBeenCalledWith("/members/applications/u",{method:"POST",body:{decision:"approve",memberId:"m2"}});
});

it.each([["Approve as new","approve"],["Reject","reject"]])("reviews %s before submitting",async (label,decision)=>{
  const api = vi.fn().mockResolvedValueOnce({data:[{id:"u",email:"ana@example.org",profile:{firstName:"Ana"}}]}).mockResolvedValue({data:[]});
  await render(<MembershipApplications api={api} refresh={vi.fn()} />);
  await click("Membership applications");
  await click(label);
  expect(api).toHaveBeenCalledTimes(1);
  window.confirm.mockReturnValue(true);
  await click(label);
  expect(api).toHaveBeenCalledWith("/members/applications/u",{method:"POST",body:{decision,memberId:undefined}});
});

it("confirms the invitation recipient before simulated delivery", async () => {
  const api = vi.fn().mockResolvedValue({data:{invitationDelivery:{}}});
  await render(<MemberInvitation member={member} api={api}/>);
  document.querySelector('[name="email"]').value="ana@example.org";
  await click("Invite to existing profile");
  expect(api).not.toHaveBeenCalled();
  window.confirm.mockReturnValue(true);
  await click("Invite to existing profile");
  expect(api).toHaveBeenCalledWith("/members/m/invite",{method:"POST",body:{email:"ana@example.org"}});
});

it("shows locked periods, groups cycles and allows cancelling activation and edits", async () => {
  const api = vi.fn();
  await render(<CycleScreensPage cycleApi={api} initialCycles={[cycle,{...cycle,id:"2",status:"ACTIVE"},{...cycle,id:"3",status:"CLOSED"}]}
    initialDetail={{data:cycle,months:[{month_number:1,status:"LOCKED",period_start:"2026-07-01"}]}}/>);
  for (const label of ["Current · 1","Upcoming · 1","Completed · 1","2026-07-01","LOCKED"]) expect(text()).toContain(label);
  await click("Activate Cycle");
  expect(text()).toContain("DRAFT → ACTIVE");
  await click("Cancel");
  await click("Edit Rules");
  await click("Review changes");
  expect(text()).toContain("Original");
  await click("Back to edit");
  await click("Cancel");
  expect(api).not.toHaveBeenCalled();
});

it("keeps auditors read-only", async () => {
  await render(<WorkspaceRole.Provider value="AUDITOR">
    <MemberManagementPage initialMembers={[member]} initialCycles={[]} />
    <CycleScreensPage initialCycles={[cycle]} initialDetail={{data:cycle}} />
  </WorkspaceRole.Provider>);
  for(const label of ["Edit Rules","Activate Cycle","Membership applications","Add member","Deactivate"]) expect(text()).not.toContain(label);
  expect(text()).toContain("Ana Banda");
});

it("returns to the same directory page and scroll position without fetching again", async () => {
  vi.stubGlobal("requestAnimationFrame", callback => callback());
  vi.stubGlobal("scrollY", 520);
  const api = vi.fn().mockResolvedValueOnce({data:[member],pagination:{page:1,totalPages:2}})
    .mockResolvedValueOnce({data:[member],pagination:{page:2,totalPages:2}})
    .mockResolvedValueOnce({data:member,overview:{savings:123}});
  await render(<MemberManagementPage memberApi={api} initialCycles={[]} />);
  await act(async () => document.querySelector('[aria-label="Next page"]').click());
  await click("View Details");
  await click("Back");
  expect(text()).toContain("Page 2 of 2");
  expect(window.scrollTo).toHaveBeenLastCalledWith(0,520);
  expect(api).toHaveBeenCalledTimes(3);
});

it("shows an empty result and refreshes the directory on clear", async () => {
  const api = vi.fn().mockResolvedValue({data:[member]});
  await render(<MemberManagementPage initialMembers={[]} initialCycles={[]} memberApi={api} />);
  expect(text()).toContain("No members found");
  await click("Clear");
  expect(api).toHaveBeenCalledWith("/members?page=1&limit=10");
  expect(text()).toContain("Ana Banda");
});

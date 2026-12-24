// @vitest-environment jsdom
import React, {act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach, afterEach, expect, it, vi} from "vitest";
import {SettingsPage} from "../pages/admin/SettingsPage.jsx";
import {DeliveryPreferences} from "../pages/DeliveryPreferences.jsx";
import {MemberMorePage} from "../pages/member/MemberMorePage.jsx";
import {NotificationsPage} from "../pages/NotificationsPage.jsx";
import {NotificationUnreadProvider} from "../contexts/NotificationUnreadContext.jsx";

let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const render = node => act(async () => root.render(node));
const button = label => [...document.querySelectorAll("button")].find(item => item.textContent.trim() === label);
const click = label => act(async () => button(label).click());
const type = (element,value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),"value").set.call(element,value);
  element.dispatchEvent(new Event("input",{bubbles:true}));
});

it("keeps settings scoped, guards dirty navigation and recovers after a failed save", async () => {
  const context = {cycles:[{id:"c",name:"July",status:"ACTIVE"}],selectedCycleId:"c",
    adminMfaRequired:true,appSettings:{notification_preferences:{emailEnabled:false}}};
  const api = vi.fn().mockRejectedValueOnce(new Error("private diagnostic"))
    .mockResolvedValueOnce({}).mockResolvedValueOnce({data:context});
  const guard={current:null};
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
  await render(<SettingsPage initialContext={context} settingsApi={api} leaveGuard={guard} />);
  await click("Cycle Rules");
  expect(button("Save Defaults").matches(":disabled")).toBe(true);
  await click("Notifications");
  await type(document.querySelector("textarea"),"changed schedule");
  expect(document.body.textContent).toContain("Unsaved changes");
  expect(guard.current()).toBe(false);
  await click("App Settings");
  expect(document.querySelector("textarea").value).toBe("changed schedule");
  await click("Save");
  expect(api).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await click("Save");
  expect(document.body.textContent).not.toContain("private diagnostic");
  expect(document.querySelector("textarea").value).toBe("changed schedule");
  await click("Save");
  expect(api.mock.calls.map(([url])=>url)).toEqual(["/settings/notification-preferences","/settings/notification-preferences","/settings/context?page=1&cycleId=c"]);
  expect(document.body.textContent).toContain("Notification preferences updated.");
  expect(document.body.textContent).not.toContain("Unsaved changes");
  await click("Account access");
  expect(document.body.textContent).toContain("Required at sign-in");
  expect(button("Log Out")).toBeTruthy();
});

it("shows channel and permission limits, retries safely and never exposes provider errors", async () => {
  vi.stubGlobal("Notification",{permission:"denied"});
  vi.stubGlobal("PushManager",{});
  vi.stubGlobal("isSecureContext",true);
  vi.stubGlobal("navigator",{serviceWorker:{}});
  const api=vi.fn().mockRejectedValueOnce(new Error("provider credential"))
    .mockResolvedValueOnce({subscriptions:["email"],available:{email:false,sms:false,push:true},emailVerified:false,
      delivery:{email:{latest:"failed"}}});
  await render(<DeliveryPreferences api={api} />);
  await click("Delivery preferences");
  expect(document.body.textContent).not.toContain("provider credential");
  await click("Retry status check");
  for (const label of ["Verification required","SMS · Off · Unavailable","Permission denied","last alert failed"]) {
    expect(document.body.textContent).toContain(label);
  }
  expect(api.mock.calls.every(args => args.length===1)).toBe(true);
});

it("loads More without a statement and opens the account and service destinations",async () => {
  const api=vi.fn().mockResolvedValue({member:{first_name:"Mary",member_code:"M011",is_active:false}});
  const go=vi.fn(), logout=vi.fn();
  await render(<MemberMorePage memberApi={api} setPage={go} onLogout={logout} />);
  expect(api.mock.calls).toEqual([["/auth/me"]]);
  expect(document.body.textContent).toContain("Inactive");
  expect(document.body.textContent).toContain("M011");
  for (const row of document.querySelectorAll(".member-more-menu-row")) await act(async () => row.click());
  expect(go.mock.calls.map(([page])=>page)).toEqual(["my-statement","my-penalties","my-shareout","my-declaration","my-reports","my-notifications"]);
  expect(logout).toHaveBeenCalledOnce();
});

it("restores the filtered inbox cursor and keeps repeat receipts separate",async () => {
  const event = {type:"DECLARATION_APPROVED",title:"Declaration approved",message:"Recorded",cycleId:"cycle",cycleMonthId:"month",
    actionTarget:{memberPage:"my-reports",report:"declarations"},metadata:{monthNumber:3}};
  const go=vi.fn();
  const api=vi.fn(async (url,opts) => opts?.method ? {} : {data:[{...event,id:"a"},{...event,id:"b"}],next:"older"});
  window.history.replaceState({workspace:"test",page:"my-notifications"},"");
  await render(<NotificationsPage notificationsApi={api} role="MEMBER" setPage={go} />);
  await click("My activity");
  await click("Older");
  expect(api.mock.calls.at(-1)[0]).toContain("filter=mine&includeCount=0&cursor=older");
  expect(document.querySelectorAll("details article")).toHaveLength(2);
  await click("View");
  expect(api.mock.calls.filter(([,opts])=>opts?.method).map(([,opts])=>opts.body)).toEqual([{notificationIds:["a"]}]);
  expect(go).toHaveBeenCalledWith("my-reports",expect.objectContaining({cycleId:"cycle",monthId:"month",report:"declarations"}));
  expect(window.history.state.inbox).toEqual({filter:"mine",history:["older"]});
  await render(<div />);
  await render(<NotificationsPage notificationsApi={api} role="MEMBER" setPage={go} />);
  expect(api.mock.calls.at(-1)[0]).toContain("filter=mine&includeCount=0&cursor=older");
  expect(document.body.textContent).toContain("Page 2");
  window.history.replaceState(null,"");
});

it("coalesces a burst after stream reconnect and refreshes unread totals",async () => {
  vi.useFakeTimers();
  let stream;
  vi.stubGlobal("EventSource",class extends EventTarget {
    constructor(){super();stream=this;}
    close(){}
  });
  const api=vi.fn().mockResolvedValue({unreadCount:8});
  await render(<NotificationUnreadProvider user={{id:"a",role:"MEMBER"}} notificationsApi={api}>
    <NotificationsPage notificationsApi={async()=>({data:[]})} />
  </NotificationUnreadProvider>);
  await act(async () => {
    stream.onerror();
    stream.dispatchEvent(new MessageEvent("ready",{data:"{}"}));
    for(let i=0;i<100;i++) stream.dispatchEvent(new Event("notification"));
    await vi.advanceTimersByTimeAsync(220);
  });
  expect(api).toHaveBeenCalledOnce();
  expect(button("Unread 8")).toBeTruthy();
  expect(document.body.textContent).toContain("Streaming");
});

it("queries a bounded account page and confirms suspension separately from membership", async () => {
  const user={id:"a",email:"review@example.org",role:"MEMBER",is_active:true,email_verified_at:"2026-01-01"};
  const context={users:[user],accountCounts:{matches:101,active:101,total:101}};
  const api=vi.fn().mockResolvedValueOnce({data:[user],counts:context.accountCounts});
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
  await render(<SettingsPage initialContext={context} settingsApi={api} />);
  await act(async () => document.querySelector('[aria-label="Next page"]').click());
  expect(api.mock.calls).toEqual([["/settings/users?page=2&search="]]);
  await click("Suspend sign-in");
  expect(confirm.mock.calls[0][0]).toContain("Cycle membership is unchanged");
  expect(api).toHaveBeenCalledOnce();
});

it("keeps shared notices, announcements and reminders reachable with their own actions",async () => {
  const types=["LOAN_DISBURSED","DECLARATION_APPROVED","PENALTY_ASSESSED","LEDGER_REVERSED","GROUP_ANNOUNCEMENT","DECLARATION_REMINDER"];
  const events=types.map((type,i)=>({id:String(i),type,title:type,message:type,createdAt:"2026-10-01",audience:"ALL",metadata:{cycleName:"October group",amount:123}}));
  await render(<NotificationsPage initialEvents={events} role="MEMBER" />);
  expect(document.querySelectorAll("article")).toHaveLength(6);
  await click("Group activity");
  expect(document.querySelectorAll("article")).toHaveLength(5);
  await click("Announcements");
  expect(document.querySelectorAll("article")).toHaveLength(1);
  await click("Reminders");
  expect(document.querySelector("article").textContent).toContain("DECLARATION_REMINDER");
  expect(document.querySelector("article").textContent).toContain("October group");
});

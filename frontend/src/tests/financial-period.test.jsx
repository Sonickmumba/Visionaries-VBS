// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client.js";
import { AppLayout } from "../layouts/AppLayouts.jsx";
import { MonthlyClosingPage } from "../pages/admin/MonthlyClosingPage.jsx";
import { PeriodWorkspace, usePeriod } from "../contexts/FinancialPeriod.jsx";
import { ReportsPage } from "../pages/admin/ReportsPage.jsx";

vi.mock("../api/client.js", () => ({ api: vi.fn() }));
const cycles = [{ id: "a", name: "Current", status: "ACTIVE" }, { id: "b", name: "Previous", status: "CLOSED" }];
const months = [
  { id: "jul", month_number: 1, status: "LOCKED", cycle_id: "a" },
  { id: "aug", month_number: 2, status: "OPEN", cycle_id: "a" },
];
let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", () => ({addEventListener:vi.fn(), removeEventListener:vi.fn()}));
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(document.getElementById("app"));
  api.mockReset().mockImplementation(async path => {
    if (path === "/cycles") return { data: cycles };
    if (path === "/cycles/a/months") return { data: months };
    if (path === "/cycles/b/months") return { data: [] };
    if (path === "/cycles/a") return { months, members: [] };
    throw new Error("Unexpected request " + path);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
const render = node => act(async () => root.render(node));
function Picker() {
  const { cycleId, cycleMonthId, setCycleMonthId, setCycleId } = usePeriod();
  return <><output>{cycleId}/{cycleMonthId}</output>
    <button onClick={() => setCycleMonthId("jul")}>July</button>
    <button onClick={() => setCycleId("b")}>Previous</button></>;
}

it("shares explicit month choices without reloading metadata and clears them on cycle change", async () => {
  const view = page => <PeriodWorkspace page={page}><Picker /></PeriodWorkspace>;
  await render(view("declarations"));
  expect(document.querySelector("output").textContent).toBe("a/aug");
  await act(async () => document.querySelector("button").click());
  expect(api).toHaveBeenCalledTimes(2);
  await render(view("expenses"));
  expect(document.querySelector("output").textContent).toBe("a/jul");
  await act(async () => document.querySelectorAll("button")[1].click());
  expect(document.querySelector("output")).toBeNull();
  expect(document.body.textContent).toContain("No months available");
});

it("isolates a slow closing response after switching months and only requests previews", async () => {
  let resolve;
  const read = vi.fn(path => path.includes("aug") ? new Promise(done => {resolve = done;}) :
    Promise.resolve({data:{cycle:cycles[0],cycleMonth:months[0],members:[],totals:{}}}));
  await render(<AppLayout user={{role:"ADMIN"}} page="closing">
    <MonthlyClosingPage closingApi={read} />
  </AppLayout>);
  expect(document.querySelector(".period-summary").textContent).toContain("Month 2");
  const month = document.querySelectorAll("main select")[1];
  await act(async () => {
    month.value = "jul";
    month.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await act(async () => resolve({data:{cycle:cycles[0],cycleMonth:months[1],members:[],totals:{}}}));
  expect(document.querySelector(".period-summary").textContent).toContain("Month 1");
  expect(document.querySelectorAll("main select")[1].value).toBe("jul");
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][0]).toContain("cycleMonthId=jul");
  expect(read.mock.calls.every(args => args.length === 1 && args[0].includes("preview"))).toBe(true);
});

it("keeps the group report filters accessible and avoids an initial unscoped request", async () => {
  const read = vi.fn(async () => ({data:{rows:[],members:[]}}));
  await render(<PeriodWorkspace page="reports"><ReportsPage reportsApi={read}/></PeriodWorkspace>);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0]).toContain("cycleId=a");
  expect(document.querySelector("option[value=b]")).toBeTruthy();
  await render(<PeriodWorkspace page="reports"><ReportsPage reportsApi={read} requestedReport="declarations"/></PeriodWorkspace>);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][0]).toContain("declarations");
});

it("keeps member navigation and active-only screens independent of admin period queries", async () => {
  await render(<AppLayout user={{role:"MEMBER"}} page="member-dashboard"><div /></AppLayout>);
  expect(document.querySelector(".mobile-bottom-nav").textContent).toContain("Declare");
  expect(document.querySelector(".sidebar").textContent).toContain("Reports");
  await render(<AppLayout user={{role:"ADMIN"}} page="loans"><div /></AppLayout>);
  expect(api).not.toHaveBeenCalled();
});

it("ignores a stale cycle request and does not pass an old cycle month into a new cycle", async () => {
  let resolve;
  api.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render(<PeriodWorkspace page="declarations"><Picker /></PeriodWorkspace>);
  const signal = api.mock.calls[0][1].signal;
  await render(<PeriodWorkspace page="closing"><Picker /></PeriodWorkspace>);
  expect(signal.aborted).toBe(true);
  await act(async () => resolve({data:[cycles[1]]}));
  expect(document.querySelector("output").textContent).toBe("a/aug");
});

it("does not expose a mismatched preview for closing", async () => {
  const read = vi.fn(async () => ({data:{cycle:cycles[0],cycleMonth:months[0],members:[],totals:{}}}));
  await render(<PeriodWorkspace page="closing"><MonthlyClosingPage closingApi={read}/></PeriodWorkspace>);
  expect(document.body.textContent).toContain("Preview unavailable for the selected period");
  expect(read).toHaveBeenCalledTimes(1);
});

it("opens the mobile drawer, restores focus on Escape and toggles a sidebar group", async () => {
  await render(<AppLayout user={{role:"MEMBER"}} page="member-dashboard"><div /></AppLayout>);
  const open = document.querySelector('[aria-label="Open navigation"]');
  open.focus();
  await act(async () => open.click());
  expect(document.querySelector(".sidebar.open")).toBeTruthy();
  const toggle = document.querySelector(".sidebar-toggle");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"})));
  expect(document.querySelector(".sidebar.open")).toBeNull();
  expect(document.activeElement).toBe(open);
});

it("requires an explicit switch from a historical cycle before loading an active-only preview", async () => {
  await render(<PeriodWorkspace page="declarations"><Picker /></PeriodWorkspace>);
  await act(async () => document.querySelectorAll("button")[1].click());
  api.mockClear();
  await render(<PeriodWorkspace page="closing"><Picker /></PeriodWorkspace>);
  expect(document.body.textContent).toContain("Active cycle required");
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => document.querySelector("button").click());
  expect(document.querySelector("output").textContent).toBe("a/aug");
});

it("restores only same-session member destinations via browser navigation", async () => {
  const { PortalApp } = await import("../PortalApp.jsx");
  const setPage = vi.fn();
  await render(<PortalApp user={{role:"MEMBER"}} page="member-more" setPage={setPage} />);
  const state = window.history.state;
  await act(async () => document.querySelectorAll(".mobile-bottom-nav button")[2].click());
  expect(window.history.state.page).toBe("my-declaration");
  setPage.mockClear();
  for (const entry of [{...state,page:"closing"},{...state,workspace:"another session"},state]) {
    window.dispatchEvent(new PopStateEvent("popstate",{state:entry}));
  }
  expect(setPage.mock.calls).toEqual([["member-more"]]);
});

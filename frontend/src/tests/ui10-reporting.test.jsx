// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReportsPage, rawReportRows, reportTotals } from "../pages/admin/ReportsPage.jsx";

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
import { MemberReportsPage } from "../pages/member/MemberReportsPage.jsx";
import { schedules, scheduleFooter } from "../pages/admin/reportSchedules.js";

it.each([0,1,6,7,51,107])("shows all %i authorised member records across mobile pages", async count => {
  const rows = Array.from({length:count}, (_, i) => ({
    first_name:"Member", last_name:String(i), member_code:"Code"+i,
    savings_principal:"12.50", penalties:"5", penalties_paid:"7", proof_url:"private-proof"
  }));
  await render(<MemberReportsPage {...period} initialData={{cycle,cycleMonth,rows,report:"member-statements"}} />);
  let seen = 0;
  do {
    const cards = document.querySelectorAll(".reports-card");
    expect(cards.length).toBe(Math.min(50,count-seen));
    seen += cards.length;
    if (seen < count) await act(async () => document.querySelector('[aria-label="Next page"]').click());
  } while (seen < count);
  expect(document.body.textContent).not.toContain("private-proof");
  expect(rawReportRows(rows, "member-statements")).toHaveLength(count);
  if (count) expect(rawReportRows(rows, "member-statements")[0].at(-1)).toBe("-2");
});

it("keeps exact schedule decimals and distinguishes missing amounts from zero", () => {
  const rows = [{savings_deposit:"30.00",exact_accumulated_savings:"34.500000000000000001"},
    {savings_deposit:"-2.00",exact_accumulated_savings:"-2.20"}];
  const footer = scheduleFooter(rows,schedules["savings-schedule"]);
  expect(footer[2]).toBe("28.00");
  expect(footer[3]).toBe("—");
  expect(footer.at(-1)).toBe("32.300000000000000001");
  expect(rawReportRows(rows,"savings-schedule")[0].at(-1)).toBe(rows[0].exact_accumulated_savings);
  expect(reportTotals({rows:[{calculated_charge:"10",final_charge:"8"}]}).charges).toBe(8);
});

it("filters PDF and totals together including matches after the first page",async () => {
  const rows = Array.from({length:65}, (_,i)=>({member_code:"M"+i, first_name:i>=60?"Grace":"Other", savings_amount:"5.10",status:"PENDING_REVIEW"}));
  const write=vi.fn();
  vi.spyOn(window,"open").mockReturnValue({document:{write,close:vi.fn()},focus:vi.fn(),print:vi.fn()});
  await render(<ReportsPage {...period} initialData={{cycle,cycleMonth,rows,report:"declarations"}} />);
  const search = document.querySelector(".schedule-tools input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(search,"Grace");
    search.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(document.querySelectorAll(".reports-card")).toHaveLength(5);
  await act(async () => [...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Download PDF").click());
  const output=write.mock.calls[0][0];
  expect(output).toContain("K25.50");
  expect(output).not.toContain("Other");
  expect(output.match(/PENDING_REVIEW/g)).toHaveLength(5);
  vi.restoreAllMocks();
});

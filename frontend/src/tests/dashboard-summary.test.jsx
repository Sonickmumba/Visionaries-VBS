// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { AdminDashboardPage } from "../pages/admin/AdminDashboardPage.jsx";
import { MemberDashboardPage } from "../pages/member/MemberDashboardPage.jsx";

it("masks and restores the savings total and both components locally", () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const portal = {
      activeMembership: { cycle_name: "Test cycle" },
      statement: { totals: { savings_principal: 15000, savings_interest: 2250 } },
    };
    act(() => root.render(<MemberDashboardPage initialPortal={portal} />));
    const cards = node.querySelectorAll(".personal-savings");
    expect(cards).toHaveLength(2);
    const original = cards[0].textContent;
    expect(original).toContain("K17,250.00");
    expect(original).toContain("K15,000.00");
    expect(original).toContain("K2,250.00");
    act(() => node.querySelector('[aria-label="Hide savings summary"]').click());
    for (const card of cards) expect(card.textContent).not.toMatch(/\d/);
    act(() => cards[1].querySelector('[aria-label="Show savings summary"]').click());
    for (const card of cards) expect(card.textContent).toBe(original);
  } finally {
    act(() => root.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

it("opens the matching dashboard period and queue from each attention row", () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const calls = [];
    const data = {
      cycle: { id: "cycle" }, cycleMonth: { id: "month" }, pendingLoans: 0,
      declarationStats: { current_month_review: 0, current_month_missing: 1, current_month_missed: 7 },
    };
    act(() => root.render(<AdminDashboardPage initialData={data} setPage={(...args) => calls.push(args)} />));
    const buttons = [...node.querySelectorAll(".attention-panel button")];
    expect(buttons.map(button => button.querySelector("strong").textContent)).toEqual(["0", "0", "1"]);
    for (const button of buttons) act(() => button.click());
    expect(calls).toEqual([
      ["declarations", { tab: "review", cycleId: "cycle", monthId: "month" }],
      ["loans", { pendingCycleId: "cycle" }],
      ["declarations", { tab: "missed", cycleId: "cycle", monthId: "month" }],
    ]);
  } finally {
    act(() => root.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

it("switches trends without filling missing months or treating zero as unavailable", () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const history = [
      { month: 1, amount: "0", outstanding: "15.20" },
      { month: 3, amount: "100.10", unborrowed: "-15" },
    ];
    act(() => root.render(<AdminDashboardPage initialData={{ savingsHistory: history }} />));
    const select = node.querySelector('[aria-label="Performance trend"]');
    const values = () => [...node.querySelectorAll(".trend-plot strong")].map(el => el.textContent.split("Compared")[0]);
    const change = key => act(() => {
      select.value = key;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(values()).toEqual(["Month 1 · K0.00", "Month 3 · K100.10"]);
    expect(node.textContent).toContain("Compared with month 1 · K0.00");
    change("outstanding");
    expect(values()).toEqual(["Month 1 · K15.20"]);
    change("unborrowed");
    expect(values()).toEqual(["Month 3 · −K15.00"]);
    change("credited");
    expect(values()).toEqual([]);
    expect(node.textContent).toContain("Waiting for the first monthly summary");
  } finally {
    act(() => root.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

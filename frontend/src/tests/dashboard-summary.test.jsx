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

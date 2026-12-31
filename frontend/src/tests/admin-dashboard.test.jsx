import React from "react";
import fs from "fs";
import path from "path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminDashboardPage, dashboardViewModel } from "../pages/admin/AdminDashboardPage.jsx";

const dashboardData = {
  cycle: { id: "cycle-1", name: "2026 Main Cycle" },
  cycleMonth: { id: "month-1", month_number: 3, status: "DECLARATION_PERIOD" },
  totals: {
    savings: "15000",
    loans: "4000",
    common_interest: "500",
    penalties: "100",
  },
  financialPosition: {
    source: "LOCKED",
    month_number: 2,
    pool_contributions: "25000",
    loans_issued: "10000",
    unborrowed_money: "15000",
    common_interest_pool: "2250",
    total_accumulated_savings: "17250",
  },
  pendingLoans: 2,
  savingsHistory: [{ month: 1, amount: "0" }, { month: 2, amount: "17250.12" }],
  recentActivity: [{ member: "Test Member", type: "LOAN_TOP_UP", date: "2026-07-01", status: "Reversed", amount: "1200" }],
  declarationStats: {
    approved: 8,
    awaiting_review: 3,
    current_month_missed: 9,
    current_month_missing: 1,
    current_month_review: 4,
    current_month_approved: 4,
  },
};

describe("admin dashboard", () => {
  it("builds card and priority view models from API data", () => {
    const view = dashboardViewModel(dashboardData);

    expect(view.cycleName).toBe("2026 Main Cycle");
    expect(view.monthLabel).toBe("Month 3");
    expect(view.monthStatus).toBe("DECLARATION PERIOD");
    expect(view.heroStats.map((item) => item.label)).toEqual(["Unborrowed Money", "Total Accumulated Savings", "Loans Outstanding"]);
    expect(view.heroStats.map(item => item.value)).toEqual(["K15,000.00", "K17,250.00", "K4,000.00"]);
    expect(view.heroStats[0].scope).toBe("up to Month 2");
    expect(view.quickActions.map((item) => item.label)).toEqual(["Review Declarations", "Approve Loans", "Run Monthly Closing", "View Reports"]);
    expect(view.cards.map((card) => card.title)).toContain("Loans Outstanding");
    expect(view.financialPositionScope).toBe("up to Month 2");
    expect(view.poolCards.find((card) => card.title === "Loans Issued").value).toBe("K10,000.00");
    expect(view.poolCards.find((card) => card.title === "CI Pool").note).toBe("Locked month");
    expect(view.poolCards.find((card) => card.title === "CI Pool").value).toBe("K2,250.00");
    expect(view.priorities.map(({ label, count }) => [label, count])).toEqual([
      ["Declarations to review", 4],
      ["Pending loan requests", 2],
      ["Missing declarations", 1],
    ]);
  });

  it("renders dashboard summary, quick actions, and widgets", () => {
    const html = renderToStaticMarkup(<AdminDashboardPage initialData={dashboardData} setPage={() => {}} />);

    expect(html).toContain("Dashboard");
    expect(html).toContain("Current operating period");
    expect(html).toContain("admin-context-band");
    expect(html).toContain("Month status");
    expect(html).toContain("Quick actions");
    expect(html).toContain("Review Declarations");
    expect(html).toContain("Approve Loans");
    expect(html).toContain("Run Monthly Closing");
    expect(html).toContain("View Reports");
    expect(html).toContain("2026 Main Cycle");
    expect(html).toContain("Needs attention");
    expect(html).toContain("Savings growth");
    expect(html).toContain("K17,250.12");
    expect(html).toContain("Test Member");
    expect(html).toContain("Reversed");
    expect(html).toContain("K1,200.00");
    expect(html).toContain("Monthly Closing Progress");
    expect(html).toContain("Cycle Financial Position up to Month 2");
    expect(html).toContain("Gross Pool Contributions");
    expect(html).toContain("Unborrowed Money");
    expect(html).toContain("Total Accumulated Savings");
    expect(html).toContain("Calculated up to Month 2");
  });

  it("renders empty state when no active cycle exists", () => {
    const html = renderToStaticMarkup(<AdminDashboardPage initialData={null} setPage={() => {}} />);

    expect(html).toContain("No active cycle");
    expect(html).toContain("Open Cycles");
  });

  it("renders loading skeleton when dashboard is loading", () => {
    const html = renderToStaticMarkup(<AdminDashboardPage setPage={() => {}} />);

    expect(html).toContain("aria-busy=\"true\"");
  });

  it("keeps admin dashboard mobile actions in content instead of the page header", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles/dashboard.css"), "utf8");

    expect(css).toContain(".admin-dashboard-page .page-head .button-row");
    expect(css).toContain("display: none");
    expect(css).toContain(".admin-quick-actions");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
  });
});

it("shows group cash direction only for posted cash movements", () => {
  const recentActivity = ["SAVINGS_DEPOSIT", "LOAN_DISBURSEMENT", "LOAN_INTEREST_ASSESSMENT", "SAVINGS_DEPOSIT"].map((type, i) =>
    ({ type, amount: i + 1, status: i === 3 ? "Reversed" : "Posted", date: "2026-10-01" }));
  const html = renderToStaticMarkup(<AdminDashboardPage initialData={{ ...dashboardData, recentActivity }} />);
  expect(html).toContain("+K1.00");
  expect(html).toContain("−K2.00");
  expect(html).not.toMatch(/[+−]K[34]\.00/);
  expect(html).toContain("1 Oct 2026");
});

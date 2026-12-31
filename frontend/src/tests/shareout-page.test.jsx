import React from "react";
import fs from "fs";
import path from "path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShareoutPage, SettlementReview, PenaltyReview } from "../pages/admin/ShareoutPage.jsx";
import { MemberShareoutPage } from "../pages/member/MemberShareoutPage.jsx";

describe("shareout screens", () => {
  it("renders admin shareout controls and surplus language", () => {
    const html = renderToStaticMarkup(
      <ShareoutPage
        apiClient={async () => ({ data: null })}
      />
    );

    expect(html).toContain("Cycle Shareout");
    expect(html).toContain("Generate Preview");
    expect(html).toContain("Surplus");
    expect(html).toContain("Allocations");
    expect(html).not.toContain("Post Shareout and Close Cycle");
    expect(html).toContain("Readiness");
    expect(html).toContain("Deductions");
    expect(html).toContain("Final review");
    expect(html).not.toContain("15%");
  });

  it("renders member shareout as read-only with mobile navigation", () => {
    const html = renderToStaticMarkup(<MemberShareoutPage setPage={() => {}} />);

    expect(html).toContain("My Shareout");
    expect(html).toContain("My End-of-Cycle Shareout");
    expect(html).toContain("Status");
    expect(html).toContain("my-shareout");
    expect(html).not.toContain("Post Shareout and Close Cycle");
  });

  it("keeps shareout implementation separate from savings and loan engines", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src/pages/admin/ShareoutPage.jsx"), "utf8");

    expect(source).toContain("/shareout/preview");
    expect(source).toContain("/shareout/post");
    expect(source).toContain("/shareout/surplus");
    expect(source).not.toContain("/monthly-closing/run");
    expect(source).not.toContain("/loans/disbursements");
    expect(source).not.toContain("/savings/deposits");
  });
});

it("shows both sides of settlement and flags inconsistent summaries", () => {
  const html = renderToStaticMarkup(<SettlementReview reconciliation={{
    positive:2, negative:1, zero:0, payable:"500", receivable:"400", net:"100",
    lowestShare:"0.33", highestShare:"0.34", inconsistent:0, differences:["total_net_shareout"],
  }} />);
  for (const label of ["K500.00","K400.00","K100.00","K0.33","K0.34","Check member balances"])
    expect(html).toContain(label);
});

it("distinguishes assessed penalties from collections and flags mismatched months", () => {
  const totals = {assessed:"200",paid:"50",converted:"40",waived:"30",due:"80",mismatches:1};
  const html = renderToStaticMarkup(<PenaltyReview totals={totals} rows={[{month_number:1,penaltyReview:totals}]} />);
  expect(html).toContain("Month 1 · K50.00 collected · Review required");
  expect(html).toContain("Assessed</dt><dd>K200.00");
  expect(html).toContain("Outstanding</dt><dd>K80.00");
});

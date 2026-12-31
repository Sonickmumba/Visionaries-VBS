import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ClosingReadiness } from "../pages/admin/ClosingReadiness.jsx";
import { InterestReview, ReconciliationWarnings } from "../pages/admin/ShareoutPage.jsx";

it("reports excess payments separately without offsetting a different member's debt", () => {
  const html = renderToStaticMarkup(<ReconciliationWarnings ledger={{
    excess_paid:"1403.78", still_due:"1406.34", excess_members:11, expenses:"800",
    penalties_assessed:"3900", penalties_paid:"1500", active_members:36, fee_payers:31,
  }} />);
  for (const part of ["K1,403.78","K1,406.34","K800.00","K3,900.00","K1,500.00","36 active","31 membership"]) {
    expect(html).toContain(part);
  }
  expect(renderToStaticMarkup(<ReconciliationWarnings ledger={{expenses:"0.00",excess_paid:0}} />)).toBe("");
});

it("shows a shortfall even when the interest calculation is floored at zero", () => {
  const html = renderToStaticMarkup(<ClosingReadiness preview={{}} count={31} exceptions={[]}
    checks={{ availableBeforeFloor:"-1", posted:301, pool:0, pending:20, existing_pool:45 }} />);
  expect(html).toContain("exceed the lending pool by K1.00");
  expect(html).toContain("pending expenses");
  expect(html).toContain("previous interest pool differs");
});

it("shows the assessment conflict without suggesting reuse", () => {
  const warning = "Eligible members have changed.";
  const html = renderToStaticMarkup(<ClosingReadiness preview={{}} count={30} exceptions={0}
    checks={{pool:150, existing_pool:150, warning, allocationError:warning}} />);
  expect(html).toContain(warning);
  expect(html).not.toContain("Closing can reuse");
});

it("separates common-interest exceptions and limits the visible list to 50 accounts", () => {
  const exceptions = Array.from({length:51},(_,i) => ({
    cycle_member_id:String(i), first_name:"Account"+i, status:"INACTIVE", due:"7.00",credit:"0",
  }));
  const html = renderToStaticMarkup(<InterestReview ledger={{active_due:"8.00",inactive_due:"357.00",
    excess_paid:"0",exceptions}} />);
  expect(html).toContain("K357.00");
  expect(html).toContain("Account49");
  expect(html).not.toContain("Account50");
});

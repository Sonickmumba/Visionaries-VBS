// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { PenaltyHistory } from "../components/PenaltyHistory.jsx";

it("loads on demand, retries the failed page and resets history after a settlement", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const payment = {id:"receipt",month_number:2,amount:50,posted_at:"2026-08-03T14:00:00Z"};
  const request = vi.fn()
    .mockResolvedValueOnce({data:[{...payment,id:"undo",reversed_transaction_id:"receipt"}],hasMore:true})
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({data:[{...payment,reversal_id:"undo"}],hasMore:false});
  const render = status => act(async () => root.render(<PenaltyHistory request={request}
    penalty={{id:"pen",month_number:1,amount_assessed:200,amount_paid:0,status}} />));
  const click = text => act(async () => [...container.querySelectorAll("button")].find(b=>b.textContent===text).click());
  try {
    await render("ASSESSED");
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      const details = container.querySelector("details");
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    expect(container.textContent).toContain("Payment reversal");
    await click("Older");
    expect(container.textContent).toContain("Could not load page 2");
    await click("Retry history");
    expect(request).toHaveBeenLastCalledWith("/penalties/pen/history?page=2");
    expect(container.textContent).toContain("Reversed payment");
    await render("WAIVED");
    expect(container.textContent).not.toContain("receipt");
    expect(container.textContent).toContain("OutstandingK0.00");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("reviews cross-month payments before posting and locks assessment edits", async () => {
  const { PenaltyScreensPage } = await import("../pages/admin/PenaltyScreensPage.jsx");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const api = vi.fn().mockResolvedValue({data:[]});
  const button = text => [...container.querySelectorAll("button")].find(b=>b.textContent===text);
  const penalty = {id:"a",cycle_name:"Winter",record_version:"123.456789",month_number:1,month_status:"LOCKED",
    cycle_month_id:"july",payment_month:{id:"aug",number:2},status:"ASSESSED",
    penalty_name:"Missed repayment",first_name:"Demo",amount_assessed:200,amount_paid:0};
  try {
    await act(async () => root.render(<PenaltyScreensPage initialContext={{members:[]}}
      initialPenalties={[penalty]} penaltiesApi={api} />));
    await act(async () => button("View Details").click());
    expect(button("Waive").disabled).toBe(true);
    expect(button("Convert to Loan").disabled).toBe(true);
    await act(async () => button("Record payment").click());
    expect(api).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Payment in Month 2");
    await act(async () => button("Confirm penalty payment").click());
    expect(api).toHaveBeenCalledWith("/penalties/a/pay",{method:"POST",body:{amount:200,paymentMonthId:"aug",expectedVersion:"123.456789"}});
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

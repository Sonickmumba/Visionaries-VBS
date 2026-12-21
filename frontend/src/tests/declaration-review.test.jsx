// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MemberDeclarationPage } from "../pages/member/MemberDeclarationPage.jsx";

const node = document.createElement("div");
let root;
const button = label => [...node.querySelectorAll("button")].find(el => el.textContent === label);
const click = label => act(async () => button(label).click());
const posts = api => api.mock.calls.filter(([, options]) => options?.method === "POST");

async function mount(withProof) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(node);
  root = createRoot(node);
  const memberApi = vi.fn(async path => {
    if (path.endsWith("/attachments")) return { data: withProof ? [
      { attachment_type: "SAVINGS_PAYMENT_PROOF", original_filename: "receipt.pdf" },
    ] : [] };
    if (path === "/auth/me") return { cycleMemberships: [] };
    return { data: { id: "d" } };
  });
  const initialData = {
    activeMembership: { id: "member", cycle_id: "cycle", cycle_name: "Test cycle" },
    selectedMonth: { id: "m", month_number: 4, status: "OPEN" },
    declarations: [{ id: "d", cycle_month_id: "m", status: "DRAFT", savings_amount: "5000.50",
      other_obligation_amount: "50", loan_request_amount: "20000", loan_top_up_amount: "500" }],
  };
  await act(async () => root.render(<MemberDeclarationPage initialData={initialData} memberApi={memberApi} />));
  return memberApi;
}

afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});

it("reviews without posting and separates borrowing from payments before confirmation", async () => {
  const api = await mount(true);
  await click("Review declaration");
  const review = node.querySelector('[role="dialog"]').textContent;
  expect(review).toContain("Total paymentK5,050.50");
  expect(review).toContain("K20,000.00");
  expect(review).toContain("K500.00");
  expect(review).toContain("receipt.pdf");
  await click("Edit");
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  await click("Review declaration");
  expect(posts(api)).toHaveLength(0);
  await click("Confirm and submit");
  expect(posts(api)).toHaveLength(1);
  expect(posts(api)[0][1].body).toMatchObject({ cycleMonthId: "m", savingsAmount: 5000.5,
    loanRequestAmount: 20000, loanTopUpAmount: 500, otherObligationAmount: 50, saveAsDraft: false });
});

it("prevents submission without proof while allowing drafts", async () => {
  const api = await mount(false);
  await click("Review declaration");
  expect(button("Confirm and submit").disabled).toBe(true);
  expect(posts(api)).toHaveLength(0);
  await click("Save draft");
  expect(posts(api)).toHaveLength(1);
  expect(posts(api)[0][1].body.saveAsDraft).toBe(true);
});

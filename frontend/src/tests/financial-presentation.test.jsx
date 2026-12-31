// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CurrencyInput, DataTable, TransactionFeedback } from "../components/ui";
import { exactMoney, money } from "../utils/money";

function render(element) {
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(element);
  return node;
}

it("separates rounded summaries from exact reconciliation values", () => {
  expect(money("1168019.6375")).toBe("K1,168,019.64");
  expect(exactMoney("1168019.63750")).toBe("K1,168,019.63750");
  expect(money(-0.3)).toBe("−K0.30");
  expect(money(-0)).toBe("K0.00");
  for (const value of [null, undefined, " ", NaN, Infinity, "invalid"]) {
    expect(money(value)).toBe("—");
  }
});

it("keeps editable amounts unformatted and links validation errors", () => {
  const node = render(<CurrencyInput label="Payment" value="80000.405" error="Check precision" />);
  const input = node.querySelector("input");
  expect(input.value).toBe("80000.405");
  expect(input.inputMode).toBe("decimal");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(node.querySelector("[id]").id).toBe(input.getAttribute("aria-describedby"));
});

it("keeps member names and loan amounts paired even with a missing first amount", () => {
  const node = render(<DataTable columns={["Member", "Loan"]} rows={[
    ["Member A", money(null)], ["Member B", money("80000.4")],
  ]} />);
  expect(node.querySelector("th.amount-column").textContent).toBe("Loan");
  const row = node.querySelector("tbody tr:last-child");
  expect(row.textContent).toContain("Member B");
  expect(row.querySelector('td[data-label="Loan"]').textContent).toBe("K80,000.40");
});

it("distinguishes reviews from posted receipts and shows the confirmed split", () => {
  const pending = render(<TransactionFeedback message={{ title: "Submitted", reviewId: "R1" }} />);
  expect(pending.textContent).toContain("Pending review");
  expect(pending.textContent).toContain("Review referenceR1");
  const receipt = render(<TransactionFeedback message={{ title: "Posted", member: "Member A",
    record: { ledger_transaction_id: "T1", amount: 368, principal_amount: 320, interest_amount: 48 },
  }} />);
  expect(receipt.textContent).toContain("Posted");
  expect(receipt.textContent).toContain("PrincipalK320.00InterestK48.00ReferenceT1");
});

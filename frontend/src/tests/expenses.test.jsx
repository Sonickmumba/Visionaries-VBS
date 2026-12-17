import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ExpenseRow, ExpensesPage } from "../pages/admin/ExpensesPage.jsx";

const user = { id: "maker", role: "ADMIN" };
const row = { created_by: user.id, status: "PENDING", category_name: "Bank charges", amount: "300.25", reference: "Fee 1" };
function show(status, writable, dual, actor = user) {
  return renderToStaticMarkup(<ExpenseRow row={{ ...row, status }} user={actor} writable={writable} dual={dual} />);
}

it("shows the ledger-only scope and hides administration for auditors", () => {
  const page = renderToStaticMarkup(<ExpensesPage user={{ role: "AUDITOR" }} />);
  expect(page).toContain("Lending pool");
  expect(page).not.toContain("Record expense");
  expect(page).not.toContain("Save category");
});
it("enforces distinct approval controls and displays ngwee", () => {
  expect(show("PENDING", true, true)).toContain("Awaiting another administrator");
  expect(show("PENDING", true, true)).not.toContain("Approve and post");
  expect(show("PENDING", true, true, { id: "other" })).toContain("Approve and post");
  expect(show("PENDING", true, false)).toContain("K300.25");
  expect(show("PENDING", true, false)).toContain("Approve and post");
  expect(show("DRAFT", true, false)).toContain("Edit draft");
  expect(show("POSTED", true, false)).toContain("Reverse");
  expect(show("POSTED", false, false)).not.toContain("Reverse");
});

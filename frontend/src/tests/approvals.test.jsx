import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Approvals } from "../pages/admin/Approvals.jsx";

it("shows the approval queue with a refresh action", () => {
  const html = renderToStaticMarkup(<Approvals api={vi.fn()} />);
  expect(html).toContain("Pending approvals");
  expect(html).toContain("Refresh");
});

it("distinguishes a queued review from a successful posting", async () => {
  vi.stubGlobal("fetch", async url => url.endsWith("/csrf")
    ? Response.json({ csrfToken: "test" })
    : Response.json({ reviewId: "pending", message: "Waiting" }, { status: 202 }));
  try {
    const { api } = await import("../api/client.js");
    await expect(api("/loans/disbursements", { method: "POST", body: { amount: 20 } }))
      .rejects.toMatchObject({ status: 202, reviewId: "pending" });
  } finally { vi.unstubAllGlobals(); }
});

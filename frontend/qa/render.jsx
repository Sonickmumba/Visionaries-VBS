// Production React microbenchmark. No effects, network, storage or database.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { DataTable } from "../src/components/ui/index.jsx";
import { NotificationsPage } from "../src/pages/NotificationsPage.jsx";
import { LoginPage } from "../src/pages/auth/LoginPage.jsx";

const records = Array.from({ length: 10000 }, (_, i) => ({
  id: String(i), type: "LOAN_DISBURSED", title: "Loan disbursed",
  message: "Synthetic member with a very long name " + i,
  metadata: { amount: "123456789.99", monthNumber: 3 },
  createdAt: "2026-06-01T10:00:00Z",
}));
function schedule(offset) {
  const rows = records.filter((_, i) => i % 2 === 0).slice(offset, offset + 50)
    .map(({message}) => [message, "-K 123,456,789.99"]);
  return <DataTable columns={["Member", "Balance"]} rows={rows} />;
}
const scenarios = {
  login: () => <LoginPage />,
  schedule: i => schedule(i % 2 ? 0 : 4950),
  inbox: i => <NotificationsPage role="MEMBER" initialEvents={i % 2 ? records.slice(0,50) : records.slice(-50)} />,
};
for (const [name, create] of Object.entries(scenarios)) {
  const times = [];
  let html;
  for (let i = 0; i < 221; i++) {
    const start = performance.now();
    html = renderToStaticMarkup(create(i));
    const elapsed = performance.now() - start;
    if (i >= 20) times.push(elapsed);
    if (name === "schedule") assert.equal(html.match(/<tr[ >]/g)?.length, 51);
    if (name === "inbox") assert.equal(html.match(/<article[ >]/g)?.length, 50);
  }
  times.sort((a,b) => a-b);
  console.log(name, {p50ms: times[100].toFixed(3), p95ms: times[190].toFixed(3),
    htmlBytes: Buffer.byteLength(html), gzipBytes: gzipSync(html).length});
}
console.log("Peak process RSS KiB", process.resourceUsage().maxRSS);

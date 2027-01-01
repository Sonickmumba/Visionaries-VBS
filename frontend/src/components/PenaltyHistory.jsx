import React, { useState } from "react";
import { money } from "../utils/money.js";
import { penaltyDue } from "../utils/penaltyDisplay.js";
import { Button } from "./ui/index.jsx";

// Drop cached pages after a settlement, including when a table reuses a row.
export function PenaltyHistory({ penalty, request }) {
  const version = [penalty.id, penalty.updated_at, penalty.status, penalty.amount_paid].join("/");
  return <History key={version} penalty={penalty} request={request} />;
}

function History({ penalty, request }) {
  const [page, setPage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failedPage, setFailedPage] = useState(null);
  const decision = { WAIVED:"Waived", CONVERTED_TO_LOAN:"Converted to loan", REVERSED:"Assessment reversed" }[penalty.status];
  const released = (Math.round(Number(penalty.amount_assessed)*100) - Math.round(Number(penalty.amount_paid ?? 0)*100))/100;
  async function load(number) {
    setBusy(true);
    setFailedPage(null);
    try {
      const result = await request(`/penalties/${penalty.id}/history?page=${number}`);
      setPage({ ...result, number });
    } catch {
      setFailedPage(number);
    } finally { setBusy(false); }
  }
  return (
    <details className="my-2 whitespace-normal rounded-app border border-mist px-3 text-sm" onToggle={event => {
      if (event.currentTarget.open && !page && !busy) load(1);
    }}>
      <summary className="cursor-pointer py-3 font-bold">Settlement history</summary>
      <dl className="financial-breakdown">
        <div><dt>Assessed · Month {penalty.month_number}</dt><dd>{money(penalty.amount_assessed)}</dd></div>
        <div><dt>Collected</dt><dd>{money(penalty.amount_paid)}</dd></div>
        {decision && <div><dt>{decision}</dt><dd>{money(released)}</dd></div>}
        <div><dt>Outstanding</dt><dd>{money(penaltyDue(penalty))}</dd></div>
      </dl>
      {busy && <p role="status">Loading payments…</p>}
      {failedPage && <div role="alert">Could not load page {failedPage}. <Button type="button" onClick={() => load(failedPage)}>Retry history</Button></div>}
      {page?.data?.length === 0 && <p className="py-3">No payments recorded.</p>}
      <ul className="divide-y divide-mist">{page?.data?.map(row => (
        <li className="py-3" key={row.id}>
          <div className="flex flex-wrap justify-between gap-2 font-bold">
            <span>{row.reversed_transaction_id ? "Payment reversal" : row.reversal_id ? "Reversed payment" : "Payment"}</span>
            <span className="tabular-nums">{money(row.amount)}</span>
          </div>
          Month {row.month_number} · {new Date(row.posted_at).toLocaleString("en-GB")}
          <p className="break-all text-xs">Reference {row.id}</p>
          {row.reversed_transaction_id && <p className="break-all text-xs">Original payment {row.reversed_transaction_id}</p>}
        </li>
      ))}</ul>
      {page && (page.number > 1 || page.hasMore) && <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <Button type="button" disabled={busy || page.number === 1} onClick={() => load(page.number-1)}>Newer</Button>
        <span aria-live="polite">Page {page.number}</span>
        <Button type="button" disabled={busy || !page.hasMore} onClick={() => load(page.number+1)}>Older</Button>
      </div>}
    </details>
  );
}

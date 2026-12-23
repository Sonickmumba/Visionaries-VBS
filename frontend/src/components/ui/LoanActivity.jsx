import React, { useEffect, useState } from "react";
import { money } from "../../utils/money.js";
import { Button } from "./index.jsx";

export function LoanActivity({ api, cycleId, memberId, view, onLedger }) {
  const [page, changePage] = useState(1);
  const [result, setResult] = useState(null);
  const [revision, refresh] = useState(0);
  const url = memberId ? `/loans/member/${memberId}/requests?page=${page}`
    : `/loans/activity?cycleId=${cycleId}&view=${view}&page=${page}`;
  useEffect(() => {
    let active = true;
    setResult(null);
    api(url).then(data => { if (active) setResult(data); })
      .catch(() => { if (active) setResult({ error:true }); });
    return () => { active = false; };
  }, [url, api, revision]);
  return <section className="panel my-3 rounded-2xl bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold">{memberId ? "My loan requests" : view === "active" ? "Active loans by member" : "Repayments"}</h2>
      <Button variant="secondary" disabled={!result} onClick={() => refresh(n => n + 1)}>Refresh</Button>
    </div>
    {memberId && <p className="text-sm">Amounts requested are separate from posted borrowing.</p>}
    {!result ? <p role="status">Loading…</p> : result.error ? <p role="alert">Activity unavailable. Try refreshing.</p> :
      result.data.length === 0 ? <p>No records on this page.</p> :
      result.data.map(row => <article className="flex flex-wrap items-center justify-between gap-3 border-b border-mist py-3" key={row.id || row.cycle_member_id}>
        <div>
          <strong>{memberId ? row.is_disbursed ? "Disbursed" : row.status : [row.first_name,row.last_name].join(" ")}</strong>
          {view === "active" ? <p>Outstanding debt</p> :
            <p className="text-sm">{new Date(row.posted_at || row.requested_at).toLocaleDateString("en-GB", {timeZone:"Africa/Lusaka"})}
              {row.transaction_type && " · " + row.transaction_type.replaceAll("_"," ")}
              {row.reversed && " · Reversed"}</p>}
        </div>
        <strong className="tabular-nums">{memberId ? "Requested " + money(row.requested_amount) : money(row.amount)}</strong>
        {onLedger && <Button variant="secondary" onClick={() => onLedger(row.cycle_member_id)}>Member ledger</Button>}
      </article>)}
    {(page > 1 || result?.hasMore) && <div className="mt-3 flex items-center justify-between">
      <Button disabled={!result || page === 1} onClick={() => changePage(page-1)}>Previous</Button>
      Page {page}
      <Button disabled={!result?.hasMore} onClick={() => changePage(page+1)}>Next</Button>
    </div>}
  </section>;
}

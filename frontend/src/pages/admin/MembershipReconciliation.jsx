import React, { useEffect, useState } from "react";
import { Alert, Button, Skeleton } from "../../components/ui/index.jsx";

function findings(cycle) {
  const reasons = [];
  if (cycle.repeated_surname) reasons.push("Repeated surname. Compare member codes and activity before deciding whether this is a duplicate.");
  if (cycle.timeline_conflict) reasons.push("Recorded status differs from participation history. Verify the timeline before making changes.");
  if (cycle.inactive_group) reasons.push("Inactive group membership with an active cycle enrolment.");
  if (cycle.pending) reasons.push("Exit pending settlement from month " + cycle.pending + ".");
  if (cycle.excluded_activity) reasons.push("Financial or declaration history on an " + cycle.status.toLowerCase() + " enrolment.");
  if (cycle.inactive_group) reasons.push(cycle.recorded ? "Review existing activity and balances." : "No activity found. Check exit eligibility.");
  return reasons.join(" ");
}

export function MembershipReconciliation({ memberApi, onReview, version }) {
  const [open,setOpen] = useState(false);
  const [pages,setPages] = useState([null]);
  const [result,setResult] = useState(null);
  const [error,setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setResult(null);
    setError(false);
    const after = pages.at(-1);
    memberApi("/members/reconciliation" + (after ? "?after=" + encodeURIComponent(after) : ""))
      .then(value => { if (current) setResult(value); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  },[memberApi,open,pages,version]);

  return <section className="panel mb-4 grid gap-3" aria-label="Membership reconciliation">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>Membership reconciliation</h2>
      <Button type="button" variant="secondary" aria-expanded={open}
        onClick={() => {setPages([null]);setResult(null);setOpen(!open);}}>
        {open ? "Hide review list" : "Review memberships"}
      </Button>
    </div>
    {open && <>
      <p>Check open and draft cycles. A flag calls for review. Opening the list changes no records.</p>
      {error ? <Alert tone="danger" title="Review unavailable">Refresh to retry.</Alert> :
        !result ? <Skeleton lines={3} /> : result.data.length ? result.data.map(row =>
        <article key={row.id} className="grid gap-2 rounded-app border border-mist p-3">
          <strong>{row.first_name} {row.last_name} {row.member_code}</strong>
          {row.login_conflict && <p>Login enabled while group membership is inactive.</p>}
          {row.suspension_conflict && <p>Membership suspension differs from login or group status. Check user settings.</p>}
          {row.cycles?.map((cycle,i) => <p key={i}><b>{cycle.name}</b> · {findings(cycle)}</p>)}
          <div><Button type="button" variant="secondary" onClick={() => onReview(row.id)}>Review balances and access</Button></div>
        </article>) : <p role="status">{pages.length === 1 ? "No memberships flagged." : "No more memberships flagged."}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => setPages([null])}>Refresh review</Button>
        {pages.length > 1 && <Button type="button" onClick={() => setPages(pages.slice(0,-1))}>Previous</Button>}
        {result?.next && <Button type="button" onClick={() => setPages([...pages,result.next])}>Next</Button>}
      </div>
    </>}
  </section>;
}

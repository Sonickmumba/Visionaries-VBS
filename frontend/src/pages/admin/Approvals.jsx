import React, { useEffect, useState } from "react";
import { Alert, Button } from "../../components/ui/index.jsx";

export function Approvals({ api }) {
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const response = await api(`/reviews?page=${page}`);
      setMore(response.hasMore);
      setItems(response.data);
      if (!response.enabled) setNotice("Two-person approval is disabled in this environment.");
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { refresh(); }, [api, page]);
  async function decide(item, approve) {
    if (!window.confirm(approve ? "Approve and post this transaction now?" : "Reject this request?")) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (approve) {
        await api(item.path, { method: "POST", body: item.payload,
          headers: { "X-Review-Id": item.id, "Idempotency-Key": item.id } });
      } else {
        await api(`/reviews/${item.id}/reject`, { method: "POST", body: {} });
      }
      setNotice(approve ? "Transaction posted." : "Request rejected.");
      await refresh();
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return <section className="grid gap-4">
    <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Pending approvals</h2>
      <Button disabled={busy} onClick={refresh}>Refresh</Button></div>
    {error && <Alert tone="danger" title="Review unavailable">{error}</Alert>}
    {notice && <p role="status">{notice}</p>}
    {!busy && !error && !items.length && <p>No pending requests.</p>}
    {items.map(item => <article className="grid gap-2 rounded-app border border-mist bg-paper p-4 shadow-soft" key={item.id}>
      <h3 className="font-bold">{item.path.split("/").filter(part => part.length < 36).join(" ").replaceAll("-", " ")}</h3>
      <p>Requested by {item.email} · Expires {new Date(item.expires_at).toLocaleString()}</p>
      <p>{item.member} {item.transaction_type} {item.recorded_amount && "K" + item.recorded_amount}</p>
      <p className="break-all text-xs">{item.path}</p>
      <dl className="my-3 grid gap-1">{Object.entries(item.payload).map(([field,value]) =>
        <div key={field} className="flex flex-wrap justify-between gap-2"><dt>{field.replace(/([A-Z])/g," $1")}</dt>
          <dd className="break-all font-semibold">{String(value ?? "—")}</dd></div>)}</dl>
      {item.can_review ? <div className="flex gap-2">
        <Button disabled={busy} onClick={() => decide(item,true)}>Approve and post</Button>
        <Button disabled={busy} variant="secondary" onClick={() => decide(item,false)}>Reject</Button>
      </div> : <p>Awaiting another administrator.</p>}
    </article>)}
    {(page > 1 || more) && <div className="flex gap-2">
      <Button disabled={busy || page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button disabled={busy || !more} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </section>;
}

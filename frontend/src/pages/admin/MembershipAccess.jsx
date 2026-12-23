import React, { useState } from "react";
import { Alert, Button, Modal } from "../../components/ui/index.jsx";
import { DevEmailLink } from "../auth/DevEmailLink.jsx";

const input = "min-h-11 rounded-app border border-mist p-2 w-full";
const name = m => [m.first_name, m.last_name, m.member_code, m.phone].filter(Boolean).join(" · ");

export function MemberInvitation({ member, api }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!member?.is_active || (member.user_id && (!member.invited_at || member.email_verified_at))) return null;
  async function send(event) {
    event.preventDefault();
    const email = event.target.elements.email.value.trim();
    if (!window.confirm("Give " + email + " access to the financial profile of " + name(member) + "?")) return;
    setBusy(true);
    setError("");
    try {
      const response = await api("/members/" + member.id + "/invite", { method:"POST", body:{ email } });
      setResult(response.data.invitationDelivery);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <form className="mb-4 grid gap-2 rounded-app border border-mist p-4" onSubmit={send}>
    {result ? <>
      <p>{result.skipped ? "Email delivery was skipped. Check email configuration before resending." : "Invitation queued for delivery."}</p>
      <DevEmailLink delivery={result} />
    </> : <>
      <label>Member login email
        <input className={input} type="email" name="email" required defaultValue={member.email || ""} readOnly={!!member.email} />
      </label>
      <Button type="submit" loading={busy}>{member.email ? "Resend invitation" : "Invite to existing profile"}</Button>
    </>}
    {error && <Alert tone="danger" title="Invitation failed">{error}</Alert>}
  </form>;
}

function ProfileComparison({ item, member }) {
  const applicant = item.profile;
  const pairs = [
    ["First name", applicant.firstName, member.first_name],
    ["Last name", applicant.lastName, member.last_name],
    ["Phone", applicant.phone, member.phone],
  ];
  return <section className="ui6-compare">
    <strong>{item.email}</strong>
    <p>Check identity before granting access to {member.member_code || member.member_id || member.id}.</p>
    <table><thead><tr><th>Field</th><th>Applicant</th><th>Member</th></tr></thead>
      <tbody>{pairs.map(([field, proposed, existing]) => {
        const match = proposed && existing && proposed.trim().toLowerCase() === existing.trim().toLowerCase();
        return <tr key={field}><th scope="row">{field}</th><td>{proposed || "—"}</td>
          <td>{existing || "—"}{match && <mark>Match</mark>}</td></tr>;
      })}</tbody>
    </table>
  </section>;
}

export function MembershipApplications({ api, refresh, count }) {
  const [open,setOpen] = useState(false);
  const [page,setPage] = useState({});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [selected,setSelected] = useState(null);
  const [matches,setMatches] = useState(null);
  async function run(work) {
    setBusy(true);
    setError("");
    try { await work(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function load(after) {
    setSelected(null);
    setMatches(null);
    setPage({});
    setPage(await api("/members/applications" + (after ? "?after=" + after : "")));
  }
  function decide(item, decision, member) {
    const target = member ? "link to " + name(member) : item.member_id ? "activate linked profile " + name(item) : "create new member";
    if (!window.confirm(item.email + " — " + (decision === "reject" ? "reject application" : target) + "?")) return;
    run(async () => {
      await api("/members/applications/" + item.id, { method:"POST", body:{ decision,memberId:member?.id } });
      await load();
      await refresh();
    });
  }
  function search(event) {
    event.preventDefault();
    const term = event.target.elements.term.value.trim();
    run(async () => {
      const response = await api("/members/unlinked?search=" + encodeURIComponent(term));
      setMatches(response.data);
    });
  }
  return <>
    <Button type="button" variant="secondary" onClick={() => { setOpen(true); run(() => load()); }}>Membership applications{count != null && " · " + count}</Button>
    <Modal open={open} title="Membership applications" onClose={() => !busy && setOpen(false)}>
      <div className="grid gap-3">
        {page.data && <strong role="status">{page.pendingCount != null && page.pendingCount + " awaiting review · "}{page.data.length} on this page{page.next && " · More available"}</strong>}
        <p>Only verified applicants appear here. Confirm identity before granting access. Link current members to their existing profiles to preserve history.</p>
        {error && <Alert tone="danger" title="Review failed">{error}</Alert>}
        {busy && <p>Working…</p>}
        {!page.data?.length && !busy && !error && <p>No applications awaiting review.</p>}
        {page.data?.map(item => <section key={item.id} className="grid gap-2 rounded-app border border-mist p-3">
          <strong>{item.profile.requiresLink ? "Existing login awaiting profile link" : [item.profile.firstName,item.profile.lastName].join(" ")}</strong>
          <span className="break-all">{item.email} · {item.profile.phone || "No phone"}</span>
          {item.member_id && <ProfileComparison item={item} member={item} />}
          <div className="flex flex-wrap gap-2">
            {!item.member_id && <Button disabled={busy} onClick={() => { setSelected(item.id); setMatches(null); }}>Link existing member</Button>}
            {(item.member_id || !item.profile.requiresLink) && <Button disabled={busy} variant="secondary" onClick={() => decide(item,"approve")}>{item.member_id ? "Approve" : "Approve as new"}</Button>}
            <Button disabled={busy} variant="danger" onClick={() => decide(item,"reject")}>Reject</Button>
          </div>
          {selected === item.id && <form onSubmit={search} className="grid gap-2">
            <input className={input} name="term" onChange={() => setMatches(null)} disabled={busy} required placeholder="First name, last name or member code" aria-label="Find unlinked member" />
            <Button type="submit" disabled={busy}>Find profiles</Button>
            {matches?.length === 0 && <p>No matching active profiles without accounts.</p>}
            {matches?.map(m => <div key={m.id}><ProfileComparison item={item} member={m} /><Button type="button" disabled={busy} variant="secondary" onClick={() => decide(item,"approve",m)}>Link {name(m)}</Button></div>)}
            {matches?.length === 20 && <p>Showing 20 matches. Refine your search if needed.</p>}
          </form>}
        </section>)}
        {page.next && <Button disabled={busy} onClick={() => run(() => load(page.next))}>Next page</Button>}
        <Button disabled={busy} variant="secondary" onClick={() => run(() => load())}>Refresh from start</Button>
      </div>
    </Modal>
  </>;
}

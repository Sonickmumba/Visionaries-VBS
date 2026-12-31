import React, { useEffect, useState } from "react";
import { Alert, Button, Modal, Select, Skeleton, Textarea } from "../../components/ui/index.jsx";
import { money } from "../../utils/money.js";

export function MemberImpact({ memberId, memberApi, onClose, onComplete }) {
  const [impact,setImpact] = useState(null);
  const [choice,setChoice] = useState("");
  const [month,setMonth] = useState("");
  const [reason,setReason] = useState("");
  const [ack,setAck] = useState(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  useEffect(() => {
    let current = true;
    memberApi("/members/" + memberId + "/impact")
      .then(({data}) => { if (current) setImpact(data); })
      .catch(e => { if (current) setError(e.message || "Could not load the review."); });
    return () => { current = false; };
  }, [memberId, memberApi]);

  const member = impact?.member;
  const cycles = impact?.cycles || [];
  const actions = [];
  if (member?.role === "MEMBER" && member.login_active)
    actions.push({value:"suspend-login",label:"Suspend login only"});
  if (member && (!member.user_id || member.role === "MEMBER"))
    actions.push(member.is_active ? {value:"deactivate",label:"Deactivate membership"} : {value:"activate",label:"Activate membership"});
  for (const row of cycles) {
    if (row.exit_pending_from) {
      actions.push({value:row.id,label:"Withdraw exit request for " + row.name,status:"WITHDRAW_EXIT"});
      continue;
    }
    if (row.can_request_exit) actions.push({value:row.id,label:"Request exit review for " + row.name,status:"REQUEST_EXIT"});
    if (row.periods?.length && !row.periods.some(p => p.available)) continue;
    if (row.can_exit) actions.push({value:row.id,label:"Exit " + row.name});
    if (row.status === "INACTIVE" && member.is_active && row.rejoin_months?.length) actions.push({value:row.id,label:"Rejoin " + row.name});
  }
  const action = actions.find(a => a.value === choice);
  const cycle = cycles.find(c => c.id === choice);
  const reviewing = action?.status === "REQUEST_EXIT";
  const withdrawing = action?.status === "WITHDRAW_EXIT";
  const rejoining = cycle?.status === "INACTIVE" && !withdrawing;
  const activating = choice === "activate";
  const acknowledge = activating || rejoining || reviewing || withdrawing || choice === "deactivate" && cycles.some(c => c.has_participation ?? c.status === "ACTIVE");
  const ready = action && (withdrawing || !cycle?.periods?.length || month) && reason.trim() && (!acknowledge || ack) && !error && !saving;

  async function confirm() {
    if (!ready) return;
    setSaving(true);
    const body = {revision:impact.revision,reason:reason.trim()};
    try {
      if (cycle) {
        await memberApi("/cycles/" + cycle.cycle_id + "/members/" + cycle.id,
          {method:"PATCH",body:{...body,status:action.status ?? (cycle.status === "ACTIVE" ? "INACTIVE" : "ACTIVE"),...(month && {effectiveMonthId:month}),...(rejoining && {acknowledgeParticipation:ack})}});
      } else {
        await memberApi("/members/" + memberId + "/" + choice,
          {method:"POST",body:{...body,acknowledgeParticipation:ack}});
      }
      onComplete(memberId,action.label + " completed.");
    } catch (e) {
      setError(e.message || "Could not verify this change. Close and reopen the review.");
      setSaving(false);
    }
  }

  return <Modal open size="lg" title="Review member access and participation"
    onClose={() => { if (!saving) onClose(); }}
    footer={<div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!ready} loading={saving} onClick={confirm}>Confirm change</Button>
    </div>}>
    {error && <Alert tone="danger" title="Review required">{error}</Alert>}
    {!impact && !error && <Skeleton lines={5} />}
    {member && <div className="grid gap-4 text-sm">
      <div><h3>{member.first_name} {member.last_name}</h3>
        <p>Membership {member.is_active ? "active" : "inactive"} · Login {!member.user_id ? "unlinked" : member.login_active ? "enabled" : "disabled"}</p>
      </div>
      <p>Posted amounts only. Negative balances indicate credits. Closing interest and final surplus shares are excluded until posted.</p>
      {!cycles.length && <p>No participation in open or draft cycles.</p>}
      {cycles.map(c => <section className="grid gap-2 rounded-app border border-mist p-3" key={c.id}>
        <strong>{c.name} · {c.status} at cycle end</strong>
        {c.periods?.map(p => <span key={p.id}>{p.period_start} · {p.participating ? "Participating" : "Inactive"}{!p.available && " · Protected"}</span>)}
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {Object.entries({savings:"Savings with posted interest",loan:"Loans with posted interest",common_interest:"Common interest balance",penalties:"Unpaid penalties",contributions:"Membership and social fund"}).map(([key,label]) =>
            <div key={key}><dt>{label}</dt><dd className="font-bold tabular-nums">{money(c[key])}</dd></div>)}
        </dl>
        <p>Declarations on record {c.declarations} · Pending declarations {c.pending_declarations} · Pending loans {c.pending_loans} · Awaiting disbursement {c.awaiting_disbursement}</p>
        {c.status === "REMOVED" && <p>Removed enrolments cannot be reactivated here.</p>}
        {c.status === "INACTIVE" && <p>{!member.is_active ? "Activate membership first, then reopen the review to rejoin." :
          c.rejoin_months?.length ? "Rejoining keeps this enrolment and its existing balances." : "No available month after the exit in this cycle."}</p>}
        {c.has_allocation && <p>Common interest has been allocated in this cycle.</p>}
        {c.exit_pending_from && <p className="font-bold">Exit pending settlement from month {c.exit_pending_from}. Final share-out is on hold.</p>}
        {!c.exit_pending_from && c.status === "ACTIVE" && !c.can_exit && <p className="font-bold">Immediate exit unavailable. Review financial history, declarations and commitments before settlement.</p>}
      </section>)}
      {actions.length ? <Select label="Action" value={choice} placeholder="Choose an action" options={actions} disabled={saving}
        onChange={value => {setChoice(value); setMonth(""); setAck(false); setReason("");}} /> : <p>Manage staff access in Settings.</p>}
      {choice === "suspend-login" && <p>Sign-in stops. Membership, cycle participation and financial obligations continue. Restore login separately in Settings.</p>}
      {activating && <p>Active cycle enrolments regain share-out eligibility. Exited cycles stay inactive and pending holds remain. {member.suspended_by_membership && member.membership_state === "APPROVED" ? "Membership suspension will be lifted for the linked login." : "Login access stays unchanged."}</p>}
      {choice === "deactivate" && <p>Membership becomes inactive and linked member access stops. Cycle participation continues. The member is excluded from future share-out while inactive. Outstanding balances or contributions block final posting.</p>}
      {!withdrawing && cycle?.periods?.length > 0 && <Select label="Effective month" required disabled={saving} value={month}
        placeholder="Choose the first affected month" onChange={value => {setMonth(value); if (rejoining) setAck(false);}}
        options={cycle.periods.filter(p => p.available && (!reviewing || p.participating) && (!rejoining || cycle.rejoin_months.includes(p.id))).map(p => ({value:p.id,label:p.period_start}))} />}
      {reviewing && <p>New savings, contributions and borrowing will stop from this month. Repayments remain available. Participation, interest and penalties continue. Final share-out is blocked while this request is pending.</p>}
      {withdrawing && <p>Withdrawal restores ordinary participation for open months. No balances are settled or refunded.</p>}
      {cycle && !action.status && <p>Participation {cycle.status === "ACTIVE" ? "ends" : "resumes"} from the selected month. Earlier months and login access stay unchanged.</p>}
      {rejoining && <p>Contributions and balances carry forward. New charges may apply from the selected month. Rejoining can change every member’s equal surplus share.</p>}
      {acknowledge && <label><input type="checkbox" checked={ack} disabled={saving} onChange={e=>setAck(e.target.checked)} /> {activating || rejoining ? "I have reviewed the balances, access and share-out consequences." : reviewing || withdrawing ? "I understand this changes the hold and does not settle balances." : "I understand active cycle participation continues and common interest and penalties may still apply."}</label>}
      {action && <Textarea label="Reason for change" value={reason} onChange={setReason} required disabled={saving} rows={2} maxLength={500} />}
    </div>}
  </Modal>;
}

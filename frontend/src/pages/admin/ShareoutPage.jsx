import { EntitlementReview } from "../../components/EntitlementReview.jsx";
import { fullName, AllocationList, Breakdown, Figures, stage } from "../../components/ShareoutReview.jsx";
import { money } from "../../utils/money.js";
import { PeriodFields, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, HandCoins, PiggyBank, RefreshCw, Scale, ShieldCheck } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Pagination,
  Modal,
  Skeleton,
  Tabs,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/shareout.css";

const titleCase = (value) => String(value || "-").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());

const rateFormat = new Intl.NumberFormat("en", { style:"percent", maximumFractionDigits:6 });
const percent = value => value == null ? "—" : rateFormat.format(value);

export function SettlementReview({ reconciliation: result }) {
  if (!result) return null;
  const mismatch = result.inconsistent > 0 || result.differences.length > 0;
  return <section aria-label="Member balance reconciliation">
    <h3>Member balance reconciliation</h3>
    {mismatch && <Alert tone="warning" title="Check member balances">
      {result.inconsistent} member calculations and {result.differences.length} summary fields need review.
    </Alert>}
    <Figures labels={{
      payable: `Positive entitlements (${result.positive})`,
      receivable: `Owed by members (${result.negative})`,
      net: "Positive entitlements less amounts owed",
      lowestShare: "Smallest surplus share", highestShare: "Largest surplus share",
    }} data={result} />
    <p>{result.zero} members with a zero balance. These figures describe entitlements before settlement.
      Check payment records separately.</p>
  </section>;
}

function SurplusCards({ rows }) {
  if (!rows.length) return null;
  return (
    <div className="shareout-mobile-cards" aria-label="Monthly surplus cards">
      {rows.map((row) => (
        <article key={row.cycle_month_id || row.month_number} className="shareout-card grid gap-3 rounded-app border border-mist bg-cream p-3.5 shadow-soft">
          <div className="shareout-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="shareout-avatar grid h-[42px] w-[42px] place-items-center rounded-full bg-mist text-sm font-black text-emerald">M{row.month_number}</div>
            <div>
              <strong className="block text-sm font-black text-charcoal">Month {row.month_number}</strong>
              <span className="text-xs font-semibold text-charcoal/75">{titleCase(row.month_status || "calculated")}</span>
            </div>
            <Badge text={percent(row.interest_rate)} tone="green" />
          </div>
          <div className="shareout-card-values grid grid-cols-2 gap-2.5">
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Opening</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.opening_balance ?? row.openingBalance)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Social</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.social_fund_collected ?? row.socialFundCollected)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Membership</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.membership_collected ?? row.membershipCollected)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Penalties in surplus</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.penaltyBasis ?? row.penalties_collected ?? row.penaltiesCollected)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Less posted expenses</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.net_posted_expenses ?? row.netPostedExpenses)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Interest</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.interest_earned ?? row.interestEarned)}</strong></div>
            <div className="rounded-app bg-mist/60 p-2.5"><span className="text-xs font-bold text-charcoal/70">Closing</span><strong className="mt-1 block text-sm font-black text-charcoal">{money(row.closing_balance ?? row.closingBalance)}</strong></div>
          </div>
        </article>
      ))}
    </div>
  );
}

const ledgerLabels = {
  principal:"Savings principal", savings_interest:"Savings interest",
  loan_interest:"Loan interest assessed", loan_interest_paid:"Loan interest repaid",
  common_interest:"Common interest assessed", common_interest_paid:"Common interest paid",
  penalties_paid:"Penalties paid", expenses:"Posted expenses", posted:"Shareout ledger postings",
};
const sources = {
  socialFundCollected:"Social fund", membershipCollected:"Membership fund",
  penaltyBasis:"Penalties in surplus", netPostedExpenses:"Less posted expenses", interestEarned:"Surplus interest", closingBalance:"Combined surplus",
};
const debts = {
  total_outstanding_loans:"Outstanding loans", total_unpaid_penalties:"Unpaid penalties",
  total_unpaid_common_interest:"Unpaid common interest", total_deductions:"Total deductions",
};

const penaltyLabels = {
  assessed:"Assessed", paid:"Collected", converted:"Converted to loans", waived:"Waived", due:"Outstanding",
};

export function PenaltyReview({ totals, rows }) {
  if (!totals) return null;
  return <section aria-label="Penalty reconciliation">
    <h3>Penalty reconciliation</h3>
    <p>Valid assessments earn interest from their original month. Waived balances and reversals are excluded.
      Payments and loan conversions settle the original penalty without adding it again. Posted cycles retain their saved basis.</p>
    <Figures labels={penaltyLabels} data={totals} />
    {rows.map(row => row.penaltyReview && (
      <details key={row.cycle_month_id || row.month_number}>
        <summary>Month {row.month_number} · {money(row.penaltyReview.paid)} collected
          {row.penaltyReview.mismatches > 0 && " · Review required"}</summary>
        <Figures labels={penaltyLabels} data={row.penaltyReview} />
      </details>
    ))}
  </section>;
}

export function InterestReview({ ledger }) {
  const [page, setPage] = useState(1);
  if (ledger?.active_due == null) return null;
  const rows = ledger.exceptions || [];
  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const current = Math.min(page, pages);
  return <section aria-label="Common interest reconciliation">
    <h3>Common interest reconciliation</h3>
    <Figures data={ledger} labels={{
      active_due:"Active member deductions", inactive_due:"Inactive or removed members owe",
      unassigned_due:"Unassigned charges", still_due:"Total owed", excess_paid:"Overpayments",
      net_interest:"Net ledger balance",
    }} />
    <p>Only members active in both the group and cycle have their own unpaid amounts deducted. Credits stay separate from other members’ debts.</p>
    {rows.length > 0 && <>
      <h4>Accounts requiring review ({rows.length})</h4>
      {pages > 1 && <Pagination page={current} totalPages={pages} onPageChange={setPage} />}
      <div className="shareout-list">
        {rows.slice((current-1)*50,current*50).map((row,i) =>
          <article key={row.cycle_member_id || i}>
            <strong>{row.cycle_member_id ? fullName(row) : "Unassigned"}</strong>
            <span>{titleCase(row.status)}</span>
            <div><small>Owed</small><b>{money(row.due)}</b></div>
            <div><small>Credit</small><b>{money(row.credit)}</b></div>
          </article>)}
      </div>
    </>}
  </section>;
}

export function ReconciliationWarnings({ ledger }) {
  if (!ledger) return null;
  const notes = [];
  if (Number(ledger.expenses) > 0)
    notes.push(`Posted expenses of ${money(ledger.expenses)} reduce the group surplus before interest. No separate member deduction applies.`);
  if (Number(ledger.excess_paid) > 0)
    notes.push(`Excess common-interest payments total ${money(ledger.excess_paid)} across ${ledger.excess_members} member accounts. Other balances still due total ${money(ledger.still_due)}. Share-out does not automatically refund these credits.`);
  if (Number(ledger.penalties_assessed ?? 0) !== Number(ledger.penalties_paid ?? 0))
    notes.push(`Assessed penalties (${money(ledger.penalties_assessed ?? 0)}) differ from payments (${money(ledger.penalties_paid ?? 0)}). Check waivers, conversions and outstanding balances in Surplus.`);
  if (ledger.active_members != null && ledger.fee_payers != null && Number(ledger.active_members) !== Number(ledger.fee_payers))
    notes.push(`Check eligibility. The cycle has ${ledger.active_members} active members and ${ledger.fee_payers} membership fee payers.`);
  return notes.length ? <Alert title="Reconcile before settlement" tone="warning">
    {notes.map(note => <p key={note}>{note}</p>)}
  </Alert> : null;
}

export function ShareoutPage({ readOnly = false, auditor = false, title = "Shareout", apiClient = api }) {
  const workspace = usePeriod();
  const {cycleId} = workspace;
  const [tab,setTab] = useState("ready");
  const [surplus,setSurplus] = useState(null);
  const [record,setRecord] = useState(null);
  const [review,setReview] = useState(null);
  const [selected,setSelected] = useState(null);
  const [notes,setNotes] = useState("");
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [confirm,setConfirm] = useState(false);
  const [fresh,setFresh] = useState(false);
  const inFlight = useRef(false);
  const request = useRef(0);
  const summary = record?.shareout || {};
  const members = record?.members || [];
  const cycle = surplus?.cycle || workspace.cycle;
  const readiness = review?.readiness;
  const warnings = [...new Set([...(readiness?.warnings || []), ...(summary.warnings || []), ...(surplus?.warnings || [])])];
  const staleDraft = summary.status === "DRAFT" && summary.total_group_surplus != null &&
    surplus?.totals?.closingBalance != null && Number(summary.total_group_surplus) !== Number(surplus.totals.closingBalance);
  if (staleDraft) warnings.push("The saved draft uses an outdated group surplus. Generate a new preview before relying on member amounts.");
  const posted = summary.status === "POSTED";
  const admin = !readOnly && !auditor;
  const canPreview = Boolean(admin && !posted && !loading && cycleId && cycle?.id === cycleId && readiness);
  const canPost = canPreview && fresh && summary.status === "DRAFT" && summary.cycle_id === cycleId &&
    members.length > 0 && members.length === Number(summary.eligible_member_count) && !warnings.length;

  async function load() {
    if (!cycleId || inFlight.current) return;
    const id = ++request.current;
    setLoading(true);
    setConfirm(false);
    setFresh(false);
    setSelected(null);
    setError("");
    setRecord(null);
    setReview(null);
    setSurplus(null);
    try {
      const query = "?cycleId=" + cycleId;
      const [fund, saved, checks] = await Promise.all([
        apiClient("/shareout/surplus"+query), apiClient("/shareout"+query), apiClient("/shareout/review"+query),
      ]);
      if (id !== request.current) return;
      setSurplus(fund.data);
      setRecord(saved.data);
      setReview(checks.data);
    } catch {
      if (id === request.current) setError("Could not load this cycle. Refresh to retry.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  useEffect(() => {
    load();
    return () => { request.current++; };
  },[cycleId]);

  async function submit(final) {
    if (inFlight.current || (final ? !confirm || !canPost : !canPreview)) return;
    inFlight.current = true;
    const id = ++request.current;
    setBusy(true);
    setError("");
    setFresh(false);
    setConfirm(false);
    try {
      const response = await apiClient(final ? "/shareout/post" : "/shareout/preview", {
        method:"POST", body: final ? {cycleId,notes} : {cycleId},
      });
      if (id !== request.current) return;
      const data = response.data;
      if (data?.shareout?.cycle_id !== cycleId || data.shareout.status !== (final ? "POSTED" : "DRAFT")) throw new Error();
      setRecord(data);
      setSurplus({cycle:data.cycle, rows:data.surplusRows, totals:data.surplusTotals});
      setReview({readiness:data.readiness});
      setTab(final ? "post" : "members");
      const checks = await apiClient("/shareout/review?cycleId="+cycleId);
      if (id !== request.current) return;
      setReview(checks.data);
      setFresh(!final);
    } catch {
      if (id === request.current) {
        setReview(null);
        setError("Refresh to verify the saved status before continuing.");
      }
    } finally {
      inFlight.current = false;
      if (id === request.current) setBusy(false);
    }
  }

  const actions = <>
    <Button icon={RefreshCw} variant="secondary" disabled={busy} onClick={load} loading={loading}>Refresh</Button>
    {admin && !posted && <Button icon={Scale} onClick={() => submit(false)} loading={busy} disabled={!canPreview}>Generate Preview</Button>}
  </>;
  const surplusRows = surplus?.rows || [];
  return <Page title={title} className="shareout-page grid gap-4" actions={actions}>
    <div className="admin-mobile-action-row shareout-mobile-actions mobile-only">{actions}</div>
    <section className="panel"><PeriodFields period={workspace} cycleOnly disabled={busy} /></section>
    {error && <Alert tone="danger" title="Shareout check incomplete">{error}</Alert>}
    <section className="shareout-hero grid gap-4 rounded-app bg-gradient-to-br from-forest to-emerald p-5 text-cream shadow-lift md:grid-cols-[1fr_auto]">
      <div><span>Cycle Shareout</span><h2>{cycle?.name || "Selected cycle"}</h2>
        <p>{cycle?.start_date?.slice(0,10)} – {cycle?.end_date?.slice(0,10)}</p>
        <p>{posted ? "Cycle closed. Payment is tracked separately." : "Provisional amounts can change. Generating a preview saves the draft."}</p>
      </div>
      <div className="shareout-hero-stat rounded-app border border-cream/20 p-4">
        <strong>{loading ? "Checking status…" : stage(summary.status)}</strong>
        <p>{summary.posted_at || summary.generated_at ? new Date(summary.posted_at || summary.generated_at).toLocaleString() : ""}</p>
      </div>
    </section>
    <div className="metrics shareout-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Card title="Group Surplus" value={money(staleDraft ? surplus.totals.closingBalance : summary.total_group_surplus ?? surplus?.totals?.closingBalance)} note="Combined fund" icon={HandCoins} />
      <Card title="Accumulated Savings" value={money(summary.total_accumulated_savings)} note="Includes savings interest" icon={PiggyBank} />
      <Card title="Total Deductions" value={money(summary.total_deductions)} note="Loans and unpaid charges" tone="amber" icon={ShieldCheck} />
      <Card title="Net Shareout" value={money(summary.total_net_shareout)} note={posted ? "Posted entitlement" : "Estimate"} tone="blue" icon={CheckCircle2} />
    </div>
    {!loading && surplus?.totals?.penaltyReview?.mismatches > 0 &&
      <Alert title="Check penalty records" tone="warning">
        The ledger and penalty records disagree for {surplus.totals.penaltyReview.mismatches} member and month combinations.
        Review the flagged months and any unassigned entries. Final posting is blocked until reconciled.
      </Alert>}
    {!loading && !posted && <ReconciliationWarnings ledger={review?.ledger} />}
    {warnings.length > 0 && <Alert tone="warning" title="Readiness warnings">{warnings.map(w => <p key={w}>{w}</p>)}</Alert>}
    <Tabs active={tab} onChange={setTab} label="Shareout sections" tabs={[
      {id:"ready",label:"Readiness"}, {id:"surplus",label:"Surplus"},
      {id:"members",label:"Allocations"}, {id:"debts",label:"Deductions"},
      {id:"post",label:"Final review"},
    ]} />
    {loading ? <Skeleton lines={6} /> : <section className="panel">
      {tab === "ready" && <>
        <h2>Cycle readiness</h2>
        {readiness && <p>{readiness.totalMonths} months · {readiness.unlockedMonths} unlocked · {readiness.pendingDeclarations} pending declarations · {readiness.pendingLoans} pending loans</p>}
        {readiness && !warnings.length && <p className="font-bold text-emerald">All generated months locked. No pending declarations or loan requests.</p>}
        {!posted && <EntitlementReview key={cycleId} summary={readiness?.entitlement} />}
        <p>Current ledger totals exclude reversals and reversed entries. A dash means no recorded amount.</p>
        <Figures labels={ledgerLabels} data={review?.ledger} />
        <InterestReview key={cycleId} ledger={review?.ledger} />
        <h3>Surplus sources</h3>
        <Figures labels={sources} data={surplus?.totals} />
        <p>These are reconciliation figures. The shareout service uses member balances and the combined surplus. Repaid interest is shown for context.</p>
      </>}
      {tab === "surplus" && <>
        <h2>Monthly surplus · {percent(cycle?.common_interest_rate)} per month</h2>
        <p>Posted expenses reduce the combined social fund, membership fees and valid penalties after waivers before monthly interest accrues. Members share the surplus equally. Any remaining ngwee are distributed one at a time so shares differ by at most one ngwee at two-decimal precision.</p>
        <Figures labels={sources} data={surplus?.totals} />
        <PenaltyReview totals={surplus?.totals?.penaltyReview} rows={surplusRows} />
        <SurplusCards rows={surplusRows} />
        <div className="shareout-desktop-table"><DataTable columns={["Month","Opening","Social fund","Membership","Penalties in surplus","Less expenses","Interest","Closing"]}
          rows={surplusRows.map(row => [row.month_number,money(row.openingBalance),...Object.keys(sources).map(key => money(row[key]))])} /></div>
      </>}
      {["members","debts"].includes(tab) && <>
        <h2>{tab === "debts" ? "Outstanding obligations" : "Member allocations"}</h2>
        <Figures labels={tab === "debts" ? debts : {total_group_surplus:"Combined surplus",total_surplus_allocated:"Allocated surplus"}} data={summary} />
        {members.length ? <AllocationList key={tab} members={members} deductions={tab==="debts"} onSelect={setSelected} />
          : <EmptyState title="No member calculations" message="No saved allocations for this cycle." />}
      </>}
      {tab === "post" && <>
        <h2>Final review · {cycle?.name}</h2>
        <p>{stage(summary.status)} · {summary.eligible_member_count ?? "—"} eligible members</p>
        <Figures labels={{total_accumulated_savings:"Accumulated savings",total_surplus_allocated:"Allocated surplus",...debts,total_net_shareout:"Net entitlement"}} data={summary} />
        <SettlementReview reconciliation={record?.reconciliation} />
        {posted && <p>Ledger postings · {money(review?.ledger?.posted)}. Only positive entitlements generate entries. Check payment status in member details.</p>}
        {admin && !posted && <>
          <p>Review allocations and deductions first. Posting recalculates amounts, freezes the result, records positive entitlements in the ledger and closes the cycle.</p>
          {!canPost && <p>Resolve warnings and generate a fresh preview with eligible members before posting.</p>}
          <Textarea label="Posting notes" value={notes} onChange={setNotes} rows={3} />
          <Button disabled={!canPost || busy} onClick={() => setConfirm(true)}>Review posting</Button>
        </>}
      </>}
    </section>}
    <Modal open={Boolean(selected)} title="Shareout details" onClose={() => setSelected(null)}>
      {selected && <>
        <h2>{cycle?.name} · {stage(summary.status)}</h2>
        <Breakdown member={selected} />
        <Button variant="secondary" onClick={() => window.print()}>Print member statement</Button>
      </>}
    </Modal>
    <Modal open={confirm} title="Confirm cycle closure" onClose={() => setConfirm(false)}>
      <h3>{cycle?.name} · {money(summary.total_net_shareout)} estimated net</h3>
      <p>{members.length} members. Posting recalculates the shareout, creates ledger entries and closes this cycle. It does not confirm payment.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
        <Button disabled={!canPost || busy} onClick={() => submit(true)}>Post Shareout and Close Cycle</Button>
      </div>
    </Modal>
  </Page>;
}

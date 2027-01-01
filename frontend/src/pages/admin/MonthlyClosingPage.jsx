import { PoolThroughMonth } from "../../components/PoolFunds.jsx";
import { ClosingReadiness, describeChecks } from "./ClosingReadiness.jsx";
import { methods } from "./interestReview.js";
import { FinancialReview } from "../../components/ui/FinancialReview.jsx";
import { financialError, financialMessages } from "../../utils/financialFeedback.js";
import { money, exactMoney } from "../../utils/money.js";
import { PeriodFields, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Lock,
  PiggyBank,
  RefreshCw,
  Scale,
} from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  Pagination,
  EmptyState,
  Select,
  Skeleton,
  Stepper,
  Tabs,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/monthly-closing.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

export const CLOSING_ALLOCATION_METHODS = methods;
export const CLOSING_STEPS = [
  "Select month", "Validate transactions", "Review exceptions", "Review calculations",
  "Confirm closing", "Processing", "Closing receipt",
];

function storedJob(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function approvedFor(data, monthId) {
  return data?.run?.status === "APPROVED" && data.run.id &&
    (!data.run.cycle_month_id || data.run.cycle_month_id === monthId);
}

function memberName(item) {
  return `${item?.first_name || ""} ${item?.last_name || ""}`.trim() || "Member";
}

function initials(item) {
  return memberName(item)
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "M";
}

function statusLabel(value) {
  return String(value || "-").replaceAll("_", " ");
}

function statusTone(status) {
  if (["APPROVED", "LOCKED", "AT_OR_ABOVE_MINIMUM"].includes(status)) return "green";
  if (["MISSED", "NEVER_BORROWED"].includes(status)) return "red";
  if (["OPEN", "DECLARATION_PERIOD", "PAYOUT_PERIOD", "BORROWED_BELOW_MINIMUM"].includes(status)) return "amber";
  return "gray";
}

export function closingPreviewQuery({ cycleId, cycleMonthId, allocationMethod }) {
  const params = new URLSearchParams();
  if (allocationMethod) params.set("allocationMethod", allocationMethod);
  if (cycleId) params.set("cycleId", cycleId);
  if (cycleMonthId) params.set("cycleMonthId", cycleMonthId);
  const query = params.toString();
  return `/monthly-closing/preview${query ? `?${query}` : ""}`;
}

export function validateClosingRun({ preview, allocationMethod }) {
  const errors = {};
  if (!preview?.cycle?.id) errors.cycleId = "Choose a cycle.";
  if (!preview?.cycleMonth?.id) errors.cycleMonthId = "Choose a month.";
  if (preview?.checks?.allocationError) errors.allocationMethod = preview.checks.allocationError;
  if (!allocationMethod) errors.allocationMethod = "Choose a common-interest allocation method.";
  if (preview?.cycleMonth?.status === "LOCKED") errors.locked = "This month is already locked.";
  return errors;
}

export function closingRunPayload({ preview, allocationMethod, lockMonth }) {
  return {
    cycleId: preview.cycle.id,
    cycleMonthId: preview.cycleMonth.id,
    lock: Boolean(lockMonth),
    allocationMethod,
  };
}

export async function runMonthlyClosing({ preview, allocationMethod, lockMonth, closingApi = api, onClosingJob }) {
  const errors = validateClosingRun({ preview, allocationMethod });
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }

  return closingApi("/monthly-closing/run", {
    method: "POST",
    ...(onClosingJob ? { onClosingJob } : {}),
    body: closingRunPayload({ preview, allocationMethod, lockMonth }),
  });
}

export function closingReason(member) {
  if (member.pendingPenalties?.length) {
    return member.pendingPenalties.map(type => `${type.description} (${money(type.amount)})`).join(" + ");
  }
  return member.declarationStatus === "MISSED" ? "Missed declaration" : statusLabel(member.borrowingStatus);
}

export function closingExceptions(members = []) {
  return members.filter((member) => (
    member.declarationStatus === "MISSED"
    || member.borrowingStatus === "NEVER_BORROWED"
    || member.borrowingStatus === "BORROWED_BELOW_MINIMUM"
    || Number(member.penaltyAmount || 0) > 0
  ));
}

export function closingStepIndex(preview, result) {
  if (result?.run?.status === "APPROVED") return CLOSING_STEPS.length;
  if (!preview?.cycleMonth) return 0;
  return 1;
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function ClosingHero({ preview, totals, exceptions }) {
  return (
    <section className="closing-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Monthly closing overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">Closing Preview</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{preview?.cycle?.name || "Active Cycle"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">{preview?.cycleMonth ? `Month ${preview.cycleMonth.month_number} closing preview` : "Review declarations, interest, penalties, and carry-forward balances."}</p>
      </div>
      <div className="closing-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Exceptions</span>
        <strong className="break-words text-[24px] font-extrabold text-cream">{exceptions.length}</strong>
        <small className="text-xs font-extrabold text-cream/85">{totals.declared || 0} declared · {totals.missed || 0} missed</small>
      </div>
    </section>
  );
}

function OverviewStrip({ totals }) {
  return (
    <div className="closing-overview-strip mt-3.5 grid gap-2.5 md:grid-cols-2 xl:grid-cols-4">
      <DetailValue label="Savings Deposits" value={money(totals.savingsDeposit)} />
      <DetailValue label="Savings Interest" value={money(totals.savingsInterest)} />
      <DetailValue label="Loan Interest" value={money(totals.loanInterest)} />
      <DetailValue label="Penalties" value={money(totals.penalties)} />
    </div>
  );
}

export function LoanBreakdown({ member }) {
  const rows = [
    ["Opening loan", member.loanBroughtForward],
    ["New borrowing", member.newLoanAmount],
    ["Top-ups", member.topUpAmount],
    ["Penalties converted to loans", member.convertedPenaltyLoanAmount],
    ["Principal repaid", member.principalRepaid],
    ["Interest repaid", member.interestRepaid],
    ["Loan interest assessed", member.loanInterest],
    ["Closing loan", member.loanCarriedForward],
    ["Penalties already assessed", member.penaltiesAssessed],
    ["Penalties paid", member.penaltiesPaid],
    ["New penalty at closing", member.pendingPenalty],
  ];
  return <details className="closing-precision">
    <summary>Loan and penalty details</summary>
    <p>Only penalties converted to loans enter the loan balance. Payments and assessments shown are for this month.</p>
    <dl className="financial-breakdown">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
      {member.exact?.loanBalance != null && <div><dt>Unrounded closing loan</dt><dd>{exactMoney(member.exact.loanBalance)}</dd></div>}
    </dl>
  </details>;
}

function MemberSnapshotCards({ members }) {
  if (!members.length) return null;
  return (
    <div className="closing-mobile-cards grid gap-3" aria-label="Mobile member closing snapshots">
      {members.map((member) => {
        const newLoan = Number(member.newLoanAmount || 0) + Number(member.topUpAmount || 0) + Number(member.convertedPenaltyLoanAmount || 0);
        const repayments = Number(member.principalRepaid || 0) + Number(member.interestRepaid || 0);
        return (
          <article key={member.cycle_member_id || member.member_code || memberName(member)} className="closing-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
            <div className="closing-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <div className="closing-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(member)}</div>
              <div>
                <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(member)}</strong>
                <span className="block break-words text-xs font-extrabold text-charcoal/70">{member.member_code || "Member snapshot"}</span>
              </div>
              <Badge text={statusLabel(member.declarationStatus)} tone={statusTone(member.declarationStatus)} />
            </div>
            <div className="closing-card-values grid grid-cols-2 gap-2.5">
              <DetailValue label="Opening savings" value={money(member.savingsBroughtForward)} />
              <DetailValue label="Closing savings" value={money(member.accumulatedSavingsCarriedForward)} />
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Loan B/F</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.loanBroughtForward)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">New Loan</span><strong className="break-words text-base font-extrabold text-charcoal">{money(newLoan)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Loan Interest</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.loanInterest)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Repayments</span><strong className="break-words text-base font-extrabold text-charcoal">{money(repayments)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Loan C/F</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.loanCarriedForward)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Penalty</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.penaltyAmount)}</strong></div>
            </div>
            <LoanBreakdown member={member} />
            <Badge text={statusLabel(member.borrowingStatus)} tone={statusTone(member.borrowingStatus)} />
          </article>
        );
      })}
    </div>
  );
}

function ExceptionCards({ exceptions }) {
  if (!exceptions.length) return null;
  return (
    <div className="closing-mobile-cards grid gap-3" aria-label="Mobile monthly closing exceptions">
      {exceptions.map((member) => {
        const penalty = member.declarationStatus === "MISSED" || member.pendingPenalty > 0;
        return (
          <article key={member.cycle_member_id || member.member_code || memberName(member)} className="closing-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
            <div className="closing-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <div className="closing-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(member)}</div>
              <div>
                <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(member)}</strong>
                <span className="block break-words text-xs font-extrabold text-charcoal/70">{closingReason(member)}</span>
              </div>
              <Badge text={penalty ? "Penalty" : "Compliance"} tone={penalty ? "red" : "amber"} />
            </div>
            <div className="closing-card-values grid grid-cols-2 gap-2.5">
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Action</span><strong className="break-words text-base font-extrabold text-charcoal">{penalty ? (member.pendingPenalty === 0 ? "No new penalty" : "Assess penalty") : "Carry status"}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Amount</span><strong className="break-words text-base font-extrabold text-charcoal">{penalty ? money(member.pendingPenalty ?? member.penaltyAmount) : money(member.borrowingShortfall)}</strong></div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function RunResult({ result }) {
  if (!result) return null;
  const summary = result.summary || {};
  const run = result.run || {};
  const commonInterestRun = result.commonInterest?.run || {};

  return (
    <section className="panel closing-result mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
      <div className="closing-result-hero mb-3.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div>
          <span className="text-xs font-black uppercase text-emerald">Approved Run</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">Monthly Closing Posted</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">{result.snapshotCount ?? (result.snapshots || []).length} member snapshots created.</p>
        </div>
        <Badge text={run.status || "APPROVED"} tone="green" />
      </div>
      {result.commonInterest?.poolBreakdown && <PoolThroughMonth totals={result.commonInterest.poolBreakdown} />}
      <div className="detail-grid closing-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DetailValue label="Run Number" value={run.run_number || "-"} />
        <DetailValue label="Approved" value={dateOnly(run.approved_at || run.completed_at)} />
        <DetailValue label="Snapshots" value={result.snapshotCount ?? (result.snapshots || []).length} />
        <DetailValue label="Common Interest Pool" value={money(commonInterestRun.common_interest_pool || summary.common_interest_pool)} />
      </div>
      <div className="closing-overview-strip">
        <DetailValue label="Savings Interest" value={money(summary.total_savings_interest)} />
        <DetailValue label="Loan Interest" value={money(summary.total_loan_interest_assessed)} />
        <DetailValue label="Common Interest" value={money(summary.total_common_interest_charged)} />
        <DetailValue label="Penalties" value={money(summary.total_penalties_assessed)} />
        <DetailValue label="Outstanding Loans" value={money(summary.total_outstanding_loans)} />
      </div>
      <div className="closing-desktop-table">
        <DataTable
          columns={["Savings Interest", "Loan Interest", "Common Interest", "Penalties", "Outstanding Loans"]}
          rows={[[
            money(summary.total_savings_interest),
            money(summary.total_loan_interest_assessed),
            money(summary.total_common_interest_charged),
            money(summary.total_penalties_assessed),
            money(summary.total_outstanding_loans),
          ]]}
        />
      </div>
    </section>
  );
}

export function MonthlyClosingPage({
  reviewer,
  closingApi = api,
  initialCycles = undefined,
  initialCycleDetail = null,
  initialPreview = null,
  initialResult = null,
}) {
  const workspace = usePeriod(initialCycles, initialCycleDetail, initialPreview);
  const { cycleId, cycleMonthId } = workspace;
  const [allocationMethod, setAllocationMethod] = useState("NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL");
  const [review, setReview] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [lockMonth, setLockMonth] = useState(false);
  const mounted = React.useRef(true);
  const sequence = React.useRef(0);
  const key = "vb:closing:" + reviewer?.id + ":" + cycleMonthId;
  const [jobId, setJobId] = useState(() => storedJob(key));
  const [checks, setChecks] = useState(() => describeChecks(initialPreview?.checks));
  const [preview, setPreview] = useState(initialPreview);
  const [result, setResult] = useState(initialResult);
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState("overview");
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialPreview === null);
  const [busy, setBusy] = useState("");

  function remember(id) {
    setJobId(id);
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch { /* Current-tab state still supports a status check. */ }
  }

  async function loadPreview({ confirm = false, method = allocationMethod } = {}) {
    const ticket = ++sequence.current;
    setLoading(true);
    setChecks(null);
    setErrors({});
    setError("");
    try {
      const response = await closingApi(closingPreviewQuery({ cycleId, cycleMonthId, allocationMethod:method }));
      if (ticket !== sequence.current) return;
      if (response.data?.cycle?.id !== cycleId || response.data?.cycleMonth?.id !== cycleMonthId) {
        throw new Error("Preview unavailable for the selected period. Refresh before continuing.");
      }
      setPage(1);
      const current = response.data;
      if (current.cycleMonth.status !== workspace.month?.status) workspace.refreshMonths?.();
      setPreview(current);
      setChecks(describeChecks(current.checks));
      if (confirm && current.cycleMonth.status !== "LOCKED") {
        const changed = JSON.stringify([preview.totals, preview.exactTotals, preview.members, preview.checks])
          !== JSON.stringify([current.totals, current.exactTotals, current.members, current.checks]);
        if (changed) {
          setError("The preview changed. Review the updated figures before confirming.");
          setActiveTab("overview");
        } else setReview(true);
      }
    } catch (err) {
      if (ticket !== sequence.current) return;
      setPreview(null);
      setError(err.message?.startsWith("Preview unavailable") ? err.message : financialMessages[financialError(err, "calculation")]);
    } finally {
      if (ticket === sequence.current) setLoading(false);
    }
  }

  async function receive(data) {
    if (!approvedFor(data, cycleMonthId)) {
      const status = data?.run?.status;
      const state = status === "REJECTED" ? "rejected" : status === "FAILED" ? "failed"
        : ["QUEUED", "PENDING", "PROCESSING", "ACCEPTED"].includes(status) ? "accepted" : "unknown";
      setUncertain(["accepted", "unknown"].includes(state));
      setError(financialMessages[state]);
      return;
    }
    if (!mounted.current) return;
    remember(null);
    setUncertain(false);
    setResult(data);
    setMessage("Monthly closing approved. Check the refreshed month status for the lock.");
    setActiveTab("result");
    await loadPreview();
  }

  async function checkJob() {
    if (!jobId || busy) return;
    setBusy("check");
    setError("");
    try {
      const job = await closingApi("/monthly-closing/jobs/" + encodeURIComponent(jobId));
      if (!mounted.current) return;
      if (job.status === "COMPLETED") await receive(job.result);
      else if (job.status === "FAILED") {
        remember(null);
        setUncertain(false);
        setError("The closing job failed. Refresh the preview before retrying.");
      } else setError("The job is still queued or processing. Check again shortly.");
    } catch {
      setError("Unable to check this job. Check again before submitting another closing.");
    } finally { setBusy(""); }
  }

  async function runClosing() {
    if (!canRun) return;
    setBusy("run");
    setResult(null);
    setMessage("");
    setError("");
    setErrors({});
    try {
      const response = await runMonthlyClosing({ preview, allocationMethod, lockMonth, closingApi, onClosingJob:remember });
      await receive(response?.data);
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      if (err.jobFailed && mounted.current) remember(null);
      const state = err.jobFailed ? "failed" : err.validationErrors ? "validation" : financialError(err, "validation");
      setUncertain(["accepted", "unknown", "pending"].includes(state));
      setError(financialMessages[state]);
    } finally {
      setReview(false);
      setBusy("");
    }
  }

  useEffect(() => {
    mounted.current = true;
    setReview(false);
    setLockMonth(false);
    setJobId(storedJob(key));
    setUncertain(false);
    setMessage("");
    setActiveTab("overview");
    if (!initialPreview) {
      setPreview(null);
      setResult(null);
      if (cycleId && cycleMonthId) loadPreview();
      else setLoading(false);
    }
    return () => { mounted.current = false; ++sequence.current; };
  }, [cycleId, cycleMonthId]);

  const canRun = !checks?.allocationError && !jobId && !uncertain && !loading && !busy && Boolean(cycleMonthId) &&
    preview?.cycle?.id === cycleId && preview?.cycleMonth?.id === cycleMonthId && preview.cycleMonth.status !== "LOCKED";
  function openReview() {
    if (!canRun) return;
    if (!initialPreview || preview.generatedAt) loadPreview({confirm:true});
    else setReview(true);
  }

  const totals = preview?.totals || {};
  const members = preview?.members || [];
  const exceptions = useMemo(() => closingExceptions(members), [members]);
  const visible = activeTab === "exceptions" ? exceptions : members;
  const pageCount = Math.ceil(visible.length / 50);
  const pageRows = visible.slice((page - 1) * 50, page * 50);
  const stepIndex = jobId || busy === "run" ? 5 : review ? 4 : activeTab === "exceptions" ? 2 :
    activeTab === "members" ? 3 : closingStepIndex(preview, result);
  const receipt = approvedFor(result, cycleMonthId);

  return (
    <Page
      title="Monthly Closing"
      className="monthly-closing-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadPreview()} loading={loading} disabled={Boolean(busy)}>Refresh Preview</Button>
          <Button type="button" variant="primary" icon={FileCheck2} onClick={openReview} loading={busy === "run"} disabled={!canRun}>
            Run Closing
          </Button>
        </>
      )}
    >
      {jobId && !busy && <section className="panel mb-3">
        <p role="status">Closing submitted · Awaiting a confirmed receipt</p>
        <Button type="button" onClick={checkJob}>Check closing status</Button>
      </section>}
      {review && preview && <FinancialReview action="Monthly closing"
        variant={lockMonth ? "danger" : "primary"}
        confirmLabel={(lockMonth ? "Close and lock Month " : "Close Month ") + preview.cycleMonth.month_number}
        progress={jobId ? "Queued · Waiting for a committed closing receipt…" : "Submitting closing…"}
        subject={members.length + " members · " + (CLOSING_ALLOCATION_METHODS.find(item => item.value === allocationMethod)?.label || statusLabel(allocationMethod))}
        period={preview.cycle.name + " · Month " + preview.cycleMonth.month_number}
        amounts={[
          { label: "Savings interest", value: totals.savingsInterest },
          { label: "Loan interest", value: totals.loanInterest },
          { label: "Penalties", value: totals.penalties },
          { label: "Closing savings", value: totals.closingSavings },
          { label: "Closing loans", value: totals.closingLoans },
          { label: "Common interest preview", value: checks?.pool },
          { label: "Gross pool contributions", value: checks?.totalPoolContributions },
          { label: "Expenses to date", value: checks?.netPostedExpenses },
          { label: "Net pool funds", value: checks?.netPoolFunds },
          { label: "Posted expenses this month", value: checks?.posted },
        ]}
        consequence={<>Reviewer · {reviewer?.email || reviewer?.id || "Signed-in administrator"}<br />
          {exceptions.length} members flagged · {totals.missed ?? "—"} missed declarations.<br />
          {checks?.warning} {!checks?.allocationError && checks?.existing_pool != null && "Existing assessments may be reused."}
          Closing posts the approved amounts and creates member snapshots. {lockMonth ? "Locking also prevents further changes to this month." : "The month will remain unlocked."}</>}
        onCancel={() => setReview(false)} onConfirm={runClosing} />}
      {message ? <Alert tone="success" title="Monthly closing complete">{message}</Alert> : null}
      {error ? <Alert tone="danger" title={uncertain || jobId ? "Closing status unconfirmed" : "Closing needs attention"}>{error}</Alert> : null}
      {errors.locked ? <Alert tone="warning" title="Month locked">{errors.locked}</Alert> : null}

      {busy === "run" && <p role="status">Processing monthly closing. Waiting for the final ledger totals…</p>}
      <ClosingHero preview={preview} totals={totals} exceptions={exceptions} />

      <div className="admin-mobile-action-row closing-mobile-actions-row mobile-only flex gap-2" aria-label="Monthly closing quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadPreview()} loading={loading} disabled={Boolean(busy)}>Refresh</Button>
        <Button type="button" variant="primary" icon={FileCheck2} onClick={openReview} loading={busy === "run"} disabled={!canRun}>
          Run
        </Button>
      </div>

      <fieldset disabled={Boolean(busy)} className="panel closing-context mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <PeriodFields period={workspace} disabled={Boolean(busy)} errors={errors} />
          <Select
            disabled={Boolean(jobId)} label="Common-interest method"
            value={allocationMethod}
            onChange={value => { setAllocationMethod(value); loadPreview({ method:value }); }}
            error={errors.allocationMethod}
            options={CLOSING_ALLOCATION_METHODS}
          />
        </div>
        <label className="closing-lock-toggle mt-3.5 inline-flex items-center gap-2.5 text-sm font-extrabold text-charcoal">
          <input type="checkbox" disabled={Boolean(jobId)} checked={lockMonth} onChange={(event) => setLockMonth(event.target.checked)} />
          <span><Lock size={15} aria-hidden="true" /> Lock month after approval</span>
        </label>
        <p className="mt-2 text-sm">Closing posts balances and interest. Locking prevents further changes to the month.</p>
      </fieldset>

      <section className="panel closing-steps-panel mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="panel-head mb-3 flex items-center justify-between gap-3">
          <h2 className="m-0 text-lg font-extrabold text-charcoal">Closing Workflow</h2>
          <Badge text={preview?.cycleMonth ? statusLabel(preview.cycleMonth.status) : "No month"} tone={statusTone(preview?.cycleMonth?.status)} />
        </div>
        <Stepper steps={CLOSING_STEPS} active={stepIndex} />
        <p className="mt-2 text-sm">These steps guide your review. Only an approved run produces a closing receipt.</p>
      </section>

      {receipt && !loading && !preview && <RunResult result={result} />}
      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={9} /></section> : !preview ? (
        <EmptyState title="No monthly closing preview" message="Choose a cycle month and refresh the preview before running closing." />
      ) : (
        <>
          <div className="metrics closing-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            <Card title="Declared" value={totals.declared || 0} note="Members declared" icon={ClipboardList} />
            <Card title="Missed" value={totals.missed || 0} note="Penalty candidates" tone={Number(totals.missed || 0) ? "red" : "green"} icon={AlertTriangle} />
            <Card title="Savings Interest" value={money(totals.savingsInterest)} note="To post this month" tone="teal" icon={PiggyBank} />
            <Card title="Loan Interest" value={money(totals.loanInterest)} note="Loan interest assessment" tone="blue" icon={Banknote} />
            <Card title="Penalties" value={money(totals.penalties)} note="Assessed plus new closing penalties" tone="amber" icon={Scale} />
          </div>

          <ClosingReadiness preview={preview} checks={checks} count={members.length} exceptions={exceptions.length}
            onReview={() => { setPage(1); setActiveTab("exceptions"); }} />
          <Tabs
            active={activeTab}
            onChange={tab => { setPage(1); setActiveTab(tab); }}
            label="Monthly closing tabs"
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "members", label: "Member Snapshots" },
              { id: "exceptions", label: "Exceptions" },
              { id: "result", label: "Run Result" },
            ]}
          />

          {activeTab === "overview" ? (
            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Closing Context</h2>
                <Badge text={preview.cycle?.name || "Cycle"} tone="blue" />
              </div>
              <div className="detail-grid closing-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <DetailValue label="Cycle" value={preview.cycle?.name || "-"} />
                <DetailValue label="Month" value={preview.cycleMonth ? `Month ${preview.cycleMonth.month_number}` : "-"} />
                <DetailValue label="Month Status" value={statusLabel(preview.cycleMonth?.status)} />
                <DetailValue label="Allocation Method" value={CLOSING_ALLOCATION_METHODS.find((item) => item.value === allocationMethod)?.label || "-"} />
              </div>
              <OverviewStrip totals={totals} />
              {preview.exactTotals && (
                <details className="closing-precision">
                  <summary>View full precision for reconciliation</summary>
                  <p>Summary amounts are displayed to two decimal places. These are the unrounded preview totals.</p>
                  <dl className="financial-breakdown">
                    {Object.entries({
                      savingsInterest: "Savings interest", accumulatedSavings: "Accumulated savings",
                      loanInterest: "Loan interest", loanBalance: "Outstanding loans",
                    }).map(([field, label]) => (
                      <div key={field}><dt>{label}</dt><dd>{exactMoney(preview.exactTotals[field])}</dd></div>
                    ))}
                  </dl>
                </details>
              )}
              <div className="closing-desktop-table">
                <DataTable
                  columns={["Declared", "Missed", "Savings Deposits", "Savings Interest", "Loan Interest", "Penalties"]}
                  rows={[[
                    totals.declared || 0,
                    totals.missed || 0,
                    money(totals.savingsDeposit),
                    money(totals.savingsInterest),
                    money(totals.loanInterest),
                    money(totals.penalties),
                  ]]}
                />
              </div>
            </section>
          ) : null}

          {["members","exceptions"].includes(activeTab) && pageCount > 1 && (
            <Pagination page={page} totalPages={pageCount} onPageChange={setPage} />
          )}
          {activeTab === "members" ? (
            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Member Snapshots</h2>
                <Badge text={`${members.length} members`} tone="blue" />
              </div>
              <MemberSnapshotCards members={pageRows} />
              <div className="closing-desktop-table">
                <DataTable
                  columns={["Member", "Declaration", "Opening savings", "Closing savings", "Loan B/F", "New Loan", "Loan Interest", "Repayments", "Loan C/F", "Borrowing Status", "Penalty"]}
                  rows={pageRows.map((member) => [
                    memberName(member),
                    <Badge text={statusLabel(member.declarationStatus)} tone={statusTone(member.declarationStatus)} />,
                    money(member.savingsBroughtForward),
                    money(member.accumulatedSavingsCarriedForward),
                    money(member.loanBroughtForward),
                    money(Number(member.newLoanAmount || 0) + Number(member.topUpAmount || 0) + Number(member.convertedPenaltyLoanAmount || 0)),
                    money(member.loanInterest),
                    money(Number(member.principalRepaid || 0) + Number(member.interestRepaid || 0)),
                    <><strong>{money(member.loanCarriedForward)}</strong><LoanBreakdown member={member} /></>,
                    <Badge text={statusLabel(member.borrowingStatus)} tone={statusTone(member.borrowingStatus)} />,
                    money(member.penaltyAmount),
                  ])}
                  empty="No active members found for this cycle month."
                />
              </div>
            </section>
          ) : null}

          {activeTab === "exceptions" ? (
            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Exceptions</h2>
                <Badge text={`${exceptions.length} items`} tone={exceptions.length ? "amber" : "green"} />
              </div>
              <ExceptionCards exceptions={pageRows} />
              <div className="closing-desktop-table">
                <DataTable
                  columns={["Member", "Issue", "Expected Closing Action", "Amount"]}
                  rows={pageRows.map((member) => {
                    const penalty = member.declarationStatus === "MISSED" || member.pendingPenalty > 0;
                    return [
                      memberName(member),
                      closingReason(member),
                      penalty ? (member.pendingPenalty === 0 ? "No new penalty" : "Assess penalty") : "Carry borrowing compliance status forward",
                      penalty ? money(member.pendingPenalty ?? member.penaltyAmount) : money(member.borrowingShortfall),
                    ];
                  })}
                  empty="No declaration or borrowing exceptions found."
                />
              </div>
            </section>
          ) : null}

          {activeTab === "result" ? (
            receipt ? <>
              <p className="mb-2 break-all font-bold">Receipt {result.run.id} · Month {preview.cycleMonth.month_number} · {statusLabel(preview.cycleMonth.status)}</p>
              <RunResult result={result} />
            </> : (
              <EmptyState title="No approved run yet" message="Run monthly closing after reviewing the preview, exceptions, and member snapshots." />
            )
          ) : null}
        </>
      )}
    </Page>
  );
}

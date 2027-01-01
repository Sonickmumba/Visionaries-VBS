import { useNotificationReady } from "../../contexts/NotificationDestination.jsx";
import { FinancialReview } from "../../components/ui/FinancialReview.jsx";
import { LoanActivity } from "../../components/ui/LoanActivity.jsx";
import { MonthlyBalances } from "../../components/ui/MonthlyBalances.jsx";
import { financialError, financialMessages } from "../../utils/financialFeedback.js";
import { AdminButton } from "../../contexts/WorkspaceRole.jsx";
import { TransactionFeedback } from "../../components/ui/index.jsx";
import { hasAmount, money } from "../../utils/money.js";
import { PeriodSummary } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useState } from "react";
import {
  BadgeDollarSign,
  Banknote,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  CurrencyInput,
  DataTable,
  Pagination,
  EmptyState,
  Field,
  Modal,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/loans.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

const REQUEST_FORM = {
  cycleMemberId: "",
  requestedAmount: "",
  originType: "ORIGINAL_LOAN",
  notes: "",
};

const REPAYMENT_FORM = {
  cycleMemberId: "",
  principalAmount: "",
  interestAmount: "",
  notes: "",
};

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

function statusTone(status, isDisbursed = false) {
  if (isDisbursed) return "green";
  if (status === "APPROVED") return "blue";
  if (status === "PENDING") return "amber";
  if (status === "REJECTED") return "red";
  return "gray";
}

function positiveAmountError(value, label) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return `${label} must be greater than zero.`;
  return "";
}

export function validateLoanRequestForm(form, context) {
  const errors = {};
  if (!context?.cycle || !context?.cycleMonth) errors.context = "Loan context is not ready.";
  if (!form.cycleMemberId) errors.cycleMemberId = "Choose a member.";
  const amountError = positiveAmountError(form.requestedAmount, "Requested amount");
  if (amountError) errors.requestedAmount = amountError;
  return errors;
}

export function loanRequestPayload({ form, context }) {
  return {
    cycleId: context.cycle.id,
    cycleMonthId: context.cycleMonth.id,
    cycleMemberId: form.cycleMemberId,
    requestedAmount: Number(form.requestedAmount || 0),
    originType: form.originType,
    notes: form.notes || null,
  };
}

export function validateRepaymentForm(form, context) {
  const errors = {};
  if (!context?.cycle || !context?.cycleMonth) errors.context = "Loan context is not ready.";
  if (!form.cycleMemberId) errors.cycleMemberId = "Choose a member.";
  const principal = Number(form.principalAmount || 0);
  const interest = Number(form.interestAmount || 0);
  if (!Number.isFinite(principal) || principal < 0) errors.principalAmount = "Principal repayment cannot be negative.";
  if (!Number.isFinite(interest) || interest < 0) errors.interestAmount = "Interest repayment cannot be negative.";
  if (principal <= 0 && interest <= 0) errors.amount = "Enter a principal or interest repayment amount.";
  return errors;
}

export function repaymentPayload({ form, context }) {
  return {
    cycleId: context.cycle.id,
    cycleMonthId: context.cycleMonth.id,
    cycleMemberId: form.cycleMemberId,
    principalAmount: Number(form.principalAmount || 0),
    interestAmount: Number(form.interestAmount || 0),
    notes: form.notes || null,
  };
}

export async function createLoanRequest({ form, context, loansApi = api }) {
  const errors = validateLoanRequestForm(form, context);
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return loansApi("/loans/requests", { method: "POST", body: loanRequestPayload({ form, context }) });
}

export async function approveLoanRequest({ requestId, approvedAmount, loansApi = api }) {
  const amountError = positiveAmountError(approvedAmount, "Approved amount");
  if (amountError) {
    const error = new Error("Validation failed");
    error.validationErrors = { approvedAmount: amountError };
    throw error;
  }
  return loansApi(`/loans/requests/${requestId}/approve`, { method: "POST", body: { approvedAmount: Number(approvedAmount) } });
}

export async function rejectLoanRequest({ requestId, reason, loansApi = api }) {
  if (!String(reason || "").trim()) {
    const error = new Error("Validation failed");
    error.validationErrors = { rejectionReason: "Rejection reason is required." };
    throw error;
  }
  return loansApi(`/loans/requests/${requestId}/reject`, { method: "POST", body: { reason: reason.trim() } });
}

export async function disburseLoanRequest({ request, loansApi = api }) {
  return loansApi("/loans/disbursements", {
    method: "POST",
    body: {
      loanRequestId: request.id,
      cycleId: request.cycle_id,
      cycleMonthId: request.cycle_month_id,
      cycleMemberId: request.cycle_member_id,
      originType: request.origin_type,
      amount: Number(request.approved_amount),
      notes: "Disbursed from loan approval queue",
    },
  });
}

export async function postLoanRepayment({ form, context, loansApi = api }) {
  const errors = validateRepaymentForm(form, context);
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return loansApi("/loans/repayments", { method: "POST", body: repaymentPayload({ form, context }) });
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function LoanHero({ context, metrics }) {
  const requestedTotal = metrics.find((metric) => metric.title === "Requested Total")?.value ?? "—";
  return (
    <section className="loan-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Loan desk overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">Loan Desk</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{context?.cycle?.name || "Active Cycle"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">Review requests, approve payouts, disburse funds, and record repayments.</p>
      </div>
      <div className="loan-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Requested</span>
        <strong className="break-words text-[22px] font-extrabold text-cream">{requestedTotal}</strong>
        <small className="text-xs font-extrabold text-cream/85">{context?.cycleMonth ? `Month ${context.cycleMonth.month_number}` : "Current month"}</small>
      </div>
    </section>
  );
}

function LoanRequestCards({ requests, selected, busy, onChoose, onLedger }) {
  if (!requests.length) return null;
  return (
    <div className="loan-mobile-cards grid gap-3" aria-label="Mobile loan request cards">
      {requests.map((request) => (
        <article key={request.id} className={`loan-request-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft ${selected?.id === request.id ? "selected border-emerald shadow-lift" : ""}`}>
          <div className="loan-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="loan-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(request)}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(request)}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{request.member_code || "No member code"}</span>
            </div>
            <Badge text={request.is_disbursed ? "DISBURSED" : request.status} tone={statusTone(request.status, request.is_disbursed)} />
          </div>
          <div className="loan-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Requested</span><strong className="break-words text-base font-extrabold text-charcoal">{money(request.requested_amount)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Approved</span><strong className="break-words text-base font-extrabold text-charcoal">{money(request.approved_amount)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Borrowed</span><strong className="break-words text-base font-extrabold text-charcoal">{money(request.cumulative_borrowed)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Type</span><strong className="break-words text-base font-extrabold text-charcoal">{String(request.origin_type || "-").replaceAll("_", " ")}</strong></div>
          </div>
          <div className="loan-card-actions grid grid-cols-2 gap-2">
            <Button type="button" variant={selected?.id === request.id ? "primary" : "secondary"} size="sm" onClick={() => onChoose(request)}>Review</Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => onLedger(request.cycle_member_id)} loading={busy === `ledger-${request.cycle_member_id}`}>Ledger</Button>
          </div>
        </article>
      ))}
    </div>
  );
}

function LoanLedger({ ledger }) {
  const summary = ledger?.summary || {};
  return (
    <section className="panel loan-ledger mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
      <div className="loan-ledger-hero mb-3.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div>
          <span className="text-xs font-black uppercase text-emerald">Ledger Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">Member Loan Ledger{ledger.owner && " · " + memberName(ledger.owner)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">Disbursements, interest, repayments, and outstanding balance.</p>
        </div>
        <Badge text={`Outstanding ${money(summary.outstanding_balance)}`} tone={Number(summary.outstanding_balance || 0) > 0 ? "amber" : "green"} />
      </div>
      <div className="detail-grid loan-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DetailValue label="Cumulative Borrowed" value={money(summary.cumulative_borrowed)} />
        <DetailValue label="Original Loans" value={money(summary.original_loans)} />
        <DetailValue label="Top-ups" value={money(summary.top_ups)} />
        <DetailValue label="Converted Penalties" value={money(summary.converted_penalty_loans)} />
        <DetailValue label="Interest Assessed" value={money(summary.interest_assessed)} />
        <DetailValue label="Principal Repaid" value={money(summary.principal_repaid)} />
        <DetailValue label="Interest Repaid" value={money(summary.interest_repaid)} />
        <DetailValue label="Outstanding Balance" value={money(summary.outstanding_balance)} />
      </div>
      <MonthlyBalances loan snapshots={ledger?.snapshots} />
      <DataTable
        columns={["Date", "Type", "Amount", "Description", "Reference"]}
        rows={(ledger?.data || []).map((item) => [
          dateOnly(item.posted_at),
          item.reversed ? item.transaction_type + " · Reversed" : item.transaction_type,
          money(item.amount),
          item.description || "-",
          item.reference || item.id,
        ])}
        empty="No loan ledger entries found."
      />
    </section>
  );
}

function RequestForm({ form, setForm, context, errors }) {
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <div className="loan-form grid gap-3.5">
      <div className="form-grid two grid gap-3 md:grid-cols-2">
        <Select
          label="Member"
          value={form.cycleMemberId}
          onChange={set("cycleMemberId")}
          placeholder="Choose member"
          error={errors.cycleMemberId}
          options={(context.members || []).map((member) => ({
            value: member.cycle_member_id,
            label: `${memberName(member)}${member.member_code ? ` (${member.member_code})` : ""}`,
          }))}
        />
        <Select
          label="Loan type"
          value={form.originType}
          onChange={set("originType")}
          options={[
            { value: "ORIGINAL_LOAN", label: "Original loan" },
            { value: "TOP_UP", label: "Top-up" },
          ]}
        />
        <CurrencyInput label="Requested amount" value={form.requestedAmount} onChange={set("requestedAmount")} error={errors.requestedAmount} />
      </div>
      <Textarea label="Notes" value={form.notes} onChange={set("notes")} rows={3} />
    </div>
  );
}

function RepaymentForm({ form, setForm, context, errors }) {
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <div className="loan-form grid gap-3.5">
      <div className="form-grid three grid gap-3 md:grid-cols-3">
        <Select
          label="Member"
          value={form.cycleMemberId}
          onChange={set("cycleMemberId")}
          placeholder="Choose member"
          error={errors.cycleMemberId}
          options={(context.members || []).map((member) => ({
            value: member.cycle_member_id,
            label: `${memberName(member)}${member.settlementOnly ? " (repayment only)" : ""}${member.member_code ? ` (${member.member_code})` : ""}`,
          }))}
        />
        <CurrencyInput label="Principal repayment" value={form.principalAmount} onChange={set("principalAmount")} error={errors.principalAmount} />
        <CurrencyInput label="Interest repayment" value={form.interestAmount} onChange={set("interestAmount")} error={errors.interestAmount || errors.amount} />
      </div>
      <Textarea label="Notes" value={form.notes} onChange={set("notes")} rows={3} />
    </div>
  );
}

export function LoanScreensPage({
  pendingCycleId,
  loansApi = api,
  initialRequests = undefined,
  initialContext = undefined,
  initialLedger = null,
}) {
  const [requests, setRequests] = useState(initialRequests || []);
  const [context, setContext] = useState(initialContext || { cycle: null, cycleMonth: null, members: [] });
  const [selected, setSelected] = useState(null);
  const [ledger, setLedger] = useState(initialLedger);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [activeTab, setActiveTab] = useState(initialLedger ? "ledger" : "queue");
  const [review, setReview] = useState(null);
  const [modal, setModal] = useState("");
  const [requestForm, setRequestForm] = useState({ ...REQUEST_FORM });
  const [repaymentForm, setRepaymentForm] = useState({ ...REPAYMENT_FORM });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialRequests === undefined);
  useNotificationReady(!loading && !error && Boolean(context.cycle));
  const [busy, setBusy] = useState("");

  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [totals, setTotals] = useState(null);
  const [pendingOnly, setPendingOnly] = useState(Boolean(pendingCycleId));
  async function loadRequests(nextPage = page, filtered = pendingOnly) {
    if (!Number.isInteger(nextPage)) nextPage = page;
    setLoading(true);
    setError("");
    try {
      const scope = filtered ? "&pendingCycleId=" + encodeURIComponent(pendingCycleId) : "";
      const response = await loansApi(`/loans/requests?page=${nextPage}&limit=50${scope}`);
      setPendingOnly(filtered);
      if (filtered && nextPage > 1 && !response.data?.length) {
        return await loadRequests(1, filtered);
      }
      setPage(nextPage);
      setPageCount(response.pagination?.totalPages || 1);
      setTotals(response.totals);
      setRequests(response.data || []);
      setSelected(current => current && (response.data || []).find(item => item.id === current.id) || null);
    } catch (err) {
      setError(financialMessages[financialError(err, "calculation")]);
    } finally {
      setLoading(false);
    }
  }

  async function loadContext() {
    try {
      const response = await loansApi("/savings/posting-context");
      setContext(response.data || { cycle: null, cycleMonth: null, members: [] });
    } catch {
      setContext({ cycle: null, cycleMonth: null, members: [] });
    }
  }

  useEffect(() => {
    if (initialRequests === undefined) loadRequests();
    if (initialContext === undefined) loadContext();
  }, []);

  function chooseRequest(request) {
    setSelected(request);
    setApprovedAmount(String(request.approved_amount || request.requested_amount || ""));
    setRejectionReason("");
    setErrors({});
    setMessage("");
    setError("");
  }

  const repaymentMembers = [...(context.members || []), ...(context.settlementMembers || [])];

  function openNewRequest() {
    const firstMember = context.members?.[0];
    setRequestForm({ ...REQUEST_FORM, cycleMemberId: firstMember?.cycle_member_id || "" });
    setErrors({});
    setModal("request");
  }

  function openRepayment() {
    const memberId = selected?.cycle_member_id || repaymentMembers[0]?.cycle_member_id || "";
    setRepaymentForm({ ...REPAYMENT_FORM, cycleMemberId: memberId });
    setErrors({});
    setModal("repayment");
  }

  async function submitNewRequest(event) {
    event.preventDefault();
    setBusy("request");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await createLoanRequest({ form: requestForm, context, loansApi });
      setModal("");
      setMessage("Loan request created.");
      await loadRequests();
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  async function submitRepayment(event) {
    event.preventDefault();
    const validation = validateRepaymentForm(repaymentForm, context);
    if (Object.keys(validation).length) return setErrors(validation);
    const member = repaymentMembers.find(item => item.cycle_member_id === repaymentForm.cycleMemberId);
    setReview({
      action:"Loan repayment", subject:memberName(member), period:context.cycle.name + " · Month " + context.cycleMonth.month_number,
      amounts:[{label:"Principal", value:repaymentForm.principalAmount || 0}, {label:"Interest", value:repaymentForm.interestAmount || 0}],
      consequence:"This posts the repayment to the member’s loan ledger.", confirm:postRepayment
    });
  }

  async function postRepayment() {
    setBusy("repayment");
    setErrors({});
    setMessage("");
    setError("");
    try {
      const response = await postLoanRepayment({ form: repaymentForm, context, loansApi });
      setModal("");
      setMessage({ title: "Loan repayment posted.", member: memberName(repaymentMembers.find(row => row.cycle_member_id === repaymentForm.cycleMemberId)), record: response?.data, month: context?.cycleMonth?.month_number, operator: response?.data?.recorded_by_name, date: response?.data?.created_at });
      await loadRequests();
      if (repaymentForm.cycleMemberId) await loadMemberLedger(repaymentForm.cycleMemberId);
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setErrors({ repayment: err.code === "REPAYMENT_EXCESS" ? err.message : financialMessages[financialError(err)] });
    } finally {
      setBusy("");
    }
  }

  async function approveRequest() {
    if (!selected) return;
    setBusy("approve");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await approveLoanRequest({ requestId: selected.id, approvedAmount, loansApi });
      setMessage("Loan request approved.");
      await loadRequests();
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  async function rejectRequest() {
    if (!selected) return;
    setBusy("reject");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await rejectLoanRequest({ requestId: selected.id, reason: rejectionReason, loansApi });
      setMessage("Loan request rejected.");
      await loadRequests();
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  async function disburseRequest() {
    if (!selected) return;
    setReview({
      action:"Loan disbursement", subject:memberName(selected),
      period:selected.month_number ? "Month " + selected.month_number : undefined,
      amounts:[{label:"Approved amount", value:selected.approved_amount}],
      consequence:"This adds the approved amount to the member’s debt after any required second approval.",
      confirm:postDisbursement
    });
  }

  async function postDisbursement() {
    setBusy("disburse");
    setMessage("");
    setError("");
    try {
      const response = await disburseLoanRequest({ request: selected, loansApi });
      setMessage({ title: "Loan disbursed and posted to ledger.", member: memberName(selected), record: response?.data, month: selected.month_number ?? (selected.cycle_month_id === context?.cycleMonth?.id ? context?.cycleMonth?.month_number : undefined), operator: response?.data?.recorded_by_name, date: response?.data?.created_at });
      await loadRequests();
      await loadMemberLedger(selected.cycle_member_id);
    } catch (err) {
      if (err.reviewId) { setMessage({ reviewId: err.reviewId }); setSelected(null); }
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  async function loadMemberLedger(cycleMemberId) {
    setBusy(`ledger-${cycleMemberId}`);
    setError("");
    try {
      const response = await loansApi(`/loans/member/${cycleMemberId}?monthly=1`);
      const owner = [...repaymentMembers, ...requests].find(item => item.cycle_member_id === cycleMemberId);
      setLedger({ ...response, owner });
      setSelected(null);
      setActiveTab("ledger");
    } catch (err) {
      setError(financialMessages[financialError(err, "calculation")]);
    } finally {
      setBusy("");
    }
  }

  const metrics = useMemo(() => {
    const pending = totals ? Number(totals.pending) : requests.filter((request) => request.status === "PENDING").length;
    const approved = totals ? Number(totals.approved) : requests.filter((request) => request.status === "APPROVED").length;
    const disbursed = totals ? Number(totals.disbursed) : requests.filter((request) => request.is_disbursed).length;
    const requestedTotal = totals ? totals.requested
      : requests.length && requests.every(request => hasAmount(request.requested_amount))
        ? requests.reduce((sum, request) => sum + Number(request.requested_amount), 0) : null;
    return [
      { title: "Pending", value: pending, note: "Needs review", tone: "amber", icon: ClipboardList },
      { title: "Approved", value: approved, note: "Ready for payout", tone: "blue", icon: CheckCircle2 },
      { title: "Disbursed", value: disbursed, note: "Posted to ledger", icon: Banknote },
      { title: "Requested Total", value: money(requestedTotal), note: totals ? "All matching requests" : "This page", tone: "teal", icon: BadgeDollarSign },
    ];
  }, [requests,totals]);

  return (
    <Page
      title="Loans"
      className="loans-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadRequests()} loading={loading}>Refresh</Button>
          <AdminButton type="button" variant="secondary" icon={Banknote} onClick={openNewRequest}>Create Loan Request</AdminButton>
          <AdminButton type="button" variant="secondary" icon={Send} onClick={openRepayment}>Record Repayment</AdminButton>
        </>
      )}
    >
      <PeriodSummary cycle={context?.cycle} month={context?.cycleMonth} scope="No active month" />
      <LoanHero context={context} metrics={metrics} />

      <TransactionFeedback message={message} onDone={() => setMessage("")} />
      {error ? <Alert tone="danger" title="Loan action failed">{error}</Alert> : null}
      {errors.context ? <Alert tone="danger" title="Loan context unavailable">{errors.context}</Alert> : null}

      <div className="admin-mobile-action-row loan-mobile-actions mobile-only flex gap-2" aria-label="Loan quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadRequests()} loading={loading}>Refresh</Button>
        <AdminButton type="button" variant="secondary" icon={Banknote} onClick={openNewRequest}>Create</AdminButton>
        <AdminButton type="button" variant="secondary" icon={Send} onClick={openRepayment}>Repayment</AdminButton>
      </div>

      <div className="metrics loan-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => <Card key={metric.title} {...metric} />)}
      </div>

      {review && <FinancialReview {...review} onCancel={() => setReview(null)}
        onConfirm={async () => { try { await review.confirm(); } finally { setReview(null); } }} />}
      {!review && <Modal
        open={Boolean(selected)}
        title="Loan Request Details"
        size="lg"
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="loan-detail-modal pr-0.5">
            <section className="loan-detail-panel mb-0 rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="loan-detail-hero mb-3.5 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
                <div className="loan-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(selected)}</div>
                <div>
                  <span className="text-xs font-black uppercase text-emerald">Loan Request Detail</span>
                  <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{memberName(selected)}</h2>
                  <p className="m-0 text-sm font-extrabold text-charcoal/75">{selected.member_code || "No member code"} · {String(selected.origin_type || "-").replaceAll("_", " ")}</p>
                </div>
                <Badge text={selected.is_disbursed ? "DISBURSED" : selected.status} tone={statusTone(selected.status, selected.is_disbursed)} />
              </div>
              <div className="loan-detail-strip mb-3.5 grid gap-2.5 md:grid-cols-3">
                <DetailValue label="Requested" value={money(selected.requested_amount)} />
                <DetailValue label="Approved" value={money(selected.approved_amount)} />
                <DetailValue label="Borrowed" value={money(selected.cumulative_borrowed)} />
              </div>
              <div className="detail-grid loan-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <DetailValue label="Type" value={String(selected.origin_type || "-").replaceAll("_", " ")} />
                <DetailValue label="Requested" value={money(selected.requested_amount)} />
                <DetailValue label="Approved" value={money(selected.approved_amount)} />
                <DetailValue label="Cumulative Borrowed" value={money(selected.cumulative_borrowed)} />
                <DetailValue label="Requested Date" value={dateOnly(selected.requested_at)} />
                <DetailValue label="Member Code" value={selected.member_code || "-"} />
              </div>
              <div className="form-grid two grid gap-3 md:grid-cols-2">
                <CurrencyInput label="Approved amount" value={approvedAmount} onChange={setApprovedAmount} error={errors.approvedAmount} />
                <Field label="Rejection reason" value={rejectionReason} onChange={setRejectionReason} error={errors.rejectionReason} placeholder="Required when rejecting" />
              </div>
              <div className="button-row flex flex-wrap items-center gap-2.5">
                <AdminButton type="button" icon={CheckCircle2} onClick={approveRequest} disabled={selected.status === "REJECTED" || selected.is_disbursed} loading={busy === "approve"}>Approve</AdminButton>
                <AdminButton type="button" variant="danger" icon={XCircle} onClick={rejectRequest} disabled={selected.status !== "PENDING" || selected.is_disbursed} loading={busy === "reject"}>Reject</AdminButton>
                <AdminButton type="button" icon={Banknote} onClick={disburseRequest} disabled={selected.status !== "APPROVED" || selected.is_disbursed} loading={busy === "disburse"}>Disburse Loan</AdminButton>
                <Button type="button" variant="secondary" onClick={() => loadMemberLedger(selected.cycle_member_id)} loading={busy === `ledger-${selected.cycle_member_id}`}>View Member Ledger</Button>
                <Button type="button" variant="secondary" onClick={() => setSelected(null)}>Close Detail</Button>
              </div>
            </section>
          </div>
        ) : null}
      </Modal>}

      <Tabs
        active={activeTab}
        onChange={setActiveTab}
        label="Loan tabs"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "queue", label: "Requests" },
          { id: "active", label: "Active loans" },
          { id: "repayments", label: "Repayments" },
          { id: "ledger", label: "History · Member Ledger" },
        ]}
      />

      {activeTab === "overview" && <section className="panel">
        <h2 className="font-bold">Loan activity · {context.cycle?.name || "No active cycle"}</h2>
        <p>Requests show applications and decisions. Only disbursements enter the ledger. Active loans group outstanding debt by member, including top-ups and converted penalties. A settled account remains in history.</p>
        <Select label="Member history" placeholder="Choose a member" value="" onChange={id => id && loadMemberLedger(id)}
          options={repaymentMembers.map(item => ({value:item.cycle_member_id, label:memberName(item)}))} />
      </section>}
      {["active","repayments"].includes(activeTab) && (context?.cycle?.id ?
        <LoanActivity key={activeTab} api={loansApi} cycleId={context.cycle.id} view={activeTab} onLedger={loadMemberLedger} />
        : <p>No active cycle available.</p>)}
      {activeTab === "queue" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <div className="panel-head mb-3 flex items-center justify-between gap-3">
            <h2 className="m-0 text-lg font-extrabold text-charcoal">{pendingOnly ? "Pending loan requests" : "Loan Approval Queue · All cycles"}</h2>
            {pendingCycleId && <Button type="button" variant="secondary" disabled={loading || Boolean(busy)}
              onClick={() => loadRequests(1, !pendingOnly)}>
              {pendingOnly ? "Show all requests" : "Pending for dashboard cycle"}
            </Button>}
          </div>
          {pageCount > 1 && <Pagination page={page} totalPages={pageCount} disabled={loading} onPageChange={loadRequests} />}
          {loading ? <Skeleton lines={7} /> : requests.length ? (
            <>
              <LoanRequestCards requests={requests} selected={selected} busy={busy} onChoose={chooseRequest} onLedger={loadMemberLedger} />
              <div className="loan-desktop-table">
                <DataTable
                  columns={["Member", "Type", "Requested", "Approved", "Borrowed", "Status", "Action"]}
                  rows={requests.map((request) => [
                    memberName(request),
                    String(request.origin_type || "-").replaceAll("_", " "),
                    money(request.requested_amount),
                    money(request.approved_amount),
                    money(request.cumulative_borrowed),
                    <Badge text={request.is_disbursed ? "DISBURSED" : request.status} tone={statusTone(request.status, request.is_disbursed)} />,
                    <Button type="button" variant={selected?.id === request.id ? "primary" : "secondary"} size="sm" onClick={() => chooseRequest(request)}>Review</Button>,
                  ])}
                />
              </div>
            </>
          ) : (
            pendingOnly ? <EmptyState title="No pending requests" message="All requests for this cycle have been reviewed or none have been submitted." /> :
            <EmptyState title="No loan requests" message="Create requests from declarations or from this screen, then approve and disburse approved requests when funds are available." />
          )}
        </section>
      ) : null}

      {activeTab === "ledger" ? (
        ledger ? <LoanLedger ledger={ledger} /> : (
          <EmptyState title="Select member ledger" message="Open a request and view the member ledger, or record a repayment for a selected member." />
        )
      ) : null}

      <Modal
        open={modal === "request"}
        title="New Loan Request"
        size="lg"
        onClose={() => setModal("")}
        footer={(
          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={() => setModal("")}>Cancel</Button>
            <Button type="button" onClick={submitNewRequest} loading={busy === "request"}>Save Request</Button>
          </div>
        )}
      >
        <form onSubmit={submitNewRequest}>
          <RequestForm form={requestForm} setForm={setRequestForm} context={context} errors={errors} />
        </form>
      </Modal>

      <Modal
        open={modal === "repayment" && !review}
        title="Record Loan Repayment"
        size="lg"
        onClose={() => setModal("")}
        footer={(
          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={() => setModal("")}>Cancel</Button>
            <Button type="button" onClick={submitRepayment} loading={busy === "repayment"}>Record Repayment</Button>
          </div>
        )}
      >
        <form onSubmit={submitRepayment}>
          {errors.repayment && <p role="alert" className="font-semibold text-red-800">{errors.repayment}</p>}
          <RepaymentForm form={repaymentForm} setForm={update => { setErrors({}); setRepaymentForm(update); }} context={{...context,members:repaymentMembers}} errors={errors} />
        </form>
      </Modal>
    </Page>
  );
}

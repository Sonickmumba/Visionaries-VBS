import { useNotificationReady } from "../../contexts/NotificationDestination.jsx";
import { AdminButton } from "../../contexts/WorkspaceRole.jsx";
import { money } from "../../utils/money.js";
import { PeriodFields, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Eye,
  PiggyBank,
  Plus,
  Receipt,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CurrencyInput,
  Pagination,
  DataTable,
  EmptyState,
  Field,
  Modal,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/declarations.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";
const dateTime = (value) => value ? String(value).slice(0, 19).replace("T", " ") : "-";
const proofTypeLabels = {
  SAVINGS_PAYMENT_PROOF: "Savings proof",
  PRINCIPAL_REPAYMENT_PROOF: "Principal repayment proof",
  LOAN_INTEREST_PAYMENT_PROOF: "Loan interest proof",
  COMMON_INTEREST_PAYMENT_PROOF: "Common-interest proof",
};

const EMPTY_FORM = {
  cycleMemberId: "",
  savingsAmount: "",
  loanRequestAmount: "",
  loanTopUpAmount: "",
  principalRepaymentAmount: "",
  loanInterestRepaymentAmount: "",
  commonInterestPaymentAmount: "",
  otherObligationAmount: "",
  notes: "",
};

function cx(...classes) {
  return classes.filter(Boolean).join(" ");
}

function memberName(item) {
  return `${item?.first_name || ""} ${item?.last_name || ""}`.trim() || "Member";
}

function initials(item) {
  return memberName(item)
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "M";
}

function statusTone(status) {
  if (status === "APPROVED") return "green";
  if (status === "SUBMITTED" || status === "LATE" || status === "DRAFT") return "amber";
  if (status === "MISSED" || status === "CANCELLED") return "red";
  return "gray";
}

function numberError(value, label) {
  if (String(value ?? "").trim() === "") return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return `${label} must be a valid number.`;
  if (number < 0) return `${label} cannot be negative.`;
  return "";
}

export function validateDeclarationForm(form, { creating = true } = {}) {
  const errors = {};
  if (creating && !form.cycleMemberId) errors.cycleMemberId = "Choose a member.";
  [
    ["savingsAmount", "Savings amount"],
    ["loanRequestAmount", "Loan request"],
    ["loanTopUpAmount", "Loan top-up"],
    ["principalRepaymentAmount", "Principal repayment"],
    ["loanInterestRepaymentAmount", "Interest repayment"],
    ["commonInterestPaymentAmount", "Common interest"],
    ["otherObligationAmount", "Other obligation"],
  ].forEach(([key, label]) => {
    const error = numberError(form[key], label);
    if (error) errors[key] = error;
  });
  return errors;
}

export function declarationPayload({ form, cycleId, cycleMonthId }) {
  return {
    cycleId,
    cycleMonthId,
    cycleMemberId: form.cycleMemberId,
    savingsAmount: Number(form.savingsAmount || 0),
    loanRequestAmount: Number(form.loanRequestAmount || 0),
    loanTopUpAmount: Number(form.loanTopUpAmount || 0),
    principalRepaymentAmount: Number(form.principalRepaymentAmount || 0),
    loanInterestRepaymentAmount: Number(form.loanInterestRepaymentAmount || 0),
    commonInterestPaymentAmount: Number(form.commonInterestPaymentAmount || 0),
    otherObligationAmount: Number(form.otherObligationAmount || 0),
    notes: form.notes || null,
  };
}

export async function saveDeclarationForm({ form, cycleId, cycleMonthId, detail = null, declarationApi = api }) {
  const creating = !detail;
  const errors = validateDeclarationForm(form, { creating });
  if (!cycleId) errors.cycleId = "Choose a cycle.";
  if (!cycleMonthId) errors.cycleMonthId = "Choose a month.";
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  const payload = declarationPayload({ form, cycleId, cycleMonthId });
  if (detail) return declarationApi(`/declarations/${detail.id}`, { method: "PATCH", body: payload });
  return declarationApi("/declarations", { method: "POST", body: payload });
}

export async function approveDeclarationInputs({ declarationId, reason = "Reviewed and approved declaration inputs", declarationApi = api }) {
  return declarationApi(`/declarations/${declarationId}/approve-inputs`, { method: "POST", body: { reason } });
}

export async function createDeclarationLoanRequest({ declarationId, declarationApi = api }) {
  return declarationApi(`/declarations/${declarationId}/create-loan-request`, { method: "POST" });
}

export async function cancelDeclarationById({ declarationId, reason, declarationApi = api }) {
  return declarationApi(`/declarations/${declarationId}/cancel`, { method: "POST", body: { reason } });
}

export async function markMissedDeclaration({ member, cycleMonthId, declarationApi = api }) {
  return declarationApi("/declarations/missed", {
    method: "POST",
    body: {
      cycleId: member.cycle_id,
      cycleMonthId,
      cycleMemberId: member.cycle_member_id,
      penaltyTypeId: member.failure_penalty_type_id,
      amount: Number(member.failure_penalty_amount || 0),
      notes: "Marked missed and assessed from declaration queue",
    },
  });
}

function DeclarationForm({ form, setForm, errors, members, editing }) {
  const settlementOnly = members?.find(m => m.id === form.cycleMemberId)?.settlementOnly;
  function selectMember(id) {
    if (id === form.cycleMemberId) return;
    if (Object.keys(EMPTY_FORM).some(k => k !== "cycleMemberId" && form[k] && form[k] !== EMPTY_FORM[k])
        && !window.confirm("Discard entered amounts and notes before switching members?")) return;
    setForm({...EMPTY_FORM,cycleMemberId:id});
  }
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <div className="declaration-form grid gap-3.5">
      <div className="form-grid three grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Select
          label="Member"
          value={form.cycleMemberId}
          onChange={selectMember}
          placeholder="Select member"
          disabled={editing}
          error={errors.cycleMemberId}
          required
          options={(members || []).map((member) => ({ value: member.id, label: `${memberName(member)}${member.settlementOnly ? " (repayment only)" : ""}${member.member_code ? ` (${member.member_code})` : ""}` }))}
        />
        <CurrencyInput label="Savings amount" disabled={settlementOnly} value={form.savingsAmount} onChange={set("savingsAmount")} error={errors.savingsAmount} />
        <CurrencyInput label="Loan request" disabled={settlementOnly} value={form.loanRequestAmount} onChange={set("loanRequestAmount")} error={errors.loanRequestAmount} />
        <CurrencyInput label="Loan top-up" disabled={settlementOnly} value={form.loanTopUpAmount} onChange={set("loanTopUpAmount")} error={errors.loanTopUpAmount} />
        <CurrencyInput label="Principal repayment" value={form.principalRepaymentAmount} onChange={set("principalRepaymentAmount")} error={errors.principalRepaymentAmount} />
        <CurrencyInput label="Interest repayment" value={form.loanInterestRepaymentAmount} onChange={set("loanInterestRepaymentAmount")} error={errors.loanInterestRepaymentAmount} />
        <CurrencyInput label="Common interest" value={form.commonInterestPaymentAmount} onChange={set("commonInterestPaymentAmount")} error={errors.commonInterestPaymentAmount} />
        <CurrencyInput label="Other obligation" value={form.otherObligationAmount} onChange={set("otherObligationAmount")} error={errors.otherObligationAmount} />
      </div>
      <Textarea label="Notes" value={form.notes} onChange={set("notes")} rows={3} placeholder="Optional review note" />
    </div>
  );
}

function DetailValue({ label, value }) {
  return <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-[11px] font-black uppercase text-charcoal/70">{label}</strong><span className="break-words text-sm font-extrabold text-charcoal">{value}</span></div>;
}

export function comparePayment(expected, actual) {
  if (actual == null || String(actual).trim() === "" || !Number.isFinite(Number(actual)) || Number(actual) < 0) return "Unknown";
  const difference = Math.round(Number(actual) * 100) - Math.round(expected * 100);
  return difference === 0 ? "Matches" : (difference < 0 ? "Short by " : "Excess of ") + money(Math.abs(difference) / 100);
}

function DeclarationDetail({ detail, onEdit, onApprove, onLoanRequest, onCancel, onClose, onViewAttachment, loading }) {
  const [actual, setActual] = useState("");
  const [unreadable, setUnreadable] = useState(false);
  const detailIsClosed = detail.cycle_month_status === "LOCKED" || ["CANCELLED", "MISSED"].includes(detail.status);
  const hasLoanIntent = Number(detail.loan_request_amount || 0) > 0 || Number(detail.loan_top_up_amount || 0) > 0;
  const paymentTotal = Number(detail.principal_repayment_amount || 0)
    + Number(detail.loan_interest_repayment_amount || 0)
    + Number(detail.common_interest_payment_amount || 0);
  const expected = paymentTotal + Number(detail.savings_amount || 0) + Number(detail.other_obligation_amount || 0);
  return (
    <section className="declaration-detail grid gap-3.5">
      <div className="declaration-detail-hero grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <div className="declaration-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(detail)}</div>
        <div>
          <span className="text-xs font-black uppercase text-emerald">Declaration Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{memberName(detail)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">{detail.cycle_name || "-"} · {detail.month_number ? `Month ${detail.month_number}` : "-"}</p>
        </div>
        <Badge text={detail.status} tone={statusTone(detail.status)} />
      </div>
      <div className="reconciliation">
        <section>
          <h3>Declared amounts</h3>
          <p>{detail.member_code} · {dateTime(detail.submitted_at)}</p>
          <dl className="financial-breakdown">
            {[
              ["Previous loan balance", detail.previous_loan],
              ["Savings deposit", detail.savings_amount],
              ["Loan interest", detail.loan_interest_repayment_amount],
              ["Loan principal", detail.principal_repayment_amount],
              ["Common interest", detail.common_interest_payment_amount],
              ["Other obligation", detail.other_obligation_amount],
              ["Expected payment", expected],
              ["New loan request", detail.loan_request_amount],
              ["Top-up", detail.loan_top_up_amount],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
          </dl>
          <p>Borrowing is separate. Penalties are not itemised in this declaration.</p>
          {detail.notes && <p>Notes · {detail.notes}</p>}
          <p>{detail.is_within_window ? "Within window" : "Outside window"} · {detail.has_loan_request ? "Loan request created" : "No linked loan request"}</p>
        </section>
        <section aria-label="Payment proofs">
          <h3>Payment proofs</h3>
          {detail.proofError ? <p role="alert">Proof list unavailable. Reopen the declaration to retry.</p> :
            !detail.attachments?.length ? <p>No payment proof uploaded.</p> :
            detail.attachments.map(file => <article key={file.id}>
              <strong>{proofTypeLabels[file.attachment_type] || file.attachment_type}</strong>
              <small>{file.original_filename} · {file.status} · {dateTime(file.uploaded_at)}</small>
              <Button type="button" variant="secondary" icon={Eye} onClick={() => onViewAttachment(file)}>View proof</Button>
            </article>)}
          <label><input type="checkbox" checked={unreadable} onChange={e => { setUnreadable(e.target.checked); setActual(""); }} /> Proof unreadable</label>
          <CurrencyInput label="Actual payment" value={actual} onChange={setActual} disabled={unreadable} />
          <strong role="status">Comparison · {comparePayment(expected, actual)}</strong>
          <p>Enter a verified amount for comparison only. This value is not saved.</p>
        </section>
      </div>
      <div className="button-row declaration-detail-actions mt-4 flex flex-wrap items-center gap-2.5">
        <AdminButton type="button" variant="secondary" icon={Edit3} onClick={onEdit} disabled={detailIsClosed}>Edit Declaration</AdminButton>
        <AdminButton type="button" icon={Banknote} onClick={onLoanRequest} disabled={detailIsClosed || detail.has_loan_request || !hasLoanIntent} loading={loading === "loan"}>
          {detail.has_loan_request ? "Loan Request Exists" : "Create Loan Request"}
        </AdminButton>
        <AdminButton type="button" icon={CheckCircle2} onClick={onApprove} disabled={detail.status === "APPROVED" || detailIsClosed} loading={loading === "approve"}>
          {detail.status === "APPROVED" ? "Inputs Approved" : "Approve Inputs"}
        </AdminButton>
        <AdminButton type="button" variant="danger" icon={XCircle} onClick={onCancel} disabled={detailIsClosed}>Cancel Declaration</AdminButton>
        <Button type="button" variant="secondary" onClick={onClose}>Close Detail</Button>
      </div>
    </section>
  );
}

function DeclarationHero({ queue, totals }) {
  return (
    <section className="declaration-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Declaration queue overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">Declaration Queue</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{queue.cycleMonth ? `${queue.cycleMonth.cycle_name} · Month ${queue.cycleMonth.month_number}` : "Select a declaration month"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">{queue.cycleMonth ? String(queue.cycleMonth.status || "OPEN").replaceAll("_", " ") : "Choose an active cycle month to review member submissions."}</p>
      </div>
      <div className="declaration-hero-stats grid min-w-[118px] grid-cols-[auto_1fr] items-baseline gap-x-2 gap-y-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <strong className="text-[22px] font-extrabold text-cream">{totals.submitted}</strong>
        <span className="text-xs font-black uppercase text-cream">Submitted</span>
        <strong className="text-[22px] font-extrabold text-cream">{totals.missed}</strong>
        <span className="text-xs font-black uppercase text-cream">Missing</span>
      </div>
    </section>
  );
}

function SubmittedDeclarationCards({ declarations, selectedId, busy, onOpen }) {
  return (
    <div className="declaration-mobile-cards grid gap-3" aria-label="Submitted declaration cards">
      {!declarations.length ? <EmptyState title="No submitted declarations" message="No submitted declarations for this month." /> : null}
      {declarations.map((item) => (
        <article className={cx("declaration-queue-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft", selectedId === item.id && "selected border-emerald shadow-lift")} key={item.id}>
          <div className="declaration-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="declaration-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(item)}</div>
            <div>
              <strong>{memberName(item)}</strong>
              <span>{item.member_code || "Member"} · {dateOnly(item.submitted_at)}</span>
            </div>
            <Badge text={item.status} tone={statusTone(item.status)} />
          </div>
          <div className="declaration-card-values grid gap-2.5 md:grid-cols-3">
            <DetailValue label="Savings" value={money(item.savings_amount)} />
            <DetailValue label="Loan" value={money(Number(item.loan_request_amount || 0) + Number(item.loan_top_up_amount || 0))} />
            <DetailValue label="Repayments" value={money(Number(item.principal_repayment_amount || 0) + Number(item.loan_interest_repayment_amount || 0))} />
          </div>
          <div className="declaration-card-foot flex items-center justify-between gap-2.5">
            <span className="text-xs font-extrabold text-charcoal/75">{item.has_loan_request ? "Loan request created" : item.has_loan_intent ? "Loan request needed" : "No loan intent"}</span>
            <Button type="button" variant={selectedId === item.id ? "primary" : "secondary"} size="sm" onClick={() => onOpen(item.id)} loading={busy === `detail-${item.id}`}>View Details</Button>
          </div>
        </article>
      ))}
    </div>
  );
}

function missedChargeLabel(item) {
  if (item.failure_penalty_status) return item.failure_penalty_status.replaceAll("_", " ");
  if (item.has_failure_penalty) return "PENALTY ASSESSED";
  return item.failure_penalty_type_id ? "MISSING" : "NO ACTIVE CHARGE";
}

function MissedDeclarationCards({ members, busy, onAssess, locked }) {
  return (
    <div className="declaration-mobile-cards grid gap-3" aria-label="Missing declaration cards">
      {!members.length ? <EmptyState title="No missing declarations" message="No missing declarations for this month." /> : null}
      {members.map((item) => (
        <article className="declaration-queue-card missed grid gap-3 rounded-mobile border border-l-4 border-mist border-l-alert bg-cream p-3 shadow-soft" key={item.cycle_member_id}>
          <div className="declaration-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="declaration-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(item)}</div>
            <div>
              <strong>{memberName(item)}</strong>
              <span>{item.member_code || "Member code unavailable"}</span>
            </div>
            <Badge text={missedChargeLabel(item)} tone={item.has_failure_penalty ? "green" : "red"} />
          </div>
          <div className="declaration-card-values grid gap-2.5 md:grid-cols-2">
            <DetailValue label="Penalty" value={money(item.failure_penalty_amount)} />
            <DetailValue label="Status" value={missedChargeLabel(item)} />
          </div>
          <div className="declaration-card-foot flex items-center justify-between gap-2.5">
            <span className="text-xs font-extrabold text-charcoal/75">Failure-to-declare review</span>
            <AdminButton
              type="button"
              variant={item.has_failure_penalty ? "secondary" : "danger"}
              size="sm"
              disabled={locked || item.has_failure_penalty || !item.failure_penalty_type_id}
              onClick={() => onAssess(item)}
              loading={busy === `missed-${item.cycle_member_id}`}
            >
              {item.has_failure_penalty ? "Already reviewed" : "Assess Penalty"}
            </AdminButton>
          </div>
        </article>
      ))}
    </div>
  );
}

export function DeclarationScreensPage({
  declarationApi = api,
  initialCycles = undefined,
  initialCycleDetail = null,
  initialQueue = null,
  initialTab,
}) {
  const workspace = usePeriod(initialCycles, initialCycleDetail, initialQueue);
  const { cycleDetail, cycleId, cycleMonthId } = workspace;
  const selectedNumber = cycleDetail?.months?.find(m => m.id === cycleMonthId)?.month_number;
  function participating(member) {
    if (member.exit_pending_from && selectedNumber >= member.exit_pending_from) return false;
    const next = member.participation_history?.find(e => e.from_month > selectedNumber);
    return (next?.previous_status ?? member.status) === "ACTIVE";
  }
  const [queue, setQueue] = useState(initialQueue || { cycleMonth: null, declarations: [], missed: [] });
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState(null);
  const locked = queue.cycleMonth?.status === "LOCKED";
  const [activeTab, setActiveTab] = useState(["review", "missed"].includes(initialTab) ? initialTab : "submitted");
  const reviewRows = useMemo(() => (queue.declarations || []).filter(
    row => row.status === "SUBMITTED" || row.status === "LATE"
  ), [queue.declarations]);
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    if (activeTab === "missed") return queue.missed || [];
    if (activeTab === "review") return reviewRows;
    if (activeTab === "submitted") return queue.declarations || [];
    return (queue.declarations || []).filter(row => row.status === activeTab);
  }, [activeTab, queue, reviewRows]);
  const visibleRows = filtered.slice((page - 1) * 25, page * 25);
  const queueRequest = useRef(0);
  const detailRequest = useRef(0);
  const [formMode, setFormMode] = useState("");
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [formErrors, setFormErrors] = useState({});
  const [cancelReason, setCancelReason] = useState("Cancelled after admin review");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [loading, setLoading] = useState(initialQueue === null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useNotificationReady(!loading && !error && Boolean(queue.cycleMonth));

  async function loadQueue(monthId = cycleMonthId) {
    const request = ++queueRequest.current;
    if (!monthId) return;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("cycleMonthId", monthId);
      if (cycleId) params.set("cycleId", cycleId);
      const response = await declarationApi(`/declarations/queue?${params.toString()}`);
      if (request !== queueRequest.current) return;
      setPage(1);
      setQueue(response.data || { cycleMonth: null, declarations: [], missed: [] });
      setDetail((current) => {
        if (!current) return current;
        const row = response.data?.declarations?.find(item => item.id === current.id);
        return row ? { ...current, ...row } : null;
      });
    } catch (err) {
      if (request === queueRequest.current) setError(err.message || "Declaration queue could not load.");
    } finally {
      if (request === queueRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (initialQueue !== null) return;
    detailRequest.current++;
    queueRequest.current++;
    setSelectedId("");
    setDetail(null);
    setBusy("");
    setQueue({ cycleMonth: null, declarations: [], missed: [] });
    if (cycleMonthId) loadQueue(cycleMonthId);
    else setLoading(false);
  }, [cycleMonthId]);

  function startNewDeclaration() {
    const firstMember = cycleDetail.members?.find(participating) || cycleDetail.members?.[0];
    setForm({ ...EMPTY_FORM, cycleMemberId: firstMember?.id || "" });
    setFormErrors({});
    setFormMode("new");
    setMessage("");
    setError("");
  }

  function startEditDeclaration() {
    if (!detail) return;
    setForm({
      cycleMemberId: detail.cycle_member_id,
      savingsAmount: String(detail.savings_amount || ""),
      loanRequestAmount: String(detail.loan_request_amount || ""),
      loanTopUpAmount: String(detail.loan_top_up_amount || ""),
      principalRepaymentAmount: String(detail.principal_repayment_amount || ""),
      loanInterestRepaymentAmount: String(detail.loan_interest_repayment_amount || ""),
      commonInterestPaymentAmount: String(detail.common_interest_payment_amount || ""),
      otherObligationAmount: String(detail.other_obligation_amount || ""),
      notes: detail.notes || "",
    });
    setFormErrors({});
    setFormMode("edit");
  }

  async function submitDeclaration(event) {
    event.preventDefault();
    setBusy("save");
    setMessage("");
    setError("");
    try {
      const response = await saveDeclarationForm({
        form,
        cycleId,
        cycleMonthId,
        detail: formMode === "edit" ? detail : null,
        declarationApi,
      });
      const saved = response.data || response;
      setFormMode("");
      await loadQueue();
      if (saved?.id) await openDeclaration(saved.id);
      setMessage(formMode === "edit" ? "Declaration updated. Review and approve inputs again if needed." : "Declaration submitted.");
    } catch (err) {
      if (err.validationErrors) setFormErrors(err.validationErrors);
      else setError(err.message || "Declaration could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function openDeclaration(id) {
    const request = ++detailRequest.current;
    setSelectedId(id);
    setMessage("");
    setError("");
    setBusy(`detail-${id}`);
    try {
      const [response, attachmentsResponse] = await Promise.all([
        declarationApi(`/declarations/${id}`),
        declarationApi(`/declarations/${id}/attachments`).catch(() => null),
      ]);
      if (request === detailRequest.current) setDetail({ ...response.data, proofError: !attachmentsResponse, attachments: attachmentsResponse?.data || [] });
    } catch (err) {
      if (request === detailRequest.current) setError(err.message || "Declaration detail could not load.");
    } finally {
      if (request === detailRequest.current) setBusy("");
    }
  }

  async function viewAttachment(attachment) {
    setBusy(`attachment-${attachment.id}`);
    setError("");
    try {
      const response = await declarationApi(`/declarations/attachments/${attachment.id}/download-url`);
      window.open(response.data.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err.message || "Payment proof could not be opened.");
    } finally {
      setBusy("");
    }
  }

  async function approveInputs() {
    if (!detail) return;
    setBusy("approve");
    setMessage("");
    setError("");
    try {
      await approveDeclarationInputs({ declarationId: detail.id, declarationApi });
      setMessage("Declaration inputs approved and financial postings processed.");
      await openDeclaration(detail.id);
      await loadQueue();
    } catch (err) {
      setError(err.message || "Declaration inputs could not be approved.");
    } finally {
      setBusy("");
    }
  }

  async function createLoanRequest() {
    if (!detail) return;
    setBusy("loan");
    setMessage("");
    setError("");
    try {
      await createDeclarationLoanRequest({ declarationId: detail.id, declarationApi });
      setMessage("Loan request created from declaration.");
      await openDeclaration(detail.id);
      await loadQueue();
    } catch (err) {
      setError(err.message || "Loan request could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function cancelDeclaration() {
    if (!detail) return;
    setBusy("cancel");
    setMessage("");
    setError("");
    try {
      await cancelDeclarationById({ declarationId: detail.id, reason: cancelReason || "Cancelled after admin review", declarationApi });
      setCancelOpen(false);
      setMessage("Declaration cancelled.");
      await openDeclaration(detail.id);
      await loadQueue();
    } catch (err) {
      setError(err.message || "Declaration could not be cancelled.");
    } finally {
      setBusy("");
    }
  }

  async function assessMissedPenalty(member) {
    setBusy(`missed-${member.cycle_member_id}`);
    setMessage("");
    setError("");
    try {
      if (!queue.cycleMonth?.id) throw new Error("No cycle month selected.");
      if (!member.failure_penalty_type_id) throw new Error("Failure-to-declare penalty type is not configured for this cycle.");
      await markMissedDeclaration({ member, cycleMonthId: queue.cycleMonth.id, declarationApi });
      setMessage(`${memberName(member)} marked missed and penalty assessed.`);
      await loadQueue();
    } catch (err) {
      setError(err.message || "Missed declaration penalty could not be assessed.");
    } finally {
      setBusy("");
    }
  }

  const totals = useMemo(() => {
    const declarations = queue.declarations || [];
    const submitted = declarations.filter(row => ["SUBMITTED", "LATE", "APPROVED"].includes(row.status));
    return {
      expected: queue.cycleMonth?.expected_members ?? "—",
      submitted: submitted.length,
      missed: queue.missed?.length || 0,
      approved: declarations.filter((item) => item.status === "APPROVED").length,
      savings: submitted.reduce((sum, item) => sum + Number(item.savings_amount || 0), 0),
      loanIntent: submitted.reduce((sum, item) => sum + Number(item.loan_request_amount || 0) + Number(item.loan_top_up_amount || 0), 0),
      repayments: submitted.reduce((sum, item) => sum + Number(item.principal_repayment_amount || 0) + Number(item.loan_interest_repayment_amount || 0), 0),
    };
  }, [queue]);

  return (
    <Page
      title="Declarations"
      className="declarations-page"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadQueue()} loading={loading}>Refresh</Button>
          <AdminButton type="button" variant="secondary" icon={Plus} disabled={locked || !cycleMonthId} onClick={startNewDeclaration}>Create Declaration</AdminButton>
        </>
      )}
    >
      {message ? <Alert tone="success" title="Declaration action complete">{message}</Alert> : null}
      {error ? <Alert tone="danger" title="Declaration action failed">{error}</Alert> : null}

      <DeclarationHero queue={queue} totals={totals} />

      <section className="panel declaration-filters mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <PeriodFields period={workspace} disabled={Boolean(busy)} />
          <div className="queue-note grid min-h-[46px] content-center rounded-app border border-mist bg-mist px-3 text-sm font-extrabold text-charcoal">
            {queue.cycleMonth ? `${queue.cycleMonth.cycle_name} - Month ${queue.cycleMonth.month_number}` : "Select an active cycle month"}
          </div>
        </div>
      </section>

      <div className="metrics declaration-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card title="Expected" value={totals.expected} note="Active cycle members" icon={ClipboardList} />
        <Card title="Submitted" value={totals.submitted} note={`${reviewRows.length} pending review`} icon={ClipboardList} />
        <Card title="Missing" value={totals.missed} note="Active members without a record" tone="amber" icon={AlertTriangle} />
        <Card title="Approved" value={totals.approved} note="Approved inputs" tone="green" icon={CheckCircle2} />
      </div>

      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : null}

      <div className="admin-mobile-action-row declaration-mobile-actions mobile-only flex gap-2" aria-label="Declaration quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadQueue()} loading={loading}>Refresh</Button>
        <AdminButton type="button" variant="secondary" icon={Plus} disabled={locked || !cycleMonthId} onClick={startNewDeclaration}>New</AdminButton>
      </div>

      <Modal
        open={Boolean(detail)}
        title="Declaration Details"
        size="lg"
        onClose={() => { setDetail(null); setSelectedId(""); }}
      >
        {detail ? (
          <div className="declaration-detail-modal max-h-[min(72vh,720px)] overflow-auto pr-0.5">
            {error && <Alert tone="danger" title="Review issue">{error}</Alert>}
            <DeclarationDetail
              key={detail.id}
              detail={detail}
              onEdit={startEditDeclaration}
              onApprove={approveInputs}
              onLoanRequest={createLoanRequest}
              onCancel={() => setCancelOpen(true)}
              onClose={() => { setDetail(null); setSelectedId(""); }}
              onViewAttachment={viewAttachment}
              loading={busy}
            />
          </div>
        ) : null}
      </Modal>

      <Tabs
        active={activeTab}
        onChange={tab => { setPage(1); setActiveTab(tab); }}
        label="Declaration queue tabs"
        tabs={[
          { id: "submitted", label: "All" },
          { id: "review", label: "Pending" },
          { id: "APPROVED", label: "Approved" },
          { id: "DRAFT", label: "Drafts" },
          { id: "LATE", label: "Late" },
          { id: "CANCELLED", label: "Cancelled" },
          { id: "MISSED", label: "Assessed misses" },
          { id: "missed", label: "Missing" },
          { id: "summary", label: "Summary" },
        ]}
      />

      {!["missed", "summary"].includes(activeTab) ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <div className="panel-head mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-charcoal">{activeTab === "review" ? "Declarations to review" : activeTab === "submitted" ? "All declarations" : activeTab === "MISSED" ? "Assessed misses" : activeTab}</h2>
          </div>
          <SubmittedDeclarationCards declarations={visibleRows} selectedId={selectedId} busy={busy} onOpen={openDeclaration} />
          <div className="declaration-desktop-table">
            <DataTable
              columns={["Member", "Submitted", "Savings", "Loan", "Repayments", "Status", "Loan Request", "Action"]}
              rows={visibleRows.map((item) => [
                memberName(item),
                dateOnly(item.submitted_at),
                money(item.savings_amount),
                money(Number(item.loan_request_amount || 0) + Number(item.loan_top_up_amount || 0)),
                money(Number(item.principal_repayment_amount || 0) + Number(item.loan_interest_repayment_amount || 0)),
                <Badge text={item.status} tone={statusTone(item.status)} />,
                item.has_loan_request ? "Created" : item.has_loan_intent ? "Needed" : "-",
                <Button type="button" variant={selectedId === item.id ? "primary" : "secondary"} size="sm" onClick={() => openDeclaration(item.id)} loading={busy === `detail-${item.id}`}>View Details</Button>,
              ])}
              empty="No submitted declarations for this month."
            />
          </div>
        </section>
      ) : null}

      {activeTab === "missed" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <div className="panel-head mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-charcoal">Missing declarations</h2>
          </div>
          <MissedDeclarationCards locked={locked} members={visibleRows} busy={busy} onAssess={assessMissedPenalty} />
          <div className="declaration-desktop-table">
            <DataTable
              columns={["Member", "Code", "Penalty", "Status", "Action"]}
              rows={visibleRows.map((item) => [
                memberName(item),
                item.member_code || "-",
                money(item.failure_penalty_amount),
                <Badge text={missedChargeLabel(item)} tone={item.has_failure_penalty ? "green" : "red"} />,
                <AdminButton
                  type="button"
                  variant={item.has_failure_penalty ? "secondary" : "danger"}
                  size="sm"
                  disabled={locked || item.has_failure_penalty || !item.failure_penalty_type_id}
                  onClick={() => assessMissedPenalty(item)}
                  loading={busy === `missed-${item.cycle_member_id}`}
                >
                  {item.has_failure_penalty ? "Already reviewed" : "Assess Penalty"}
                </AdminButton>,
              ])}
              empty="No missing declarations for this month."
            />
          </div>
        </section>
      ) : null}

      {filtered.length > 25 && <Pagination page={page} totalPages={Math.ceil(filtered.length / 25)} onPageChange={setPage} />}
      {activeTab === "summary" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <h2 className="mb-3 text-lg font-extrabold text-charcoal">Monthly Declaration Summary</h2>
          <p>Amounts include submitted, late and approved declarations.</p>
          {queue.cycleMonth ? (
            <div className="detail-grid declaration-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <DetailValue label="Cycle Month" value={`Month ${queue.cycleMonth.month_number}`} />
              <DetailValue label="Status" value={String(queue.cycleMonth.status || "-").replaceAll("_", " ")} />
              <DetailValue label="Period" value={`${dateOnly(queue.cycleMonth.period_start)} to ${dateOnly(queue.cycleMonth.period_end)}`} />
              <DetailValue label="Submitted" value={totals.submitted} />
              <DetailValue label="Missing" value={totals.missed} />
              <DetailValue label="Approved" value={totals.approved} />
              <DetailValue label="Declared Savings" value={money(totals.savings)} />
              <DetailValue label="Loan Intent" value={money(totals.loanIntent)} />
              <DetailValue label="Repayments" value={money(totals.repayments)} />
            </div>
          ) : (
            <EmptyState title="No declaration month" message="Choose a cycle and generated month to view declaration progress." />
          )}
        </section>
      ) : null}

      <Modal
        open={Boolean(formMode)}
        title={formMode === "edit" ? "Edit Declaration" : "New Declaration"}
        size="lg"
        onClose={() => setFormMode("")}
        footer={(
          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={() => setFormMode("")}>Cancel</Button>
            <Button type="button" onClick={submitDeclaration} loading={busy === "save"}>
              {formMode === "edit" ? "Save Declaration" : "Submit Declaration"}
            </Button>
          </div>
        )}
      >
        <form onSubmit={submitDeclaration}>
          <DeclarationForm form={form} setForm={setForm} errors={formErrors} members={cycleDetail.members?.map(m => ({...m,settlementOnly:!participating(m)}))} editing={formMode === "edit"} />
        </form>
      </Modal>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel Declaration"
        message="This keeps the audit history and removes the declaration from normal monthly processing."
        reason={cancelReason}
        onReasonChange={setCancelReason}
        onCancel={() => setCancelOpen(false)}
        onConfirm={cancelDeclaration}
        confirmLabel="Cancel Declaration"
        loading={busy === "cancel"}
      />
    </Page>
  );
}

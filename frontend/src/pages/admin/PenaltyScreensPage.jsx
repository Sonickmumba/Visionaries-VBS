import { PenaltyHistory } from "../../components/PenaltyHistory.jsx";
import { FinancialReview } from "../../components/ui/FinancialReview.jsx";
import { penaltyDue, penaltyBreakdown } from "../../utils/penaltyDisplay.js";
import { financialError, financialMessages } from "../../utils/financialFeedback.js";
import { AdminButton, AdminOnly } from "../../contexts/WorkspaceRole.jsx";
import { TransactionFeedback } from "../../components/ui/index.jsx";
import { money } from "../../utils/money.js";
import { PeriodSummary } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BadgeDollarSign,
  Banknote,
  ClipboardList,
  RefreshCw,
  Receipt,
  RotateCcw,
} from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  CurrencyInput,
  DataTable,
  EmptyState,
  Field,
  Modal,
  Pagination,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/penalties.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

const ASSESS_FORM = {
  cycleMemberId: "",
  penaltyTypeId: "",
  amount: "",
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

function validPenaltyAmount(value) {
  return /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(String(value)) &&
    Number(value) > 0 && Number(value) < 1e12;
}

function statusTone(status) {
  if (status === "PAID" || status === "CONVERTED_TO_LOAN") return "green";
  if (status === "PARTIALLY_PAID") return "amber";
  if (status === "WAIVED" || status === "REVERSED") return "gray";
  return "red";
}

function canAct(penalty) {
  return penalty && !["PAID", "CONVERTED_TO_LOAN", "WAIVED", "REVERSED"].includes(penalty.status);
}

export function validatePenaltyAssessment(form, context) {
  const errors = {};
  if (!context?.cycle?.id || !context?.cycleMonth?.id) errors.context = "Penalty context is not ready.";
  if (!form.cycleMemberId) errors.cycleMemberId = "Choose a member.";
  if (!form.penaltyTypeId) errors.penaltyTypeId = "Choose a penalty type.";
  if (form.amount !== "" && !validPenaltyAmount(form.amount)) {
    errors.amount = Number(form.amount) <= 0 ? "Penalty amount must be greater than zero." : "Enter up to 12 digits and two decimal places.";
  }
  return errors;
}

export function penaltyAssessmentPayload({ form, context }) {
  return {
    cycleId: context.cycle.id,
    cycleMonthId: context.cycleMonth.id,
    cycleMemberId: form.cycleMemberId,
    penaltyTypeId: form.penaltyTypeId,
    amount: form.amount === "" ? null : Number(form.amount),
    notes: form.notes || null,
  };
}

export function validatePenaltyPayment({ penalty, amount }) {
  const errors = {};
  const value = Number(amount || 0);
  if (!penalty) errors.penalty = "Choose a penalty.";
  if (!Number.isFinite(value) || value <= 0) errors.paymentAmount = "Payment amount must be greater than zero.";
  else if (!validPenaltyAmount(amount)) errors.paymentAmount = "Enter up to 12 digits and two decimal places.";
  else if (penalty && value > penaltyDue(penalty)) errors.paymentAmount = `Payment exceeds outstanding balance of ${money(penaltyDue(penalty))}.`;
  return errors;
}

export async function assessPenalty({ form, context, penaltiesApi = api }) {
  const errors = validatePenaltyAssessment(form, context);
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return penaltiesApi("/penalties", { method: "POST", body: penaltyAssessmentPayload({ form, context }) });
}

function reviewedVersion(penalty) {
  return penalty.record_version ? { expectedVersion: penalty.record_version } : {};
}

export async function payPenalty({ penalty, amount, penaltiesApi = api }) {
  const errors = validatePenaltyPayment({ penalty, amount });
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return penaltiesApi(`/penalties/${penalty.id}/pay`, { method: "POST", body: { ...reviewedVersion(penalty), amount: Number(amount), ...(penalty.payment_month ? {paymentMonthId:penalty.payment_month.id} : {}) } });
}

export async function convertPenaltyToLoan({ penalty, reason, penaltiesApi = api }) {
  if (!String(reason || "").trim()) {
    const error = new Error("Validation failed");
    error.validationErrors = { conversionReason: "Conversion reason is required." };
    throw error;
  }
  return penaltiesApi(`/penalties/${penalty.id}/convert-to-loan`, { method: "POST", body: { ...reviewedVersion(penalty), reason: reason.trim() } });
}

export async function waivePenaltyById({ penalty, reason, penaltiesApi = api }) {
  if (!String(reason || "").trim()) {
    const error = new Error("Validation failed");
    error.validationErrors = { waiveReason: "Waive reason is required." };
    throw error;
  }
  return penaltiesApi(`/penalties/${penalty.id}/waive`, { method: "POST", body: { ...reviewedVersion(penalty), reason: reason.trim() } });
}

export async function reversePenaltyById({ penalty, reason, penaltiesApi = api }) {
  if (!String(reason || "").trim()) {
    const error = new Error("Validation failed");
    error.validationErrors = { reverseReason: "Reverse reason is required." };
    throw error;
  }
  return penaltiesApi(`/penalties/${penalty.id}/reverse`, { method: "POST", body: { ...reviewedVersion(penalty), reason: reason.trim() } });
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function PenaltyHero({ context, totals, count }) {
  return (
    <section className="penalty-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Penalty desk overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">Penalty Desk</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{context?.cycle?.name || "Active Cycle"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">{context?.cycleMonth ? `Month ${context.cycleMonth.month_number} assessments and recoveries` : "Assess, collect, waive, reverse, or convert unpaid penalties."}</p>
      </div>
      <div className="penalty-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Outstanding</span>
        <strong className="break-words text-[22px] font-extrabold text-cream">{money(totals.outstanding)}</strong>
        <small className="text-xs font-extrabold text-cream/85">{count} penalties tracked</small>
      </div>
    </section>
  );
}

function PenaltyRegisterCards({ penalties, selected, onSelect }) {
  if (!penalties.length) return null;
  return (
    <div className="penalty-mobile-cards grid gap-3" aria-label="Mobile penalty register cards">
      {penalties.map((penalty) => (
        <article key={penalty.id} className={`penalty-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft ${selected?.id === penalty.id ? "selected border-emerald shadow-lift" : ""}`}>
          <div className="penalty-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="penalty-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(penalty)}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(penalty)}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{penalty.penalty_name || "Penalty"} · {penalty.cycle_name} · Month {penalty.month_number}</span>
            </div>
            <Badge text={penalty.status} tone={statusTone(penalty.status)} />
          </div>
          <div className="penalty-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Assessed</span><strong className="break-words text-base font-extrabold text-charcoal">{money(penalty.amount_assessed)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Paid</span><strong className="break-words text-base font-extrabold text-charcoal">{money(penalty.amount_paid)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Outstanding</span><strong className="break-words text-base font-extrabold text-charcoal">{money(penaltyDue(penalty))}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Date</span><strong className="break-words text-base font-extrabold text-charcoal">{dateOnly(penalty.assessed_at)}</strong></div>
          </div>
          <Button type="button" size="sm" variant={selected?.id === penalty.id ? "primary" : "secondary"} onClick={() => onSelect(penalty)}>View Details</Button>
        </article>
      ))}
    </div>
  );
}

function PenaltyTypeCards({ penaltyTypes }) {
  if (!penaltyTypes.length) return null;
  return (
    <div className="penalty-mobile-cards grid gap-3" aria-label="Mobile penalty type cards">
      {penaltyTypes.map((type) => (
        <article key={type.id || type.code} className="penalty-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
          <div className="penalty-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="penalty-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{String(type.code || type.name || "P").slice(0, 2).toUpperCase()}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{type.name}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{type.code}</span>
            </div>
            <Badge text={type.is_active === false ? "Inactive" : "Active"} tone={type.is_active === false ? "gray" : "green"} />
          </div>
          <div className="penalty-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Amount</span><strong className="break-words text-base font-extrabold text-charcoal">{money(type.amount)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Convertible</span><strong className="break-words text-base font-extrabold text-charcoal">{type.is_convertible_to_loan ? "Yes" : "No"}</strong></div>
          </div>
        </article>
      ))}
    </div>
  );
}

function PenaltyDetail({
  penaltiesApi,
  selected,
  paymentAmount,
  setPaymentAmount,
  conversionReason,
  setConversionReason,
  waiveReason,
  setWaiveReason,
  reverseReason,
  setReverseReason,
  errors,
  onPay,
  onConvert,
  onWaive,
  onReverse,
  onClose,
  busy,
}) {
  const locked = selected.month_status === "LOCKED";
  const payable = canAct(selected) && selected.payment_month &&
    (selected.payment_month.id === selected.cycle_month_id ||
      (locked && selected.payment_month.number > selected.month_number));
  return (
    <section className="penalty-detail grid gap-3.5">
      <div className="penalty-detail-hero mb-0 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <div className="penalty-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(selected)}</div>
        <div>
          <span className="text-xs font-black uppercase text-emerald">Penalty Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{memberName(selected)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">{selected.cycle_name} · {selected.penalty_name || "Penalty"} · {dateOnly(selected.assessed_at)}</p>
        </div>
        <Badge text={selected.status} tone={statusTone(selected.status)} />
      </div>
      <div className="penalty-detail-strip mb-0 grid gap-2.5 md:grid-cols-4">
        <DetailValue label="Assessed" value={money(selected.amount_assessed)} />
        <DetailValue label="Paid" value={money(selected.amount_paid)} />
        <DetailValue label="Assessment month" value={selected.month_number ?? "—"} />
        <DetailValue label="Outstanding" value={money(penaltyDue(selected))} />
      </div>
      <div className="detail-grid penalty-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DetailValue label="Type" value={selected.penalty_name || "-"} />
        <DetailValue label="Assessed" value={money(selected.amount_assessed)} />
        <DetailValue label="Paid" value={money(selected.amount_paid)} />
        <DetailValue label="Assessment month" value={selected.month_number ?? "—"} />
        <DetailValue label="Outstanding" value={money(penaltyDue(selected))} />
        <DetailValue label="Assessed Date" value={dateOnly(selected.assessed_at)} />
        <DetailValue label="Decision notes" value={selected.notes || "—"} />
      </div>
      <PenaltyHistory key={selected.id} penalty={selected} request={penaltiesApi} />
      <AdminOnly>
      {canAct(selected) && <p className="font-bold">{payable
        ? `Payment will be recorded in Month ${selected.payment_month.number}.`
        : "No available payment month. Refresh the penalties register."}</p>}
      {locked && canAct(selected) && <p>The assessment month is locked. Only payments in the current open month are available.</p>}
      {!locked && canAct(selected) && selected.is_convertible_to_loan === false && <p>This penalty type cannot be converted to a loan.</p>}
      {canAct(selected) && <div className="form-grid four grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {payable && <CurrencyInput label="Payment amount" value={paymentAmount} onChange={setPaymentAmount} error={errors.paymentAmount} />}
        {!locked && <>
        {selected.is_convertible_to_loan !== false && <Field label="Conversion reason" value={conversionReason} onChange={setConversionReason} error={errors.conversionReason} />}
        <Field label="Waive reason" value={waiveReason} onChange={setWaiveReason} error={errors.waiveReason} />
        {selected.status === "ASSESSED" && <Field label="Reverse reason" value={reverseReason} onChange={setReverseReason} error={errors.reverseReason} />}
        </>}
      </div>}
      </AdminOnly>
      <div className="button-row flex flex-wrap items-center gap-2.5">
        {canAct(selected) && <>
        <AdminButton type="button" onClick={onPay} disabled={!payable || Boolean(busy)} loading={busy === "pay"}>Record payment</AdminButton>
        <AdminButton type="button" variant="danger" onClick={onConvert} disabled={locked || Boolean(busy) || selected.is_convertible_to_loan === false || !canAct(selected) || penaltyDue(selected) <= 0} loading={busy === "convert"}>Convert to Loan</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={onWaive} disabled={locked || Boolean(busy) || !canAct(selected)} loading={busy === "waive"}>Waive</AdminButton>
        <AdminButton type="button" variant="secondary" icon={RotateCcw} onClick={onReverse} disabled={locked || Boolean(busy) || selected.status !== "ASSESSED" || Number(selected.amount_paid || 0) > 0} loading={busy === "reverse"}>Reverse</AdminButton>
        </>}
        <Button type="button" variant="secondary" onClick={onClose}>Close Detail</Button>
      </div>
    </section>
  );
}

function AssessmentForm({ form, setForm, context, penaltyTypes, errors }) {
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const selectedType = penaltyTypes.find((type) => type.id === form.penaltyTypeId);
  return (
    <div className="penalty-form grid gap-3.5">
      <div className="form-grid three grid gap-3 md:grid-cols-3">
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
          label="Penalty type"
          value={form.penaltyTypeId}
          onChange={(value) => {
            const type = penaltyTypes.find((item) => item.id === value);
            setForm((current) => ({ ...current, penaltyTypeId: value, amount: type?.amount ? String(type.amount) : current.amount }));
          }}
          placeholder="Choose penalty type"
          error={errors.penaltyTypeId}
          options={penaltyTypes.map((type) => ({ value: type.id, label: `${type.name} - ${money(type.amount)}` }))}
        />
        <CurrencyInput label="Amount" value={form.amount} onChange={set("amount")} error={errors.amount} hint={selectedType ? `Default ${money(selectedType.amount)}` : ""} />
      </div>
      <Textarea label="Notes" value={form.notes} onChange={set("notes")} rows={3} placeholder="Optional audit note" />
    </div>
  );
}

export function PenaltyScreensPage({
  penaltiesApi = api,
  initialPenalties = undefined,
  initialContext = undefined,
  initialPenaltyTypes = [],
}) {
  const latestRequest = useRef(0);
  const [summary, setSummary] = useState(null);
  const [penalties, setPenalties] = useState(initialPenalties || []);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [context, setContext] = useState(initialContext || { cycle: null, cycleMonth: null, members: [] });
  const [penaltyTypes, setPenaltyTypes] = useState(initialPenaltyTypes);
  const [statusFilter, setStatusFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [activeTab, setActiveTab] = useState("register");
  const [review, setReview] = useState(null);
  const [modal, setModal] = useState("");
  const [assessForm, setAssessForm] = useState({ ...ASSESS_FORM });
  const [paymentAmount, setPaymentAmount] = useState("");
  const [conversionReason, setConversionReason] = useState("Unpaid penalty converted by admin review");
  const [waiveReason, setWaiveReason] = useState("Waived by admin review");
  const [reverseReason, setReverseReason] = useState("Reversed after admin review");
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialPenalties === undefined);
  const [busy, setBusy] = useState("");

  async function loadPenalties(page = pagination.page) {
    const request = ++latestRequest.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "50");
      if (statusFilter) params.set("status", statusFilter);
      const response = await penaltiesApi(`/penalties?${params.toString()}`);
      if (request !== latestRequest.current) return;
      if (page > 1 && !response.data?.length) return await loadPenalties(1);
      setSummary(response.summary);
      setPenalties(response.data || []);
      setPagination(response.pagination || { page, totalPages: 1 });
      setSelected(current => current && (response.data || []).find(item => item.id === current.id) || null);
    } catch (err) {
      if (request === latestRequest.current) setError(financialMessages[financialError(err, "calculation")]);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }

  async function loadContext() {
    try {
      const response = await penaltiesApi("/savings/posting-context");
      const data = response.data || { cycle: null, cycleMonth: null, members: [] };
      // Pending reviews retain existing penalty rules until a completed exit.
      const pending = (data.settlementMembers || []).filter(m => m.pendingExit);
      setContext({...data,members:[...(data.members || []),...pending]});
      if (data.cycle?.id) {
        const settings = await penaltiesApi(`/settings/context?cycleId=${data.cycle.id}`).catch(() => ({ data: { penaltyTypes: [] } }));
        setPenaltyTypes(settings.data?.penaltyTypes || []);
      }
    } catch {
      setContext({ cycle: null, cycleMonth: null, members: [] });
    }
  }

  useEffect(() => {
    if (initialPenalties === undefined) loadPenalties(1);
    if (initialContext === undefined) loadContext();
  }, []);

  function choosePenalty(penalty) {
    setSelected(penalty);
    const remaining = penaltyDue(penalty);
    setPaymentAmount(remaining > 0 ? String(remaining) : "");
    setConversionReason("Unpaid penalty converted by admin review");
    setWaiveReason("Waived by admin review");
    setReverseReason("Reversed after admin review");
    setErrors({});
    setMessage("");
    setError("");
  }

  function openAssessment() {
    setAssessForm({ ...ASSESS_FORM });
    setErrors({});
    setModal("assess");
  }

  async function submitAssessment(event) {
    event.preventDefault();
    setBusy("assess");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await assessPenalty({ form: assessForm, context, penaltiesApi });
      setModal("");
      setMessage("Penalty assessed.");
      await loadPenalties(1);
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  async function runAction(kind, action) {
    if (!selected) return;
    if (kind === "pay") {
      const validation = validatePenaltyPayment({penalty:selected, amount:paymentAmount});
      setErrors(validation);
      if (Object.keys(validation).length) return;
      setReview({
        action:"Penalty payment", subject:memberName(selected),
        period:`${selected.cycle_name} · Payment in Month ${selected.payment_month.number}`,
        amounts:[{label:"Outstanding",value:penaltyDue(selected)}, {label:"Payment",value:Number(paymentAmount)}],
        consequence:`Record this payment against ${selected.penalty_name} assessed in Month ${selected.month_number}?`,
        confirm:() => postDecision(kind,action),
      });
      return;
    }
    const consequences = {
      convert: "Move the unpaid amount to loan debt under the existing loan interest rules?",
      waive: "Waive the unpaid amount and exclude it from group surplus from the assessment month?",
      reverse: "Reverse this assessment in the ledger?"
    };
    if (!consequences[kind]) return postDecision(kind, action);
    setReview({
      action:({convert:"Penalty conversion", waive:"Penalty waiver", reverse:"Penalty reversal"})[kind],
      subject:memberName(selected), period:selected.month_number ? "Month " + selected.month_number : undefined,
      amounts:[{label:"Outstanding", value:penaltyDue(selected)}],
      consequence:consequences[kind] + " " + ({convert:conversionReason, waive:waiveReason, reverse:reverseReason})[kind],
      confirm:() => postDecision(kind,action)
    });
  }

  async function postDecision(kind, action) {
    setBusy(kind);
    setErrors({});
    setMessage("");
    setError("");
    try {
      await action();
      const labels = {
        pay: "Penalty payment posted.",
        convert: "Penalty converted to loan.",
        waive: "Penalty waived.",
        reverse: "Penalty reversed.",
      };
      setSelected(null);
      setMessage(labels[kind]);
      await loadPenalties(pagination.page);
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else if (err.code === "PENALTY_CHANGED") {
        setSelected(null);
        await loadPenalties(pagination.page);
        setError("This penalty changed after review. Check the latest balance before trying again.");
      }
      else if (err.reviewId) { setMessage({ reviewId: err.reviewId }); setSelected(null); }
      else setError(financialMessages[financialError(err)]);
    } finally {
      setBusy("");
    }
  }

  const totals = useMemo(() => summary ?? penaltyBreakdown(penalties), [summary, penalties]);

  return (
    <Page
      title="Penalties"
      className="penalties-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadPenalties(pagination.page)} loading={loading}>Refresh</Button>
          <AdminButton type="button" variant="secondary" icon={AlertTriangle} onClick={openAssessment}>Assess Penalty</AdminButton>
        </>
      )}
    >
      <PeriodSummary cycle={context?.cycle} month={context?.cycleMonth} scope="No active month" />
      <TransactionFeedback message={message} onDone={() => setMessage("")} />
      {error ? <Alert tone="danger" title="Penalty action failed">{error}</Alert> : null}
      {errors.context ? <Alert tone="danger" title="Penalty context unavailable">{errors.context}</Alert> : null}

      <p className="text-sm">All cycles · Totals cover every matching record across all pages. Reversed charges are excluded.</p>
      <PenaltyHero context={context} totals={totals} count={summary?.total ?? penalties.length} />

      <div className="admin-mobile-action-row penalty-mobile-actions-row mobile-only flex gap-2" aria-label="Penalty quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadPenalties(pagination.page)} loading={loading}>Refresh</Button>
        <AdminButton type="button" variant="secondary" icon={AlertTriangle} onClick={openAssessment}>Assess</AdminButton>
      </div>

      <div className="metrics penalty-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Card title="Assessed" value={money(totals.assessed)} note={`${summary?.total ?? penalties.length} penalties`} tone="amber" icon={AlertTriangle} />
        <Card title="Paid" value={money(totals.paid)} note="Collected penalties" icon={Receipt} />
        <Card title="Outstanding" value={money(totals.outstanding)} note="Needs action" tone="red" icon={BadgeDollarSign} />
        <Card title="Waived" value={money(totals.waived)} note="Released balance" icon={Receipt} />
        <Card title="Converted" value={money(totals.converted)} note="Penalty loans" tone="blue" icon={Banknote} />
      </div>

      {review && <FinancialReview {...review} onCancel={() => setReview(null)}
        onConfirm={async () => { try { await review.confirm(); } finally { setReview(null); } }} />}
      {!review && <Modal
        open={Boolean(selected)}
        title="Penalty Details"
        size="lg"
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="penalty-detail-modal pr-0.5">
            <PenaltyDetail
              penaltiesApi={penaltiesApi}
              selected={selected}
              paymentAmount={paymentAmount}
              setPaymentAmount={setPaymentAmount}
              conversionReason={conversionReason}
              setConversionReason={setConversionReason}
              waiveReason={waiveReason}
              setWaiveReason={setWaiveReason}
              reverseReason={reverseReason}
              setReverseReason={setReverseReason}
              errors={errors}
              busy={busy}
              onPay={() => runAction("pay", () => payPenalty({ penalty: selected, amount: paymentAmount, penaltiesApi }))}
              onConvert={() => runAction("convert", () => convertPenaltyToLoan({ penalty: selected, reason: conversionReason, penaltiesApi }))}
              onWaive={() => runAction("waive", () => waivePenaltyById({ penalty: selected, reason: waiveReason, penaltiesApi }))}
              onReverse={() => runAction("reverse", () => reversePenaltyById({ penalty: selected, reason: reverseReason, penaltiesApi }))}
              onClose={() => setSelected(null)}
            />
          </div>
        ) : null}
      </Modal>}

      <Tabs
        active={activeTab}
        onChange={setActiveTab}
        label="Penalty tabs"
        tabs={[
          { id: "register", label: "Penalty Register" },
          { id: "types", label: "Penalty Types" },
        ]}
      />

      {activeTab === "register" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="m-0 text-lg font-extrabold text-charcoal">Penalty Register</h2>
            <div className="button-row compact flex flex-wrap items-end gap-2.5">
              <Select
                label="Status"
                value={statusFilter}
                onChange={setStatusFilter}
                placeholder="All"
                options={["ASSESSED", "PARTIALLY_PAID", "PAID", "CONVERTED_TO_LOAN", "WAIVED", "REVERSED"]}
                className="inline-field"
              />
              <Button type="button" size="sm" variant="secondary" onClick={() => loadPenalties(1)}>Apply</Button>
            </div>
          </div>
          {loading ? <Skeleton lines={7} /> : penalties.length ? (
            <>
              <PenaltyRegisterCards penalties={penalties} selected={selected} onSelect={choosePenalty} />
              <div className="penalty-desktop-table">
                <DataTable
                  columns={["Member", "Cycle / Month", "Type", "Assessed", "Paid", "Outstanding", "Status", "Action"]}
                  rows={penalties.map((penalty) => [
                    memberName(penalty),
                    `${penalty.cycle_name ?? "—"} · Month ${penalty.month_number ?? "—"}`,
                    penalty.penalty_name,
                    money(penalty.amount_assessed),
                    money(penalty.amount_paid),
                    money(penaltyDue(penalty)),
                    <Badge text={penalty.status} tone={statusTone(penalty.status)} />,
                    <Button type="button" size="sm" variant={selected?.id === penalty.id ? "primary" : "secondary"} onClick={() => choosePenalty(penalty)}>View Details</Button>,
                  ])}
                />
              </div>
              <Pagination
                page={pagination.page || 1}
                totalPages={pagination.totalPages || 1}
                disabled={loading}
                onPageChange={loadPenalties}
              />
            </>
          ) : (
            <EmptyState title="No penalties found" message="Assess penalties manually or from missed declarations, then collect, waive, reverse, or convert unpaid balances into loans." />
          )}
        </section>
      ) : null}

      {activeTab === "types" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <div className="panel-head mb-3 flex items-center justify-between gap-3">
            <h2 className="m-0 text-lg font-extrabold text-charcoal">Penalty Types</h2>
          </div>
          <PenaltyTypeCards penaltyTypes={penaltyTypes || []} />
          <div className="penalty-desktop-table">
            <DataTable
              columns={["Code", "Name", "Amount", "Convertible", "Status"]}
              rows={(penaltyTypes || []).map((type) => [
                type.code,
                type.name,
                money(type.amount),
                type.is_convertible_to_loan ? "Yes" : "No",
                <Badge text={type.is_active === false ? "Inactive" : "Active"} tone={type.is_active === false ? "gray" : "green"} />,
              ])}
              empty="No penalty types found for the active cycle."
            />
          </div>
        </section>
      ) : null}

      <Modal
        open={modal === "assess"}
        title="Assess Penalty"
        size="lg"
        onClose={() => setModal("")}
        footer={(
          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={() => setModal("")}>Cancel</Button>
            <Button type="button" onClick={submitAssessment} loading={busy === "assess"}>Assess Penalty</Button>
          </div>
        )}
      >
        <form onSubmit={submitAssessment}>
          <AssessmentForm form={assessForm} setForm={setAssessForm} context={context} penaltyTypes={penaltyTypes.filter(type => type.is_active !== false)} errors={errors} />
        </form>
      </Modal>
    </Page>
  );
}

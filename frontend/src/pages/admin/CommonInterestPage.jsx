import { PoolFunds, PoolThroughMonth } from "../../components/PoolFunds.jsx";
import { eligibility, methods, reconcile, interestWarning } from "./interestReview.js";
import { FinancialReview } from "../../components/ui/FinancialReview.jsx";
import { AdminButton } from "../../contexts/WorkspaceRole.jsx";
import { money, exactMoney } from "../../utils/money.js";
import { PeriodFields, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { BadgeDollarSign, Banknote, Calculator, RefreshCw, Scale } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  Pagination,
  Select,
  Skeleton,
  Tabs,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/common-interest.css";

const percent = (value) => `${(Number(value || 0) * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

export const ALLOCATION_METHODS = methods;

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

function statusTone(status) {
  if (status === "AT_OR_ABOVE_MINIMUM") return "green";
  if (status === "BORROWED_BELOW_MINIMUM") return "amber";
  if (status === "NEVER_BORROWED") return "red";
  return "gray";
}

export function previewQuery({ cycleId, cycleMonthId, allocationMethod }) {
  const params = new URLSearchParams();
  if (cycleId) params.set("cycleId", cycleId);
  if (cycleMonthId) params.set("cycleMonthId", cycleMonthId);
  if (allocationMethod) params.set("allocationMethod", allocationMethod);
  return `/common-interest/preview?${params.toString()}`;
}

function hasPostedCharges(preview) {
  return Boolean(preview?.existingRun && preview.existingRun.has_live_assessments !== false);
}

export function validateCommonInterestPost({ preview, allocationMethod }) {
  const errors = {};
  if (!preview?.cycle?.id) errors.cycleId = "Choose a cycle.";
  if (!preview?.cycleMonth?.id) errors.cycleMonthId = "Choose a month.";
  if (!allocationMethod) errors.allocationMethod = "Choose an allocation method.";
  if (preview?.allocationError) errors.allocationMethod = preview.allocationError;
  if (hasPostedCharges(preview)) errors.existingRun = "An allocation has already been posted for this month.";
  return errors;
}

export function commonInterestPostPayload({ preview, allocationMethod }) {
  return {
    cycleId: preview.cycle.id,
    cycleMonthId: preview.cycleMonth.id,
    allocationMethod,
  };
}

export async function postCommonInterestAllocation({ preview, allocationMethod, commonInterestApi = api }) {
  const errors = validateCommonInterestPost({ preview, allocationMethod });
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return commonInterestApi("/common-interest/calculate", {
    method: "POST",
    body: commonInterestPostPayload({ preview, allocationMethod }),
  });
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function CommonInterestHero({ preview, totals }) {
  return (
    <section className="common-interest-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Common interest pool assessment">
      <div>
        <span className="text-xs font-black uppercase text-cream">Pool Assessment</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{preview?.cycle?.name || "Active Cycle"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">{preview?.cycleMonth ? `Month ${preview.cycleMonth.month_number} pool snapshot` : "Calculate the monthly pool before posting allocations."}</p>
      </div>
      <div className="common-interest-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">CI Pool</span>
        <strong className="break-words text-[22px] font-extrabold text-cream">{money(totals.poolCharge)}</strong>
        <small className="text-xs font-extrabold text-cream/85">{money(totals.unborrowed)} unborrowed</small>
      </div>
    </section>
  );
}

function AllocationCards({ allocations, selectedAllocation, onSelect }) {
  if (!allocations.length) return null;
  return (
    <div className="common-interest-mobile-cards grid gap-3" aria-label="Mobile common-interest allocations">
      {allocations.map((allocation) => (
        <article key={allocation.cycle_member_id || `${memberName(allocation)}-${allocation.assignedBase}`} className={`common-interest-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft ${selectedAllocation === allocation ? "selected border-emerald shadow-lift" : ""}`}>
          <div className="common-interest-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="common-interest-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(allocation)}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(allocation)}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{allocation.member_code || "Allocation preview"}</span>
            </div>
            <Badge text={allocation.status} tone={statusTone(allocation.status)} />
          </div>
          <div className="common-interest-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Borrowed</span><strong className="break-words text-base font-extrabold text-charcoal">{money(allocation.cumulativeBorrowed)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Shortfall</span><strong className="break-words text-base font-extrabold text-charcoal">{money(allocation.shortfall)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Assigned Base</span><strong className="break-words text-base font-extrabold text-charcoal">{money(allocation.assignedBase)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Charge</span><strong className="break-words text-base font-extrabold text-charcoal">{money(allocation.charge)}</strong></div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(allocation)}>View Details</Button>
        </article>
      ))}
    </div>
  );
}

function ComplianceCards({ members, method }) {
  if (!members.length) return null;
  return (
    <div className="common-interest-mobile-cards grid gap-3" aria-label="Mobile borrowing compliance cards">
      {members.map((member) => (
        <article key={member.cycle_member_id || member.member_code || memberName(member)} className="common-interest-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
          <div className="common-interest-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="common-interest-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(member)}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(member)}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{member.member_code || "No member code"}</span>
            </div>
            <Badge text={member.status} tone={statusTone(member.status)} />
          </div>
          <p>{eligibility(member, method)}</p>
          <div className="common-interest-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Borrowed</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.cumulativeBorrowed)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Shortfall</span><strong className="break-words text-base font-extrabold text-charcoal">{money(member.shortfall)}</strong></div>
          </div>
        </article>
      ))}
    </div>
  );
}

function PostedRunCards({ allocations }) {
  if (!allocations.length) return null;
  return (
    <div className="common-interest-mobile-cards grid gap-3" aria-label="Mobile posted common-interest allocations">
      {allocations.map((item) => (
        <article key={item.id || item.cycle_member_id || `${memberName(item)}-${item.final_charge}`} className="common-interest-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
          <div className="common-interest-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="common-interest-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(item)}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{memberName(item)}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">Original {money(item.calculated_charge)} · {item.override_id ? "Override " + item.override_id : "No override"}</span>
            </div>
            <Badge text={item.compliance_status} tone={statusTone(item.compliance_status)} />
          </div>
          <div className="common-interest-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Borrowed</span><strong className="break-words text-base font-extrabold text-charcoal">{money(item.cumulative_borrowed_amount)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Shortfall</span><strong className="break-words text-base font-extrabold text-charcoal">{money(item.borrowing_shortfall)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Assigned Base</span><strong className="break-words text-base font-extrabold text-charcoal">{money(item.assigned_base)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Charge</span><strong className="break-words text-base font-extrabold text-charcoal">{money(item.final_charge)}</strong></div>
          </div>
        </article>
      ))}
    </div>
  );
}

function AllocationDetail({ allocation, onClose, method, minimum }) {
  if (!allocation) return null;
  return (
    <section className="common-interest-detail grid gap-3.5">
      <div className="common-interest-detail-hero mb-0 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <div className="common-interest-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(allocation)}</div>
        <div>
          <span className="text-xs font-black uppercase text-emerald">Allocation Detail</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">{memberName(allocation)}</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">Shortfall, weight, assigned base, and charge calculation.</p>
        </div>
        <Badge text={allocation.status || allocation.compliance_status} tone={statusTone(allocation.status || allocation.compliance_status)} />
      </div>
      <p>{eligibility(allocation, method)} · Minimum borrowing {money(minimum)} · Preview only</p>
      <dl className="financial-breakdown">
        <div><dt>Unrounded base</dt><dd>{exactMoney(allocation.exactAssignedBase)}</dd></div>
        <div><dt>Unrounded charge</dt><dd>{exactMoney(allocation.exactCharge)}</dd></div>
      </dl>
      <div className="common-interest-detail-strip mb-0 grid gap-2.5 md:grid-cols-3">
        <DetailValue label="Assigned Base" value={money(allocation.assignedBase ?? allocation.assigned_base)} />
        <DetailValue label="Calculated Charge" value={money(allocation.charge ?? allocation.calculated_charge)} />
        <DetailValue label="Final Charge" value={money(allocation.final_charge ?? allocation.charge)} />
      </div>
      <PoolFunds position={{ ...run.data, pool_contributions: run.data.total_pool_contributions }} />
      <div className="detail-grid common-interest-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DetailValue label="Borrowed" value={money(allocation.cumulativeBorrowed ?? allocation.cumulative_borrowed_amount)} />
        <DetailValue label="Shortfall" value={money(allocation.shortfall ?? allocation.borrowing_shortfall)} />
        <DetailValue label="Weight" value={Number((allocation.weight ?? allocation.allocation_weight) || 0).toFixed(4)} />
        <DetailValue label="Assigned Base" value={money(allocation.assignedBase ?? allocation.assigned_base)} />
        <DetailValue label="Calculated Charge" value={money(allocation.charge ?? allocation.calculated_charge)} />
        <DetailValue label="Final Charge" value={money(allocation.final_charge ?? allocation.charge)} />
      </div>
      <div className="button-row flex flex-wrap items-center gap-2.5">
        <Button type="button" variant="secondary" onClick={onClose}>Close Detail</Button>
      </div>
    </section>
  );
}

function RunDetail({ run, rows }) {
  const summary = useMemo(() => reconcile(run?.allocations, true), [run]);
  const warning = interestWarning(summary, run?.data?.common_interest_pool);
  if (!run?.data) return null;
  return (
    <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
      <div className="common-interest-run-hero mb-3.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div>
          <span className="text-xs font-black uppercase text-emerald">Posted Run</span>
          <h2 className="my-0.5 text-xl font-extrabold text-charcoal">Common-Interest Assessments</h2>
          <p className="m-0 text-sm font-extrabold text-charcoal/75">Posted to ledger on {dateOnly(run.data.created_at)}.</p>
        </div>
        <Badge text={run.data.allocation_method?.replaceAll("_", " ")} tone="green" />
      </div>
      <PoolFunds position={{ ...run.data, pool_contributions: run.data.total_pool_contributions }} />
      <div className="detail-grid common-interest-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DetailValue label="Posted" value={dateOnly(run.data.created_at)} />
        <DetailValue label="Loans Issued" value={money(run.data.total_loans_issued)} />
        <DetailValue label="Unborrowed Money" value={money(run.data.unborrowed_money)} />
        <DetailValue label="Common Interest Pool" value={money(run.data.common_interest_pool)} />
      </div>
      <p className="my-3">Posted totals · Assigned base {money(summary.base)} · Final charges {money(summary.charges)}</p>
      {warning && <Alert tone="warning" title="Review posted amounts">{warning}</Alert>}
      <PostedRunCards allocations={rows} />
      <div className="common-interest-desktop-table">
        <DataTable
          columns={["Member", "Status", "Borrowed", "Shortfall", "Assigned Base", "Original", "Override", "Final charge"]}
          rows={rows.map((item) => [
            memberName(item),
            <Badge text={item.compliance_status} tone={statusTone(item.compliance_status)} />,
            money(item.cumulative_borrowed_amount),
            money(item.borrowing_shortfall),
            money(item.assigned_base),
            money(item.calculated_charge),
            item.override_id ? money(item.final_charge) + " · " + item.override_id : "None",
            money(item.final_charge),
          ])}
          empty="No posted allocations found for this run."
        />
      </div>
    </section>
  );
}

export function CommonInterestPage({
  commonInterestApi = api,
  initialCycles = undefined,
  initialCycleDetail = null,
  initialPreview = null,
  initialRun = null,
}) {
  const workspace = usePeriod(initialCycles, initialCycleDetail, initialPreview);
  const { cycleId, cycleMonthId } = workspace;
  const request = React.useRef(0);
  const [page, changePage] = useState(1);
  const [review, setReview] = useState(false);
  const [runError, setRunError] = useState(false);
  const [allocationMethod, setAllocationMethod] = useState(initialPreview?.allocationMethod || methods[1].value);
  const [preview, setPreview] = useState(initialPreview);
  const [run, setRun] = useState(initialRun);
  const [selectedAllocation, setSelectedAllocation] = useState(null);
  const [activeTab, setActiveTab] = useState("preview");
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialPreview === null);
  const [busy, setBusy] = useState("");

  async function loadPreview(nextMethod = allocationMethod) {
    const ticket = ++request.current;
    setReview(false);
    setSelectedAllocation(null);
    setRun(null);
    setRunError(false);
    setPreview(null);
    changePage(1);
    setLoading(true);
    setErrors({});
    setError("");
    try {
      const response = await commonInterestApi(previewQuery({ cycleId, cycleMonthId, allocationMethod: nextMethod }));
      if (ticket !== request.current) return;
      if ((response.data?.allocationMethod && response.data.allocationMethod !== nextMethod) || response.data?.cycle?.id !== cycleId || response.data?.cycleMonth?.id !== cycleMonthId) {
        throw new Error("Preview unavailable for the selected period. Refresh before continuing.");
      }
      if (response.data.cycleMonth.status !== workspace.month?.status) workspace.refreshMonths?.();
      setPreview(response.data);
      setSelectedAllocation(null);
      if (response.data.existingRun) await loadRun(response.data.cycleMonth.id, ticket);
    } catch (err) {
      if (ticket !== request.current) return;
      setPreview(null);
      setError(err.message || "Common-interest preview could not load.");
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }

  async function loadRun(monthId, ticket) {
    if (!monthId) return;
    try {
      const response = await commonInterestApi(`/common-interest/runs/${monthId}`);
      if (ticket === request.current) {
        setRun(response);
        setRunError(!response.data);
      }
    } catch {
      if (ticket === request.current) setRunError(true);
    }
  }

  useEffect(() => {
    if (!cycleId || !cycleMonthId) {
      setPreview(null);
      setRun(null);
      setLoading(false);
    } else if (initialPreview === null) {
      setMessage("");
      loadPreview();
    }
    return () => { ++request.current; };
  }, [cycleId, cycleMonthId]);

  function changeMethod(value) {
    setMessage("");
    setAllocationMethod(value);
    loadPreview(value);
  }

  async function postAllocation() {
    if (!canPost) return;
    setBusy("post");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await postCommonInterestAllocation({ preview, allocationMethod, commonInterestApi });
      setMessage("Common-interest allocation posted to ledger.");

      await loadPreview();
      setActiveTab("run");
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(err.message || "Common-interest allocation could not be posted.");
    } finally {
      setReview(false);
      setBusy("");
    }
  }

  const totals = useMemo(() => ({
    loans: preview?.totalLoansIssued,
    expenses: preview?.netPostedExpenses,
    unborrowed: preview?.unborrowedMoney,
    poolCharge: preview?.commonInterestPool,
  }), [preview]);

  const canPost = !preview?.allocationError && !busy && !loading && preview?.cycle?.id === cycleId && preview?.cycleMonth?.id === cycleMonthId
    && Boolean(cycleMonthId) && !hasPostedCharges(preview) && preview?.cycleMonth?.status !== "LOCKED";
  const method = methods.find(row => row.value === allocationMethod);
  const summary = useMemo(() => reconcile(preview?.allocations), [preview]);
  const warning = preview?.allocationError || interestWarning(summary, preview?.commonInterestPool);
  const members = preview?.members || [];
  const eligible = useMemo(() => members.filter(row => eligibility(row, allocationMethod).startsWith("Eligible")).length, [members, allocationMethod]);
  const source = (activeTab === "run" ? run?.allocations : activeTab === "compliance" ? members : preview?.allocations) || [];
  const rows = source.slice((page - 1) * 50, page * 50);

  return (
    <Page
      title="Common Interest"
      className="common-interest-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={() => loadPreview()} loading={loading}>Calculate Preview</Button>
          <AdminButton type="button" variant="primary" icon={Calculator} onClick={() => setReview(true)} loading={busy === "post"} disabled={!canPost}>Post Allocation</AdminButton>
        </>
      )}
    >
      {review && preview && <FinancialReview action="Common interest" variant="primary"
        period={preview.cycle.name + " · Month " + preview.cycleMonth.month_number}
        subject={method.label + " · " + eligible + " eligible"}
        amounts={[{label:"Interest pool", value:preview.commonInterestPool},{label:"Allocated", value:summary.charges}]}
        consequence={warning || "This posts the member assessments to the ledger."}
        onConfirm={postAllocation} onCancel={() => setReview(false)} />}
      {message ? <Alert tone="success" title="Common-interest action complete">{message}</Alert> : null}
      {error ? <Alert tone="danger" title="Common-interest action failed">{error}</Alert> : null}
      {errors.existingRun ? <Alert tone="warning" title="Already posted">{errors.existingRun}</Alert> : null}

      <CommonInterestHero preview={preview} totals={totals} />

      <div className="admin-mobile-action-row common-interest-mobile-actions-row mobile-only flex gap-2" aria-label="Common interest quick actions">
        <Button type="button" icon={RefreshCw} onClick={() => loadPreview()} loading={loading}>Preview</Button>
        <AdminButton type="button" variant="primary" icon={Calculator} onClick={() => setReview(true)} loading={busy === "post"} disabled={!canPost}>Post</AdminButton>
      </div>

      <section className="panel common-interest-filters mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <PeriodFields period={workspace} disabled={Boolean(busy)} errors={errors} />
          <Select
            label="Allocation Method"
            value={allocationMethod}
            disabled={Boolean(busy)} onChange={changeMethod}
            error={errors.allocationMethod}
            options={ALLOCATION_METHODS}
          />
        </div>
      </section>

      {preview && <PoolThroughMonth totals={preview} />}
      <div className="metrics common-interest-metrics grid gap-4">
        <Card title="Loans Issued" value={money(totals.loans)} note="Through the selected month" tone="blue" icon={Banknote} />
        <Card title="Unborrowed Money" value={money(totals.unborrowed)} note="Net funds less loans, minimum zero" tone="amber" icon={Scale} />
        <Card title="CI Pool" value={money(totals.poolCharge)} note={`${percent(preview?.commonInterestRate)} charge`} tone="teal" icon={BadgeDollarSign} />
      </div>

      {!loading && preview?.cycleMonth?.id === cycleMonthId && preview?.monthPostedExpenses != null && (
        <section className="panel grid gap-2 text-sm" aria-label="Expense reconciliation">
          <h3 className="font-bold">Expense reconciliation</h3>
          <p>Net expenses this month <strong>{money(preview.monthPostedExpenses)}</strong>.
            {" "}Net expenses through this month <strong>{money(totals.expenses)}</strong>.</p>
          {Number(preview.reversedExpensesThroughMonth) > 0 && (
            <p>Reversed expenses of <strong>{money(preview.reversedExpensesThroughMonth)}</strong> through this month
              are excluded. Check the bank statement before posting a replacement or allocating interest.</p>
          )}
          <p className="break-words font-bold tabular-nums">
            {money(preview.netPoolFunds)} net funds − {money(totals.loans)} loans
            {" "}= {money(preview.availableBeforeFloor)} before the zero floor
          </p>
        </section>
      )}
      {Number(preview?.availableBeforeFloor) < 0 && <Alert tone="warning" title="Lending pool shortfall">
        Outflows exceed contributions by {money(-Number(preview.availableBeforeFloor))}. Common interest uses zero. Reconcile the ledger before posting.
      </Alert>}
      {preview?.existingRun && !hasPostedCharges(preview) && <Alert tone="warning" title="No active charges">
        This run has no outstanding postings. Recalculate after correcting expenses in an unlocked period.
      </Alert>}
      {hasPostedCharges(preview) ? (
        <Alert tone="warning" title="Posted allocation exists">
          {preview.allocationError || "This month already has common-interest assessments. Review active postings before making any corrections."}
        </Alert>
      ) : null}

      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : !preview ? (
        <EmptyState title="No common-interest preview" message="Choose an active cycle month and calculate a preview." />
      ) : (
        <>
          <section className="panel mb-4 rounded-2xl border border-mist bg-white p-4">
            <h2 className="text-lg font-bold text-forest">How common interest is shared</h2>
            <p className="my-2 text-sm">Funds left unborrowed earn no loan interest. The group charges common interest on this balance. {method?.explanation}</p>
            <p className="break-words font-bold tabular-nums text-emerald">Preview · {money(preview.unborrowedMoney)} × {percent(preview.commonInterestRate)} = {money(preview.commonInterestPool)}</p>
            <dl className="financial-breakdown">
              <div><dt>Minimum borrowing</dt><dd>{money(preview.cycle?.minimum_borrowing_amount)}</dd></div>
              <div><dt>Eligible / excluded</dt><dd>{eligible} / {members.length - eligible}</dd></div>
              <div><dt>Assigned base</dt><dd>{money(summary.base)}</dd></div>
              <div><dt>Allocated charges</dt><dd>{money(summary.charges)}</dd></div>
            </dl>
            {!eligible && <p>No members qualify under this method.</p>}
            {warning && <Alert tone="warning" title="Review allocation">{warning}</Alert>}
          </section>
          <Tabs
            active={activeTab}
            onChange={tab => { changePage(1); setActiveTab(tab); }}
            label="Common-interest tabs"
            tabs={[
              { id: "preview", label: "Allocation Preview" },
              { id: "compliance", label: "Borrowing Compliance" },
              { id: "run", label: "Posted Run" },
            ]}
          />

          {source.length > 50 && <Pagination page={page} totalPages={Math.ceil(source.length / 50)} onPageChange={changePage} />}
          {runError && <Alert tone="warning" title="Posted details unavailable">Refresh to check the posted amounts.</Alert>}
          <Modal
            open={Boolean(selectedAllocation)}
            title="Allocation Details"
            size="lg"
            onClose={() => setSelectedAllocation(null)}
          >
            {selectedAllocation ? (
              <div className="common-interest-detail-modal pr-0.5">
                <AllocationDetail minimum={preview.cycle.minimum_borrowing_amount} method={allocationMethod} allocation={selectedAllocation} onClose={() => setSelectedAllocation(null)} />
              </div>
            ) : null}
          </Modal>

          {activeTab === "preview" ? (
            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Allocation Preview</h2>
                <Badge text={ALLOCATION_METHODS.find((item) => item.value === allocationMethod)?.label} tone="blue" />
              </div>
              <AllocationCards allocations={rows} selectedAllocation={selectedAllocation} onSelect={setSelectedAllocation} />
              <div className="common-interest-desktop-table">
                <DataTable
                  columns={["Member", "Borrowed", "Status", "Shortfall", "Weight", "Assigned Base", "Charge", "Action"]}
                  rows={rows.map((allocation) => [
                    memberName(allocation),
                    money(allocation.cumulativeBorrowed),
                    <Badge text={allocation.status} tone={statusTone(allocation.status)} />,
                    money(allocation.shortfall),
                    Number(allocation.weight || 0).toFixed(4),
                    money(allocation.assignedBase),
                    money(allocation.charge),
                    <Button type="button" variant="secondary" size="sm" onClick={() => setSelectedAllocation(allocation)}>View Details</Button>,
                  ])}
                  empty="No eligible allocations for the selected method."
                />
              </div>
            </section>
          ) : null}

          {activeTab === "compliance" ? (
            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Borrowing Compliance</h2>
              </div>
              <ComplianceCards method={allocationMethod} members={rows} />
              <div className="common-interest-desktop-table">
                <DataTable
                  columns={["Member", "Code", "Borrowed", "Status", "Shortfall", "Eligibility"]}
                  rows={rows.map((member) => [
                    memberName(member),
                    member.member_code || "-",
                    money(member.cumulativeBorrowed),
                    <Badge text={member.status} tone={statusTone(member.status)} />,
                    money(member.shortfall),
                    eligibility(member, allocationMethod),
                  ])}
                  empty="No active members found for this cycle."
                />
              </div>
            </section>
          ) : null}

          {activeTab === "run" ? (
            runError ? null : run?.data ? <RunDetail rows={rows} run={run} /> : (
              <EmptyState title="No posted run" message="Post the reviewed allocation to create common-interest assessment ledger transactions." />
            )
          ) : null}
        </>
      )}
    </Page>
  );
}

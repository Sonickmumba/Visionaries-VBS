import { money } from "../../utils/money.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Banknote, ClipboardCheck, FileText, PiggyBank, Receipt, RefreshCw, RotateCcw, Scale, Send, UploadCloud } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  CurrencyInput,
  DataTable,
  Pagination,
  EmptyState,
  MobileMetricCard,
  MobileScreenShell,
  MobileStepper,
  Modal,
  MobileStickyActionBar,
  MobileUploadCard,
  Select,
  Skeleton,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { chooseActiveMembership } from "./MemberDashboardPage.jsx";
import "../../styles/member-declaration.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";
const titleCase = (value) => String(value || "-").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());

export const MEMBER_DECLARATION_EMPTY_FORM = {
  savingsAmount: "",
  loanRequestAmount: "",
  loanTopUpAmount: "",
  principalRepaymentAmount: "",
  loanInterestRepaymentAmount: "",
  commonInterestPaymentAmount: "",
  otherObligationAmount: "",
  notes: "",
};

const amountFields = [
  ["savingsAmount", "Savings amount"],
  ["loanRequestAmount", "Loan request"],
  ["loanTopUpAmount", "Loan top-up"],
  ["principalRepaymentAmount", "Principal repayment"],
  ["loanInterestRepaymentAmount", "Loan interest repayment"],
  ["commonInterestPaymentAmount", "Common-interest payment"],
  ["otherObligationAmount", "Other obligation"],
];

const proofTypes = [
  ["savingsAmount", "SAVINGS_PAYMENT_PROOF", "Savings proof of payment"],
  ["principalRepaymentAmount", "PRINCIPAL_REPAYMENT_PROOF", "Principal repayment proof"],
  ["loanInterestRepaymentAmount", "LOAN_INTEREST_PAYMENT_PROOF", "Loan interest repayment proof"],
  ["commonInterestPaymentAmount", "COMMON_INTEREST_PAYMENT_PROOF", "Common-interest payment proof"],
];

const proofTypeLabels = Object.fromEntries(proofTypes.map(([, type, label]) => [type, label]));
const proofContentTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const proofMaxBytes = 5 * 1024 * 1024;

function statusTone(status) {
  if (status === "APPROVED") return "green";
  if (status === "SUBMITTED" || status === "LATE" || status === "DRAFT") return "amber";
  if (status === "MISSED" || status === "CANCELLED") return "red";
  return "blue";
}

function pickDefaultMonth(months = []) {
  return months.find((month) => month.status === "DECLARATION_PERIOD")
    || months.find((month) => month.status === "OPEN")
    || months.find((month) => month.status === "PAYOUT_PERIOD")
    || months[0]
    || null;
}

function amountError(value, label) {
  if (String(value ?? "").trim() === "") return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return `${label} must be a valid number.`;
  if (number < 0) return `${label} cannot be negative.`;
  return "";
}

function hasDeclarationActivity(form) {
  return amountFields.some(([key]) => Number(form[key] || 0) > 0) || Boolean(String(form.notes || "").trim());
}

function requiredProofTypes(form) {
  return proofTypes.filter(([field]) => Number(form[field] || 0) > 0).map(([, type]) => type);
}

function proofFileError(file) {
  if (!file) return "";
  if (!proofContentTypes.includes(file.type)) return "Use JPG, PNG, WEBP, or PDF.";
  if (file.size > proofMaxBytes) return "Proof must be 5 MB or less.";
  return "";
}

export function validateMemberDeclarationForm(form, { saveAsDraft = false, activeMembership = null, selectedMonth = null } = {}) {
  const errors = {};
  if (!activeMembership) errors.activeMembership = "You are not enrolled in an active cycle.";
  if (!selectedMonth) errors.selectedMonth = "Choose a cycle month.";
  amountFields.forEach(([key, label]) => {
    const error = amountError(form[key], label);
    if (error) errors[key] = error;
  });
  if (!saveAsDraft && !hasDeclarationActivity(form)) {
    errors.activity = "Enter at least one amount or a note before submitting. Use Save Draft for incomplete declarations.";
  }
  return errors;
}

export function memberDeclarationPayload({ form, activeMembership, selectedMonth, saveAsDraft = false }) {
  return {
    cycleId: activeMembership.cycle_id,
    cycleMonthId: selectedMonth.id,
    cycleMemberId: activeMembership.id,
    savingsAmount: Number(form.savingsAmount || 0),
    loanRequestAmount: Number(form.loanRequestAmount || 0),
    loanTopUpAmount: Number(form.loanTopUpAmount || 0),
    principalRepaymentAmount: Number(form.principalRepaymentAmount || 0),
    loanInterestRepaymentAmount: Number(form.loanInterestRepaymentAmount || 0),
    commonInterestPaymentAmount: Number(form.commonInterestPaymentAmount || 0),
    otherObligationAmount: Number(form.otherObligationAmount || 0),
    notes: form.notes || null,
    saveAsDraft,
  };
}

export async function submitMemberDeclaration({ form, activeMembership, selectedMonth, saveAsDraft = false, memberApi = api }) {
  const errors = validateMemberDeclarationForm(form, { saveAsDraft, activeMembership, selectedMonth });
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return memberApi("/declarations", {
    method: "POST",
    body: memberDeclarationPayload({ form, activeMembership, selectedMonth, saveAsDraft }),
  });
}

export async function uploadDeclarationProof({ declarationId, attachmentType, file, memberApi = api }) {
  const signatureResponse = await memberApi(`/declarations/${declarationId}/attachments/upload-signature`, {
    method: "POST",
    body: {
      attachmentType,
      filename: file.name,
      contentType: file.type,
      fileSizeBytes: file.size,
    },
  });
  const signature = signatureResponse.data;
  const formData = new FormData();
  Object.entries(signature.params).forEach(([key, value]) => formData.append(key, value));
  formData.append("file", file);

  const uploadResponse = await fetch(signature.uploadUrl, { method: "POST", body: formData });
  const uploaded = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok) throw new Error(uploaded.error?.message || "Payment proof upload failed.");

  return memberApi(`/declarations/${declarationId}/attachments`, {
    method: "POST",
    body: {
      attachmentType,
      expectedPublicId: signature.publicId,
      originalFilename: file.name,
      contentType: file.type,
      fileSizeBytes: file.size,
      cloudinary: {
        assetId: uploaded.asset_id,
        publicId: uploaded.public_id,
        resourceType: uploaded.resource_type || signature.resourceType,
        deliveryType: uploaded.type || signature.deliveryType,
        format: uploaded.format || null,
        version: uploaded.version || null,
        bytes: uploaded.bytes || file.size,
        secureUrl: uploaded.secure_url || null,
      },
    },
  });
}

export async function loadMemberDeclarationData({ memberApi = api } = {}) {
  const me = await memberApi("/auth/me");
  const activeMembership = chooseActiveMembership(me.cycleMemberships || []);
  if (!activeMembership) {
    return { me, activeMembership: null, cycleDetail: null, months: [], declarations: [], selectedMonth: null };
  }
  const [cycleDetail, declarationsResponse] = await Promise.all([
    memberApi(`/cycles/${activeMembership.cycle_id}`),
    memberApi("/declarations"),
  ]);
  const months = cycleDetail.months || [];
  const declarations = declarationsResponse.data || [];
  const pagination = declarationsResponse.pagination;
  // Keep the active form independent from the history page being viewed.
  const activeDeclarations = pagination?.totalPages > 1
    ? (await memberApi(`/declarations?cycleId=${activeMembership.cycle_id}&limit=250`)).data
    : declarations;
  return {
    me,
    activeMembership,
    cycleDetail,
    months,
    declarations,
    activeDeclarations,
    pagination,
    selectedMonth: pickDefaultMonth(months),
  };
}

function formFromDeclaration(declaration) {
  if (!declaration) return { ...MEMBER_DECLARATION_EMPTY_FORM };
  return {
    savingsAmount: String(Number(declaration.savings_amount || 0) || ""),
    loanRequestAmount: String(Number(declaration.loan_request_amount || 0) || ""),
    loanTopUpAmount: String(Number(declaration.loan_top_up_amount || 0) || ""),
    principalRepaymentAmount: String(Number(declaration.principal_repayment_amount || 0) || ""),
    loanInterestRepaymentAmount: String(Number(declaration.loan_interest_repayment_amount || 0) || ""),
    commonInterestPaymentAmount: String(Number(declaration.common_interest_payment_amount || 0) || ""),
    otherObligationAmount: String(Number(declaration.other_obligation_amount || 0) || ""),
    notes: declaration.notes || "",
  };
}

function FieldSummary({ label, value }) {
  return <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong><span className="break-words text-sm font-extrabold text-charcoal">{value}</span></div>;
}

function MemberDeclarationMobileHero({
  selectedMonth,
  declarationStatus,
  enteredSavings,
  enteredLoans,
  enteredRepayments,
  form,
  load,
  setPage,
}) {
  return (
    <section className="member-declaration-hero grid gap-3 rounded-b-[34px] bg-gradient-to-br from-forest to-emerald px-[14px] py-[14px] text-cream shadow-lift" aria-label="Declaration status summary">
      <div className="member-declaration-topbar grid min-h-[42px] grid-cols-[42px_1fr_42px] items-center gap-2">
        <button type="button" className="inline-grid h-[38px] w-[38px] place-items-center rounded-app border border-cream/20 bg-white/10 text-cream" aria-label="Back to dashboard" onClick={() => setPage?.("member-dashboard")}><ArrowLeft size={18} aria-hidden="true" /></button>
        <h1 className="m-0 text-center text-[17px] font-extrabold leading-tight text-cream">Declaration</h1>
        <button type="button" className="inline-grid h-[38px] w-[38px] place-items-center rounded-app border border-cream/20 bg-white/10 text-cream" aria-label="Refresh declaration" onClick={load}><RefreshCw size={18} aria-hidden="true" /></button>
      </div>
      <div className="member-declaration-hero-head flex items-center justify-between gap-3 rounded-mobile border border-mist bg-cream p-4 text-charcoal shadow-soft">
        <div>
          <span className="text-xs font-black uppercase text-charcoal/70">Monthly Declaration</span>
          <h2 className="mt-1 text-[28px] font-extrabold leading-tight text-forest">{titleCase(declarationStatus)}</h2>
        </div>
        <Badge text={selectedMonth ? `Month ${selectedMonth.month_number}` : "No month"} tone={statusTone(declarationStatus)} />
      </div>
      <p className="m-0 text-sm font-extrabold text-cream/90">{selectedMonth ? `${dateOnly(selectedMonth.declaration_window_start)} to ${dateOnly(selectedMonth.declaration_window_end)}` : "Select a month"}</p>
      <div className="member-declaration-hero-values grid grid-cols-2 gap-2.5">
        <FieldSummary label="Savings" value={money(enteredSavings)} />
        <FieldSummary label="Loans" value={money(enteredLoans)} />
        <FieldSummary label="Repayments" value={money(enteredRepayments)} />
        <FieldSummary label="Common Interest" value={money(form.commonInterestPaymentAmount)} />
      </div>
    </section>
  );
}

function monthLabel(month) {
  return month ? `Month ${month.month_number} - ${titleCase(month.status)}` : "No month selected";
}

function ProofUploadField({ type, existing, proofFiles, setProofFiles, errors, setErrors, closedDeclaration }) {
  return (
    <label className={`proof-upload ${errors[type] ? "has-error" : ""} grid min-w-0 gap-2 rounded-app border border-mist bg-cream p-3.5 ${errors[type] ? "border-alert" : ""}`}>
      <span className="flex items-center gap-2 text-sm font-extrabold text-charcoal"><UploadCloud size={17} aria-hidden="true" /> {proofTypeLabels[type]}</span>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        disabled={closedDeclaration}
        onChange={(event) => {
          const file = event.target.files?.[0] || null;
          setProofFiles((current) => ({ ...current, [type]: file }));
          if (errors[type]) setErrors((current) => ({ ...current, [type]: "" }));
        }}
      />
      <small className="break-words text-xs font-semibold text-charcoal/70">{proofFiles[type]?.name || existing?.original_filename || "JPG, PNG, WEBP, or PDF up to 5 MB"}</small>
      {existing ? <Badge text="Uploaded" tone="green" /> : null}
      {errors[type] ? <small className="field-error">{errors[type]}</small> : null}
    </label>
  );
}

function MobileProofUploadField({ type, existing, proofFiles, setProofFiles, errors, setErrors, closedDeclaration }) {
  const inputRef = useRef(null);
  const status = errors[type]
    || proofFiles[type]?.name
    || existing?.original_filename
    || "JPG, PNG, WEBP, or PDF up to 5 MB";

  return (
    <div className={errors[type] ? "mobile-proof has-error grid gap-1.5" : "mobile-proof grid gap-1.5"}>
      <MobileUploadCard
        label={proofTypeLabels[type]}
        fileName={proofFiles[type]?.name || existing?.original_filename}
        status={status}
        disabled={closedDeclaration}
        onChooseFile={() => inputRef.current?.click()}
      />
      <input
        ref={inputRef}
        className="mobile-proof-input"
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        disabled={closedDeclaration}
        onChange={(event) => {
          const file = event.target.files?.[0] || null;
          setProofFiles((current) => ({ ...current, [type]: file }));
          if (errors[type]) setErrors((current) => ({ ...current, [type]: "" }));
        }}
      />
      {existing ? <Badge text="Uploaded" tone="green" /> : null}
      {errors[type] ? <small className="field-error">{errors[type]}</small> : null}
    </div>
  );
}

const borrowingFields = new Set(["loanRequestAmount", "loanTopUpAmount"]);
const paymentFields = amountFields.filter(([key]) => !borrowingFields.has(key));

function SelectedProof({ file }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (proofFileError(file)) return;
    const link = URL.createObjectURL(file);
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [file]);
  return <span>{file.name} · Selected {url && <a href={url} target="_blank" rel="noopener noreferrer">View</a>}</span>;
}

function DeclarationReview({ form, month, membership, files, attachments, problems, onEdit, onSubmit, onDraft }) {
  const requests = amountFields.filter(([key]) => borrowingFields.has(key) && Number(form[key]) > 0);
  const proofs = new Set([...requiredProofTypes(form), ...Object.keys(files).filter(type => files[type])]);
  const total = paymentFields.reduce((sum, [key]) => sum + Number(form[key] || 0), 0);
  const issues = Object.values(problems);
  const row = ([key, label]) => (
    <div key={key}><dt>{label}</dt><dd>{money(form[key] || 0)}</dd></div>
  );
  return (
    <Modal open title="Monthly declaration" size="declaration-review" onClose={onEdit}
      footer={<>
        <Button type="button" disabled={issues.length > 0} onClick={onSubmit}>Confirm and submit</Button>
        <Button type="button" variant="secondary" onClick={onDraft}>Save draft</Button>
      </>}>
      <p>{membership.cycle_name} · {monthLabel(month)}</p>
      <MobileStepper steps={["Details", "Proof", "Review"]} active={2} label="Declaration review" />
      <h2>Review your payment</h2>
      {issues.length > 0 && <Alert tone="danger" title="Edit before submitting">
        {issues.map(issue => <p key={issue}>{issue}</p>)}
      </Alert>}
      <section>
        <div className="review-edit"><h3>Payment breakdown</h3><button type="button" onClick={onEdit}>Edit</button></div>
        <dl className="financial-breakdown">
          {paymentFields.map(row)}
          <div className="review-total"><dt>Total payment</dt><dd>{money(total)}</dd></div>
        </dl>
      </section>
      {requests.length > 0 && <section className="review-borrowing">
        <h3>Borrowing</h3>
        <dl className="financial-breakdown">{requests.map(row)}</dl>
        <p>Separate from your payment. Subject to administrator approval.</p>
      </section>}
      {proofs.size > 0 && <section>
        <h3>Proof of payment</h3>
        {[...proofs].map(type => {
          const existing = attachments.find(item => item.attachment_type === type);
          return <div key={type} className="review-proof">
            <strong>{proofTypeLabels[type]}</strong>
            {files[type] ? <SelectedProof file={files[type]} /> : existing ? (
              <span>{existing.original_filename} · Uploaded</span>
            ) : <span>Missing</span>}
          </div>;
        })}
      </section>}
      {form.notes && <section><h3>Notes</h3><p>{form.notes}</p></section>}
      <p>Confirm to send this declaration to the administrator for review.</p>
    </Modal>
  );
}

export function MemberDeclarationPage({
  setPage,
  memberApi = api,
  initialData = null,
}) {
  const [data, setData] = useState(initialData);
  const [selectedMonthId, setSelectedMonthId] = useState(initialData?.selectedMonth?.id || "");
  const [form, setForm] = useState(MEMBER_DECLARATION_EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(initialData === null);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState("");
  const [proofFiles, setProofFiles] = useState({});
  const [proofAttachments, setProofAttachments] = useState([]);
  const [proofLoading, setProofLoading] = useState(false);

  const months = data?.months || [];
  const selectedMonth = useMemo(
    () => months.find((month) => month.id === selectedMonthId) || data?.selectedMonth || null,
    [months, selectedMonthId, data?.selectedMonth],
  );
  const declarations = data?.declarations || [];
  const [historyBusy, setHistoryBusy] = useState(false);
  const history = data?.pagination;
  async function changeHistory(page) {
    setHistoryBusy(true);
    try {
      const response = await memberApi(`/declarations?page=${page}`);
      setData(previous => ({ ...previous, declarations: response.data, pagination: response.pagination }));
    } catch (err) { setError(err.message); }
    finally { setHistoryBusy(false); }
  }
  const historyPager = history?.totalPages > 1 && (
    <Pagination page={history.page} totalPages={history.totalPages} disabled={historyBusy} onPageChange={changeHistory} />
  );
  const currentDeclaration = (data?.activeDeclarations || declarations).find((declaration) => declaration.cycle_month_id === selectedMonth?.id) || null;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const next = await loadMemberDeclarationData({ memberApi });
      setData(next);
      setSelectedMonthId(next.selectedMonth?.id || "");
    } catch (err) {
      setError(err.message || "Could not load declaration data.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialData === null) load();
  }, []);

  useEffect(() => {
    setReviewing(false);
    setForm(formFromDeclaration(currentDeclaration));
    setProofFiles({});
    setErrors({});
    setMessage("");
  }, [currentDeclaration?.id, selectedMonth?.id]);

  useEffect(() => {
    let active = true;
    async function loadProofs() {
      if (!currentDeclaration?.id) {
        setProofLoading(false);
        setProofAttachments([]);
        return;
      }
      setProofLoading(true);
      try {
        const response = await memberApi(`/declarations/${currentDeclaration.id}/attachments`);
        if (active) setProofAttachments(response.data || []);
      } catch {
        if (active) setProofAttachments([]);
      } finally {
        if (active) setProofLoading(false);
      }
    }
    loadProofs();
    return () => {
      active = false;
    };
  }, [currentDeclaration?.id, memberApi]);

  function updateForm(key) {
    return (value) => {
      setForm((current) => ({ ...current, [key]: value }));
      if (errors[key] || errors.activity) {
        setErrors((current) => ({ ...current, [key]: "", activity: "" }));
      }
    };
  }

  function validationProblems(saveAsDraft) {
    const proofErrors = validateMemberDeclarationForm(form, { saveAsDraft, activeMembership, selectedMonth });
    Object.entries(proofFiles).forEach(([type, file]) => {
      const error = proofFileError(file);
      if (error) proofErrors[type] = error;
    });
    if (!saveAsDraft) {
      requiredProofTypes(form).forEach((type) => {
        const hasExisting = proofAttachments.some((attachment) => attachment.attachment_type === type);
        if (!proofFiles[type] && !hasExisting) proofErrors[type] = `${proofTypeLabels[type]} is required.`;
      });
    }
    return proofErrors;
  }

  function review() {
    setErrors(validationProblems(false));
    setReviewing(true);
  }

  async function save(saveAsDraft) {
    if (saving || (!saveAsDraft && !reviewing)) return;
    setReviewing(false);
    setSaving(saveAsDraft ? "draft" : "submit");
    setError("");
    setMessage("");
    setErrors({});
    try {
      const proofErrors = validationProblems(saveAsDraft);
      if (Object.keys(proofErrors).length) {
        setErrors(proofErrors);
        return;
      }

      const response = await submitMemberDeclaration({
        form,
        activeMembership: data?.activeMembership,
        selectedMonth,
        saveAsDraft,
        memberApi,
      });
      const savedDeclaration = response.data || response;
      const filesToUpload = Object.entries(proofFiles).filter(([, file]) => file);
      for (const [attachmentType, file] of filesToUpload) {
        await uploadDeclarationProof({
          declarationId: savedDeclaration.id,
          attachmentType,
          file,
          memberApi,
        });
      }
      setProofFiles({});
      setMessage(saveAsDraft ? "Declaration draft saved." : "Declaration submitted for admin review.");
      await load();
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(err.message || "Declaration could not be saved.");
    } finally {
      setSaving("");
    }
  }

  function clearForm() {
    setForm({ ...MEMBER_DECLARATION_EMPTY_FORM });
    setProofFiles({});
    setErrors({});
    setError("");
    setMessage("");
  }

  const activeMembership = data?.activeMembership;
  const closedDeclaration = ["APPROVED", "CANCELLED", "MISSED"].includes(currentDeclaration?.status);
  const declarationStatus = currentDeclaration?.status || "NEW";
  const visibleProofTypes = requiredProofTypes(form);
  const enteredSavings = Number(form.savingsAmount || 0);
  const enteredLoans = Number(form.loanRequestAmount || 0) + Number(form.loanTopUpAmount || 0);
  const enteredRepayments = Number(form.principalRepaymentAmount || 0) + Number(form.loanInterestRepaymentAmount || 0);

  return (
    <Page
      className="member-declaration-page grid gap-0"
      title="My Declaration"
      actions={(
        <>
          <Button type="button" icon={Send} onClick={review} disabled={loading || Boolean(saving) || proofLoading || !activeMembership || closedDeclaration} loading={saving === "submit"}>Review declaration</Button>
          <Button type="button" variant="secondary" icon={FileText} onClick={() => save(true)} disabled={loading || Boolean(saving) || proofLoading || !activeMembership || closedDeclaration} loading={saving === "draft"}>Save Draft</Button>
          <Button type="button" variant="secondary" icon={RotateCcw} onClick={clearForm} disabled={loading || Boolean(saving) || closedDeclaration}>Clear</Button>
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={load} disabled={Boolean(saving)} loading={loading}>Refresh</Button>
        </>
      )}
    >
      {reviewing && activeMembership && !closedDeclaration && (
        <DeclarationReview form={form} month={selectedMonth} membership={activeMembership}
          files={proofFiles} attachments={proofAttachments} problems={errors}
          onEdit={() => setReviewing(false)} onDraft={() => save(true)} onSubmit={() => save(false)} />
      )}
      {error ? <Alert tone="danger" title="Declaration failed">{error}</Alert> : null}
      {errors.activity ? <Alert tone="danger" title="Declaration needs activity">{errors.activity}</Alert> : null}
      {message ? <Alert tone="success" title="Declaration saved">{message}</Alert> : null}

      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : !activeMembership ? (
        <EmptyState title="No active cycle membership" message="Ask an administrator to enroll you into an active cycle before submitting declarations." />
      ) : (
        <>
          <div className="member-declaration-mobile">
            <MobileScreenShell>
              <MemberDeclarationMobileHero
                selectedMonth={selectedMonth}
                declarationStatus={declarationStatus}
                enteredSavings={enteredSavings}
                enteredLoans={enteredLoans}
                enteredRepayments={enteredRepayments}
                form={form}
                load={load}
                setPage={setPage}
              />

              <MobileStepper
                active={closedDeclaration ? 2 : currentDeclaration ? 1 : 0}
                steps={["Prepare", "Review", "Admin"]}
                label="Declaration progress"
              />

              <Alert tone="info" title="Loan requests are always open">
                Loan requests and top-ups may be submitted on any day in the selected month. Other payments still follow the declaration window.
              </Alert>

              {closedDeclaration ? <Alert tone="info" title="Declaration is closed">Approved, missed, or cancelled declarations cannot be replaced from the member portal.</Alert> : null}

              <section className="member-mobile-section">
                <div className="member-mobile-section-head flex items-center justify-between gap-3">
                  <h2 className="text-base font-extrabold text-charcoal">Month Context</h2>
                  <Badge text={titleCase(declarationStatus)} tone={statusTone(declarationStatus)} />
                </div>
                <div className="member-mobile-position grid gap-2.5">
                  <Select
                    label="Cycle month"
                    value={selectedMonthId}
                    onChange={setSelectedMonthId}
                    options={months.map((month) => ({ value: month.id, label: monthLabel(month) }))}
                    placeholder="Select month"
                    error={errors.selectedMonth}
                  />
                  <FieldSummary label="Savings Cap" value={money(activeMembership.savings_cap)} />
                  <FieldSummary label="Minimum Borrowing" value={money(activeMembership.minimum_borrowing_amount)} />
                  <FieldSummary label="Cycle" value={activeMembership.cycle_name || "-"} />
                </div>
              </section>

              <section className="member-mobile-section">
                <div className="member-mobile-section-head flex items-center justify-between gap-3">
                  <h2 className="text-base font-extrabold text-charcoal">Amounts</h2>
                  <Badge text={currentDeclaration ? "Existing Record" : "New Record"} tone={currentDeclaration ? "amber" : "blue"} />
                </div>
                <div className="member-declaration-mobile-summary grid grid-cols-2 gap-2.5" aria-label="Declaration amount summary">
                  <MobileMetricCard label="Savings" value={money(enteredSavings)} note="Requires proof when submitted" icon={PiggyBank} />
                  <MobileMetricCard label="Loans" value={money(enteredLoans)} note="Request or top-up" icon={Banknote} tone="blue" />
                  <MobileMetricCard label="Repayments" value={money(enteredRepayments)} note="Principal plus interest" icon={Receipt} tone="amber" />
                  <MobileMetricCard label="Common Interest" value={money(form.commonInterestPaymentAmount)} note="Payment declaration" icon={Scale} tone="purple" />
                </div>
                <div className="member-declaration-mobile-form mt-2.5 grid gap-2.5">
                  <CurrencyInput label="Savings amount" value={form.savingsAmount} onChange={updateForm("savingsAmount")} error={errors.savingsAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Loan request" value={form.loanRequestAmount} onChange={updateForm("loanRequestAmount")} error={errors.loanRequestAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Loan top-up" value={form.loanTopUpAmount} onChange={updateForm("loanTopUpAmount")} error={errors.loanTopUpAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Principal repayment" value={form.principalRepaymentAmount} onChange={updateForm("principalRepaymentAmount")} error={errors.principalRepaymentAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Loan interest repayment" value={form.loanInterestRepaymentAmount} onChange={updateForm("loanInterestRepaymentAmount")} error={errors.loanInterestRepaymentAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Common-interest payment" value={form.commonInterestPaymentAmount} onChange={updateForm("commonInterestPaymentAmount")} error={errors.commonInterestPaymentAmount} disabled={closedDeclaration} />
                  <CurrencyInput label="Other obligation" value={form.otherObligationAmount} onChange={updateForm("otherObligationAmount")} error={errors.otherObligationAmount} disabled={closedDeclaration} />
                  <Textarea label="Notes" value={form.notes} onChange={updateForm("notes")} rows={3} placeholder="Optional declaration note" disabled={closedDeclaration} />
                </div>
              </section>

              {visibleProofTypes.length ? (
                <section className="member-mobile-section">
                  <div className="member-mobile-section-head flex items-center justify-between gap-3">
                    <h2 className="text-base font-extrabold text-charcoal">Proof of Payment</h2>
                    <Badge text={proofLoading ? "Loading proofs" : `${proofAttachments.length} uploaded`} tone="blue" />
                  </div>
                  <div className="member-mobile-list grid gap-2.5">
                    {visibleProofTypes.map((type) => (
                      <MobileProofUploadField
                        key={type}
                        type={type}
                        existing={proofAttachments.find((attachment) => attachment.attachment_type === type)}
                        proofFiles={proofFiles}
                        setProofFiles={setProofFiles}
                        errors={errors}
                        setErrors={setErrors}
                        closedDeclaration={closedDeclaration}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="member-mobile-section">
                <div className="member-mobile-section-head flex items-center justify-between gap-3">
                  <h2 className="text-base font-extrabold text-charcoal">History</h2>
                  <Badge text={`${history?.total ?? declarations.length} records`} tone="blue" />
                </div>
                <div className="member-mobile-list grid gap-2.5">
                  {historyPager}
                  {declarations.length ? declarations.map((declaration) => (
                    <article key={declaration.id} className="member-mobile-history-card flex items-center justify-between gap-2.5 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
                      <div className="grid min-w-0 gap-1">
                        <strong>{declaration.month_number ? `Month ${declaration.month_number}` : dateOnly(declaration.submitted_at)}</strong>
                        <span>{dateOnly(declaration.submitted_at)}</span>
                      </div>
                      <div className="grid justify-items-end gap-1 text-right">
                        <strong>{money(Number(declaration.savings_amount || 0) + Number(declaration.loan_request_amount || 0) + Number(declaration.loan_top_up_amount || 0))}</strong>
                        <Badge text={titleCase(declaration.status)} tone={statusTone(declaration.status)} />
                      </div>
                    </article>
                  )) : <p className="muted">No declarations found.</p>}
                </div>
              </section>

              <MobileStickyActionBar
                primaryLabel="Review declaration"
                secondaryLabel="Save Draft"
                onPrimary={review}
                onSecondary={() => save(true)}
                primaryDisabled={loading || Boolean(saving) || proofLoading || !activeMembership || closedDeclaration}
                secondaryDisabled={loading || Boolean(saving) || proofLoading || !activeMembership || closedDeclaration}
                loading={saving === "submit"}
              />
            </MobileScreenShell>
          </div>

          <div className="member-declaration-desktop">
          <section className="panel member-declaration-context mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-charcoal">Declaration Window</h2>
              <Badge text={titleCase(declarationStatus)} tone={statusTone(declarationStatus)} />
            </div>
            <div className="form-grid three grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <Select
                label="Cycle month"
                value={selectedMonthId}
                onChange={setSelectedMonthId}
                options={months.map((month) => ({
                  value: month.id,
                  label: monthLabel(month),
                }))}
                placeholder="Select month"
                error={errors.selectedMonth}
              />
              <FieldSummary label="Cycle" value={activeMembership.cycle_name || "-"} />
              <FieldSummary label="Declaration Window" value={selectedMonth ? `${dateOnly(selectedMonth.declaration_window_start)} to ${dateOnly(selectedMonth.declaration_window_end)}` : "-"} />
              <FieldSummary label="Savings Cap" value={money(activeMembership.savings_cap)} />
              <FieldSummary label="Minimum Borrowing" value={money(activeMembership.minimum_borrowing_amount)} />
              <FieldSummary label="Existing Status" value={titleCase(declarationStatus)} />
            </div>
            <Alert tone="info" title="Loan requests are always open">
              Loan requests and top-ups may be submitted on any day in the selected month. Savings, repayments, loan-interest payments, common-interest payments, and other obligations still follow the declaration window.
            </Alert>
            {closedDeclaration ? <Alert tone="info" title="Declaration is closed">Approved, missed, or cancelled declarations cannot be replaced from the member portal.</Alert> : null}
          </section>

          <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-charcoal">Declaration Details</h2>
              <Badge text={currentDeclaration ? "Existing month record" : "New month record"} tone={currentDeclaration ? "amber" : "blue"} />
            </div>
            <div className="form-grid three grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <CurrencyInput label="Savings amount" value={form.savingsAmount} onChange={updateForm("savingsAmount")} error={errors.savingsAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Loan request" value={form.loanRequestAmount} onChange={updateForm("loanRequestAmount")} error={errors.loanRequestAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Loan top-up" value={form.loanTopUpAmount} onChange={updateForm("loanTopUpAmount")} error={errors.loanTopUpAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Principal repayment" value={form.principalRepaymentAmount} onChange={updateForm("principalRepaymentAmount")} error={errors.principalRepaymentAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Loan interest repayment" value={form.loanInterestRepaymentAmount} onChange={updateForm("loanInterestRepaymentAmount")} error={errors.loanInterestRepaymentAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Common-interest payment" value={form.commonInterestPaymentAmount} onChange={updateForm("commonInterestPaymentAmount")} error={errors.commonInterestPaymentAmount} disabled={closedDeclaration} />
              <CurrencyInput label="Other obligation" value={form.otherObligationAmount} onChange={updateForm("otherObligationAmount")} error={errors.otherObligationAmount} disabled={closedDeclaration} />
            </div>
            <Textarea label="Notes" value={form.notes} onChange={updateForm("notes")} rows={3} placeholder="Optional declaration note" disabled={closedDeclaration} />
          </section>

          {visibleProofTypes.length ? (
            <section className="panel payment-proof-panel mt-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="text-lg font-extrabold text-charcoal">Proof of Payment</h2>
                <Badge text={proofLoading ? "Loading proofs" : `${proofAttachments.length} uploaded`} tone="blue" />
              </div>
              <div className="proof-grid grid gap-3 md:grid-cols-2">
                {visibleProofTypes.map((type) => {
                  const existing = proofAttachments.find((attachment) => attachment.attachment_type === type);
                  return (
                    <ProofUploadField
                      key={type}
                      type={type}
                      existing={existing}
                      proofFiles={proofFiles}
                      setProofFiles={setProofFiles}
                      errors={errors}
                      setErrors={setErrors}
                      closedDeclaration={closedDeclaration}
                    />
                  );
                })}
              </div>
            </section>
          ) : null}

          <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-charcoal">My Declaration History</h2>
              <Badge text={`${history?.total ?? declarations.length} records`} tone="blue" />
            </div>
            {historyPager}
            <DataTable
              columns={["Month", "Submitted", "Savings", "Loan Request", "Repayments", "Common Interest", "Status"]}
              rows={declarations.map((declaration) => [
                declaration.month_number ? `Month ${declaration.month_number}` : dateOnly(declaration.submitted_at),
                dateOnly(declaration.submitted_at),
                money(declaration.savings_amount),
                money(Number(declaration.loan_request_amount || 0) + Number(declaration.loan_top_up_amount || 0)),
                money(Number(declaration.principal_repayment_amount || 0) + Number(declaration.loan_interest_repayment_amount || 0)),
                money(declaration.common_interest_payment_amount),
                <Badge text={titleCase(declaration.status)} tone={statusTone(declaration.status)} />,
              ])}
              empty="No declarations found."
            />
          </section>

          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" icon={ClipboardCheck} onClick={() => setPage?.("member-dashboard")}>Back to Dashboard</Button>
          </div>
          </div>
        </>
      )}
    </Page>
  );
}

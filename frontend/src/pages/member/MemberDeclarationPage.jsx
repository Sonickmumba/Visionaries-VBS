import { useNotificationReady } from "../../contexts/NotificationDestination.jsx";
import { money } from "../../utils/money.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FileCheck, ArrowLeft, Banknote, ClipboardCheck, FileText, PiggyBank, Receipt, RefreshCw, RotateCcw, Scale, Send, UploadCloud } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  CurrencyInput,
  DataTable,
  Pagination,
  EmptyState,

  MobileScreenShell,
  MobileStepper,
  Modal,
  MobileStickyActionBar,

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
  if (!file.size) return "Select a non-empty file.";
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

export async function uploadDeclarationProof({ declarationId, attachmentType, file, memberApi = api, pending }) {
  if (pending?.confirmation) return memberApi(pending.url, pending.confirmation);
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

  const url = `/declarations/${declarationId}/attachments`;
  const confirmation = {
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
  };
  // Retry a lost acknowledgement with the same public ID, never a second declaration.
  if (pending) Object.assign(pending, { url, confirmation });
  return memberApi(url, confirmation);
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
        <button type="button" className="inline-grid h-[38px] w-[38px] place-items-center rounded-app border border-cream/20 bg-white/10 text-cream" aria-label="Refresh declaration" disabled={!load} onClick={load}><RefreshCw size={18} aria-hidden="true" /></button>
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
  const input = useRef(null);
  return (
    <label className={`proof-upload ${errors[type] ? "has-error" : ""} grid min-w-0 gap-2 rounded-app border border-mist bg-cream p-3.5 ${errors[type] ? "border-alert" : ""}`}>
      <span className="flex items-center gap-2 text-sm font-extrabold text-charcoal"><UploadCloud size={17} aria-hidden="true" /> {proofTypeLabels[type]}</span>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        disabled={closedDeclaration}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setProofFiles((current) => ({ ...current, [type]: file }));
          if (errors[type]) setErrors((current) => ({ ...current, [type]: "" }));
        }}
      />
      {proofFiles[type] && <button type="button" onClick={() => { input.current.value = ""; setProofFiles(current => ({ ...current, [type]: null })); setErrors(current => ({...current,[type]:""})); }}>Remove selection</button>}
      <small className="break-words text-xs font-semibold text-charcoal/70">{proofFiles[type]?.name || existing?.original_filename || "JPG, PNG, WEBP, or PDF up to 5 MB"}</small>
      {existing && !proofFiles[type] ? <Badge text="Uploaded" tone="green" /> : null}
      {errors[type] ? <small className="field-error">{errors[type]}</small> : null}
    </label>
  );
}

const borrowingFields = new Set(["loanRequestAmount", "loanTopUpAmount"]);
const paymentFields = ["savingsAmount", "loanInterestRepaymentAmount", "principalRepaymentAmount",
  "commonInterestPaymentAmount", "otherObligationAmount"].map(key => amountFields.find(field => field[0] === key));

function SelectedProof({ file }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (proofFileError(file) || !URL.createObjectURL) return;
    const link = URL.createObjectURL(file);
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [file]);
  return <span>{file.name} · Selected {url && <a href={url} target="_blank" rel="noopener noreferrer">View</a>}</span>;
}

function DeclarationReview({ proofOnly, form, month, membership, files, attachments, monthCount, memberApi, problems, onEdit, onSubmit, onDraft }) {
  const requests = amountFields.filter(([key]) => borrowingFields.has(key) && Number(form[key]) > 0);
  const proofs = new Set(requiredProofTypes(form));
  const total = paymentFields.reduce((sum, [key]) => sum + Number(form[key] || 0), 0);
  const [viewError, setViewError] = useState("");
  async function viewProof(id) {
    try {
      const response = await memberApi(`/declarations/attachments/${id}/download-url`);
      window.open(response.data.url, "_blank", "noopener,noreferrer");
    } catch { setViewError("Could not open this proof. Try again."); }
  }
  const issues = Object.values(problems);
  const [expanded, setExpanded] = useState(false);
  const bundle = proofs.size > 1 && !issues.length;
  const labels = { savingsAmount:"Savings deposit", loanInterestRepaymentAmount:"Loan interest",
    principalRepaymentAmount:"Loan principal", commonInterestPaymentAmount:"Common interest", loanRequestAmount:"New loan request" };
  const row = ([key, label]) => (
    <div key={key}><dt>{labels[key] || label}</dt><dd>{money(form[key] || 0)}</dd></div>
  );
  return (
    <Modal open title="Monthly declaration" size="declaration-review" onClose={onEdit}
      footer={<>
        <Button type="button" disabled={issues.length > 0} onClick={onSubmit}>{proofOnly ? "Attach proofs" : "Confirm and submit"}<ArrowRight size={18} aria-hidden="true" /></Button>
        {onDraft && <Button type="button" variant="secondary" onClick={onDraft}>Save draft and exit</Button>}
      </>}>
      <p className="review-month">{month.period_start ? new Date(month.period_start).toLocaleDateString("en-GB", {month:"long", year:"numeric", timeZone:"UTC"}) : membership.cycle_name} · Month {month.month_number}{monthCount ? " of " + monthCount : ""}</p>
      <ol className="review-steps" aria-label="Declaration review">
        <li>✓ Details</li><li>{issues.length ? "2." : "✓"} Proof</li><li aria-current="step">3. Review</li>
      </ol>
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

        <dl className="financial-breakdown">{requests.map(row)}</dl>
        <p>Separate from your payment. Subject to administrator approval.</p>
      </section>}
      {proofs.size > 0 && <section>
        {viewError && <p role="alert">{viewError}</p>}
        {bundle && <button type="button" className="proof-bundle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <FileCheck size={20} aria-hidden="true" />
          <span><strong>Payment proofs attached</strong><small>{proofs.size} files · {[...proofs].some(type => files[type]) ? "Selected for review" : "Uploaded"}</small></span>
          <b>{expanded ? "Hide" : "View"}</b>
        </button>}
        {(!bundle || expanded) && [...proofs].map(type => {
          const existing = attachments.find(item => item.attachment_type === type);
          return <div key={type} className="review-proof">
            <FileCheck size={20} aria-hidden="true" /><strong>{proofTypeLabels[type]}</strong>
            {files[type] ? <SelectedProof file={files[type]} /> : existing ? (
              <span>{existing.original_filename} · Uploaded {existing.id && <button type="button" onClick={() => viewProof(existing.id)}>View</button>}</span>
            ) : <span>Missing</span>}
          </div>;
        })}
      </section>}
      {form.notes && <section><h3>Notes</h3><p>{form.notes}</p></section>}
      <p className="review-notice">{proofOnly ? "These files will be added to your existing declaration." : "Your declaration will be sent to the administrator for review."}</p>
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
  useNotificationReady(!loading && !error && Boolean(data));
  const [proofStep, setProofStep] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState("");
  const [proofFiles, setProofFiles] = useState({});
  const [proofAttachments, setProofAttachments] = useState([]);
  const [recovery, setRecovery] = useState(null);
  useEffect(() => {
    if (!recovery) return;
    const warn = event => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recovery]);
  const [revision, setRevision] = useState(0);
  const [proofError, setProofError] = useState("");
  const savingRef = useRef(false);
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

  async function load(retainMonth = false) {
    setLoading(true);
    setError("");
    try {
      const next = await loadMemberDeclarationData({ memberApi });
      setData(next);
      setRevision(n => n + 1);
      setSelectedMonthId(retainMonth === true && next.months.some(m => m.id === selectedMonthId) ? selectedMonthId : next.selectedMonth?.id || "");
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
    setProofStep(false);
    setForm(formFromDeclaration(currentDeclaration));
    setProofFiles({});
    setErrors({});
  }, [currentDeclaration?.id, selectedMonth?.id]);

  useEffect(() => {
    let active = true;
    async function loadProofs() {
      setProofAttachments([]);
      setProofError("");
      if (!currentDeclaration?.id) {
        setProofLoading(false);
        return;
      }
      setProofLoading(true);
      try {
        const response = await memberApi(`/declarations/${currentDeclaration.id}/attachments`);
        if (active) setProofAttachments(response.data || []);
      } catch {
        if (active) setProofError("Could not verify existing proofs. Refresh before submitting.");
      } finally {
        if (active) setProofLoading(false);
      }
    }
    loadProofs();
    return () => {
      active = false;
    };
  }, [currentDeclaration?.id, memberApi, revision]);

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
      if (!visibleProofTypes.includes(type)) return;
      const error = proofFileError(file);
      if (error) proofErrors[type] = error;
    });
    if (!saveAsDraft) {
      if (proofError) proofErrors.proof = proofError;
      requiredProofTypes(form).forEach((type) => {
        const hasExisting = accepted.some((attachment) => attachment.attachment_type === type);
        if (!proofFiles[type] && !hasExisting) proofErrors[type] = `${proofTypeLabels[type]} is required.`;
      });
    }
    return proofErrors;
  }

  function review() {
    setErrors(validationProblems(false));
    setReviewing(true);
  }

  async function sendProofs(batch) {
    const { id, jobs, draft, exit } = batch;
    setError("");
    setSaving("proof");
    let completed = batch.completed;
    try {
      for (; completed < jobs.length; completed++) {
        setRecovery({ ...batch, completed });
        const job = jobs[completed];
        const result = await uploadDeclarationProof({ declarationId: id, ...job, memberApi, pending: job });
        if (!result?.data?.id) throw new Error("Unconfirmed proof");
      }
    } catch {
      setRecovery({ ...batch, completed });
      setError("Declaration saved. Proof incomplete. Retry the remaining files here without resubmitting.");
      return;
    } finally {
      setSaving("");
    }
    setRecovery(null);
    setProofFiles({});
    setMessage((draft ? "Declaration draft saved." : batch.proofOnly ? "Existing declaration retained." : "Declaration submitted for admin review.") +
      (jobs.length ? " All selected proofs confirmed." : ""));
    if (exit && setPage) setPage("member-dashboard");
    else await load(true);
  }

  async function retryProofs() {
    if (!recovery || savingRef.current) return;
    savingRef.current = true;
    try { await sendProofs(recovery); }
    finally { savingRef.current = false; }
  }

  async function save(saveAsDraft, exit = false) {
    if ((saveAsDraft && !draftAllowed) || savingRef.current || recovery || closedDeclaration || (!saveAsDraft && !reviewing)) return;
    savingRef.current = true;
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

      const response = !saveAsDraft && proofOnly ? { data: currentDeclaration } : await submitMemberDeclaration({
        form,
        activeMembership: data?.activeMembership,
        selectedMonth,
        saveAsDraft,
        memberApi,
      });
      const savedDeclaration = response.data || response;
      if (!savedDeclaration.id) throw new Error("Save reference unavailable. Refresh and verify the record before continuing.");
      const jobs = visibleProofTypes.filter(type => proofFiles[type])
        .map(attachmentType => ({ attachmentType, file: proofFiles[attachmentType] }));
      await sendProofs({ id: savedDeclaration.id, jobs, completed: 0, draft: saveAsDraft, exit, proofOnly });
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError(err.message || "Declaration could not be saved.");
    } finally {
      savingRef.current = false;
      setSaving("");
    }
  }

  function clearForm() {
    setProofStep(false);
    setForm({ ...MEMBER_DECLARATION_EMPTY_FORM });
    setProofFiles({});
    setErrors({});
    setError("");
    setMessage("");
  }

  const activeMembership = data?.activeMembership;
  const rosterEntry = data?.cycleDetail?.members?.find(m => m.id === activeMembership?.id);
  const nextChange = rosterEntry?.participation_history?.find(e => e.from_month > selectedMonth?.month_number);
  const participation = nextChange?.previous_status ?? rosterEntry?.status ?? activeMembership?.status;
  const pendingExit = rosterEntry?.exit_pending_from && selectedMonth?.month_number >= rosterEntry.exit_pending_from;
  const settlementOnly = pendingExit || participation === "INACTIVE" || participation === "REMOVED";
  const closedDeclaration = selectedMonth?.status === "LOCKED" || ["APPROVED", "CANCELLED", "MISSED"].includes(currentDeclaration?.status);
  const declarationStatus = currentDeclaration?.status || "NEW";
  const visibleProofTypes = requiredProofTypes(form);
  // The server returns newest first. A rejected replacement must not revive an older proof.
  const latestProofs = useMemo(() => {
    const latest = new Map();
    for (const file of proofAttachments) {
      if (!latest.has(file.attachment_type)) latest.set(file.attachment_type, file);
    }
    return [...latest.values()];
  }, [proofAttachments]);
  const accepted = latestProofs.filter(file => ["UPLOADED", "REVIEWED"].includes(file.status));
  const draftAllowed = !currentDeclaration || currentDeclaration.status === "DRAFT";
  const original = formFromDeclaration(currentDeclaration);
  const proofOnly = ["SUBMITTED", "LATE"].includes(currentDeclaration?.status)
    && visibleProofTypes.some(type => proofFiles[type])
    && Object.keys(original).every(key => form[key] === original[key]);
  const disabled = closedDeclaration || Boolean(saving) || Boolean(recovery);
  const payment = paymentFields.reduce((sum, [key]) => sum + Number(form[key] || 0), 0);
  const previous = selectedMonth?.previous_loan;
  const remaining = previous == null ? null : Math.max(0, Number(previous) - Number(form.principalRepaymentAmount || 0));
  function moveToProof(next) {
    setProofStep(next);
    requestAnimationFrame(() => {
      const heading = document.querySelector(".payment-journey h2");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ block: "start" });
    });
  }
  const enteredSavings = Number(form.savingsAmount || 0);
  const enteredLoans = Number(form.loanRequestAmount || 0) + Number(form.loanTopUpAmount || 0);
  const enteredRepayments = Number(form.principalRepaymentAmount || 0) + Number(form.loanInterestRepaymentAmount || 0);

  return (
    <Page
      className="member-declaration-page grid gap-0"
      title="My Declaration"
      actions={(
        <>
          <Button type="button" icon={Send} onClick={review} disabled={loading || disabled || proofLoading || !activeMembership || closedDeclaration} loading={saving === "submit"}>Review declaration</Button>
          <Button type="button" variant="secondary" icon={FileText} onClick={() => save(true)} disabled={!draftAllowed || loading || disabled || proofLoading || !activeMembership || closedDeclaration} loading={saving === "draft"}>Save Draft</Button>
          <Button type="button" variant="secondary" icon={RotateCcw} onClick={clearForm} disabled={loading || disabled}>Clear</Button>
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={load} disabled={Boolean(saving || recovery)} loading={loading}>Refresh</Button>
        </>
      )}
    >
      {reviewing && activeMembership && !closedDeclaration && (
        <DeclarationReview proofOnly={proofOnly} form={form} month={selectedMonth} membership={activeMembership}
          files={proofFiles} attachments={accepted} monthCount={months.length} memberApi={memberApi} problems={errors}
          onEdit={() => { setReviewing(false); setProofStep(false); }} onDraft={draftAllowed ? () => save(true, true) : null} onSubmit={() => save(false)} />
      )}
      {proofError && <Alert tone="danger" title="Proof unavailable">{proofError}</Alert>}
      {recovery && <section className="proof-progress" role="status">
        <strong>{recovery.draft ? "Draft" : "Declaration"} saved · {recovery.id}</strong>
        <progress value={recovery.completed} max={recovery.jobs.length || 1} />
        <p>{recovery.completed} of {recovery.jobs.length} proofs confirmed</p>
        {recovery.jobs.map((job,i) => <p key={job.attachmentType}>{job.file.name} · {i < recovery.completed ? "Confirmed" :
          i === recovery.completed && saving ? "Uploading" : "Pending"}</p>)}
        {!saving && <Button type="button" onClick={retryProofs}>Retry remaining proofs</Button>}
      </section>}
      {error ? <Alert tone="danger" title={recovery ? "Upload interrupted" : "Declaration failed"}>{error}</Alert> : null}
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
                load={saving || recovery ? undefined : load}
                setPage={setPage}
              />

            </MobileScreenShell>
          </div>
          <section className="panel member-declaration-context mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-charcoal">Declaration Window</h2>
              <Badge text={titleCase(declarationStatus)} tone={statusTone(declarationStatus)} />
            </div>
            <div className="form-grid three grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <Select
                label="Cycle month"
                value={selectedMonthId}
                disabled={Boolean(saving || recovery)} onChange={id => {
                  if (!id || id === selectedMonthId) return;
                  if ((Object.values(proofFiles).some(Boolean) || Object.keys(original).some(key => form[key] !== original[key]))
                    && !window.confirm("Discard unsaved changes and switch month?")) return;
                  setMessage(""); setError(""); setSelectedMonthId(id);
                }}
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
            {settlementOnly ? <Alert tone="info" title="Repayments only">
              {pendingExit ? "Exit pending settlement. Interest and penalties continue. " : ""}You can settle existing obligations. Savings and new borrowing are unavailable for this month.
            </Alert> : <Alert tone="info" title="Loan requests are always open">
              Loan requests and top-ups may be submitted on any day in the selected month. Savings, repayments, loan-interest payments, common-interest payments, and other obligations still follow the declaration window.
            </Alert>}
            {closedDeclaration ? <Alert tone="info" title="Declaration is closed">Locked months and approved, missed or cancelled declarations cannot be edited.</Alert> : null}
          </section>

          <div className="declaration-live" aria-label="Declaration amount summary" aria-live="polite">
            <div>Payment<strong>{money(payment)}</strong></div>
            <div>Borrowing<strong>{money(enteredLoans)}</strong></div>
            <div>Prior debt after principal<strong>{money(remaining)}</strong></div>
          </div>
          <section className="panel payment-journey">
            <MobileStepper steps={["Details", "Proof", "Review"]} active={proofStep ? 1 : 0} label="Declaration progress" />
            {!proofStep ? <>
              <h2 tabIndex={-1}>Your obligations</h2>
              <p>Previous loan balance · {money(previous)}. The preview deducts only your proposed principal repayment.
                Current interest and penalties are not included.</p>
              <h3>Savings and repayments</h3>
              <div className="journey-fields">
                {paymentFields.map(([key,label]) => <CurrencyInput key={key} label={label} value={form[key]}
                  onChange={updateForm(key)} error={errors[key]} disabled={disabled || (settlementOnly && (key === "savingsAmount" || borrowingFields.has(key)))} />)}
              </div>
              <h3>Borrowing</h3>
              <p>Loan requests and top-ups are separate from your payment.</p>
              <div className="journey-fields">
                {amountFields.filter(([key]) => borrowingFields.has(key)).map(([key,label]) =>
                  <CurrencyInput key={key} label={label} value={form[key]} onChange={updateForm(key)} error={errors[key]} disabled={disabled || (settlementOnly && (key === "savingsAmount" || borrowingFields.has(key)))} />)}
              </div>
              <Textarea label="Notes" value={form.notes} onChange={updateForm("notes")} rows={3} disabled={disabled} />
            </> : <>
              <h2 tabIndex={-1}>Proof of payment</h2>
              {proofLoading ? <Skeleton lines={3} /> : !visibleProofTypes.length ? <p>No proof required for these entries.</p> :
                <div className="journey-fields">
                  {visibleProofTypes.map(type => <ProofUploadField key={type} type={type}
                    existing={accepted.find(file => file.attachment_type === type)}
                    proofFiles={proofFiles} setProofFiles={setProofFiles} errors={errors} setErrors={setErrors} closedDeclaration={disabled} />)}
                </div>}
              {latestProofs.filter(file => file.status === "REJECTED").map(file =>
                <p key={file.id}>{file.original_filename} · Rejected {file.rejection_reason || ""}</p>)}
              <Button variant="secondary" type="button" onClick={() => moveToProof(false)}>Back to details</Button>
            </>}
            <div className="journey-actions">
              {!proofStep ? <Button type="button" onClick={() => moveToProof(true)}>Continue to proof</Button> :
                <Button type="button" disabled={disabled || proofLoading} onClick={review}>Review declaration</Button>}
            </div>
          </section>
          <div className="member-declaration-mobile">
            <MobileStickyActionBar primaryLabel={proofStep ? "Review declaration" : "Continue to proof"}
              secondaryLabel="Save Draft" onPrimary={proofStep ? review : () => moveToProof(true)} onSecondary={() => save(true)}
              primaryDisabled={Boolean(saving || recovery || proofLoading || (proofStep && closedDeclaration))}
              secondaryDisabled={!draftAllowed || disabled || proofLoading} loading={saving === "submit"} />
          </div>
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
        </>
      )}
    </Page>
  );
}

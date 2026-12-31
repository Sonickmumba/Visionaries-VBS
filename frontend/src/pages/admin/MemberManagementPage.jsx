import { MembershipReconciliation } from "./MembershipReconciliation.jsx";
import { MemberImpact } from "./MemberImpact.jsx";
import "../../styles/member-cycles.css";
import { AdminButton, AdminOnly } from "../../contexts/WorkspaceRole.jsx";
import { money } from "../../utils/money.js";
import { MemberInvitation, MembershipApplications } from "./MembershipAccess.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  ClipboardList,
  Edit3,
  Mail,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Users,
} from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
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
import { DevEmailLink } from "../auth/DevEmailLink.jsx";
import "../../styles/members.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

const DEFAULT_FORM = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  memberCode: "",
  nationalId: "",
  address: "",
};

function memberName(member) {
  return `${member?.first_name || ""} ${member?.last_name || ""}`.trim() || "Member";
}

function initials(member) {
  return memberName(member)
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "M";
}

function hasActiveMembership(member) {
  return Boolean(member?.active_cycle_member_id || member?.active_cycle_member_status === "ACTIVE");
}

function EnrollmentButton({ member, onEnroll }) {
  const enrolled = hasActiveMembership(member);
  return (
    <AdminButton
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => onEnroll(member)}
      disabled={enrolled || member.is_active === false}
      className={enrolled ? "member-enrolled-button" : ""}
      title={enrolled ? `Enrolled${member?.active_cycle_name ? ` in ${member.active_cycle_name}` : ""}` : "Enroll in active cycle"}
    >
      {enrolled ? member.enrolled_current === false ? "Other cycle" : "Enrolled" : "Enroll"}
    </AdminButton>
  );
}

function badgeTone(status) {
  if (status === "APPROVED" || status === "ACTIVE") return "green";
  if (status === "SUBMITTED" || status === "LATE") return "amber";
  if (status === "MISSED" || status === "INACTIVE") return "red";
  return "gray";
}

function memberFormFromRecord(member) {
  if (!member) return { ...DEFAULT_FORM };
  return {
    firstName: member.first_name || "",
    lastName: member.last_name || "",
    phone: member.phone || "",
    email: member.email || "",
    memberCode: member.member_code || "",
    nationalId: member.national_id || "",
    address: member.address || "",
  };
}

function isBlank(value) {
  return String(value ?? "").trim() === "";
}

export function validateMemberForm(form, { editing = false } = {}) {
  const errors = {};
  if (isBlank(form.firstName)) errors.firstName = "First name is required.";
  if (isBlank(form.lastName)) errors.lastName = "Last name is required.";
  if (!isBlank(form.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.email = "Enter a valid email address.";
  return errors;
}

export function memberPayload(form, { editing = false } = {}) {
  const payload = {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    phone: isBlank(form.phone) ? null : form.phone.trim(),
    email: isBlank(form.email) ? null : form.email.trim().toLowerCase(),
    memberCode: isBlank(form.memberCode) ? null : form.memberCode.trim(),
    nationalId: isBlank(form.nationalId) ? null : form.nationalId.trim(),
    address: isBlank(form.address) ? null : form.address.trim(),
  };
  return payload;
}

export async function saveMemberForm({ form, selectedMember = null, memberApi = api }) {
  const editing = Boolean(selectedMember);
  const errors = validateMemberForm(form, { editing });
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  const payload = memberPayload(form, { editing });
  if (editing) return memberApi(`/members/${selectedMember.id}`, { method: "PATCH", body: payload });
  return memberApi("/members", { method: "POST", body: payload });
}

export async function enrollMemberInCycle({ memberId, cycleId, effectiveMonthId, memberApi = api }) {
  const errors = {};
  if (!memberId) errors.memberId = "Choose a member.";
  if (!cycleId) errors.cycleId = "Choose a cycle.";
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return memberApi("/members/enroll", { method: "POST", body: { memberId, cycleId, ...(effectiveMonthId && { effectiveMonthId }) } });
}

function Metric({ title, value, note, tone, icon }) {
  return <Card title={title} value={value} note={note} tone={tone} icon={icon} />;
}

function MemberForm({ form, setForm, errors, editing }) {
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <div className="member-form grid gap-3.5">
      <div className="form-grid two grid gap-3 md:grid-cols-2">
        <Field label="First name" value={form.firstName} onChange={set("firstName")} error={errors.firstName} required />
        <Field label="Last name" value={form.lastName} onChange={set("lastName")} error={errors.lastName} required />
        <Field label="Phone" value={form.phone} onChange={set("phone")} />
        <Field label="Email" type="email" value={form.email} onChange={set("email")} error={errors.email} disabled={editing} />
        <Field label="Member code" value={form.memberCode} onChange={set("memberCode")} />
        <Field label="National ID" value={form.nationalId} onChange={set("nationalId")} />
      </div>
      {!editing && form.email ? <p className="muted">A secure invitation will be sent so the member can verify their email and set a password.</p> : null}
      <Textarea label="Address" value={form.address} onChange={set("address")} rows={3} />
    </div>
  );
}

function MemberDetail({ memberApi, detail, tab, setTab, onBack, onEdit, onToggle }) {
  const member = detail?.data;
  const cycleMemberships = detail?.cycleMemberships || [];
  const stats = detail.overview || detail.declarationStats || {};
  const { savings, borrowed: loanIn, repayments, penalties } = stats;
  const current = cycleMemberships.filter(row => row.cycle_status === "ACTIVE");
  const [history, setHistory] = useState(null);
  const [page, setPage] = useState(1);
  const hasHistory = ["statement", "audit", "savings", "loans", "penalties", "declarations"].includes(tab);
  useEffect(() => {
    if (!hasHistory) return;
    let active = true;
    const url = tab === "audit" ? `/audit?entityTable=members&entityId=${member.id}&limit=20&page=${page}`
      : `/members/${member.id}?section=${tab}&page=${page}`;
    memberApi(url)
      .then(result => { if (active) setHistory(result); })
      .catch(error => { if (active) setHistory({ error: error.message || "Could not load history" }); });
    return () => { active = false; };
  }, [member.id, memberApi, tab, page, hasHistory]);
  function changePage(next) {
    setHistory(null);
    setPage(next);
  }
  const transactions = history?.data || [];
  const declarations = transactions;

  return (
    <Page
      title={member ? memberName(member) : "Member Detail"}
      className="member-detail-page"
      actions={(
        <>
          <Button type="button" variant="secondary" onClick={onBack}>Back</Button>
          <AdminButton type="button" variant="secondary" icon={Edit3} onClick={() => onEdit(member)}>Edit Member</AdminButton>
          <AdminButton type="button" variant="secondary" onClick={() => onToggle(member)}>
            Manage access
          </AdminButton>
        </>
      )}
    >
      <section className="member-detail-hero mb-4 grid items-center gap-3.5 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[auto_minmax(0,1fr)_auto]" aria-label="Member profile summary">
        <div className="member-avatar large grid h-[62px] w-[62px] place-items-center rounded-mobile bg-white/10 text-lg font-black text-gold" aria-hidden="true">{initials(member)}</div>
        <div>
          <span className="text-xs font-black uppercase text-cream">Member Profile</span>
          <h2 className="my-1 text-[26px] font-extrabold leading-tight text-cream">{memberName(member)}</h2>
          <p className="m-0 text-sm font-extrabold text-cream/85">{member?.member_code || "No member code"} · {member?.phone || "No phone"}</p>
        </div>
        <Badge text={member?.is_active ? "ACTIVE" : "INACTIVE"} tone={member?.is_active ? "green" : "red"} />
      </section>

      <div className="member-detail-mobile-actions mobile-only grid gap-2" aria-label="Member detail quick actions">
        <Button type="button" variant="secondary" onClick={onBack}>Back</Button>
        <AdminButton type="button" variant="secondary" icon={Edit3} onClick={() => onEdit(member)}>Edit</AdminButton>
        <AdminButton type="button" variant="secondary" onClick={() => onToggle(member)}>
          Manage access
        </AdminButton>
      </div>


      <section className="member-profile mb-5 grid gap-3 rounded-app border border-mist bg-cream p-4 shadow-soft md:grid-cols-2 xl:grid-cols-4">
        <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-2.5">
          <BadgeCheck size={18} aria-hidden="true" />
          <span className="text-xs font-black uppercase text-charcoal/70">Member Code</span>
          <strong className="break-words text-sm font-extrabold text-charcoal">{member?.member_code || "-"}</strong>
        </div>
        <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-2.5">
          <Smartphone size={18} aria-hidden="true" />
          <span className="text-xs font-black uppercase text-charcoal/70">Phone</span>
          <strong className="break-words text-sm font-extrabold text-charcoal">{member?.phone || "-"}</strong>
        </div>
        <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-2.5">
          <Mail size={18} aria-hidden="true" />
          <span className="text-xs font-black uppercase text-charcoal/70">Email</span>
          <strong className="break-words text-sm font-extrabold text-charcoal">{member?.email || "-"}</strong>
        </div>
        <div className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-2.5">
          <ShieldCheck size={18} aria-hidden="true" />
          <span className="text-xs font-black uppercase text-charcoal/70">Status</span>
          <Badge text={member?.is_active ? "ACTIVE" : "INACTIVE"} tone={member?.is_active ? "green" : "red"} />
        </div>
      </section>

      <div className="metrics member-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Metric title="Savings Principal" value={money(savings)} note="All cycles · deposits" icon={PiggyBank} />
        <Metric title="Borrowed" value={money(loanIn)} note={`${money(repayments)} repaid`} tone="blue" icon={BadgeCheck} />
        <Metric title="Approved Declarations" value={stats.approved || 0} note={`${stats.awaitingReview || 0} awaiting review`} tone="green" icon={ClipboardList} />
        <Metric title="Penalties" value={money(penalties)} note="Assessed to date" tone="amber" icon={ClipboardList} />
      </div>

      <Tabs
        active={tab}
        onChange={next => { if (next !== tab) { changePage(1); setTab(next); } }}
        label="Member detail tabs"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "savings", label: "Savings" },
          { id: "loans", label: "Loans" },
          { id: "penalties", label: "Penalties" },
          { id: "cycles", label: "Cycles · Membership history" },
          { id: "access", label: "Account access" },
          { id: "declarations", label: "Declarations" },
          { id: "statement", label: "Statement" },
          { id: "audit", label: "Audit" },
        ]}
      />

      {tab === "overview" ? (
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
          <h2 className="mb-3 text-lg font-extrabold text-charcoal">Profile</h2>
          <div className="detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-xs font-black uppercase text-charcoal/70">National ID</strong><span className="break-words text-sm font-extrabold text-charcoal">{member?.national_id || "-"}</span></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-xs font-black uppercase text-charcoal/70">Address</strong><span className="break-words text-sm font-extrabold text-charcoal">{member?.address || "-"}</span></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-xs font-black uppercase text-charcoal/70">Created</strong><span className="break-words text-sm font-extrabold text-charcoal">{dateOnly(member?.created_at)}</span></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><strong className="text-xs font-black uppercase text-charcoal/70">Updated</strong><span className="break-words text-sm font-extrabold text-charcoal">{dateOnly(member?.updated_at)}</span></div>
          </div>
        </section>
      ) : null}

      {tab === "access" && <section className="panel ui6-access">
        <h2>Account access</h2>
        <dl className="ui6-grid">
          <div><dt>Member profile</dt><dd>{member.is_active ? "Active" : "Inactive"}</dd></div>
          <div><dt>Active cycle enrolment</dt><dd>{current.map(row => row.cycle_name + " · " + row.status).join(", ") || "None"}</dd></div>
          <div><dt>Application</dt><dd>{member.membership_state || "No linked account"}</dd></div>
          <div><dt>Email verification</dt><dd>{!member.user_id ? "No linked account" : member.email_verified_at ? "Verified" : "Unverified"}</dd></div>
          <div><dt>Login access</dt><dd>{!member.user_id ? "Not linked" : member.membership_state !== "APPROVED" ? "Not approved" :
            !member.email_verified_at ? "Awaiting verification" : member.login_active ? "Enabled" : member.suspended_by_membership ? "Suspended by membership" : "Suspended"}</dd></div>
        </dl>
        <AdminOnly><MemberInvitation key={member.id} member={member} api={memberApi} /></AdminOnly>
      </section>}
      {tab === "cycles" ? (
        <DataTable
          columns={["Cycle", "Status", "Joined", "Minimum Borrowing"]}
          rows={cycleMemberships.map((membership) => [
            membership.cycle_name,
            <Badge text={membership.status} tone={badgeTone(membership.status)} />,
            dateOnly(membership.joined_at),
            money(membership.minimum_borrowing_amount),
          ])}
          empty="This member is not enrolled in any cycle."
        />
      ) : null}

      {hasHistory && (!history ? <Skeleton lines={4} /> : history.error ?
        <Alert tone="danger" title="History unavailable">{history.error}</Alert> : <>
      {tab === "declarations" ? (
        <DataTable
          columns={["Cycle", "Month", "Submitted", "Savings", "Loan Request", "Repayment", "Status"]}
          rows={declarations.map((declaration) => [
            declaration.cycle_name,
            declaration.month_number ? `Month ${declaration.month_number}` : "-",
            dateOnly(declaration.submitted_at),
            money(declaration.savings_amount),
            money(Number(declaration.loan_request_amount || 0) + Number(declaration.loan_top_up_amount || 0)),
            money(Number(declaration.principal_repayment_amount || 0) + Number(declaration.loan_interest_repayment_amount || 0)),
            <Badge text={declaration.status} tone={badgeTone(declaration.status)} />,
          ])}
          empty="No declarations found."
        />
      ) : null}

      {tab === "audit" && <DataTable columns={["Date", "Action", "Actor", "Reason"]}
        rows={transactions.map(row => [dateOnly(row.created_at), row.action, row.actor_email || "—", row.reason || "—"])}
        empty="No profile audit entries." />}
      {tab !== "declarations" && tab !== "audit" ? (
        <DataTable
          columns={["Posted", "Cycle", "Type", "Amount", "Status", "Description", "Reference"]}
          rows={transactions.map((item) => [
            dateOnly(item.posted_at), item.cycle_name,
            item.transaction_type,
            money(item.amount), item.is_reversal ? "Reversal" : item.reversed ? "Reversed" : "Posted",
            item.description || "-",
            item.reference || item.id,
          ])}
          empty="No ledger transactions found."
        />
      ) : null}
      <div className="button-row">
        <Button disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</Button>
        <span>Page {page}</span>
        <Button disabled={!(history.hasMore || page < history.pagination?.totalPages)} onClick={() => changePage(page + 1)}>Next</Button>
      </div></>)}
    </Page>
  );
}

function MemberCards({ members, busy, onView, onEdit, onEnroll, onToggle }) {
  if (!members.length) return null;
  return (
    <div className="member-mobile-cards grid gap-3" aria-label="Member cards">
      {members.map((member) => (
        <article className="member-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft" key={member.id}>
          <div className="member-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="member-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(member)}</div>
            <div>
              <strong>{memberName(member)}</strong>
              <span>{member.member_code || "No code"} · {member.phone || "No phone"}</span>
            </div>
            <Badge text={member.is_active ? "ACTIVE" : "INACTIVE"} tone={member.is_active ? "green" : "red"} />
          </div>
          <small>Current cycle · {member.enrolled_current == null ? "—" : member.enrolled_current ? "Enrolled" : "Not enrolled"}</small>
          <div className="member-card-values grid gap-2.5 md:grid-cols-3">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
              <span className="whitespace-nowrap text-[11px] font-black uppercase text-charcoal/70">Savings</span>
              <strong className="break-words text-base font-extrabold text-charcoal">{money(member.savings_principal)}</strong>
            </div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
              <span className="whitespace-nowrap text-[11px] font-black uppercase text-charcoal/70">Borrowed</span>
              <strong className="break-words text-base font-extrabold text-charcoal">{money(member.cumulative_borrowed)}</strong>
            </div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
              <span className="whitespace-nowrap text-[11px] font-black uppercase text-charcoal/70">Declaration</span>
              <Badge text={member.current_declaration_status || "NONE"} tone={badgeTone(member.current_declaration_status)} />
            </div>
          </div>
          <div className="member-card-actions grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => onView(member.id)}>Details</Button>
            <AdminButton type="button" variant="secondary" size="sm" onClick={() => onEdit(member)}>Edit</AdminButton>
            <EnrollmentButton member={member} onEnroll={onEnroll} />
            <AdminButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onToggle(member)}
            >
              Manage access
            </AdminButton>
          </div>
        </article>
      ))}
    </div>
  );
}

export function MemberManagementPage({
  memberApi = api,
  initialMembers = undefined,
  initialCycles = undefined,
  initialDetail = null,
}) {
  const [members, setMembers] = useState(initialMembers || []);
  const [cycles, setCycles] = useState(initialCycles || []);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(initialMembers === undefined);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [devDelivery, setDevDelivery] = useState(null);
  const [error, setError] = useState("");
  const [formMode, setFormMode] = useState("");
  const [selectedMember, setSelectedMember] = useState(null);
  const [form, setForm] = useState({ ...DEFAULT_FORM });
  const [formErrors, setFormErrors] = useState({});
  const [detail, setDetail] = useState(initialDetail);
  const [detailTab, setDetailTab] = useState("overview");
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollForm, setEnrollForm] = useState({ memberId: "", cycleId: "" });
  const [enrollErrors, setEnrollErrors] = useState({});

  const appliedFilters = useRef({ term: "", status: "" });

  const listRequest = useRef(0);
  async function loadMembers(page = pagination.page, term = appliedFilters.current.term, status = appliedFilters.current.status) {
    const request = ++listRequest.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "10");
      if (term.trim()) params.set("search", term.trim());
      if (status) params.set("status", status);
      const response = await memberApi(`/members?${params.toString()}`);
      if (request !== listRequest.current) return;
      appliedFilters.current = { term, status };
      setMembers(response.data || []);
      setPagination(response.pagination || { page, totalPages: 1 });
    } catch (err) {
      if (request === listRequest.current) setError(err.message || "Members could not load.");
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }

  async function loadCycles() {
    try {
      const response = await memberApi("/cycles");
      setCycles(response.data || []);
    } catch {
      setCycles([]);
    }
  }

  const listPosition = useRef(0);
  const detailRequest = useRef(0);
  function backToList() {
    detailRequest.current++;
    setDetailLoading(false);
    setDetail(null);
    requestAnimationFrame(() => window.scrollTo(0, listPosition.current));
  }
  async function loadDetail(memberId) {
    if (!detail) {
      listPosition.current = window.scrollY;
      window.scrollTo(0, 0);
    }
    const request = ++detailRequest.current;
    setDetailLoading(true);
    setError("");
    try {
      const response = await memberApi(`/members/${memberId}?section=overview`);
      if (request !== detailRequest.current) return;
      setDetail(response);
      setDetailTab("overview");
    } catch (err) {
      if (request === detailRequest.current) setError(err.message || "Member detail could not load.");
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }

  useEffect(() => {
    if (initialMembers === undefined) loadMembers(1);
    if (initialCycles === undefined) loadCycles();
  }, []);

  function openCreate() {
    setSelectedMember(null);
    setForm({ ...DEFAULT_FORM });
    setFormErrors({});
    setFormMode("create");
  }

  function openEdit(member) {
    if (!member) return;
    setSelectedMember(member);
    setForm(memberFormFromRecord(member));
    setFormErrors({});
    setFormMode("edit");
  }

  async function submitMember(event, keepOpen = false) {
    event.preventDefault();
    setBusy("save");
    setMessage("");
    setDevDelivery(null);
    setError("");
    try {
      const response = await saveMemberForm({
        form,
        selectedMember: formMode === "edit" ? selectedMember : null,
        memberApi,
      });
      const saved = response.data || response;
      await loadMembers(formMode === "edit" ? pagination.page : 1);
      if (detail?.data?.id === saved?.id) await loadDetail(saved.id);
      if (keepOpen) {
        setForm({ ...DEFAULT_FORM });
        setFormErrors({});
        setFormMode("create");
      } else {
        setFormMode("");
      }
      setMessage(formMode === "edit" ? "Member updated." : "Member created.");
      setDevDelivery(response?.data?.invitationDelivery || null);
    } catch (err) {
      if (err.validationErrors) setFormErrors(err.validationErrors);
      else setError(err.message || "Member could not be saved.");
    } finally {
      setBusy("");
    }
  }

  const [reviewVersion,setReviewVersion] = useState(0);
  const [reviewId,setReviewId] = useState(null);
  function toggleStatus(member) {
    setMessage("");
    setError("");
    setDevDelivery(null);
    setReviewId(member.id);
  }

  async function completedReview(id, message) {
    setReviewVersion(n => n + 1);
    setReviewId(null);
    setMessage(message);
    await loadMembers(pagination.page);
    if (detail?.data?.id === id) await loadDetail(id);
  }

  function openEnroll(member = null) {
    const activeCycle = cycles.find((cycle) => cycle.status === "ACTIVE") || cycles[0];
    setEnrollForm({ memberId: member?.id || "", cycleId: activeCycle?.id || "" });
    setEnrollErrors({});
    setEnrollOpen(true);
  }

  async function submitEnroll(event) {
    event.preventDefault();
    setBusy("enroll");
    setMessage("");
    setDevDelivery(null);
    setError("");
    setEnrollErrors({});
    try {
      await enrollMemberInCycle({
        memberId: enrollForm.memberId,
        cycleId: enrollForm.cycleId,
        effectiveMonthId: enrollForm.effectiveMonthId,
        memberApi,
      });
      setEnrollOpen(false);
      await loadMembers(pagination.page);
      if (detail?.data?.id === enrollForm.memberId) await loadDetail(enrollForm.memberId);
      setMessage("Member enrolled into cycle.");
    } catch (err) {
      if (err.validationErrors) setEnrollErrors(err.validationErrors);
      else setError(err.message || "Member could not be enrolled.");
    } finally {
      setBusy("");
    }
  }

  const metrics = useMemo(() => {
    const active = members.filter((member) => member.is_active).length;
    const savings = members.reduce((sum, member) => sum + Number(member.savings_principal || 0), 0);
    const borrowed = members.reduce((sum, member) => sum + Number(member.cumulative_borrowed || 0), 0);
    return [
      { title: "Members", value: pagination.total || members.length, note: `${active} active on this page`, icon: Users },
      { title: "Savings Principal", value: money(savings), note: "Visible members", tone: "green", icon: PiggyBank },
      { title: "Borrowed", value: money(borrowed), note: "Cumulative visible borrowing", tone: "blue", icon: BadgeCheck },
      { title: "Declarations", value: members.reduce((sum, member) => sum + Number(member.approved_declarations || 0), 0), note: "Approved visible records", tone: "amber", icon: ClipboardList },
    ];
  }, [members, pagination.total]);

  const reviewModal = reviewId && <MemberImpact key={reviewId} memberId={reviewId} memberApi={memberApi}
    onClose={() => setReviewId(null)} onComplete={completedReview} />;
  const memberModal = (
      <Modal
        open={Boolean(formMode)}
        title={formMode === "edit" ? "Edit Member" : "Create Member"}
        size="lg"
        onClose={() => setFormMode("")}
        footer={(
          <div className="button-row flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={() => setFormMode("")}>Cancel</Button>
            {formMode === "create" ? (
              <Button type="button" variant="secondary" onClick={(event) => submitMember(event, true)} loading={busy === "save"}>Save + Add Another</Button>
            ) : null}
            <Button type="button" onClick={submitMember} loading={busy === "save"}>Save Member</Button>
          </div>
        )}
      >
        <form onSubmit={submitMember}>
          <MemberForm form={form} setForm={setForm} errors={formErrors} editing={formMode === "edit"} />
        </form>
      </Modal>

  );
  if (detail || detailLoading) {
    return detailLoading ? (
      <Page title="Member Detail" actions={<Button type="button" variant="secondary" onClick={backToList}>Back</Button>}>
        <Skeleton lines={8} />
      </Page>
    ) : (
      <>{memberModal}{reviewModal}{message && <Alert title="Member action complete">{message}</Alert>}{error && <Alert tone="danger" title="Member action failed">{error}</Alert>}<MemberDetail
        memberApi={memberApi}
        detail={detail}
        tab={detailTab}
        setTab={setDetailTab}
        onBack={backToList}
        onEdit={openEdit}
        onToggle={toggleStatus}
      /></>
    );
  }

  return (
    <Page
      title="Members"
      className="members-page"
      actions={(
        <>
          <AdminButton type="button" icon={Plus} onClick={openCreate}>Add member</AdminButton>
          <AdminButton type="button" variant="secondary" icon={UserPlus} onClick={() => openEnroll()}>Enroll Member</AdminButton>
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={() => loadMembers(pagination.page)} loading={loading}>Refresh</Button>
        </>
      )}
    >
      {message ? <Alert tone="success" title="Member action complete">{message}</Alert> : null}
      <DevEmailLink delivery={devDelivery} title="Development member invitation link" />
      {error ? <Alert tone="danger" title="Member action failed">{error}</Alert> : null}

      <AdminOnly><MembershipReconciliation memberApi={memberApi} onReview={setReviewId} version={reviewVersion} /></AdminOnly>
      <div className="metrics member-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => <Metric key={metric.title} {...metric} />)}
      </div>

      <form onSubmit={e => { e.preventDefault(); loadMembers(1, searchTerm, statusFilter); }} className="panel member-filters mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="form-grid three grid gap-3 md:grid-cols-3">
          <Field label="Search members" value={searchTerm} onChange={setSearchTerm} placeholder="Name or member code" />
          <Select
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="All statuses"
            options={[
              { value: "ACTIVE", label: "Active" },
              { value: "INACTIVE", label: "Inactive" },
            ]}
          />
          <div className="button-row member-search-actions flex flex-wrap items-end gap-2.5 self-end">
            <Button type="submit" icon={Search}>Search</Button>
            <Button type="button" variant="secondary" onClick={() => { setSearchTerm(""); setStatusFilter(""); loadMembers(1, "", ""); }}>Clear</Button>
          </div>
        </div>
      </form>

      <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
        <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-charcoal">Member List</h2>
          <AdminOnly><MembershipApplications api={memberApi} refresh={() => loadMembers(1)} /></AdminOnly>
        </div>
        <div className="member-list-mobile-actions mobile-only grid gap-2" aria-label="Member list quick actions">
          <AdminButton type="button" icon={Plus} onClick={openCreate}>Create</AdminButton>
          <AdminButton type="button" variant="secondary" icon={UserPlus} onClick={() => openEnroll()}>Enroll</AdminButton>
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={() => loadMembers(pagination.page)} loading={loading}>Refresh</Button>
        </div>
        {loading ? <Skeleton lines={6} /> : members.length ? (
          <>
            <MemberCards members={members} busy={busy} onView={loadDetail} onEdit={openEdit} onEnroll={openEnroll} onToggle={toggleStatus} />
            <div className="member-desktop-table">
              <DataTable
                columns={["Member", "Savings Principal", "Borrowed", "Declaration", "Status", "Action"]}
                rows={members.map((member) => [
                  <div className="ui6-identity"><strong>{memberName(member)}</strong>
                    <small>{member.member_code || "No code"} · {member.phone || "No phone"}</small></div>,
                  money(member.savings_principal),
                  money(member.cumulative_borrowed),
                  <div className="ui6-identity">
                    <Badge text={member.current_declaration_status || "NONE"} tone={badgeTone(member.current_declaration_status)} />
                    <small>{member.approved_declarations || 0} approved</small>
                  </div>,
                  <div className="ui6-identity">
                    <Badge text={member.is_active ? "ACTIVE" : "INACTIVE"} tone={member.is_active ? "green" : "red"} />
                    <small>{member.enrolled_current == null ? "—" : member.enrolled_current ? "Enrolled this cycle" : "Not enrolled this cycle"}</small>
                  </div>,
                  <div className="ui6-actions">
                    <Button type="button" variant="secondary" size="sm" onClick={() => loadDetail(member.id)}>View Details</Button>
                    <AdminButton type="button" variant="secondary" size="sm" onClick={() => toggleStatus(member)}>Manage access</AdminButton>
                    <EnrollmentButton member={member} onEnroll={openEnroll} />
                  </div>,
                ])}
              />
            </div>
            <Pagination
              page={pagination.page || 1}
              totalPages={pagination.totalPages || 1}
              disabled={loading}
              onPageChange={loadMembers}
            />
          </>
        ) : (
          <EmptyState
            title="No members found"
            message={searchTerm || statusFilter ? "Try another name, member code or status." : "Add a member to begin enrolment."}
            action={<AdminButton type="button" onClick={openCreate}>Add member</AdminButton>}
          />
        )}
      </section>

      {memberModal}{reviewModal}
      <Modal
        open={enrollOpen}
        title="Enroll Member"
        onClose={() => setEnrollOpen(false)}
        footer={(
          <div className="button-row">
            <Button type="button" variant="secondary" onClick={() => setEnrollOpen(false)}>Cancel</Button>
            <Button type="submit" form="member-enroll-form" loading={busy === "enroll"}>Enroll Member</Button>
          </div>
        )}
      >
        <form id="member-enroll-form" onSubmit={submitEnroll}>
          <p>For a returning member, review the original enrolment before rejoining.</p>
          <Button type="button" variant="secondary" disabled={!enrollForm.memberId || busy === "enroll"}
            onClick={() => {setEnrollOpen(false);setReviewId(enrollForm.memberId);}}>Review returning member</Button>
          <div className="form-grid two grid gap-3 md:grid-cols-2">
            <Select
              label="Member"
              value={enrollForm.memberId}
              onChange={(value) => setEnrollForm((current) => ({ ...current, memberId: value }))}
              placeholder="Choose member"
              error={enrollErrors.memberId}
              required
              options={members.filter(member => member.is_active !== false).map((member) => ({ value: member.id, label: `${memberName(member)}${member.member_code ? ` (${member.member_code})` : ""}` }))}
            />
            <Select
              label="Cycle"
              value={enrollForm.cycleId}
              onChange={(value) => setEnrollForm((current) => ({ ...current, effectiveMonthId:"", cycleId: value }))}
              placeholder="Choose cycle"
              error={enrollErrors.cycleId}
              required
              options={cycles.filter(cycle => ["ACTIVE","DRAFT"].includes(cycle.status)).map((cycle) => ({ value: cycle.id, label: `${cycle.name} - ${cycle.status}` }))}
            />
            {enrollForm.cycleId && <Select label="First participating month"
              value={enrollForm.effectiveMonthId || ""} placeholder="First available month"
              onChange={effectiveMonthId => setEnrollForm(current => ({...current,effectiveMonthId}))}
              options={(cycles.find(c => c.id === enrollForm.cycleId)?.periods || [])
                .filter(p => p.available).map(p => ({value:p.id,label:p.period_start}))} />}
          </div>
        </form>
      </Modal>
    </Page>
  );
}

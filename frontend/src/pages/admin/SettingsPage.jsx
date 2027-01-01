import { money } from "../../utils/money.js";
import { Approvals } from "./Approvals.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, Lock, LogOut, RefreshCw, Save, UserPlus, Users } from "lucide-react";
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
  Select,
  Skeleton,
  Pagination,
  Textarea,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { DeliveryPreferences } from "../DeliveryPreferences.jsx";
import "../../styles/settings.css";

const percentValue = (value) => String(Number(value || 0) * 100);
const decimalRate = (value) => Number(value || 0) / 100;
const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";

function titleCase(value) {
  return String(value || "-").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
}

function settingObject(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase().replaceAll(" ", "_");
}

function initials(value) {
  return String(value || "U")
    .split("@")[0]
    .split(/[._\-\s]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "U";
}

export function validateInviteUser(form) {
  const errors = {};
  if (!String(form.email || "").includes("@")) errors.email = "Enter a valid email.";
  if (!["ADMIN", "MEMBER", "AUDITOR"].includes(form.role)) errors.role = "Choose a valid role.";
  return errors;
}

export function inviteUserPayload(form) {
  return {
    email: String(form.email || "").trim().toLowerCase(),
    role: form.role,
  };
}

export async function inviteSettingsUser({ form, settingsApi = api }) {
  const errors = validateInviteUser(form);
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return settingsApi("/settings/users", { method: "POST", body: inviteUserPayload(form) });
}

export function userUpdatePayload(changes, reason = "Administrative user setting update") {
  return { ...changes, reason };
}

function userStatus(user) {
  if (!user.email_verified_at) return { text: user.invited_at ? "Invite Pending" : "Unverified", tone: "amber" };
  if (!user.is_active) return { text: "Disabled", tone: "red" };
  return { text: "Active", tone: "green" };
}

export const closingPresets = [
  { code: "AUTO_MISSED_REPAYMENT", name: "Missed loan repayment", amount: "200",
    description: "Opening loan with no principal or loan interest paid. Common interest does not count. Both penalties can apply." },
  { code: "FAILURE_TO_DECLARE", name: "Failure to declare", amount: "50",
    description: "No declaration or a declaration marked missed." },
];

export function validatePenaltyType(form, selectedCycleId) {
  const errors = {};
  if (!selectedCycleId) errors.cycleId = "Select a cycle.";
  if (!String(form.code || "").trim()) errors.code = "Penalty code is required.";
  if (!String(form.name || "").trim()) errors.name = "Penalty name is required.";
  if (Number(form.amount || 0) < 0) errors.amount = "Amount cannot be negative.";
  return errors;
}

export function penaltyTypePayload(form, selectedCycleId) {
  return {
    cycleId: selectedCycleId,
    code: normalizeCode(form.code),
    name: String(form.name || "").trim(),
    description: form.description || null,
    amount: Number(form.amount || 0),
    isConvertibleToLoan: Boolean(form.isConvertibleToLoan),
    isActive: Boolean(form.isActive),
  };
}

export async function savePenaltyType({ form, selectedCycleId, settingsApi = api }) {
  const errors = validatePenaltyType(form, selectedCycleId);
  if (Object.keys(errors).length) {
    const error = new Error("Validation failed");
    error.validationErrors = errors;
    throw error;
  }
  return settingsApi("/settings/penalty-types", { method: "POST", body: penaltyTypePayload(form, selectedCycleId) });
}

export function cycleDefaultsPayload(form) {
  return {
    savingsCap: Number(form.savingsCap || 0),
    minimumBorrowingAmount: Number(form.minimumBorrowingAmount || 0),
    savingsInterestRate: decimalRate(form.savingsInterestRate),
    loanInterestRate: decimalRate(form.loanInterestRate),
    commonInterestRate: decimalRate(form.commonInterestRate),
    socialFundAmount: Number(form.socialFundAmount || 0),
    membershipFeeAmount: Number(form.membershipFeeAmount || 0),
    declarationStartDay: Number(form.declarationStartDay || 1),
    declarationEndDay: Number(form.declarationEndDay || 1),
    payoutStartDay: Number(form.payoutStartDay || 1),
    payoutEndDay: Number(form.payoutEndDay || 1),
    reason: String(form.reason || "").trim(),
  };
}

export function roundingPayload(form) {
  return {
    roundingScale: Number(form.roundingScale || 0),
    roundingMode: form.roundingMode,
    reason: String(form.reason || "").trim(),
  };
}

function parseDays(value) {
  const days = String(value || "").split(",").map(day => day.trim()).filter(Boolean);
  if (days.some(day => !/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 31)) {
    throw new Error("Enter comma-separated calendar days from 1 to 31.");
  }
  return [...new Set(days.map(Number))];
}

function ReminderWindow({ cycle, kind, days }) {
  const start = cycle?.[kind + "_start_day"];
  const end = cycle?.[kind + "_end_day"];
  if (!start || !end) return null;
  const entries = days.split(",").map(Number).filter(Boolean);
  const matches = entries.some(day => start <= end ? day >= start && day <= end : day >= start || day <= end);
  return <p className="text-sm">
    Selected cycle window runs from day {start} to day {end}.
    {!entries.length ? " Reminders disabled." : !matches && <strong role="alert"> No selected day falls within this window.</strong>}
  </p>;
}

export function notificationPayload(form) {
  return {
    emailEnabled: Boolean(form.emailEnabled),
    smsEnabled: Boolean(form.smsEnabled),
    pushEnabled: Boolean(form.pushEnabled),
    declarationReminderDays: parseDays(form.declarationReminderDays),
    payoutReminderDays: parseDays(form.payoutReminderDays),
    reason: String(form.reason || "").trim(),
  };
}

function cycleToDefaultsForm(cycle) {
  return {
    savingsCap: cycle?.savings_cap || "",
    minimumBorrowingAmount: cycle?.minimum_borrowing_amount || "",
    savingsInterestRate: percentValue(cycle?.savings_interest_rate),
    loanInterestRate: percentValue(cycle?.loan_interest_rate),
    commonInterestRate: percentValue(cycle?.common_interest_rate),
    socialFundAmount: cycle?.social_fund_amount || "",
    membershipFeeAmount: cycle?.membership_fee_amount || "",
    declarationStartDay: cycle?.declaration_start_day || "",
    declarationEndDay: cycle?.declaration_end_day || "",
    payoutStartDay: cycle?.payout_start_day || "",
    payoutEndDay: cycle?.payout_end_day || "",
    reason: "",
  };
}

function cycleToRoundingForm(cycle) {
  return {
    roundingScale: cycle?.rounding_scale ?? 2,
    roundingMode: cycle?.rounding_mode || "HALF_UP",
    reason: "",
  };
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function SettingsHero({ selectedCycle, metrics }) {
  return (
    <section className="settings-hero mb-4 grid gap-4 rounded-mobile bg-gradient-to-br from-forest via-emerald to-forest p-5 text-cream shadow-lift md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Settings configuration overview">
      <div>
        <span className="text-xs font-black uppercase text-cream">Configuration Scope</span>
        <h2 className="my-1 text-[25px] font-extrabold leading-tight text-cream">{selectedCycle?.name || "System Configuration"}</h2>
        <p className="m-0 text-sm font-extrabold text-cream/85">Manage users, cycle rules, penalty types, notifications, and default operating policy.</p>
      </div>
      <div className="settings-hero-stat grid min-w-40 content-center gap-1 rounded-mobile border border-cream/20 bg-white/10 p-3 backdrop-blur">
        <span className="text-xs font-black uppercase text-cream">Active Users</span>
        <strong className="break-words text-[24px] font-extrabold text-cream">{metrics.activeUsers}</strong>
        <small className="text-xs font-extrabold text-cream/85">{metrics.users} total accounts</small>
      </div>
    </section>
  );
}

function UserCards({ users, busy, onUpdate }) {
  if (!users.length) return null;
  return (
    <div className="settings-mobile-cards grid gap-3" aria-label="Mobile user settings cards">
      {users.map((user) => {
        const status = userStatus(user);
        return (
          <article key={user.id} className="settings-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
            <div className="settings-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
              <div className="settings-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{initials(user.email)}</div>
              <div>
                <strong className="block break-words text-sm font-extrabold text-charcoal">{user.email}</strong>
                <span className="block break-words text-xs font-extrabold text-charcoal/70">{titleCase(user.role)}</span>
              </div>
              <Badge text={status.text} tone={status.tone} />
            </div>
            <div className="settings-card-values grid grid-cols-2 gap-2.5">
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Created</span><strong className="break-words text-base font-extrabold text-charcoal">{dateOnly(user.created_at)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Role</span><strong className="break-words text-base font-extrabold text-charcoal">{titleCase(user.role)}</strong></div>
              <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Verified</span><strong className="break-words text-base font-extrabold text-charcoal">{user.email_verified_at ? dateOnly(user.email_verified_at) : "Pending"}</strong></div>
            </div>
            <Select label="Role" value={user.role} onChange={role => onUpdate(user,{role})}
              options={["MEMBER","ADMIN","AUDITOR"].map(value => ({value,label:titleCase(value)}))} />
            <Button type="button" size="sm" variant="secondary" loading={busy === user.id} onClick={() => onUpdate(user, { isActive: !user.is_active })}>
              {user.is_active ? "Suspend sign-in" : "Enable sign-in"}
            </Button>
          </article>
        );
      })}
    </div>
  );
}

function PenaltyTypeCards({ penaltyTypes, busy, onPatch }) {
  if (!penaltyTypes.length) return null;
  return (
    <div className="settings-mobile-cards grid gap-3" aria-label="Mobile penalty type settings cards">
      {penaltyTypes.map((penaltyType) => (
        <article key={penaltyType.id} className="settings-card grid gap-3 rounded-mobile border border-mist bg-cream p-3 shadow-soft">
          <div className="settings-card-head grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
            <div className="settings-avatar grid h-11 w-11 place-items-center rounded-mobile bg-cream text-sm font-black text-emerald" aria-hidden="true">{String(penaltyType.code || "P").slice(0, 2).toUpperCase()}</div>
            <div>
              <strong className="block break-words text-sm font-extrabold text-charcoal">{penaltyType.name}</strong>
              <span className="block break-words text-xs font-extrabold text-charcoal/70">{penaltyType.code}</span>
            </div>
            <Badge text={penaltyType.is_active ? "Active" : "Disabled"} tone={penaltyType.is_active ? "green" : "red"} />
          </div>
          <div className="settings-card-values grid grid-cols-2 gap-2.5">
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Amount</span><strong className="break-words text-base font-extrabold text-charcoal">{money(penaltyType.amount)}</strong></div>
            <div className="grid gap-1 rounded-app border border-mist bg-cream p-3"><span className="text-[11px] font-black uppercase text-charcoal/70">Convertible</span><strong className="break-words text-base font-extrabold text-charcoal">{penaltyType.is_convertible_to_loan ? "Yes" : "No"}</strong></div>
          </div>
          <div className="settings-card-actions grid grid-cols-2 gap-2">
            <Button type="button" size="sm" variant="secondary" loading={busy === penaltyType.id} disabled={Boolean(busy)} onClick={() => onPatch(penaltyType, { isActive: !penaltyType.is_active })}>{penaltyType.is_active ? "Disable" : "Enable"}</Button>
            <Button type="button" size="sm" variant="secondary" loading={busy === penaltyType.id} disabled={Boolean(busy)} onClick={() => onPatch(penaltyType, { isConvertibleToLoan: !penaltyType.is_convertible_to_loan })}>{penaltyType.is_convertible_to_loan ? "Block Conversion" : "Allow Conversion"}</Button>
          </div>
        </article>
      ))}
    </div>
  );
}

const sections = {
  General: {app:"App Settings"},
  "Access management": {users:"Users and invitations"},
  "Financial configuration": {cycle:"Cycle Rules",penalties:"Penalty Types",reviews:"Approvals"},
  Communications: {communications:"Notifications"},
  Security: {security:"Account access"},
};

export function SettingsPage({
  leaveGuard,
  setPage,
  settingsApi = api,
  initialContext = null,
  onLogout,
}) {
  const [context, setContext] = useState(initialContext);
  const [selectedCycleId, setSelectedCycleId] = useState(initialContext?.selectedCycleId || "");
  const [activeTab, setActiveTab] = useState("users");
  const [userForm, setUserForm] = useState({ email: "", role: "MEMBER" });
  const [penaltyForm, setPenaltyForm] = useState({ code: "", name: "", description: "", amount: "", isConvertibleToLoan: true, isActive: true });
  const [userReason, setUserReason] = useState("Administrative user setting update");
  const [cycleForm, setCycleForm] = useState(cycleToDefaultsForm(null));
  const [roundingForm, setRoundingForm] = useState(cycleToRoundingForm(null));
  const [notificationForm, setNotificationForm] = useState({
    emailEnabled: false,
    smsEnabled: false,
    declarationReminderDays: "28,1,3",
    payoutReminderDays: "4,5",
    reason: "",
  });
  const [activeDefaultsForm, setActiveDefaultsForm] = useState({ autoSelectLatestActive: true, defaultCycleId: "", reason: "" });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialContext === null);
  const [busy, setBusy] = useState("");

  const [dirty,setDirty] = useState("");
  const [userPage,setUserPage] = useState(1);
  const [search,setSearch] = useState("");
  const [appliedSearch,setAppliedSearch] = useState("");
  const counts = context?.accountCounts;
  const activeUsers = counts?.active ?? (context?.users || []).filter(user => user.is_active).length;
  const matches = counts?.matches ?? context?.users?.length ?? 0;
  const pages = Math.max(1,Math.ceil(matches / 50));
  const visible = context?.users || [];
  async function findAccounts(page, term = appliedSearch) {
    if (busy) return;
    setBusy("search");
    setError("");
    try {
      const result = await settingsApi("/settings/users?" + new URLSearchParams({page,search:term}));
      setContext(current => ({...current,users:result.data,accountCounts:result.counts}));
      setAppliedSearch(term);
      setUserPage(page);
    } catch {
      setError("Unable to load accounts. Previous search results are still shown.");
    } finally {
      setBusy("");
    }
  }

  const locked = key => Boolean(busy || (dirty && dirty !== key));
  function mayLeave() {
    return !busy && (!dirty || window.confirm("Discard unsaved settings?"));
  }
  useEffect(() => {
    if (leaveGuard) leaveGuard.current = mayLeave;
    function warn(event) { event.preventDefault(); event.returnValue = ""; }
    if (dirty || busy) window.addEventListener("beforeunload",warn);
    return () => {
      if (leaveGuard) leaveGuard.current = null;
      window.removeEventListener("beforeunload",warn);
    };
  },[dirty,busy,leaveGuard]);

  function discard() {
    setDirty("");
    setMessage("");
    setError("");
    setErrors({});
    setUserForm({email:"",role:"MEMBER"});
    setUserReason("Administrative user setting update");
    setPenaltyForm({code:"",name:"",description:"",amount:"",isConvertibleToLoan:true,isActive:true});
    if (context) hydrateForms(context,selectedCycleId);
  }

  function switchTab(id) {
    if (activeTab === id || !mayLeave()) return;
    discard();
    setActiveTab(id);
  }

  function refresh() {
    if (!mayLeave()) return;
    discard();
    loadSettings();
  }

  const selectedCycle = useMemo(() => (context?.cycles || []).find((cycle) => cycle.id === selectedCycleId), [context, selectedCycleId]);

  function hydrateForms(nextContext, cycleId = nextContext?.selectedCycleId) {
    const cycle = (nextContext?.cycles || []).find((item) => item.id === cycleId);
    setCycleForm(cycleToDefaultsForm(cycle));
    setRoundingForm(cycleToRoundingForm(cycle));
    const notifications = settingObject(nextContext?.appSettings?.notification_preferences, {});
    setNotificationForm({
      emailEnabled: notifications.emailEnabled ?? false,
      smsEnabled: notifications.smsEnabled ?? false,
      pushEnabled: notifications.pushEnabled ?? false,
      declarationReminderDays: (notifications.declarationReminderDays || [28, 1, 3]).join(","),
      payoutReminderDays: (notifications.payoutReminderDays || [4, 5]).join(","),
      reason: "",
    });
    const defaults = settingObject(nextContext?.appSettings?.active_cycle_defaults, {});
    setActiveDefaultsForm({
      autoSelectLatestActive: defaults.autoSelectLatestActive ?? true,
      defaultCycleId: defaults.defaultCycleId || "",
      reason: "",
    });
  }

  async function loadSettings(cycleId = selectedCycleId) {
    setDirty("");
    setLoading(true);
    setError("");
    try {
      const response = await settingsApi("/settings/context?page=1" + (cycleId ? "&cycleId=" + encodeURIComponent(cycleId) : ""));
      setSearch("");
      setAppliedSearch("");
      setUserPage(1);
      const nextContext = response.data;
      setContext(nextContext);
      setSelectedCycleId(nextContext.selectedCycleId || "");
      hydrateForms(nextContext, nextContext.selectedCycleId || cycleId);
    } catch (err) {
      setContext(null);
      setError("Settings could not load. Refresh to retry.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialContext === null) loadSettings();
    else hydrateForms(initialContext, initialContext.selectedCycleId);
  }, []);

  async function inviteUser(event) {
    event.preventDefault();
    if (locked("invite") || !window.confirm(`Invite ${userForm.email} as ${userForm.role}?`)) return;
    setBusy("invite");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await inviteSettingsUser({ form: userForm, settingsApi });
      setMessage("Invitation queued for delivery.");
      setUserForm({ email: "", role: "MEMBER" });
      await loadSettings();
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError("User could not be invited.");
    } finally {
      setBusy("");
    }
  }

  async function updateUser(user, changes) {
    const action = changes.role ? "Change role to " + changes.role : changes.isActive ? "Enable sign-in" : "Suspend sign-in";
    if (locked("account") || !window.confirm(`${action} for ${user.email}? Cycle membership is unchanged.`)) return;
    setBusy(user.id);
    setMessage("");
    setError("");
    try {
      await settingsApi(`/settings/users/${user.id}`, { method: "PATCH", body: userUpdatePayload(changes, userReason) });
      setUserReason("Administrative user setting update");
      setMessage("User settings updated.");
      await loadSettings();
    } catch (err) {
      setError("User settings could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function submitPenaltyType(event) {
    event.preventDefault();
    if (locked("penalty") || !window.confirm(`Add ${penaltyForm.name} to ${selectedCycle?.name}?`)) return;
    setBusy("penalty");
    setErrors({});
    setMessage("");
    setError("");
    try {
      await savePenaltyType({ form: penaltyForm, selectedCycleId, settingsApi });
      setMessage("Penalty type saved.");
      setPenaltyForm({ code: "", name: "", description: "", amount: "", isConvertibleToLoan: true, isActive: true });
      await loadSettings(selectedCycleId);
    } catch (err) {
      if (err.validationErrors) setErrors(err.validationErrors);
      else setError("Penalty type could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function patchPenaltyType(penaltyType, changes) {
    const action = "isActive" in changes ? (changes.isActive ? "Enable" : "Disable") :
      (changes.isConvertibleToLoan ? "Allow conversion for" : "Block conversion for");
    if (dirty || busy || !window.confirm(`${action} ${penaltyType.name} in ${selectedCycle?.name}?`)) return;
    setBusy(penaltyType.id);
    setMessage("");
    setError("");
    try {
      await settingsApi(`/settings/penalty-types/${penaltyType.id}`, { method: "PATCH", body: { ...changes, reason: "Administrative penalty configuration update" } });
      setMessage("Penalty type updated.");
      await loadSettings(selectedCycleId);
    } catch (err) {
      setError("Penalty type could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function saveCycleDefaults(event) {
    event.preventDefault();
    if (locked("cycle") || !window.confirm(`Update contribution limits, rates and dates for draft cycle ${selectedCycle?.name}?`)) return;
    setBusy("cycle");
    setMessage("");
    setError("");
    try {
      await settingsApi(`/settings/cycles/${selectedCycleId}/defaults`, { method: "PATCH", body: cycleDefaultsPayload(cycleForm) });
      setMessage("Cycle defaults updated.");
      await loadSettings(selectedCycleId);
    } catch (err) {
      setError("Cycle defaults could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function saveRoundingPolicy(event) {
    event.preventDefault();
    if (locked("rounding") || !window.confirm(`Change how amounts are rounded for draft cycle ${selectedCycle?.name}?`)) return;
    setBusy("rounding");
    setMessage("");
    setError("");
    try {
      await settingsApi(`/settings/cycles/${selectedCycleId}/rounding-policy`, { method: "PATCH", body: roundingPayload(roundingForm) });
      setMessage("Rounding policy updated.");
      await loadSettings(selectedCycleId);
    } catch (err) {
      setError("Rounding policy could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function saveNotifications(event) {
    event.preventDefault();
    if (locked("notifications") || !window.confirm(`Change organisation delivery channels and reminder days for all members?`)) return;
    setBusy("notifications");
    setMessage("");
    setError("");
    try {
      await settingsApi("/settings/notification-preferences", { method: "PATCH", body: notificationPayload(notificationForm) });
      setMessage("Notification preferences updated.");
      await loadSettings(selectedCycleId);
    } catch (err) {
      setError(err.message === "Enter comma-separated calendar days from 1 to 31." ? err.message : "Notification preferences could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function saveActiveDefaults(event) {
    event.preventDefault();
    if (locked("active-defaults") || !window.confirm(`Update the organisation’s default cycle selection?`)) return;
    setBusy("active-defaults");
    setMessage("");
    setError("");
    try {
      await settingsApi("/settings/active-cycle-defaults", {
        method: "PATCH",
        body: {
          autoSelectLatestActive: Boolean(activeDefaultsForm.autoSelectLatestActive),
          defaultCycleId: activeDefaultsForm.defaultCycleId || null,
          reason: String(activeDefaultsForm.reason || "").trim(),
        },
      });
      setMessage("Active cycle defaults updated.");
      await loadSettings(selectedCycleId);
    } catch (err) {
      setError("Active cycle defaults could not be updated.");
    } finally {
      setBusy("");
    }
  }

  function changeCycle(value) {
    if (!mayLeave()) return;
    discard();
    setSelectedCycleId(value);
    loadSettings(value).catch(() => {});
  }

  const metrics = {
    users: counts?.total ?? context?.users?.length ?? 0,
    activeUsers,
    cycles: context?.cycles?.length || 0,
    penalties: context?.penaltyTypes?.length || 0,
  };

  return (
    <Page
      title="Settings"
      className="settings-page grid gap-0"
      actions={(
        <>
          <Button type="button" icon={RefreshCw} onClick={refresh} disabled={Boolean(busy)} loading={loading}>Refresh</Button>
        </>
      )}
    >
      {message ? <Alert tone="success" title="Settings updated">{message}</Alert> : null}
      {error ? <Alert tone="danger" title="Settings action failed">{error}</Alert> : null}

      <SettingsHero selectedCycle={["cycle","penalties"].includes(activeTab) ? selectedCycle : null} metrics={metrics} />

      {activeTab === "security" && <section className="settings-account-panel mb-4 grid items-center gap-3.5 rounded-mobile border border-cream bg-cream p-3.5 md:grid-cols-[minmax(0,1fr)_auto]" aria-label="Account session">
        <div>
          <span className="text-[11px] font-black uppercase text-alert">Current Session</span>
          <strong className="mt-1 block text-[17px] font-black text-charcoal">Account access</strong>
          <p className="m-0 mt-1 text-[13px] font-bold text-charcoal/80">Use Forgot password at sign-in to reset a password. Administrator MFA · {context?.adminMfaRequired == null ? "Policy unavailable" : context.adminMfaRequired ? "Required at sign-in" : "Not required by current policy"}. Log out to end this device’s session.</p>
        </div>
        <Button type="button" variant="danger" icon={LogOut} onClick={onLogout} disabled={!onLogout}>Log Out</Button>
      </section>}

      <div className="admin-mobile-action-row settings-mobile-actions-row mobile-only flex gap-2" aria-label="Settings quick actions">
        <Button type="button" icon={RefreshCw} onClick={refresh} disabled={Boolean(busy)} loading={loading}>Refresh</Button>
      </div>

      <div className="metrics settings-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card title="Users" value={metrics.users} note="System accounts" icon={Users} />
        <Card title="Active Users" value={metrics.activeUsers} note="Enabled accounts" tone="blue" icon={Lock} />
        <Card title="Cycles" value={metrics.cycles} note="Configured cycles" tone="teal" icon={CalendarDays} />
        <Card title="Penalty Types" value={metrics.penalties} note="Selected cycle" tone="amber" icon={AlertTriangle} />
      </div>

      <div className="settings-workspace">
        <aside className="settings-workspace-nav" aria-label="Settings navigation">
          <span className="workspace-nav-label">Configuration</span>
          {Object.entries(sections).map(([heading,items]) => <section key={heading}>
            <h2 className="my-2 text-sm font-bold text-forest">{heading}</h2>
            <div className="flex flex-wrap gap-2 lg:flex-col">{Object.entries(items).map(([id,label]) =>
              <Button key={id} variant={id === activeTab ? "primary" : "secondary"} aria-pressed={id === activeTab}
                disabled={Boolean(busy) || loading} onClick={() => switchTab(id)}>{label}</Button>)}</div>
          </section>)}
        </aside>
        <div className="settings-workspace-main">
          {dirty && <div className="panel flex flex-wrap items-center justify-between gap-2">
            <strong role="status">Unsaved changes · Save or discard before editing another section.</strong>
            <Button variant="secondary" disabled={Boolean(busy)} onClick={() => { if (mayLeave()) discard(); }}>Discard changes</Button>
          </div>}
          {activeTab === "users" && <p>Organisation accounts · Suspending sign-in leaves cycle membership unchanged. Change membership under Members. Administrators manage access, auditors review records and members can view shared financial activity.</p>}
          {activeTab === "reviews" && <p>Approval requirements follow the deployment policy. Review pending requests here.</p>}
          {activeTab === "app" && <section className="panel">
            <h2>Organisation information</h2><p>Visionaries Village Banking · Zambian kwacha (K) · Lusaka reminder time.</p>
            <p>Branding and currency are configured in the application. These defaults concern cycle selection across the organisation.</p>
          </section>}
          {activeTab === "communications" && <section className="panel">
            <h2>Communications</h2><p>Organisation channels apply to all members. Manage your own subscriptions separately.</p>
            <div className="flex flex-wrap gap-2">
              <DeliveryPreferences api={settingsApi} />
              {setPage && <Button variant="secondary" onClick={() => setPage("notifications")}>Open inbox</Button>}
            </div>
          </section>}
          {activeTab === "penalties" && <section className="panel">
            <Select label="Cycle for penalty types" value={selectedCycleId} onChange={changeCycle} disabled={Boolean(busy) || loading}
              options={(context?.cycles || []).map(c => ({value:c.id,label:c.name}))} />
            <p>Changes apply to penalty types for the selected cycle.</p>
          </section>}
          {activeTab === "cycle" && <p>Rates, dates and rounding apply only to this cycle. Only draft cycles can be edited.</p>}
      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : !context ? (
        <EmptyState title="No settings context" message="Refresh settings after the backend is available." />
      ) : (
        <>
          {activeTab === "reviews" && <Approvals setPage={setPage} api={settingsApi} />}
          {activeTab === "users" ? (
            <>
              <section className="panel settings-form-panel mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
                <div className="panel-head mb-3 flex items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Invite User</h2></div>
                <fieldset className="min-w-0" disabled={locked("invite")}>
                <form id="invite-user-form" onChangeCapture={() => {setDirty("invite"); setMessage("");}} onSubmit={inviteUser} className="settings-form mb-5 grid gap-3.5">
                  <div className="form-grid two grid gap-3 md:grid-cols-2">
                    <Field label="Email" type="email" value={userForm.email} onChange={(value) => setUserForm((current) => ({ ...current, email: value }))} error={errors.email} />
                    <Select label="Role" value={userForm.role} onChange={(value) => setUserForm((current) => ({ ...current, role: value }))} error={errors.role} options={["MEMBER", "ADMIN", "AUDITOR"].map((role) => ({ value: role, label: titleCase(role) }))} />
                  </div>
                  <p className="muted">The invitee will verify their email and set their own password from the invitation link.</p>
                  <Button type="submit" icon={UserPlus} loading={busy === "invite"}>Invite User</Button>
                </form>
              </fieldset>
              </section>

              <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
                <div className="panel-head mb-3 flex items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Users</h2></div>
                <form className="flex flex-wrap items-end gap-2" onSubmit={event => {event.preventDefault(); findAccounts(1,search.trim());}}>
                  <Field label="Find account by email" type="search" maxLength={254} value={search} onChange={setSearch} />
                  <Button type="submit" disabled={Boolean(busy)} loading={busy === "search"}>Find accounts</Button>
                </form>
                <p role="status">{matches} accounts {appliedSearch && "matching " + appliedSearch}</p>
                {pages > 1 && <Pagination page={userPage} totalPages={pages} disabled={Boolean(busy)} onPageChange={page => findAccounts(page)} />}
                <fieldset disabled={locked("account")} className="min-w-0">
                <Textarea label="User change reason" value={userReason} onChange={value => {setUserReason(value); setDirty("account"); setMessage("");}} rows={2} />
                <UserCards users={visible} busy={busy} onUpdate={updateUser} />
                <div className="settings-desktop-table">
                  <DataTable
                    columns={["Email", "Role", "Status", "Verified", "Created", "Actions"]}
                    rows={visible.map((user) => {
                      const status = userStatus(user);
                      return [
                        user.email,
                        <Select
                          label="Role"
                          className="inline-field"
                          value={user.role}
                          onChange={(role) => updateUser(user, { role })}
                          options={["MEMBER", "ADMIN", "AUDITOR"].map((role) => ({ value: role, label: titleCase(role) }))}
                        />,
                        <Badge text={status.text} tone={status.tone} />,
                        user.email_verified_at ? dateOnly(user.email_verified_at) : "Pending",
                        dateOnly(user.created_at),
                        <Button type="button" size="sm" variant="secondary" loading={busy === user.id} onClick={() => updateUser(user, { isActive: !user.is_active })}>{user.is_active ? "Suspend sign-in" : "Enable sign-in"}</Button>,
                      ];
                    })}
                    empty="No users found."
                  />
                </div>
                </fieldset>
              </section>
            </>
          ) : null}

          {activeTab === "cycle" ? (
            <>
              <section className="panel settings-form-panel mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
                <div className="panel-head mb-3 flex items-center justify-between gap-3">
                  <h2 className="m-0 text-lg font-extrabold text-charcoal">Cycle Configuration</h2>
                  <Badge text={selectedCycle ? titleCase(selectedCycle.status) : "No cycle"} tone={selectedCycle?.status === "DRAFT" ? "amber" : "blue"} />
                </div>
                <Select
                  label="Cycle"
                  value={selectedCycleId}
                  onChange={changeCycle}
                  options={(context.cycles || []).map((cycle) => ({ value: cycle.id, label: `${cycle.name} - ${cycle.status}` }))}
                />
                <div className="detail-grid settings-detail-grid mt-3.5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <DetailValue label="Savings Cap" value={money(selectedCycle?.savings_cap)} />
                  <DetailValue label="Minimum Borrowing" value={money(selectedCycle?.minimum_borrowing_amount)} />
                  <DetailValue label="Savings Interest" value={`${percentValue(selectedCycle?.savings_interest_rate)}%`} />
                  <DetailValue label="Loan Interest" value={`${percentValue(selectedCycle?.loan_interest_rate)}%`} />
                </div>
              </section>

              <fieldset className="min-w-0" disabled={locked("cycle") || selectedCycle?.status !== "DRAFT"}>
                <form className="panel settings-form mb-5 grid gap-3.5 rounded-app border border-mist bg-cream p-4 shadow-soft" onChangeCapture={() => {setDirty("cycle"); setMessage("");}} onSubmit={saveCycleDefaults}>
                <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Draft Cycle Defaults</h2><Button type="submit" icon={Save} loading={busy === "cycle"}>Save Defaults</Button></div>
                <div className="form-grid four grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <CurrencyInput label="Savings cap" value={cycleForm.savingsCap} onChange={(value) => setCycleForm((current) => ({ ...current, savingsCap: value }))} />
                  <CurrencyInput label="Minimum borrowing" value={cycleForm.minimumBorrowingAmount} onChange={(value) => setCycleForm((current) => ({ ...current, minimumBorrowingAmount: value }))} />
                  <Field label="Savings interest %" type="number" value={cycleForm.savingsInterestRate} onChange={(value) => setCycleForm((current) => ({ ...current, savingsInterestRate: value }))} />
                  <Field label="Loan interest %" type="number" value={cycleForm.loanInterestRate} onChange={(value) => setCycleForm((current) => ({ ...current, loanInterestRate: value }))} />
                  <Field label="Common interest %" type="number" value={cycleForm.commonInterestRate} onChange={(value) => setCycleForm((current) => ({ ...current, commonInterestRate: value }))} />
                  <CurrencyInput label="Social fund" value={cycleForm.socialFundAmount} onChange={(value) => setCycleForm((current) => ({ ...current, socialFundAmount: value }))} />
                  <CurrencyInput label="Membership fee" value={cycleForm.membershipFeeAmount} onChange={(value) => setCycleForm((current) => ({ ...current, membershipFeeAmount: value }))} />
                  <Field label="Declaration start day" type="number" value={cycleForm.declarationStartDay} onChange={(value) => setCycleForm((current) => ({ ...current, declarationStartDay: value }))} />
                  <Field label="Declaration end day" type="number" value={cycleForm.declarationEndDay} onChange={(value) => setCycleForm((current) => ({ ...current, declarationEndDay: value }))} />
                  <Field label="Payout start day" type="number" value={cycleForm.payoutStartDay} onChange={(value) => setCycleForm((current) => ({ ...current, payoutStartDay: value }))} />
                  <Field label="Payout end day" type="number" value={cycleForm.payoutEndDay} onChange={(value) => setCycleForm((current) => ({ ...current, payoutEndDay: value }))} />
                </div>
                <Textarea label="Reason" value={cycleForm.reason} onChange={(value) => setCycleForm((current) => ({ ...current, reason: value }))} rows={2} required />
              </form>
              </fieldset>

              <fieldset className="min-w-0" disabled={locked("rounding") || selectedCycle?.status !== "DRAFT"}>
                <form className="panel settings-form mb-5 grid gap-3.5 rounded-app border border-mist bg-cream p-4 shadow-soft" onChangeCapture={() => {setDirty("rounding"); setMessage("");}} onSubmit={saveRoundingPolicy}>
                <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Rounding Policy</h2><Button type="submit" variant="secondary" icon={Save} loading={busy === "rounding"}>Save Rounding</Button></div>
                <div className="form-grid three grid gap-3 md:grid-cols-3">
                  <Field label="Rounding scale" type="number" value={roundingForm.roundingScale} onChange={(value) => setRoundingForm((current) => ({ ...current, roundingScale: value }))} />
                  <Select label="Rounding mode" value={roundingForm.roundingMode} onChange={(value) => setRoundingForm((current) => ({ ...current, roundingMode: value }))} options={(context.roundingModes || []).map((mode) => ({ value: mode, label: titleCase(mode) }))} />
                  <Textarea label="Reason" value={roundingForm.reason} onChange={(value) => setRoundingForm((current) => ({ ...current, reason: value }))} rows={2} required />
                </div>
              </form>
              </fieldset>
            </>
          ) : null}

          {activeTab === "penalties" ? (
            <>
              <section className="panel settings-form-panel mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
                <div className="panel-head mb-3 flex items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Add Penalty Type</h2></div>
                <fieldset className="min-w-0" disabled={locked("penalty")}>
                <form id="penalty-type-form" onChangeCapture={() => {setDirty("penalty"); setMessage("");}} onSubmit={submitPenaltyType} className="settings-form mb-5 grid gap-3.5">
                  <div className="grid gap-2 text-sm">
                    <strong>Automatic penalties at monthly closing</strong>
                    <p>Choose a preset to fill the form. Review the amount and save to enable it for this cycle. Existing types are managed below.</p>
                    {closingPresets.map(preset => {
                      const existing = context.penaltyTypes?.find(type => type.code === preset.code);
                      return <div key={preset.code}>
                        <Button type="button" size="sm" variant="secondary" disabled={Boolean(existing)}
                          onClick={() => {
                            setPenaltyForm({ ...preset, isConvertibleToLoan: false, isActive: true });
                            setDirty("penalty");
                            setErrors({});
                            setMessage("");
                          }}>
                          {preset.name} · {existing ? money(existing.amount) : money(preset.amount)}
                          {existing ? (existing.is_active ? " (active)" : " (disabled)") : ""}
                        </Button>
                        <p>{preset.description}</p>
                      </div>;
                    })}
                  </div>
                  <div className="form-grid three grid gap-3 md:grid-cols-3">
                    <Field label="Code" value={penaltyForm.code} onChange={(value) => setPenaltyForm((current) => ({ ...current, code: value }))} error={errors.code} placeholder="LATE_PAYMENT" />
                    <Field label="Name" value={penaltyForm.name} onChange={(value) => setPenaltyForm((current) => ({ ...current, name: value }))} error={errors.name} placeholder="Late payment" />
                    <CurrencyInput label="Amount" value={penaltyForm.amount} onChange={(value) => setPenaltyForm((current) => ({ ...current, amount: value }))} error={errors.amount} />
                    <Field label="Description" value={penaltyForm.description} onChange={(value) => setPenaltyForm((current) => ({ ...current, description: value }))} />
                    <label className="settings-check"><input type="checkbox" checked={penaltyForm.isConvertibleToLoan} onChange={(event) => setPenaltyForm((current) => ({ ...current, isConvertibleToLoan: event.target.checked }))} /> Convertible to loan</label>
                    <label className="settings-check"><input type="checkbox" checked={penaltyForm.isActive} onChange={(event) => setPenaltyForm((current) => ({ ...current, isActive: event.target.checked }))} /> Active</label>
                  </div>
                  <Button type="submit" icon={Save} loading={busy === "penalty"} disabled={!selectedCycleId}>Add Penalty Type</Button>
                </form>
              </fieldset>
              </section>

              <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
                <div className="panel-head mb-3 flex items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Penalty Types</h2><Badge text={selectedCycle?.name || "Selected cycle"} tone="blue" /></div>
                <PenaltyTypeCards penaltyTypes={context.penaltyTypes || []} busy={busy || dirty} onPatch={patchPenaltyType} />
                <div className="settings-desktop-table">
                  <DataTable
                    columns={["Code", "Name", "Amount", "Convertible", "Status", "Actions"]}
                    rows={(context.penaltyTypes || []).map((penaltyType) => [
                      penaltyType.code,
                      penaltyType.name,
                      money(penaltyType.amount),
                      penaltyType.is_convertible_to_loan ? "Yes" : "No",
                      <Badge text={penaltyType.is_active ? "Active" : "Disabled"} tone={penaltyType.is_active ? "green" : "red"} />,
                      <div className="button-row compact flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" variant="secondary" loading={busy === penaltyType.id} disabled={Boolean(dirty || busy)} onClick={() => patchPenaltyType(penaltyType, { isActive: !penaltyType.is_active })}>{penaltyType.is_active ? "Disable" : "Enable"}</Button>
                        <Button type="button" size="sm" variant="secondary" loading={busy === penaltyType.id} disabled={Boolean(dirty || busy)} onClick={() => patchPenaltyType(penaltyType, { isConvertibleToLoan: !penaltyType.is_convertible_to_loan })}>{penaltyType.is_convertible_to_loan ? "Block Conversion" : "Allow Conversion"}</Button>
                      </div>,
                    ])}
                    empty="No penalty types configured for this cycle."
                  />
                </div>
              </section>
            </>
          ) : null}

          {["app","communications"].includes(activeTab) ? (
            <div className="settings-app-grid grid gap-5">
              {activeTab === "communications" && <fieldset className="min-w-0" disabled={locked("notifications")}>
                <form className="panel settings-form mb-5 grid gap-3.5 rounded-app border border-mist bg-cream p-4 shadow-soft" onChangeCapture={() => {setDirty("notifications"); setMessage("");}} onSubmit={saveNotifications}>
                <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Notification Preferences</h2><Button type="submit" icon={Save} loading={busy === "notifications"}>Save</Button></div>
                <label className="settings-check"><input type="checkbox" checked={notificationForm.emailEnabled} onChange={(event) => setNotificationForm((current) => ({ ...current, emailEnabled: event.target.checked }))} /> Email enabled</label>
                <label className="settings-check"><input type="checkbox" checked={notificationForm.smsEnabled} onChange={(event) => setNotificationForm((current) => ({ ...current, smsEnabled: event.target.checked }))} /> SMS enabled</label>
                <label className="settings-check"><input type="checkbox" checked={Boolean(notificationForm.pushEnabled)} onChange={(event) => setNotificationForm((current) => ({ ...current, pushEnabled: event.target.checked }))} /> Browser push enabled</label>
                <p className="text-sm">These channels also require provider setup and individual opt-in under Notifications. Sign-in and account emails are separate.</p>
                <p className="text-sm">In-app reminders run from 08:00 Lusaka time on the listed calendar days within each active window. Leave a list blank to disable it. Declaration days also trigger personal reminders for outstanding loans without a recorded repayment.</p>
                <Field label="Declaration reminder days" value={notificationForm.declarationReminderDays} onChange={(value) => setNotificationForm((current) => ({ ...current, declarationReminderDays: value }))} />
                <ReminderWindow cycle={selectedCycle} kind="declaration" days={notificationForm.declarationReminderDays} />
                <Field label="Payout reminder days" value={notificationForm.payoutReminderDays} onChange={(value) => setNotificationForm((current) => ({ ...current, payoutReminderDays: value }))} />
                <ReminderWindow cycle={selectedCycle} kind="payout" days={notificationForm.payoutReminderDays} />
                <Textarea label="Reason" value={notificationForm.reason} onChange={(value) => setNotificationForm((current) => ({ ...current, reason: value }))} rows={2} required />
              </form>
              </fieldset>}

              {activeTab === "app" && <fieldset className="min-w-0" disabled={locked("active-defaults")}>
                <form className="panel settings-form mb-5 grid gap-3.5 rounded-app border border-mist bg-cream p-4 shadow-soft" onChangeCapture={() => {setDirty("active-defaults"); setMessage("");}} onSubmit={saveActiveDefaults}>
                <div className="panel-head mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="m-0 text-lg font-extrabold text-charcoal">Active Cycle Defaults</h2><Button type="submit" variant="secondary" icon={Save} loading={busy === "active-defaults"}>Save</Button></div>
                <label className="settings-check"><input type="checkbox" checked={activeDefaultsForm.autoSelectLatestActive} onChange={(event) => setActiveDefaultsForm((current) => ({ ...current, autoSelectLatestActive: event.target.checked }))} /> Auto-select latest active cycle</label>
                <Select label="Default cycle" value={activeDefaultsForm.defaultCycleId} onChange={(value) => setActiveDefaultsForm((current) => ({ ...current, defaultCycleId: value }))} placeholder="No fixed default" options={(context.cycles || []).map((cycle) => ({ value: cycle.id, label: `${cycle.name} - ${cycle.status}` }))} />
                <Textarea label="Reason" value={activeDefaultsForm.reason} onChange={(value) => setActiveDefaultsForm((current) => ({ ...current, reason: value }))} rows={2} required />
              </form>
              </fieldset>}
            </div>
          ) : null}
        </>
      )}
        </div>
      </div>
    </Page>
  );
}

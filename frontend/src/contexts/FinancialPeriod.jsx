import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/client.js";
import { Alert, Button, Select, Skeleton, PeriodCaption } from "../components/ui/index.jsx";

const Period = createContext(null);
export const PeriodHeader = createContext(null);
const scoped = new Set(["declarations", "common-interest", "expenses", "closing", "reports", "shareout"]);

export function selectMonth(months, preferred) {
  return months.find(row => row.id === preferred)
    || ["DECLARATION_PERIOD", "OPEN", "PAYOUT_PERIOD"].map(status => months.find(row => row.status === status)).find(Boolean)
    || months[0];
}

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
function monthLabel(row) {
  const date = new Date(row.period_start || row.start_date || "");
  const name = Number.isNaN(date.getTime()) ? "" : monthFormat.format(date) + " · ";
  return name + "Month " + row.month_number + " · " + String(row.status || "").replaceAll("_", " ");
}

export function PeriodFields({ period, disabled, errors = {}, cycleOnly, report }) {
  const { cycles, cycleId, setCycleId, cycleDetail, cycleMonthId, setCycleMonthId } = period;
  const ignoreMonth = report && !report.supportsMonth;
  return <>
    <Select id="workspace-cycle" label="Cycle" value={cycleId} onChange={setCycleId} disabled={disabled}
      error={errors.cycleId} options={cycles.map(c => ({ value:c.id, label:c.name + " · " + c.status }))} />
    {!cycleOnly && <Select id="workspace-month" label="Month" value={ignoreMonth ? "" : cycleMonthId}
      onChange={setCycleMonthId} disabled={disabled || ignoreMonth} error={errors.cycleMonthId}
      placeholder={report ? (ignoreMonth ? "All months" : "Report context month") : undefined}
      options={(cycleDetail.months || []).map(m => ({ value:m.id, label:monthLabel(m) }))} />}
  </>;
}

export function periodCaption(cycle, month, scope = "Full cycle") {
  return cycle ? cycle.name + " · " + (month ? monthLabel(month) : scope) : "";
}

export function PeriodSummary({ cycle, month, scope }) {
  const target = useContext(PeriodHeader);
  const shared = useContext(Period);
  if (!target || !cycle) return null;
  const historical = ["CLOSED", "ARCHIVED"].includes(cycle.status) || ["LOCKED", "CLOSED"].includes(month?.status);
  const label = (shared ? "" : "Current only · ") + (month ? monthLabel(month) : scope);
  return <>
    <div role="status" className={historical ? "period-notice historical" : "period-notice"}>
      {historical && <strong>Historical · </strong>}{cycle.name} · {label}
    </div>
    {createPortal(<span className="period-summary">
    <strong>{cycle.name}{historical ? " · Historical" : ""}</strong>
    <span>{label}</span>
    {shared && <button type="button" onClick={() => {
      const field = document.getElementById("workspace-cycle");
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
    }}>Change {shared.cycleMonthId ? "period" : "cycle"}</button>}
  </span>, target)}
  </>;
}

// The selection lives only for this signed-in workspace. Current-only pages
// always describe their own server response and never inherit a historical ID.
export function PeriodWorkspace({ initialPeriod, page, bypass, children }) {
  const selection = useRef({});
  if (bypass || !scoped.has(page)) return children;
  return <PeriodLoader initialPeriod={initialPeriod} key={page} page={page} selection={selection}>{children}</PeriodLoader>;
}

export async function fetchPeriodDetail(page, cycleId, signal, request = api) {
  if (page === "shareout") return { months: [] };
  if (page === "declarations") return request("/cycles/" + cycleId, { signal });
  const result = await request("/cycles/" + cycleId + "/months", { signal });
  return { months: result.data };
}

function PeriodLoader({ initialPeriod, page, selection, children }) {
  const [cycles, setCycles] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  const [revision, retry] = useState(0);
  const [choice, choose] = useState(() => initialPeriod?.cycleId ? { cycleId: initialPeriod.cycleId, monthId: initialPeriod.monthId } : selection.current);
  const cycle = choice.cycleId
    ? cycles?.find(row => row.id === choice.cycleId)
    : cycles?.find(row => row.status === "ACTIVE") || cycles?.[0];
  const needsActive = ["closing", "common-interest"].includes(page) && cycle?.status !== "ACTIVE";
  const id = needsActive ? undefined : cycle?.id;
  const report = useRef("");
  const edited = useRef(false);
  useEffect(() => {
    function track(event) {
      const field = event.target;
      if (field.matches("input:not([type=search]), textarea, select") &&
          !["workspace-cycle", "workspace-month"].includes(field.id) &&
          field.closest("main, [role=dialog]")) edited.current = true;
    }
    document.addEventListener("input", track, true);
    return () => document.removeEventListener("input", track, true);
  }, []);
  function discardChanges() {
    if (edited.current && !window.confirm("Changing the financial period clears this page’s entries and selections. Continue?")) return false;
    edited.current = false;
    return true;
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api("/cycles", { signal }).then(result => {
      if (!signal.aborted) setCycles(result.data);
    }).catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchPeriodDetail(page, id, signal).then(result => {
      if (!signal.aborted) setDetail(result);
    }).catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [page, id, refresh]);

  const months = detail?.months || [];
  const preferred = choice.cycleId === id ? choice.monthId : undefined;
  const unavailable = preferred && page !== "shareout" && !months.some(row => row.id === preferred);
  const month = (page === "reports" && !preferred) || needsActive || unavailable ? null : selectMonth(months, preferred);

  // Pin an automatically selected month across refreshes, including a new lock.
  useEffect(() => {
    if (!month || (selection.current.cycleId === id && selection.current.monthId === month.id)) return;
    const next = { cycleId: id, monthId: month.id };
    selection.current = next;
    choose(next);
  }, [id, month, preferred, selection]);

  function setCycleId(value) {
    if (!value || value === id || !discardChanges()) return;
    setDetail(null);
    setError("");
    selection.current = { cycleId: value };
    choose(selection.current);
  }

  if (error) return <Alert tone="danger" title="Period unavailable">{error}
    <Button type="button" onClick={() => {
      setCycles(null); setDetail(null); setError(""); retry(n => n + 1);
    }}>Retry</Button></Alert>;
  if (cycle && needsActive) {
    const active = cycles.find(row => row.status === "ACTIVE");
    return <section className="panel">
      <Alert title="Active cycle required">{cycle.name} is not active. This preview requires an active banking cycle.</Alert>
      {active && <Button type="button" onClick={() => setCycleId(active.id)}>Switch to {active.name}</Button>}
    </section>;
  }
  if (cycles?.length && !cycle) return <section className="panel">
    <Alert title="Selected cycle unavailable">Choose a banking cycle to continue.</Alert>
    <Select label="Cycle" value="" placeholder="Choose a cycle" onChange={setCycleId}
      options={cycles.map(c => ({value:c.id,label:c.name}))} />
  </section>;
  if (cycles && !id) return <Alert title="No banking cycle">Create a banking cycle to continue.</Alert>;
  if (!detail) return <Skeleton label="Loading financial period" lines={4} />;

  if (unavailable && months.length) return <section className="panel">
    <Alert title="Selected month unavailable">Choose a month in {cycle.name} to continue.</Alert>
    <Select label="Month" value="" placeholder="Choose a month" onChange={setCycleMonthId}
      options={months.map(m => ({value:m.id,label:monthLabel(m)}))} />
  </section>;
  if (!month && !["reports", "shareout"].includes(page)) return <section className="panel">
    <Select label="Cycle" value={id} onChange={setCycleId} options={cycles.map(c => ({value:c.id,label:c.name}))} />
    <Alert title="No months available">Choose another cycle or generate months in Cycles.</Alert>
  </section>;

  function setCycleMonthId(value) {
    if (value && !months.some(row => row.id === value)) return;
    if (!value && page !== "reports") return;
    if (value === (month?.id || "") || !discardChanges()) return;
    selection.current = { cycleId: id, monthId: value };
    choose(selection.current);
  }

  // A changed period must discard any previous preview, row selection or draft.
  return <Period.Provider key={id + "/" + (month?.id || "")} value={{
    cycles, cycleDetail: detail, cycleId: id, cycleMonthId: month?.id || "",
    setCycleId, setCycleMonthId, report, cycle, month, refreshMonths: () => reload(n => n + 1),
  }}>
    {page !== "reports" && <PeriodSummary cycle={cycle} month={month} scope="Full cycle" />}
    <PeriodCaption.Provider value={page === "reports" ? "" : periodCaption(cycle, month)}>
      {children}
    </PeriodCaption.Provider>
  </Period.Provider>;
}

export function usePeriod(cycles = [], cycleDetail, initial) {
  const shared = useContext(Period);
  return shared || {
    cycles, cycleDetail: cycleDetail || { months: [], members: [] },
    cycleId: initial?.cycle?.id || cycles[0]?.id || "",
    cycleMonthId: initial?.cycleMonth?.id || cycleDetail?.months?.[0]?.id || "",
  };
}

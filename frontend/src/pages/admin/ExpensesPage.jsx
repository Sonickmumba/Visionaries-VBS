import { PoolThroughMonth } from "../../components/PoolFunds.jsx";
import { financialError, financialMessages } from "../../utils/financialFeedback.js";
import { TransactionFeedback } from "../../components/ui/index.jsx";
import { combinedDisplayAmount, money } from "../../utils/money.js";
import { PeriodFields, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useState } from "react";
import { Plus, RefreshCw, Tags } from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Badge, Button, CurrencyInput, DateInput, Field, Modal, Select, Skeleton } from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";

const methods = [{ value: "BANK", label: "Bank" }, { value: "MOBILE_MONEY", label: "Mobile money" }, { value: "CASH", label: "Cash" }];
const statuses = ["DRAFT", "PENDING", "POSTED", "REJECTED", "REVERSED"];
const date = value => value?.length === 10 ? value : new Date(value).toLocaleDateString("sv-SE", { timeZone: "Africa/Lusaka" });

export function ExpenseRow({ row, user, writable, dual, busy, open }) {
  const own = row.created_by === user.id;
  const canDecide = writable && row.status === "PENDING" && !(dual && own);
  return <article className="grid gap-3 border-b border-mist py-4 md:grid-cols-[1fr_auto]">
    <div className="grid min-w-0 gap-1 break-words">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{row.category_name}</strong>
        <Badge text={row.status} tone={row.status === "POSTED" ? "green" : row.status === "PENDING" ? "amber" : "gray"} />
      </div>
      <p>{row.description}</p>
      <p className="text-sm text-charcoal/75">{row.expense_date} · {row.reference} · {methods.find(m => m.value === row.payment_method)?.label}</p>
      <p className="text-sm text-charcoal/75">Entered by {row.submitted_by}</p>
      {row.notes && <p className="text-sm">{row.notes}</p>}
      {(row.rejection_reason || row.reversal_reason) && <p className="text-sm">{row.rejection_reason || row.reversal_reason}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2 md:flex-col md:items-end">
      <strong className="mr-auto text-xl tabular-nums md:mr-0">{money(row.amount)}</strong>
      {writable && own && row.status === "DRAFT" && <Button disabled={busy} onClick={() => open("Edit draft",row)}>Edit draft</Button>}
      {canDecide && <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => open("Approve and post",row)}>Approve and post</Button>
        <Button disabled={busy} variant="secondary" onClick={() => open("Reject",row)}>Reject</Button>
      </div>}
      {writable && dual && own && row.status === "PENDING" && <span className="text-sm">Awaiting another administrator</span>}
      {writable && row.status === "POSTED" && <Button disabled={busy} variant="secondary" onClick={() => open("Reverse expense",row)}>Reverse</Button>}
    </div>
  </article>;
}

export function ExpenseTotals({ rows, pool }) {
  const categories = ["Bank charges","Transaction fees","Other posted costs"];
  const total = key => rows.filter(row => categories.includes(row.category))
    .reduce((sum,row) => combinedDisplayAmount(sum, row[key]), "0");
  return <section className="panel mb-4">
    <h2 className="text-lg font-bold">Expense summary</h2>
    {pool && <>
      <p className="mb-3 text-sm">Pool through the selected month. Pending and reversed expenses are excluded.</p>
      <PoolThroughMonth totals={pool} />
    </>}
    <p className="mb-3 text-sm">All categories before filtering. Pending amounts are separate.</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right text-sm tabular-nums">
        <thead><tr><th className="text-left">Category</th><th>Month</th><th>Cycle</th></tr></thead>
        <tbody>{[...categories, "Posted total", "Pending"].map(label => {
          const row = rows.find(item => item.category === label);
          const amount = key => label === "Posted total" ? total(key) : row?.[key] ?? 0;
          return <tr key={label} className="border-t border-mist">
            <th className="py-2 text-left">{label}</th>
            <td>{money(amount("month_total"))}</td><td>{money(amount("cycle_total"))}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

export function ExpensesPage({ user, initialStatus = "" }) {
  const workspace = usePeriod();
  const { cycles, cycleDetail: { months }, cycleId, cycleMonthId: month } = workspace;
  const [categories, setCategories] = useState([]);
  const [dual, setDual] = useState(true);
  const [status, setStatus] = useState(initialStatus);
  const [summary, setSummary] = useState(null);
  const [history, setHistory] = useState([]);
  const [page, setPage] = useState(null);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState("");
  const [selected, select] = useState(null);
  const [form, setForm] = useState({});
  const period = months.find(m => m.id === month);
  const admin = user.role === "ADMIN";
  const writable = admin && !!period && period.status !== "LOCKED" && cycles.find(c => c.id === cycleId)?.status === "ACTIVE";
  const cursor = history.at(-1);
  useEffect(() => {
    if (!month) return;
    let active = true;
    setSummary(null);
    api("/expenses/summary?cycleMonthId=" + encodeURIComponent(month))
      .then(result => { if (active) setSummary({ month, pool: result }); })
      .catch(() => { if (active) setSummary({ month }); });
    return () => { active = false; };
  }, [month, revision]);
  const available = month && summary?.month === month ? summary.pool?.availableBeforeFloor : null;
  const editing = ["Record expense","Edit draft"].includes(dialog);
  const bind = key => ({ value: form[key] ?? "", onChange: value => setForm(prev => ({ ...prev, [key]: value })) });

  useEffect(() => {
    let active = true;
    if (revision) workspace.refreshMonths?.();
    api("/expenses/categories").then(k => {
      if (!active) return;
      setCategories(k.data);
      setDual(k.dualApproval);
    }).catch(e => { if (active) setError(financialMessages[financialError(e, "calculation")]); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!month) return;
    let active = true;
    setPage(null);
    const params = new URLSearchParams({ cycleMonthId: month });
    if (status) params.set("status",status);
    if (cursor) params.set("cursor",cursor);
    api("/expenses?" + params).then(result => { if (active) setPage(result); })
      .catch(e => { if (active) setError(financialMessages[financialError(e, "calculation")]); });
    return () => { active = false; };
  }, [month,status,cursor,revision]);

  function open(action, row = null) {
    select(row);
    setError("");
    setNotice("");
    setDialog(action);
    setForm(action === "Edit draft" ? {
      expenseDate: row.expense_date, categoryId: row.category_id, paymentMethod: row.payment_method,
      amount: row.amount, description: row.description, reference: row.reference, notes: row.notes || "",
    } : action === "Record expense" ? { paymentMethod: "BANK" } : {});
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const draft = event.nativeEvent.submitter?.value === "draft";
    try {
      if (dialog === "Categories") {
        await api("/expenses/categories" + (selected ? "/" + selected.id : ""), {
          method: selected ? "PATCH" : "POST", body: form,
        });
        setNotice("Category saved.");
      } else if (editing) {
        await api("/expenses" + (selected ? "/" + selected.id : ""), {
          method: selected ? "PATCH" : "POST", body: { ...form, cycleId, cycleMonthId: month, draft },
        });
        setStatus(draft ? "DRAFT" : "PENDING");
        setNotice(draft ? "Draft saved." : { state:"pending" });
      } else if (dialog === "Reverse expense") {
        await api("/ledger/" + selected.ledger_transaction_id + "/reverse", { method: "POST", body: form });
        setStatus("REVERSED");
        setNotice("Reversal posted.");
      } else {
        const approve = dialog === "Approve and post";
        await api("/expenses/" + selected.id + "/decision", {
          method: "POST", body: { ...form, decision: approve ? "APPROVE" : "REJECT" },
        });
        setStatus(approve ? "POSTED" : "REJECTED");
        setNotice(approve ? "Expense posted to the ledger." : "Expense rejected.");
      }
      setHistory([]);
      refresh(n => n + 1);
      setDialog("");
    } catch (e) {
      if (e.status === 202) { setNotice({ reviewId: e.reviewId }); setDialog(""); }
      else if (e.code === "EXPENSE_PERIOD_PROTECTED") {
        setError("Check this month and later months for locks or active common-interest charges. Reconcile those periods before changing the expense.");
      } else setError(financialMessages[financialError(e)]);
    } finally { setBusy(false); }
  }

  return <Page title="Expenses" actions={<>
    <Button variant="secondary" icon={RefreshCw} disabled={busy} onClick={() => { setError(""); setHistory([]); refresh(n => n + 1); }}>Refresh</Button>
    {admin && <Button variant="secondary" icon={Tags} onClick={() => open("Categories")}>Categories</Button>}
    {admin && <Button icon={Plus} disabled={!writable || busy} onClick={() => open("Record expense")}>Record expense</Button>}
  </>}>
    <section className="panel mb-4 grid gap-3 md:grid-cols-3">
      <PeriodFields period={workspace} disabled={busy} />
      <Select label="Status" placeholder="All statuses" options={statuses} value={status} onChange={v => { setStatus(v); setHistory([]); }} />
    </section>
    {month && summary?.month === month && (summary.pool?.data ? <ExpenseTotals rows={summary.pool.data} pool={summary.pool} /> : <p role="status">Expense totals unavailable.</p>)}
    {Number(available) < 0 && <Alert tone="warning" title="Lending pool shortfall">
      Outflows exceed contributions by {money(-Number(available))} through this month. Reconcile the ledger.
    </Alert>}
    <TransactionFeedback message={notice} onDone={() => setNotice("")} />
    {error && !dialog && <Alert tone="danger" title="Expenses unavailable">{error}</Alert>}
    <section className="panel">
      <h2 className="text-lg font-bold">Group expenses</h2>
      <p className="mt-1 text-sm text-charcoal/75">Lending pool calculations deduct posted expenses through the selected month. Reversals restore the amount. Posted expenses also reduce group surplus before monthly interest accrues.</p>
      {admin && !writable && <p className="mt-2 text-sm">Select an unlocked month in an active cycle to record expenses.</p>}
      {month && !page && !error && <Skeleton lines={4} />}
      {month && page?.data.length === 0 && <p className="py-6">No expenses match this selection.</p>}
      {month && page?.data.map(row => <ExpenseRow key={row.id} {...{row,user,writable,dual,busy,open}} />)}
      <div className="mt-3 flex gap-3">
        {cursor && <Button variant="secondary" onClick={() => setHistory(history.slice(0,-1))}>Previous</Button>}
        {page?.next && <Button onClick={() => setHistory([...history,page.next])}>Next</Button>}
      </div>
    </section>
    <Modal open={!!dialog} title={dialog} onClose={() => !busy && setDialog("")}>
      <form onSubmit={submit} className="grid gap-4">
        {error && <Alert tone="danger" title="Check this expense">{error}</Alert>}
        {dialog === "Categories" ? <>
          <Select label="Category" placeholder="Add a category" value={selected?.id || ""} onChange={id => {
            const cat = categories.find(c => c.id === id);
            select(cat); setForm(cat ? { name:cat.name, active:cat.active } : {});
          }} options={categories.map(c => ({ value:c.id, label:c.name + (c.active ? "" : " (inactive)") }))} />
          <Field label="Name" required maxLength={80} {...bind("name")} />
          {selected && <label><input type="checkbox" checked={form.active} onChange={e => setForm({...form,active:e.target.checked})} /> Active</label>}
          <Button loading={busy}>Save category</Button>
        </> : editing && period ? <>
          <div className="grid gap-3 sm:grid-cols-2">
            <DateInput label="Expense date" required min={date(period.period_start)} max={date(period.period_end)} {...bind("expenseDate")} />
            <CurrencyInput label="Amount" min="0.01" required {...bind("amount")} />
            <Select label="Category" placeholder="Choose a category" required options={categories.filter(c => c.active).map(c => ({value:c.id,label:c.name}))} {...bind("categoryId")} />
            <Select label="Payment method" required options={methods} {...bind("paymentMethod")} />
          </div>
          <Field label="Reference" required maxLength={100} hint="Use a unique bank or receipt reference for this cycle." {...bind("reference")} />
          <Field label="Description" required maxLength={300} {...bind("description")} />
          <Field label="Notes" maxLength={1000} {...bind("notes")} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} value="draft">Save draft</Button>
            <Button loading={busy} value="submit">Submit for approval</Button>
          </div>
        </> : selected && <>
          <p>{dialog === "Reverse expense" ? "This posts a reversal and removes the expense from posted totals." :
            dialog === "Approve and post" ? "Approval posts this group cost to the ledger." : "Rejection leaves the ledger unchanged."}</p>
          {dialog === "Approve and post" && (available == null
            ? <p role="status">Lending balance unavailable. Check the ledger before approving.</p>
            : <><p>Lending balance through this month at last refresh · {money(available)}</p>
              {Number(selected.amount) > Number(available) && <Alert tone="warning" title="Expense exceeds lending balance">
                Check the funding source before approving. This warning does not prevent posting.
              </Alert>}</>)}
          <strong>{selected.category_name} · {money(selected.amount)}</strong>
          <p>{selected.expense_date} · {selected.reference} · {selected.description}</p>
          {dialog !== "Approve and post" && <Field label="Reason" required minLength={3} maxLength={500} {...bind("reason")} />}
          <Button loading={busy} variant={dialog === "Approve and post" ? "primary" : "danger"}>{dialog}</Button>
        </>}
      </form>
    </Modal>
  </Page>;
}

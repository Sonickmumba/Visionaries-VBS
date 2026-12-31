import React, { useRef, useState } from "react";
import { Button, Modal } from "./index.jsx";
import { exactMoney, money } from "../../utils/money.js";
import { financialMessages } from "../../utils/financialFeedback.js";

export function MoneyDisplay({ value, state, exact = false }) {
  if (state === "loading") return <span className="ui-skeleton block" role="status" aria-label="Loading amount"><span className="block h-4 rounded-full bg-mist" /></span>;
  if (state === "pending") return "Pending";
  if (state === "failed") return "Unable to calculate";
  return exact ? exactMoney(value) : money(value);
}

// All figures belong to the caller's preview. Never infer a new balance here.
export function FinancialReview({ variant = "danger", confirmLabel, progress, action, subject, period, amounts = [], consequence, onCancel, onConfirm }) {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  async function confirm() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }
  return <Modal open title={action} periodLabel={period} onClose={() => { if (!locked.current) onCancel(); }}
    footer={<>
      <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      <Button type="button" variant={variant} loading={busy} disabled={busy} onClick={confirm}>{confirmLabel || "Confirm " + action.toLowerCase()}</Button>
    </>}>
    <strong>{subject}</strong>
    <dl className="financial-breakdown">
      {amounts.map(({ label, value, before, after }) => <div key={label}>
        <dt>{label}</dt>
        <dd>{before !== undefined || after !== undefined
          ? <>Before {money(before)} · After {money(after)}</>
          : money(value)}</dd>
      </div>)}
    </dl>
    <p>{consequence}</p>
    {busy && <p role="status">{progress || financialMessages.processing}</p>}
  </Modal>;
}

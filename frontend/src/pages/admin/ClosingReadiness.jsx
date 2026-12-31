import { PoolThroughMonth } from "../../components/PoolFunds.jsx";
import React from "react";
import { money } from "../../utils/money.js";
import { interestWarning } from "./interestReview.js";

export function describeChecks(data) {
  if (!data) return { warning:"Supplementary checks unavailable." };
  return { ...data, warning:data.allocationError || interestWarning(data, data.pool) };
}

export function ClosingReadiness({ preview, checks, count, exceptions, onReview }) {
  const totals = preview.totals || {};
  return <section className="panel mb-4 rounded-2xl border border-mist bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-forest">Closing readiness · {count} members</h2>
      <span className="text-sm">{preview.generatedAt ? "Preview generated " + new Date(preview.generatedAt).toLocaleString("en-GB", {timeZone:"Africa/Lusaka"}) + " CAT" : "Preview time unavailable"}</span>
    </div>
    <div className="my-3 grid gap-3 md:grid-cols-2">
      {[["Savings", totals.openingSavings, totals.closingSavings], ["Loans", totals.openingLoans, totals.closingLoans]].map(([name, opening, closing]) =>
        <div key={name} className="rounded-xl bg-cream p-3 tabular-nums">
          <p className="text-sm">{name} · Opening {money(opening)}</p>
          <strong className="break-words text-xl text-forest">Closing {money(closing)}</strong>
        </div>)}
    </div>
    <p className="mb-2 text-sm">Pool through the selected month</p>
    <PoolThroughMonth totals={checks ?? {}} />
    <dl className="financial-breakdown">
      <div><dt>Loans issued to date</dt><dd>{money(checks?.totalLoansIssued)}</dd></div>
      <div><dt>Unborrowed money</dt><dd>{money(checks?.unborrowedMoney)}</dd></div>
      <div><dt>Common interest preview</dt><dd>{money(checks?.pool)}</dd></div>
      {checks?.existing_pool != null && <div><dt>Previously posted pool</dt><dd>{money(checks.existing_pool)}</dd></div>}
      <div><dt>Posted expenses this month</dt><dd>{money(checks?.posted)}</dd></div>
      <div><dt>Pending expenses this month</dt><dd>{money(checks?.pending)}</dd></div>
    </dl>
    <p className="my-2 text-sm">Net posted expenses reduce the common-interest pool, but remain separate from member closing balances. Pending and reversed expenses do not reduce it. A dash means the check is unavailable. Transaction approval and bank reconciliation require separate review.</p>
    {!checks?.allocationError && checks?.existing_pool != null && <p>Closing can reuse existing assessments. Check the posted run before confirming.</p>}
    {Number(checks?.availableBeforeFloor) < 0 && <p role="alert">Outflows exceed the lending pool by {money(-Number(checks.availableBeforeFloor))}. Reconcile this shortfall before closing.</p>}
    {Number(checks?.pending) > 0 && <p role="alert">Review pending expenses before locking this month. They have not reduced the balance.</p>}
    {checks?.existing_pool != null && checks?.pool != null && Number(checks.pool) !== Number(checks.existing_pool) &&
      <p role="alert">The previous interest pool differs from the current preview. Check for active assessments before closing.</p>}
    {checks?.warning && <p role="alert" className="font-bold text-red-800">{checks.warning}</p>}
    <button type="button" className="py-2 font-bold text-emerald underline" onClick={onReview}>Review exceptions ({exceptions})</button>
  </section>;
}

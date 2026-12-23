import React, { useState } from "react";
import { combinedDisplayAmount, exactMoney, money } from "../../utils/money.js";

export function MonthlyBalances({ snapshots = [], loan = false, onStatement }) {
  const [page, setPage] = useState(0);
  const start = Math.min(page, Math.max(0, Math.ceil(snapshots.length / 6) - 1)) * 6;
  const rows = snapshots.slice(start, start + 6);
  const closing = row => loan ? row.loan_carried_forward : row.accumulated_savings_carried_forward;
  const peak = Math.max(1, ...rows.map(row => Number(closing(row)) || 0));
  return <section className="my-4 min-w-0 rounded-2xl border border-mist bg-white p-4 text-forest shadow-soft">
    <h2 className="text-lg font-extrabold">{loan ? "How this balance was calculated" : "Monthly savings"}</h2>
    <p className="my-2 text-sm text-charcoal/75">{loan
      ? "Posted borrowing includes top-ups and converted penalties. Assessed interest adds to debt. Principal and interest payments reduce it. Pending requests are excluded."
      : "Guaranteed interest applies to opening savings plus the month’s deposit. Only principal uses your savings allowance."}</p>
    {!rows.length && <p>No monthly closing records yet.</p>}
    {rows.map(row => {
      const fields = loan ? [
        ["Opening loan", row.loan_brought_forward], ["Assessed interest", row.loan_interest_assessed],
        ["Interest paid", row.interest_repaid], ["Principal paid", row.principal_repaid],
        ["New borrowing", row.new_loan_amount], ["Top-ups", row.top_up_amount],
        ["Converted penalties", row.converted_penalty_loan_amount], ["Closing debt", closing(row)],
      ] : [
        ["Opening savings", row.savings_brought_forward], ["Deposit", row.savings_deposit],
        ["Interest base", combinedDisplayAmount(row.savings_brought_forward, row.savings_deposit)],
        ["Guaranteed interest", row.savings_interest], ["Closing savings", closing(row)],
      ];
      const exact = loan ? row.exact_loan_balance : row.exact_accumulated_savings;
      const interest = loan ? row.exact_loan_interest : row.exact_savings_interest;
      return <details className="border-t border-mist py-2" key={row.cycle_month_id}>
        <summary className="cursor-pointer py-2 font-bold">Month {row.month_number}
          <strong className="float-right tabular-nums">{money(closing(row))}</strong>
          <span aria-hidden="true" className="mt-2 block h-1.5 rounded-full bg-mist">
            <span className="block h-full rounded-full bg-emerald" style={{width: Math.max(0, Number(closing(row)) || 0) / peak * 100 + "%"}} />
          </span>
        </summary>
        <dl className="grid gap-2 rounded-xl bg-cream p-3 text-sm">
          {fields.map(([label,value]) => <div key={label} className="flex flex-wrap justify-between gap-1"><dt>{label}</dt><dd className="font-bold tabular-nums">{money(value)}</dd></div>)}
        </dl>
        {exact != null && <p className="my-2 break-all text-sm">Exact closing {exactMoney(exact)} · Interest {exactMoney(interest)}</p>}
        {onStatement && <button type="button" className="py-2 font-bold text-emerald underline" onClick={onStatement}>View member statement</button>}
      </details>;
    })}
    {snapshots.length > 6 && <div className="flex justify-between py-2">
      <button type="button" disabled={!start} onClick={() => setPage(start / 6 - 1)}>Newer</button>
      <button type="button" disabled={start + 6 >= snapshots.length} onClick={() => setPage(start / 6 + 1)}>Older</button>
    </div>}
  </section>;
}

import React, { useState } from "react";
import { money, hasAmount } from "../utils/money.js";

const series = {
  amount: ["Savings growth", "Accumulated savings"],
  outstanding: ["Outstanding loans", "Member balances"],
  credited: ["Savings interest", "Interest credited"],
  assessed: ["Loan interest", "Interest assessed"],
  received: ["Interest repayments", "Loan interest received"],
  principal: ["Principal repayments", "Principal repaid"],
  unborrowed: ["Unborrowed money", "Unborrowed pool balance"],
};

const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 2 });
const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

export function DashboardTrend({ history = [] }) {
  const [key, select] = useState("amount");
  const [title, description] = series[key];
  const points = history.filter(row => hasAmount(row[key]));
  const peak = points.reduce((max, row) => Math.max(max, Math.abs(Number(row[key]))), 0);
  const step = Math.max(1, 10 ** Math.floor(Math.log10(peak / 3 || 1)));
  const scale = Math.max(1, Math.ceil(peak / 3 / step)) * step * 3;
  const negative = points.some(row => Number(row[key]) < 0);
  return (
    <section className="panel dashboard-panel savings-growth">
      <h2><select aria-label="Performance trend" value={key} onChange={event => select(event.target.value)}>
        {Object.entries(series).map(([field, [label]]) => <option key={field} value={field}>{label}</option>)}
      </select></h2>
      <p>{description} by month</p>
      {!points.length ? <p>Waiting for the first monthly summary.</p> :
        <div className="trend-plot" style={negative ? { "--interval": "50%" } : undefined} role="region" aria-label={title + " in kwacha"}>
          <div aria-hidden="true">{(negative ? [3, 0, -3] : [3, 2, 1, 0]).map(n =>
            <span key={n}>K{compact.format(n * scale / 3)}</span>)}</div>
          <ol tabIndex={0} aria-label="Monthly summaries">
            {points.map((row, index) => {
              const prior = points[index - 1];
              const amount = Number(row[key]);
              const label = row.period ? monthName.format(new Date(row.period)) : "Month " + row.month;
              return <li key={row.month} tabIndex={0}>
                <div aria-hidden="true"><span style={{
                  height: Math.abs(amount) / scale * (negative ? 50 : 100) + "%",
                  bottom: negative ? "50%" : 0, transform: amount < 0 ? "translateY(100%)" : undefined,
                }} /></div>
                {label}<strong>Month {row.month} · {money(row[key])}
                  {prior && <small>Compared with month {prior.month} · {money(prior[key])}</small>}
                </strong>
              </li>;
            })}
          </ol>
        </div>}
    </section>
  );
}

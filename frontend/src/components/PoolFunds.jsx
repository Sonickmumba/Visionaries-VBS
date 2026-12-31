import React from "react";
import { money } from "../utils/money.js";
import "../styles/pool-funds.css";

export function PoolFunds({ position }) {
  const net = money(position?.net_pool_funds);
  const missing = money(position?.pool_contributions) === "—" || net === "—" || money(position?.net_posted_expenses) === "—";
  return (
    <section className="pool-funds" aria-label="Group pool funds">
      <dl className="pool-funds-values">
        <div className="pool-funds-net">
          <dt>Net Pool Funds</dt>
          <dd>{net}</dd>
          <small>After expenses, before loans</small>
        </div>
        <div>
          <dt>Gross Pool Contributions</dt>
          <dd>{money(position?.pool_contributions)}</dd>
        </div>
        <div>
          <dt>Less Group Expenses</dt>
          <dd>{money(position?.net_posted_expenses)}</dd>
        </div>
      </dl>
      {missing && <p>Net pool breakdown unavailable for this period.</p>}
      {!missing && Number(position.net_pool_funds) < 0 && <p>Posted expenses exceed contributions.</p>}
    </section>
  );
}

export function PoolThroughMonth({ totals }) {
  return <PoolFunds position={{
    pool_contributions: totals.totalPoolContributions,
    net_posted_expenses: totals.netPostedExpenses,
    net_pool_funds: totals.netPoolFunds,
  }} />;
}

import React, { useMemo, useState } from "react";
import { Button, DataTable, Input, Pagination } from "./ui/index.jsx";
import { money } from "../utils/money.js";

export const amounts = {
  savings_principal: "Savings principal", savings_interest: "Savings interest",
  accumulated_savings: "Accumulated savings", group_surplus_share: "Group surplus share",
  gross_shareout: "Gross entitlement", outstanding_loan_balance: "Outstanding loan",
  unpaid_penalties: "Unpaid penalties", unpaid_common_interest: "Unpaid common interest",
  total_deductions: "Total deductions", net_shareout: "Net shareout",
};

export function stage(status) {
  return ({POSTED:"Posted", APPROVED:"Approved", DRAFT:"Estimate · draft", CANCELLED:"Cancelled"})[status] || "No calculation recorded";
}

export function payment(member) {
  if (member?.paid_at) return "Paid · " + String(member.paid_at).slice(0,10);
  return member?.status === "PAID" ? "Paid" : "Payment unconfirmed";
}

export const fullName = row => [row.first_name, row.last_name, row.member_code].filter(Boolean).join(" ") || "Member";

// A preview includes exact input fields as well as rounded settlement fields.
export function settlement(row, key) {
  return row?.[key.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] ?? row?.[key];
}

export function Figures({ labels, data }) {
  return <dl className="shareout-figures">{Object.entries(labels).map(([key,label]) =>
    <div key={key}><dt>{label}</dt><dd>{money(settlement(data,key))}</dd></div>)}</dl>;
}

export function Breakdown({ member }) {
  return <>
    <h3>{fullName(member)}</h3>
    <Figures labels={amounts} data={member} />
    <p>{payment(member)}</p>
    {member.posted_ledger_transaction_id && <p className="break-words">Ledger reference · {member.posted_ledger_transaction_id}</p>}
    {member.lineItems?.length > 0 && <details><summary>Calculation detail</summary>
      <DataTable columns={["Recorded item","Amount"]} rows={member.lineItems.map(item => [item.label,money(item.amount)])} />
    </details>}
  </>;
}

const allocations = ["accumulated_savings","group_surplus_share","total_deductions","net_shareout"];
const obligations = ["outstanding_loan_balance","unpaid_penalties","unpaid_common_interest","total_deductions"];

export function AllocationList({ members, onSelect, deductions = false }) {
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(1);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? members.filter(row => fullName(row).toLowerCase().includes(term)) : members;
  },[members,query]);
  const pages = Math.max(1,Math.ceil(matches.length/50));
  const current = Math.min(page,pages);
  const visible = matches.slice((current-1)*50,current*50);
  const keys = deductions ? obligations : allocations;
  return <>
    <Input label="Find member" type="search" value={query} onChange={value => {setQuery(value); setPage(1);}} />
    <p role="status">{matches.length} matches · Group totals cover all members.</p>
    {matches.length > 50 && <Pagination page={current} totalPages={pages} onPageChange={setPage} />}
    <div className="shareout-list">
      {visible.map((row,index) => <article key={row.cycle_member_id || row.member_code || fullName(row)+index}>
        <strong>{fullName(row)}</strong>
        {keys.map(key => <div key={key}><small>{amounts[key]}</small><b>{money(settlement(row,key))}</b></div>)}
        {onSelect && <Button size="sm" variant="secondary" onClick={() => onSelect(row)}>Details</Button>}
      </article>)}
    </div>
  </>;
}

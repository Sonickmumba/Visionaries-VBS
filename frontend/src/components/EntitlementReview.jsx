import React, { useMemo, useState } from "react";
import { Input, Pagination, Select } from "./ui/index.jsx";
import { fullName } from "./ShareoutReview.jsx";
import { money } from "../utils/money.js";

const labels = {
  ELIGIBLE:"Eligible", PENDING:"Provisional · exit pending",
  EXCLUDED:"Excluded", REVIEW:"Excluded · review balances",
};
const fields = {
  savings:"Accumulated savings", ledgerSavings:"Savings ledger", loan:"Loan balance",
  ledgerLoan:"Loan ledger", penalties:"Unpaid penalties", common:"Common interest balance",
  membership:"Membership fee", social:"Social fund",
};

export function EntitlementReview({ summary }) {
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("");
  const [page,setPage] = useState(1);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (summary?.rows || []).filter(row => (!filter || row.decision === filter) &&
      (!term || fullName(row).toLowerCase().includes(term)));
  },[summary,search,filter]);
  if (!summary?.rows) return null;
  const pages = Math.max(1,Math.ceil(matches.length/50));
  const current = Math.min(page,pages);
  return <section className="grid gap-3" aria-label="Share-out eligibility">
    <h3>Who shares the surplus?</h3>
    <p>An active group membership and an active cycle enrolment are both required for an equal share before deductions. Login status, savings and fee payments do not determine eligibility.</p>
    <p>{summary.eligible} in the draft split, including {summary.pending} pending exits · {summary.excluded} excluded · {summary.unresolved} excluded accounts with balances</p>
    {summary.inactiveMemberships > 0 && <p className="font-bold">Excluded for inactive group membership · {summary.inactiveMemberships}</p>}
    <p>Pending exits and unresolved balances prevent final posting. Negative balances indicate credits. Ledger comparisons are shown separately and are never added twice.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Input label="Search enrolments" type="search" value={search} onChange={v=>{setSearch(v);setPage(1);}} />
      <Select label="Eligibility" placeholder="All enrolments" value={filter} onChange={v=>{setFilter(v);setPage(1);}}
        options={Object.entries(labels).map(([value,label])=>({value,label}))} />
    </div>
    <p role="status">{matches.length} matching enrolments</p>
    {pages > 1 && <Pagination page={current} totalPages={pages} onPageChange={setPage} />}
    <div className="shareout-list">
      {matches.slice((current-1)*50,current*50).map(row =>
        <article key={row.cycle_member_id}>
          <strong>{fullName(row)}</strong>
          <span>{labels[row.decision]} · {row.cycle_member_status.toLowerCase()} in cycle</span>
          {row.membership_active === false && <span>Group membership inactive</span>}
          {row.exit_pending_from && <span>Exit requested from month {row.exit_pending_from}</span>}
          {Object.entries(row.balances).map(([key,value]) =>
            <div key={key}><small>{fields[key]}</small><b>{money(value)}{Number(value) !== 0 && Math.abs(Number(value)) < 0.01 && ` (K${value})`}</b></div>)}
        </article>)}
    </div>
  </section>;
}

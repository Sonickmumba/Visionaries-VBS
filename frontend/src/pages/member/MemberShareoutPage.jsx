import React, { useEffect, useState } from "react";
import { api } from "../../api/client.js";
import { Alert, Button, EmptyState, Skeleton } from "../../components/ui/index.jsx";
import { AllocationList, amounts, Breakdown, fullName, payment, stage } from "../../components/ShareoutReview.jsx";
import { PeriodFields, PeriodWorkspace, usePeriod } from "../../contexts/FinancialPeriod.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { money } from "../../utils/money.js";
import { buildCsv } from "../../utils/exportSafety.js";
import "../../styles/shareout.css";

export function statementCsv(cycle, summary, member) {
  return buildCsv([
    ["Cycle",cycle.name], ["Member",fullName(member)], ["Status",stage(summary.status)],
    ["Payment",payment(member)], ["Ledger reference",member.posted_ledger_transaction_id],
    ...Object.entries(amounts).map(([key,label]) => [label,member[key]]),
    ...(member.lineItems || []).map(item => [item.label,item.amount]),
  ]);
}

function Entitlement({ member }) {
  return <dl className="entitlement">
    {["savings_principal","savings_interest","group_surplus_share","total_deductions","net_shareout"].map(key => {
      const value = money(member[key]);
      return <div key={key}>
        <dt>{amounts[key]}</dt>
        <dd>{key === "total_deductions" && Number(member[key]) > 0 ? "−" : ""}{value}</dd>
      </div>;
    })}
  </dl>;
}

function GroupAllocations({ cycleId, apiClient }) {
  const [rows,setRows] = useState(null);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiClient("/reports/center?report=allocations&cycleId=" + cycleId, {signal:controller.signal})
      .then(result => { if (!controller.signal.aborted) setRows(result.data.rows); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  },[cycleId,apiClient]);
  if (failed) return <Alert tone="danger" title="Group allocations unavailable">Reopen to retry.</Alert>;
  if (!rows) return <Skeleton lines={3} />;
  return rows.length ? <AllocationList members={rows} /> : <p>No posted allocations.</p>;
}

export function PersonalShareout({ apiClient }) {
  const period = usePeriod();
  const {cycleId,cycle} = period;
  const [data,setData] = useState(undefined);
  const [failed,setFailed] = useState(false);
  const [group,setGroup] = useState(false);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiClient("/shareout?cycleId=" + cycleId,{signal:controller.signal})
      .then(response => { if (!controller.signal.aborted) setData(response.data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  },[cycleId,apiClient,retry]);
  const summary = data?.shareout;
  const member = data?.members?.[0];
  const posted = summary?.status === "POSTED";
  function download() {
    const url = URL.createObjectURL(new Blob(["\uFEFF",statementCsv(cycle,summary,member)],{type:"text/csv;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "shareout-" + cycleId + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  return <>
    <div className="panel"><PeriodFields period={period} cycleOnly /></div>
    {failed ? <Alert tone="danger" title="Shareout unavailable"><Button onClick={() => {setFailed(false); setRetry(n => n+1);}}>Retry</Button></Alert>
      : data === undefined ? <Skeleton lines={4} />
      : member && summary && summary.status !== "CANCELLED" ? <section className="personal-statement grid gap-4">
        <header className="rounded-app bg-gradient-to-br from-forest to-emerald p-5 text-cream shadow-lift">
          <span>{cycle.name} · {stage(summary.status)}</span>
          <h2>{posted ? "Posted net shareout" : "Provisional net shareout"}</h2>
          <strong className="break-words text-3xl">{money(member.net_shareout)}</strong>
          <p>{posted ? "Posting records your entitlement. Payment is tracked separately." : "This amount can change before posting."}</p>
        </header>
        <div className="panel">
          <h3>{fullName(member)}</h3>
          <Entitlement member={member} />
          <p>{payment(member)}</p>
          <details><summary>View calculation</summary><Breakdown member={member} /></details>
          {summary.eligible_member_count > 0 && Number(summary.total_group_surplus) >= 0 && <p>The group surplus of {money(summary.total_group_surplus)} is split equally among {summary.eligible_member_count} eligible cycle participants before individual deductions.</p>}
          <p>Social fund, membership fees and valid penalties earn interest together. Penalties count from the assessment month, excluding waived balances and reversals. Payments and conversions do not add a second charge. The equal allocation includes any rounding adjustment assigned by the service.</p>
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button onClick={download}>Download statement CSV</Button>
            <Button variant="secondary" onClick={() => window.print()}>Print statement</Button>
          </div>
        </div>
      </section> : <EmptyState title="No personal calculation available" message={summary && summary.status !== "CANCELLED" ? "This calculation has no allocation for your enrolment. Ask the administrator to review your participation and any outstanding balances." : stage(summary?.status)} />}
    {posted && <section className="panel">
      <h2>Group allocations</h2>
      <p>Group net shareout · {money(summary.total_net_shareout)}</p>
      <Button variant="secondary" aria-expanded={group} onClick={() => setGroup(!group)}>{group ? "Hide allocations" : "View group allocations"}</Button>
      {group && <GroupAllocations cycleId={cycleId} apiClient={apiClient} />}
    </section>}
  </>;
}

export function MemberShareoutPage({ initialPeriod, apiClient = api }) {
  return <Page title="My Shareout" className="my-shareout grid gap-4">
    <p className="muted">My End-of-Cycle Shareout · Status and payment details</p>
    <PeriodWorkspace initialPeriod={initialPeriod} page="shareout"><PersonalShareout apiClient={apiClient} /></PeriodWorkspace>
  </Page>;
}

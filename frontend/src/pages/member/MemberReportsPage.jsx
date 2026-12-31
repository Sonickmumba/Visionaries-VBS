import React, { useState } from "react";
import { PeriodWorkspace } from "../../contexts/FinancialPeriod.jsx";
import { Button } from "../../components/ui/index.jsx";
import { ReportsPage } from "../admin/ReportsPage.jsx";

const personal = ["statement", "savings", "loans", "declaration", "penalties", "shareout"];

export function MemberReportsPage({ initialPeriod, setPage, reportsApi, initialData, initialCycles, initialCycleDetail, requestedReport }) {
  const [group, setGroup] = useState(true);
  React.useEffect(() => setGroup(true), [requestedReport]);
  return <>
    <nav aria-label="Financial reports" className="mb-4 flex flex-wrap gap-2">
      <Button variant={group ? "primary" : "secondary"} aria-pressed={group} onClick={() => setGroup(true)}>Group transparency</Button>
      <Button variant={group ? "secondary" : "primary"} aria-pressed={!group} onClick={() => setGroup(false)}>My finances</Button>
      <Button variant="secondary" onClick={() => setPage?.("member-more")}>More</Button>
    </nav>
    {group ? <PeriodWorkspace initialPeriod={initialPeriod} page="reports" bypass={Boolean(initialCycles || initialData)}>
      <ReportsPage notificationMemberId={initialPeriod?.cycleMemberId} notificationCycleId={initialPeriod?.cycleId}
        initialMemberCode={initialPeriod?.memberCode} reportsApi={reportsApi} initialData={initialData} initialCycles={initialCycles}
        initialCycleDetail={initialCycleDetail} requestedReport={requestedReport} title="Member Reports"
        heroEyebrow="Transparency Reports" readOnlyNote="Read-only group reports for your cycle. Posted allocations show group payouts." />
    </PeriodWorkspace> : <section className="panel">
      <h2>My finances</h2>
      <div className="grid gap-3 md:grid-cols-3">{personal.map(name =>
        <Button key={name} variant="secondary" onClick={() => setPage?.("my-" + name)}>
          My {name}
        </Button>)}</div>
    </section>}
  </>;
}

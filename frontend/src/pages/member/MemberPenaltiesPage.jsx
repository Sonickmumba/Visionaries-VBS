import { PenaltyHistory } from "../../components/PenaltyHistory.jsx";
import { penaltyDue, penaltyBreakdown } from "../../utils/penaltyDisplay.js";
import { money } from "../../utils/money.js";
import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Banknote, ClipboardList, FileText, Gauge, PiggyBank, Receipt, RefreshCw } from "lucide-react";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  MobileActionTile,
  MobileHeader,
  MobileListCard,
  MobileMetricCard,
  MobileScreenShell,
  Skeleton,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { chooseActiveMembership, memberDashboardTotals } from "./MemberDashboardPage.jsx";
import "../../styles/member-penalties.css";

const dateOnly = (value) => value ? String(value).slice(0, 10) : "-";
const titleCase = (value) => String(value || "-").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());

function memberName(member) {
  return `${member?.first_name || ""} ${member?.last_name || ""}`.trim() || "Member";
}

function statusTone(status) {
  if (status === "PAID" || status === "CONVERTED_TO_LOAN") return "green";
  if (status === "PARTIALLY_PAID") return "amber";
  if (status === "WAIVED" || status === "REVERSED") return "gray";
  return "red";
}

function DetailValue({ label, value }) {
  return (
    <div className="grid gap-1 rounded-app border border-mist bg-cream p-3">
      <strong className="text-xs font-black uppercase text-charcoal/70">{label}</strong>
      <span className="break-words text-sm font-extrabold text-charcoal">{value}</span>
    </div>
  );
}

function MemberPenaltiesMobileHero({ summary, activeMembership, setPage }) {
  const heroTone = summary.outstanding > 0 ? "amber" : "green";

  return (
    <section className="member-penalties-hero" aria-label="Penalty account summary">
      <div className="member-penalties-hero-head">
        <div>
          <span>{activeMembership?.cycle_name || "Active cycle"}</span>
          <h2>My Penalties</h2>
        </div>
        <Badge text={summary.outstanding > 0 ? "Outstanding" : "Clear"} tone={heroTone} />
      </div>

      <div className="member-penalties-hero-main">
        <span>Penalty Due</span>
        <strong>{money(summary.outstanding)}</strong>
        <small>{summary.count} penalty records</small>
      </div>

      <div className="member-penalties-hero-actions">
        <Button type="button" size="sm" onClick={() => setPage?.("my-statement")}>Statement</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPage?.("my-declaration")}>Declare</Button>
      </div>

      <div className="member-penalties-hero-strip">
        <DetailValue label="Paid" value={money(summary.paid)} />
        <DetailValue label="Waived" value={money(summary.waived)} />
        <DetailValue label="Converted" value={money(summary.converted)} />
      </div>
    </section>
  );
}

export async function loadMemberPenaltyData({ memberApi = api } = {}) {
  const me = await memberApi("/auth/me");
  const activeMembership = chooseActiveMembership(me.cycleMemberships || []);
  if (!activeMembership) {
    return { me, activeMembership: null, statement: null, penalties: [] };
  }

  const [statement, penalties] = await Promise.all([
    memberApi(`/reports/member-statement/${activeMembership.id}`),
    memberApi(`/penalties/member/${activeMembership.id}`),
  ]);

  return {
    me,
    activeMembership,
    statement: statement.data,
    penalties: penalties.data || [],
    pagination: penalties.pagination,
    summary: penalties.summary,
  };
}

export function memberPenaltySummary(data) {
  const penalties = data?.penalties || [];
  const totals = memberDashboardTotals({ activeMembership: data?.activeMembership, statement: data?.statement });
  if (data?.summary?.outstanding != null) {
    const { assessed, paid, outstanding, converted, total } = data.summary;
    return { assessed:Number(assessed), paid:Number(paid), outstanding:Number(outstanding),
      waived:Number(data.summary.waived ?? 0), converted:Number(converted), count:Number(total), totalDue:totals.penaltyDue };
  }
  return {
    ...penaltyBreakdown(penalties),
    totalDue: totals.penaltyDue,
    count: penalties.length,
  };
}

function PenaltyRows({ penalties = [], memberApi }) {
  return (
    <DataTable
      columns={["Month", "Type", "Assessed", "Paid", "Outstanding", "Status", "History"]}
      rows={penalties.map((penalty) => [
        penalty.month_number ? `Month ${penalty.month_number}` : dateOnly(penalty.assessed_at),
        penalty.penalty_name || penalty.penalty_code || "-",
        money(penalty.amount_assessed),
        money(penalty.amount_paid),
        money(penaltyDue(penalty)),
        <Badge text={titleCase(penalty.status)} tone={statusTone(penalty.status)} />,
        <PenaltyHistory key={penalty.id} penalty={penalty} request={memberApi} />,
      ])}
      empty="No penalties found."
    />
  );
}

export function MemberPenaltiesPage({
  setPage,
  memberApi = api,
  initialData = null,
}) {
  const [data, setData] = useState(initialData);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialData === null);

  async function loadPage(page) {
    setLoading(true);
    setError("");
    try {
      const result = await memberApi(`/penalties/member/${activeMembership.id}?page=${page}`);
      setData(current => ({ ...current, penalties:result.data, pagination:result.pagination, summary:result.summary }));
    } catch (err) {
      setError("Penalty history could not load.");
    } finally { setLoading(false); }
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await loadMemberPenaltyData({ memberApi }));
    } catch (err) {
      setError(err.message || "Member penalties could not load.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialData === null) load();
  }, []);

  const activeMembership = data?.activeMembership;
  const penalties = data?.penalties || [];
  const summary = useMemo(() => memberPenaltySummary(data), [data]);

  return (
    <Page
      className="member-penalties-page grid gap-0"
      title="My Penalties"
      actions={(
        <>
          <Button type="button" variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Refresh</Button>
          <Button type="button" icon={Receipt} onClick={() => setPage?.("my-statement")}>View Statement</Button>
          <Button type="button" variant="secondary" onClick={() => setPage?.("member-dashboard")}>Back to Dashboard</Button>
        </>
      )}
    >
      {error ? <Alert tone="danger" title="Penalties failed">{error} <Button onClick={() => load()} disabled={loading}>Refresh account</Button></Alert> : null}

      {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : error && !activeMembership ? null : !activeMembership ? (
        <EmptyState title="No active cycle membership" message="Ask an administrator to enroll you into a cycle before penalty details can appear." />
      ) : (
        <>
          <p className="mb-3 text-sm">Totals cover the full cycle. Open settlement history to see when payments were received or reversed. Waived and converted balances are no longer due as penalties.</p>
          <div className="member-penalties-mobile">
            <MobileScreenShell>
              <MobileHeader
                eyebrow="Member Penalties"
                title={memberName(data?.me?.member)}
                subtitle={activeMembership.cycle_name || "Active cycle"}
              />

              <MemberPenaltiesMobileHero
                summary={summary}
                activeMembership={activeMembership}
                setPage={setPage}
              />

              <div className="member-penalties-mobile-metrics" aria-label="Member penalty summary">
                <MobileMetricCard label="Assessed" value={money(summary.assessed)} note="Total penalties" icon={AlertTriangle} tone="red" />
                <MobileMetricCard label="Paid" value={money(summary.paid)} note="Payments posted" icon={Receipt} tone="green" />
                <MobileMetricCard label="Converted" value={money(summary.converted)} note="Moved to loan balance" icon={Banknote} tone="blue" />
                <MobileMetricCard label="Statement Due" value={money(summary.totalDue)} note="Report total" icon={PiggyBank} tone={summary.totalDue > 0 ? "amber" : "green"} />
              </div>

              <section className="member-mobile-section" aria-label="Penalty actions">
                <div className="member-mobile-section-head">
                  <h2>Actions</h2>
                </div>
                <div className="member-penalties-mobile-actions">
                  <MobileActionTile label="Statement" icon={Receipt} onClick={() => setPage?.("my-statement")} />
                  <MobileActionTile label="Declare" icon={ClipboardList} tone="blue" onClick={() => setPage?.("my-declaration")} />
                  <MobileActionTile label="Refresh" icon={RefreshCw} tone="amber" onClick={load} disabled={loading} />
                </div>
              </section>

              <section className="member-mobile-section">
                <div className="member-mobile-section-head">
                  <h2>Penalty Breakdown</h2>
                  <Badge text={summary.outstanding > 0 ? "Outstanding" : "Clear"} tone={summary.outstanding > 0 ? "red" : "green"} />
                </div>
                <div className="member-penalties-mobile-breakdown">
                  <DetailValue label="Assessed" value={money(summary.assessed)} />
                  <DetailValue label="Paid" value={money(summary.paid)} />
                  <DetailValue label="Outstanding" value={money(summary.outstanding)} />
                  <DetailValue label="Waived" value={money(summary.waived)} />
        <DetailValue label="Converted To Loan" value={money(summary.converted)} />
                </div>
              </section>

              <section className="member-mobile-section">
                <div className="member-mobile-section-head">
                  <h2>Penalty Register</h2>
                  <Badge text={`${summary.count} records`} tone="blue" />
                </div>
                <div className="member-mobile-list">
                  {penalties.length ? penalties.map((penalty) => (
                    <div key={penalty.id}>
                    <MobileListCard
                      title={penalty.penalty_name || penalty.penalty_code || "Penalty"}
                      subtitle={penalty.month_number ? `Month ${penalty.month_number}` : dateOnly(penalty.assessed_at)}
                      meta={`Assessed ${money(penalty.amount_assessed)} · Paid ${money(penalty.amount_paid)}`}
                      value={`Due ${money(penaltyDue(penalty))}`}
                      status={{ label: titleCase(penalty.status), tone: statusTone(penalty.status) }}
                      icon={FileText}
                    />
                    <PenaltyHistory penalty={penalty} request={memberApi} />
                    </div>
                  )) : <p className="muted">No penalties found.</p>}
                </div>
              </section>
            </MobileScreenShell>
          </div>

          <div className="member-penalties-desktop">
            <div className="metrics member-penalties-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Card title="Penalty Due" value={money(summary.outstanding)} note={`${summary.count} records`} tone={summary.outstanding > 0 ? "red" : "green"} icon={AlertTriangle} />
              <Card title="Assessed" value={money(summary.assessed)} note="Total penalties" tone="amber" icon={FileText} />
              <Card title="Paid" value={money(summary.paid)} note="Payments posted" icon={Receipt} />
              <Card title="Converted to Loan" value={money(summary.converted)} note="Added to loan balance" tone="blue" icon={Banknote} />
            </div>

            <section className="panel member-penalties-context mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Penalty Breakdown</h2>
                <Badge text={summary.outstanding > 0 ? "Outstanding" : "Clear"} tone={summary.outstanding > 0 ? "red" : "green"} />
              </div>
              <div className="detail-grid member-penalties-detail-grid grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                <DetailValue label="Assessed" value={money(summary.assessed)} />
                <DetailValue label="Paid" value={money(summary.paid)} />
                <DetailValue label="Outstanding" value={money(summary.outstanding)} />
                <DetailValue label="Statement Due" value={money(summary.totalDue)} />
                <DetailValue label="Waived" value={money(summary.waived)} />
        <DetailValue label="Converted To Loan" value={money(summary.converted)} />
                <DetailValue label="Penalty Records" value={summary.count} />
              </div>
            </section>

            <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft">
              <div className="panel-head mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-lg font-extrabold text-charcoal">Penalty Register</h2>
                <Badge text={`${summary.count} records`} tone="blue" />
              </div>
              <PenaltyRows penalties={penalties} memberApi={memberApi} />
            </section>
          </div>
          {data.pagination?.totalPages > 1 && <nav aria-label="Penalty history" className="my-4 flex items-center justify-between">
            <Button disabled={data.pagination.page === 1} onClick={() => loadPage(data.pagination.page - 1)}>Previous</Button>
            Page {data.pagination.page} of {data.pagination.totalPages}
            <Button disabled={data.pagination.page >= data.pagination.totalPages} onClick={() => loadPage(data.pagination.page + 1)}>Next</Button>
          </nav>}
        </>
      )}
    </Page>
  );
}

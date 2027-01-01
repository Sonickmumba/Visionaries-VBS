import { PoolFunds } from "../../components/PoolFunds.jsx";
import { poolSource } from "../../utils/poolSource.js";
import { DashboardTrend } from "../../components/DashboardTrend.jsx";
import { money } from "../../utils/money.js";
import { PeriodSummary } from "../../contexts/FinancialPeriod.jsx";
import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarDays,

  ClipboardList,
  ChevronRight,
  Clock,
  FileBarChart,
  PiggyBank,
  Scale,
  Send,
} from "lucide-react";
import { api } from "../../api/client.js";
import { Alert, Badge, Button, Card, DataTable, EmptyState, Skeleton } from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import "../../styles/dashboard.css";


function cx(...classes) {
  return classes.filter(Boolean).join(" ");
}

function monthScope(financialPosition) {
  return financialPosition?.month_number ? `up to Month ${financialPosition.month_number}` : "latest calculated";
}

export function dashboardViewModel(data) {
  const totals = data?.totals || {};
  const declarations = data?.declarationStats || {};
  const pendingLoans = Number(data?.pendingLoans || 0);
  const missed = Number(declarations.current_month_missed ?? declarations.missed ?? 0);
  const awaitingReview = Number(declarations.current_month_review ?? declarations.awaiting_review ?? 0);
  const penalties = Number(totals.penalties || 0);
  const financialPosition = data?.financialPosition || {};
  const financialPositionScope = monthScope(financialPosition);

  return {
    cycleName: data?.cycle?.name || "No active cycle",
    monthLabel: data?.cycleMonth?.month_number ? `Month ${data.cycleMonth.month_number}` : "No active month",
    activeMembers: data?.activeMembers,
    monthCount: data?.monthCount,
    monthStatus: data?.cycleMonth?.status ? String(data.cycleMonth.status).replaceAll("_", " ") : "No active month",
    totals,
    declarations,
    financialPosition,
    financialPositionScope,
    heroStats: [
      { label: "Unborrowed Money", value: money(financialPosition.unborrowed_money), icon: Scale, page: "ledger", link: "View ledger", scope: financialPositionScope },
      { label: "Total Accumulated Savings", value: money(financialPosition.total_accumulated_savings), icon: PiggyBank, page: "savings", link: "View savings", scope: financialPositionScope },
      { label: "Loans Outstanding", value: money(totals.loans), icon: Banknote, page: "loans", link: "View loans", scope: "Cycle balance" },
    ],
    quickActions: [
      { label: "Review Declarations", detail: `${awaitingReview} awaiting`, page: "declarations", icon: ClipboardList, tone: "green" },
      { label: "Approve Loans", detail: `${pendingLoans} pending`, page: "loans", icon: Banknote, tone: "amber" },
      { label: "Run Monthly Closing", detail: viewMonthStatus(data?.cycleMonth?.status), page: "closing", icon: CalendarDays, tone: "blue" },
      { label: "View Reports", detail: "Cycle insights", page: "reports", icon: FileBarChart, tone: "teal" },
    ],
    poolCards: [
      {
        title: "Loans Issued",
        value: money(financialPosition.loans_issued),
        note: `Calculated ${financialPositionScope}`,
        tone: "blue",
        icon: Banknote,
      },
      {
        title: "Unborrowed Money",
        value: money(financialPosition.unborrowed_money),
        note: `Balance ${financialPositionScope}`,
        tone: "amber",
        icon: Scale,
      },
      {
        title: "CI Pool",
        value: money(financialPosition.common_interest_pool),
        note: poolSource(data?.financialPosition),
        tone: "teal",
        icon: Scale,
      },
      {
        title: "Total Accumulated Savings",
        value: money(financialPosition.total_accumulated_savings),
        note: `Through ${financialPositionScope.replace("up to ", "")}`,
        tone: "green",
        icon: PiggyBank,
      },
    ],
    cards: [
      {
        title: "Savings Collected",
        value: money(totals.savings),
        note: "Cycle principal",
        icon: PiggyBank,
        page: "savings",
      },
      {
        title: "Loans Outstanding",
        value: money(totals.loans),
        note: `${pendingLoans} pending requests`,
        tone: "blue",
        icon: Banknote,
        page: "loans",
      },
      {
        title: "Declarations Approved",
        value: declarations.approved || 0,
        note: `${awaitingReview} awaiting review`,
        tone: "green",
        icon: ClipboardList,
        page: "declarations",
      },
      {
        title: "Missed Declarations",
        value: missed,
        note: `${declarations.current_month_approved || 0} approved this month`,
        tone: "amber",
        icon: AlertTriangle,
        page: "declarations",
      },
      {
        title: "Common Interest",
        value: money(totals.common_interest),
        note: "Assessed to date",
        tone: "teal",
        icon: Scale,
        page: "common-interest",
      },
      {
        title: "Unpaid Penalties",
        value: money(totals.penalties),
        note: totals.penalty_summary
          ? `Cycle · Assessed ${money(totals.penalty_summary.assessed)} · Collected ${money(totals.penalty_summary.paid)} · Waived ${money(totals.penalty_summary.waived)} · Converted ${money(totals.penalty_summary.converted)}`
          : "Needs follow-up",
        tone: penalties > 0 ? "red" : "amber",
        icon: AlertTriangle,
        page: "penalties",
      },
    ],
    priorities: [
      { label: "Declarations to review", count: declarations.current_month_review, icon: ClipboardList, page: "declarations", tab: "review" },
      { label: "Pending loan requests", count: pendingLoans, icon: Banknote, page: "loans" },
      { label: "Missing declarations", count: declarations.current_month_missing, icon: Clock, page: "declarations", tab: "missed" },
    ],
  };
}

function viewMonthStatus(status) {
  return status ? String(status).replaceAll("_", " ") : "Choose month";
}

function DashboardLoading() {
  return (
    <>
      <div className="metrics grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <section className="metric" key={index}><Skeleton lines={3} /></section>
        ))}
      </div>
      <div className="grid two mt-5 grid gap-4 lg:grid-cols-2">
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={6} /></section>
        <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={5} /></section>
      </div>
    </>
  );
}

function ProgressPanel({ setPage }) {
  const steps = [
    ["Validate inputs", "Review declarations, savings, loans, contributions, and penalties."],
    ["Assess declarations", "Confirm missed declarations and penalty candidates."],
    ["Calculate savings interest", "Post monthly compound savings interest."],
    ["Calculate loan interest", "Post interest from brought-forward loan balances."],
    ["Allocate common interest", "Calculate charges from unborrowed pool money."],
    ["Review and lock", "Approve the closing run and lock the month."],
  ];

  return (
    <section className="panel dashboard-panel rounded-app border border-mist bg-cream p-4 shadow-soft">
      <div className="panel-head mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-charcoal">Monthly Closing Progress</h2>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPage?.("closing")}>Open Closing</Button>
      </div>
      {steps.map(([title, note], index) => (
        <button className="dashboard-step grid w-full grid-cols-[28px_minmax(0,0.7fr)_minmax(0,1fr)_22px] items-center gap-2.5 border-0 border-b border-mist bg-cream py-2.5 text-left" key={title} type="button" onClick={() => setPage?.("closing")}>
          <span className="grid h-6 w-6 place-items-center rounded-full bg-mist text-xs font-extrabold text-emerald">{index + 1}</span>
          <strong className="text-sm font-extrabold text-charcoal">{title}</strong>
          <small className="text-xs font-semibold text-charcoal/75">{note}</small>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const inflows = new Set(["SAVINGS_DEPOSIT", "SOCIAL_FUND_PAYMENT", "MEMBERSHIP_FEE_PAYMENT", "PRINCIPAL_REPAYMENT", "LOAN_INTEREST_REPAYMENT", "PENALTY_PAYMENT", "COMMON_INTEREST_PAYMENT"]);
const outflows = new Set(["LOAN_DISBURSEMENT", "LOAN_TOP_UP"]);

function activityAmount(item) {
  const value = money(item.amount);
  if (item.status !== "Posted" || !(Number(item.amount) > 0)) return value;
  return (inflows.has(item.type) ? "+" : outflows.has(item.type) ? "−" : "") + value;
}

function RecentActivity({ activity = [], setPage }) {
  return (
    <section className="panel dashboard-panel recent-ledger">
      <div className="panel-head">
        <h2>Recent activity</h2>
        <Button type="button" variant="secondary" onClick={() => setPage?.("ledger")}>View ledger →</Button>
      </div>
      <DataTable columns={["Member", "Transaction", "Date", "Status", "Amount"]}
        rows={activity.map(item => [
          item.member || "Group", item.type[0] + item.type.slice(1).toLowerCase().replaceAll("_", " "),
          item.date && Number.isFinite(Date.parse(item.date)) ? dateFormat.format(new Date(item.date)) : "—",
          <Badge text={item.status} tone={item.status === "Posted" ? "green" : "amber"} />,
          activityAmount(item),
        ])} empty="No ledger activity for this cycle." />
      {activity.length > 0 && <details><summary>How to read activity</summary>
        Dates are transaction dates, ordered by posting time. + indicates group inflow and − indicates outflow.
        Unsigned amounts show the recorded value. Reversed entries were undone by a reversal.
      </details>}
    </section>
  );
}

function PriorityPanel({ priorities, setPage, cycleId, monthId }) {
  return (
    <section className="panel dashboard-panel attention-panel" aria-labelledby="attention-heading">
      <h2 id="attention-heading">Needs attention</h2>
      {priorities.map(({ label, count, icon: Icon, page, tab }) => (
        <button key={label} type="button" onClick={() => setPage?.(page, tab ? { tab, cycleId, monthId } : { pendingCycleId: cycleId })}>
          <span className={tab === "missed" ? "attention-icon amber" : "attention-icon"}>
            <Icon size={19} aria-hidden="true" />
          </span>
          {label}
          <strong>{count ?? "—"}</strong>
          <ChevronRight size={19} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

function DashboardHero({ view, setPage }) {
  return (
    <section className="admin-context-band" aria-label="Admin dashboard summary">
      <div className="dashboard-period" aria-label="Current operating period">
        <strong>{view.monthLabel}{view.monthCount ? " of " + view.monthCount : ""}
          {view.activeMembers != null && " · " + view.activeMembers + " active members"}
          <span className="sr-only">{view.cycleName}</span>
        </strong>
        <span aria-label="Month status">{view.monthStatus === "DECLARATION PERIOD" ? "Declarations open" : view.monthStatus.toLowerCase()}</span>
      </div>
      <div className="dashboard-balances">
        {view.heroStats.map(({ label, value, icon: Icon, page, link, scope }) => (
          <button key={page} type="button" onClick={() => setPage?.(page)}>
            <span>{page === "savings" ? "Accumulated savings" : page === "loans" ? "Outstanding loans" : "Unborrowed money"}
              {page !== "ledger" && <Icon size={18} aria-hidden="true" />}</span>
            <strong>{value}</strong>
            <span className="sr-only">{label} · {scope} · {link}</span>
            {page === "ledger" ? <b>View cash movement →</b> :
              <small>{page === "savings" ? "Includes credited interest" : "Member balances only"}</small>}
          </button>
        ))}
      </div>
    </section>
  );
}

function QuickActions({ actions, setPage }) {
  return (
    <section className="admin-quick-actions mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4" aria-label="Quick actions">
      {actions.map(({ label, detail, page, icon: Icon, tone }) => (
        <button key={label} type="button" className={cx("grid min-h-[94px] grid-cols-[auto_1fr_auto] items-center gap-x-2.5 rounded-mobile border border-mist bg-cream p-3 text-left text-charcoal shadow-soft transition hover:border-emerald hover:shadow-lift", tone)} onClick={() => setPage?.(page)}>
          <span className="grid h-10 w-10 place-items-center rounded-app bg-mist text-emerald"><Icon size={18} aria-hidden="true" /></span>
          <strong className="text-sm font-extrabold text-charcoal">{label}</strong>
          <small className="col-start-2 text-xs font-extrabold capitalize text-charcoal/75">{detail}</small>
          <Send size={15} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

export function AdminDashboardPage({ setPage, auditor = false, onQueues, dashboardApi = api, initialData = undefined }) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(initialData === undefined);
  const [error, setError] = useState("");

  async function loadDashboard() {
    setLoading(true);
    setError("");
    try {
      const response = await dashboardApi("/reports/dashboard");
      setData(response.data);
    } catch (err) {
      setError(err.message || "Dashboard could not load.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialData === undefined) loadDashboard();
  }, []);

  const view = useMemo(() => dashboardViewModel(data), [data]);
  const queues = useMemo(() => {
    if (!data?.cycle || loading || error) return null;
    const cycleId = data.cycle.id;
    const monthId = data.cycleMonth?.id;
    return {
      declarations: monthId && { count: data.declarationStats?.current_month_review, intent: { tab: "review", cycleId, monthId } },
      loans: { count: data.pendingLoans, intent: { pendingCycleId: cycleId } },
    };
  }, [data, loading, error]);

  function openAction(page) {
    const period = { cycleId: data?.cycle?.id, monthId: data?.cycleMonth?.id };
    setPage?.(page, queues?.[page]?.intent ?? (page === "closing" ? period : null));
  }

  // Only expose counts while this exact dashboard snapshot is visible.
  useEffect(() => {
    if (!onQueues || !queues) return;
    onQueues(queues);
    return () => onQueues(null);
  }, [queues, onQueues]);

  return (
    <Page
      title="Dashboard"
      className="admin-dashboard-page"
      actions={<Button type="button" variant="secondary" icon={FileBarChart} onClick={() => setPage?.("reports")}>View reports</Button>}
    >
      <PeriodSummary cycle={data?.cycle} month={data?.cycleMonth} scope="No active month" />
      {error ? <Alert tone="danger" title="Dashboard unavailable">{error}</Alert> : null}
      {loading ? <DashboardLoading /> : error ? <Button onClick={loadDashboard}>Retry</Button> : !data ? (
        <EmptyState
          title="No active cycle"
          message="Activate a cycle and generate months before the dashboard can show operational statistics."
          action={<Button type="button" onClick={() => setPage?.("cycles")}>Open Cycles</Button>}
        />
      ) : (
        <>
          <DashboardHero view={view} setPage={setPage} />
          <div className="dashboard-insights">
            <DashboardTrend history={data.savingsHistory} />
            <PriorityPanel cycleId={data.cycle?.id} monthId={data.cycleMonth?.id} priorities={view.priorities} setPage={setPage} />
          </div>
          <RecentActivity activity={data.recentActivity} setPage={setPage} />
          {data.declarationStats?.current_month_missed > 0 && <Alert tone="warning" title="Assessed missed declarations">
            {data.declarationStats.current_month_missed} assessed this month. Missing declarations count only active members without a declaration.
          </Alert>}
          <QuickActions actions={auditor ? view.quickActions.filter(action => !["closing", "loans"].includes(action.page)) : view.quickActions} setPage={openAction} />
          {!auditor && <ProgressPanel setPage={openAction} />}

          <div className="metrics dashboard-metrics grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Key cycle metrics">
            {view.cards.filter((card) => ["Savings Collected", "Declarations Approved", "Unpaid Penalties"].includes(card.title)).map((card) => (
              <button className="dashboard-card block border-0 bg-transparent p-0 text-left" type="button" key={card.title} onClick={() => setPage?.(card.page)}>
                <Card {...card} />
              </button>
            ))}
          </div>

          <section className="panel dashboard-panel dashboard-financial-position mb-5 rounded-app border border-mist bg-cream p-4 shadow-soft">
            <div className="panel-head mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-charcoal">Cycle Financial Position {view.financialPositionScope}</h2>
              <Button type="button" size="sm" variant="secondary" onClick={() => setPage?.("common-interest")}>Open Common Interest</Button>
            </div>
            <PoolFunds position={view.financialPosition} />
            <div className="metrics dashboard-pool-metrics grid gap-4 md:grid-cols-2">
              {view.poolCards.filter(card => !view.heroStats.some(stat => stat.label === card.title)).map((card) => <Card key={card.title} {...card} />)}
            </div>
          </section>

        </>
      )}
    </Page>
  );
}

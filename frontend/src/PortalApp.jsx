import { NotificationBoundary, NotificationDestination } from "./contexts/NotificationDestination.jsx";
import React, { Suspense, lazy, useMemo } from "react";
import { EmptyState, Skeleton } from "./components/ui/index.jsx";
import { AppLayout, routeLabel, navigationFor } from "./layouts/AppLayouts.jsx";

function lazyNamed(loader, exportName) {
  return lazy(() => loader().then((module) => ({ default: module[exportName] })));
}

const AdminDashboardPage = lazyNamed(() => import("./pages/admin/AdminDashboardPage.jsx"), "AdminDashboardPage");
const AuditTrailPage = lazyNamed(() => import("./pages/admin/AuditTrailPage.jsx"), "AuditTrailPage");
const CommonInterestPage = lazyNamed(() => import("./pages/admin/CommonInterestPage.jsx"), "CommonInterestPage");
const CycleScreensPage = lazyNamed(() => import("./pages/admin/CycleScreensPage.jsx"), "CycleScreensPage");
const DeclarationScreensPage = lazyNamed(() => import("./pages/admin/DeclarationScreensPage.jsx"), "DeclarationScreensPage");
const ExpensesPage = lazyNamed(() => import("./pages/admin/ExpensesPage.jsx"), "ExpensesPage");
const LedgerPage = lazyNamed(() => import("./pages/admin/LedgerPage.jsx"), "LedgerPage");
const LoanScreensPage = lazyNamed(() => import("./pages/admin/LoanScreensPage.jsx"), "LoanScreensPage");
const MemberManagementPage = lazyNamed(() => import("./pages/admin/MemberManagementPage.jsx"), "MemberManagementPage");
const MonthlyClosingPage = lazyNamed(() => import("./pages/admin/MonthlyClosingPage.jsx"), "MonthlyClosingPage");
const PenaltyScreensPage = lazyNamed(() => import("./pages/admin/PenaltyScreensPage.jsx"), "PenaltyScreensPage");
const ReportsPage = lazyNamed(() => import("./pages/admin/ReportsPage.jsx"), "ReportsPage");
const SavingsContributionPage = lazyNamed(() => import("./pages/admin/SavingsContributionPage.jsx"), "SavingsContributionPage");
const SettingsPage = lazyNamed(() => import("./pages/admin/SettingsPage.jsx"), "SettingsPage");
const ShareoutPage = lazyNamed(() => import("./pages/admin/ShareoutPage.jsx"), "ShareoutPage");
const NotificationsPage = lazyNamed(() => import("./pages/NotificationsPage.jsx"), "NotificationsPage");
const MemberDashboardPage = lazyNamed(() => import("./pages/member/MemberDashboardPage.jsx"), "MemberDashboardPage");
const MemberDeclarationPage = lazyNamed(() => import("./pages/member/MemberDeclarationPage.jsx"), "MemberDeclarationPage");
const MemberLoansPage = lazyNamed(() => import("./pages/member/MemberLoansPage.jsx"), "MemberLoansPage");
const MemberMorePage = lazyNamed(() => import("./pages/member/MemberMorePage.jsx"), "MemberMorePage");
const MemberPenaltiesPage = lazyNamed(() => import("./pages/member/MemberPenaltiesPage.jsx"), "MemberPenaltiesPage");
const MemberReportsPage = lazyNamed(() => import("./pages/member/MemberReportsPage.jsx"), "MemberReportsPage");
const MemberSavingsPage = lazyNamed(() => import("./pages/member/MemberSavingsPage.jsx"), "MemberSavingsPage");
const MemberShareoutPage = lazyNamed(() => import("./pages/member/MemberShareoutPage.jsx"), "MemberShareoutPage");
const MemberStatementScreen = lazyNamed(() => import("./pages/member/MemberStatementPage.jsx"), "MemberStatementPage");

function PageLoadingFallback() {
  return (
    <section className="panel" aria-label="Loading workspace page">
      <Skeleton lines={8} />
    </section>
  );
}

function UnknownPage({ title }) {
  return (
    <EmptyState
      title={title}
      message="This page is not available yet."
    />
  );
}

function screenForRoute(page, setPage, pageTitle, navigationIntent, onLogout, user, setQueues, leaveGuard) {
  switch (page) {
    case "dashboard":
      return <AdminDashboardPage setPage={setPage} auditor={user.role === "AUDITOR"} onQueues={setQueues} />;
    case "cycles":
      return <CycleScreensPage />;
    case "members":
      return <MemberManagementPage />;
    case "declarations":
      return <DeclarationScreensPage initialTab={navigationIntent?.tab} />;
    case "savings":
      return <SavingsContributionPage />;
    case "loans":
      return <LoanScreensPage pendingCycleId={navigationIntent?.pendingCycleId} />;
    case "common-interest":
      return <CommonInterestPage />;
    case "penalties":
      return <PenaltyScreensPage />;
    case "expenses":
      return <ExpensesPage initialStatus={navigationIntent?.status} user={user} />;
    case "closing":
      return <MonthlyClosingPage reviewer={user} />;
    case "ledger":
      return <LedgerPage reference={navigationIntent?.sourceId} />;
    case "reports":
      return <ReportsPage setPage={setPage} requestedReport={navigationIntent?.report} />;
    case "shareout":
      return <ShareoutPage auditor={user.role === "AUDITOR"} readOnly={user.role === "AUDITOR"} />;
    case "audit":
      return <AuditTrailPage />;
    case "settings":
      return <SettingsPage leaveGuard={leaveGuard} setPage={setPage} onLogout={onLogout} />;
    case "notifications":
      return <NotificationsPage setPage={setPage} role={user.role} />;
    case "member-dashboard":
      return <MemberDashboardPage setPage={setPage} />;
    case "my-declaration":
      return <MemberDeclarationPage setPage={setPage} />;
    case "my-statement":
      return <MemberStatementScreen reversalReference={navigationIntent?.sourceId} setPage={setPage} />;
    case "my-penalties":
      return <MemberPenaltiesPage setPage={setPage} />;
    case "my-reports":
      return <MemberReportsPage initialPeriod={navigationIntent} setPage={setPage} requestedReport={navigationIntent?.report} />;
    case "my-shareout":
      return <MemberShareoutPage initialPeriod={navigationIntent} setPage={setPage} />;
    case "my-notifications":
      return <NotificationsPage setPage={setPage} role="MEMBER" />;
    case "my-savings":
      return <MemberSavingsPage setPage={setPage} />;
    case "my-loans":
      return <MemberLoansPage setPage={setPage} />;
    case "member-more":
      return <MemberMorePage setPage={setPage} onLogout={onLogout} />;
    default:
      return <UnknownPage title={pageTitle} />;
  }
}

export function PortalApp({ user, page: requested, setPage, navigationIntent = null, onLogout }) {
  const routes = navigationFor(user.role);
  const page = routes.some(([id]) => id === requested) ? requested : routes[0][0];
  const [queues, setQueues] = React.useState(null);
  const pageTitle = useMemo(() => routeLabel(page), [page]);

  const leaveGuard = React.useRef(null);
  const session = React.useRef(null);
  React.useEffect(() => {
    session.current = crypto.randomUUID?.() ?? String(Date.now());
    window.history.replaceState({ workspace: session.current, page }, "");
    function restore(event) {
      if (event.state?.workspace === session.current && routes.some(([id]) => id === event.state.page)) {
        if (leaveGuard.current && !leaveGuard.current()) {
          window.history.pushState({workspace:session.current,page:"settings"}, "");
          return;
        }
        setPage(event.state.page);
      }
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [routes]);

  function navigate(destination, intent) {
    if (!routes.some(([id]) => id === destination)) return;
    if (destination !== page && leaveGuard.current && !leaveGuard.current()) return;
    if (destination !== page) window.history.pushState({ workspace: session.current, page: destination }, "");
    setPage(destination, intent);
  }

  return (
    <AppLayout queues={page === "dashboard" ? queues : null} initialPeriod={["declarations", "closing", "expenses", "reports", "shareout", "common-interest"].includes(page) ? navigationIntent : null} user={user} page={page} setPage={navigate} onLogout={onLogout}>
      <NotificationBoundary key={page} onBack={navigationIntent?.fromInbox
        ? () => navigate(user.role === "MEMBER" ? "my-notifications" : "notifications") : null}>
        <NotificationDestination key={navigationIntent?.receiptId || page} notificationId={navigationIntent?.receiptId}>
          <Suspense fallback={<PageLoadingFallback />}>
            {screenForRoute(page, navigate, pageTitle, navigationIntent, onLogout, user, setQueues, leaveGuard)}
          </Suspense>
        </NotificationDestination>
      </NotificationBoundary>
    </AppLayout>
  );
}

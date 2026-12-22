import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Banknote,
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileBarChart,
  Gauge,
  Lock,
  LogOut,
  Menu,
  MoreHorizontal,
  PiggyBank,
  Receipt,
  Scale,
  Settings,
  HandCoins,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { WorkspaceRole } from "../contexts/WorkspaceRole.jsx";
import { PeriodHeader, PeriodWorkspace } from "../contexts/FinancialPeriod.jsx";
import { BrandMark } from "../components/BrandMark.jsx";
import { IconButton, MobileBottomNav as SharedMobileBottomNav } from "../components/ui/index.jsx";
import { useNotificationUnread } from "../contexts/NotificationUnreadContext.jsx";
import "../styles/layouts.css";

function cx(...classes) {
  return classes.filter(Boolean).join(" ");
}

export const adminNav = [
  ["dashboard", "Dashboard", Gauge],
  ["cycles", "Banking Cycles", CalendarDays],
  ["members", "Members", Users],
  ["declarations", "Declarations", ClipboardList],
  ["savings", "Savings", PiggyBank],
  ["loans", "Loans", Banknote],
  ["common-interest", "Common Interest", Scale],
  ["penalties", "Penalties", AlertTriangle],
  ["expenses", "Expenses", Receipt],
  ["closing", "Monthly Closing", CheckCircle2],
  ["ledger", "Ledger", BookOpen],
  ["reports", "Reports", FileBarChart],
  ["shareout", "Shareout", HandCoins],
  ["audit", "Audit Trail", Activity],
  ["notifications", "Notifications", Bell],
  ["settings", "Settings", Settings],
];

const auditorNav = adminNav.filter(([id]) => !["settings", "closing"].includes(id));

export function navigationFor(role) {
  return role === "MEMBER" ? memberNav : role === "AUDITOR" ? auditorNav : adminNav;
}

export const memberNav = [
  ["member-dashboard", "My Dashboard", Gauge],
  ["my-declaration", "My Declaration", ClipboardList],
  ["my-savings", "My Savings", PiggyBank],
  ["my-loans", "My Loans", Banknote],
  ["my-penalties", "My Penalties", AlertTriangle],
  ["my-statement", "My Statement", Receipt],
  ["my-reports", "Reports", FileBarChart],
  ["my-shareout", "My Shareout", HandCoins],
  ["my-notifications", "Notifications", Bell],
  ["member-more", "More", MoreHorizontal],
];

export function routeLabel(page) {
  return [...adminNav, ...memberNav].find(([id]) => id === page)?.[1] || "Dashboard";
}

function portalLabel(role) {
  return role === "MEMBER" ? "Member Portal" : role === "AUDITOR" ? "Auditor Portal" : "Admin Portal";
}

const adminNavGroups = [
  { label: "Overview", ids: ["dashboard"] },
  { label: "Management", ids: ["members", "cycles"] },
  { label: "Transactions", ids: ["declarations", "savings", "loans", "penalties", "expenses"] },
  { label: "Financial management", ids: ["common-interest", "closing", "shareout"] },
  { label: "Reporting", ids: ["reports", "ledger", "audit"] },
  { label: "System", ids: ["notifications", "settings"] },
];

const memberNavGroups = [
  { label: "My Finances", ids: ["member-dashboard", "my-declaration", "my-savings", "my-loans", "my-penalties"] },
  { label: "Transparency", ids: ["my-statement", "my-reports", "my-shareout", "my-notifications"] },
  { label: "Account", ids: ["member-more"] },
];

function userInitials(email) {
  const value = String(email || "Visionaries User").split("@")[0].replace(/[._-]+/g, " ").trim();
  return value.split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("") || "VV";
}

export function ProtectedRoute({ user, children, fallback = null }) {
  if (!user) return fallback;
  if (user.is_active === false) {
    return (
      <AuthLayout>
        <section className="auth-card">
          <h2>Account disabled</h2>
          <p>Your account is not active. Contact an administrator before continuing.</p>
        </section>
      </AuthLayout>
    );
  }
  return children;
}

export function AuthLayout({ children }) {
  return (
    <main className="auth-shell min-h-screen !grid-cols-1 bg-cream text-charcoal md:!p-0">
      {children}
    </main>
  );
}

function Sidebar({ queues, nav, page, setPage, open, setOpen, user, onLogout }) {
  const { unreadCount } = useNotificationUnread();
  const preference = user.id && "vb-sidebar-" + user.role + "-" + user.id;
  function countFor(id) {
    const unread = id === "notifications" || id === "my-notifications";
    const count = unread ? unreadCount : queues?.[id]?.count;
    return count > 0 ? <span className="nav-count" aria-label={count + (unread ? " unread" : " pending")}>
      {count > 99 ? "99+" : count}
    </span> : null;
  }
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = preference && JSON.parse(localStorage.getItem(preference));
      return saved && typeof saved === "object" ? saved : {};
    } catch { return {}; }
  });
  function toggle(label) {
    const next = { ...collapsed, [label]: !collapsed[label] };
    setCollapsed(next);
    try { if (preference) localStorage.setItem(preference, JSON.stringify(next)); } catch { /* session only */ }
  }
  const groups = user.role === "MEMBER" ? memberNavGroups : adminNavGroups;
  useEffect(() => {
    const label = groups.find(group => group.ids.includes(page))?.label;
    setCollapsed(previous => previous[label] ? { ...previous, [label]: false } : previous);
  }, [groups, page]);
  const navById = new Map(nav.map((item) => [item[0], item]));

  return (
    <aside
      className={cx(
        "sidebar h-screen overflow-y-auto bg-charcoal px-3.5 py-4 text-cream lg:sticky lg:top-0",
        user.role === "MEMBER" && "bg-forest",
        open && "open"
      )}
      aria-label={`${user.role === "MEMBER" ? "Member" : user.role === "AUDITOR" ? "Auditor" : "Admin"} navigation`}
    >
      <div className="sidebar-head flex items-start justify-between gap-2.5">
        <div className="sidebar-brand flex min-w-0 items-center gap-2.5 px-2.5 py-2">
          <BrandMark size="sm" />
          <span className="sidebar-brand-copy grid min-w-0">
            <strong>Visionaries</strong>
            <small>Village Banking</small>
          </span>
        </div>
        <IconButton className="sidebar-close" label="Close navigation" icon={X} variant="ghost" onClick={() => setOpen(false)} />
      </div>
      <div className="sidebar-workspace mx-2.5 mb-4 flex items-center gap-2 rounded-app border border-cream/10 px-3 py-2.5">
        <span className="sidebar-workspace-dot" aria-hidden="true" />
        <span>{user.role === "MEMBER" ? "Member workspace" : user.role === "AUDITOR" ? "Auditor workspace" : "Admin workspace"}</span>
      </div>
      <nav className="grid gap-4" aria-label={`${portalLabel(user.role)} sections`}>
        {groups.map((group) => (
          <section className="sidebar-nav-group grid gap-1" key={group.label} aria-label={group.label}>
            <button type="button" className="sidebar-toggle" aria-expanded={!collapsed[group.label]}
              onClick={() => toggle(group.label)}>
              {group.label}<span aria-hidden="true">{collapsed[group.label] ? "+" : "−"}</span>
            </button>
            {!collapsed[group.label] && <div className="grid gap-1">
            {group.ids.map((id) => navById.get(id)).filter(Boolean).map(([id, label, Icon]) => (
              <button
                key={id}
                className={cx(
                  "flex min-h-11 items-center gap-2.5 rounded-app border-0 bg-transparent px-3 py-2.5 text-left text-sm font-extrabold text-mist transition hover:bg-emerald hover:text-cream",
                  page === id && "active bg-emerald text-cream shadow-[inset_4px_0_0_#D9A227]"
                )}
                aria-current={page === id ? "page" : undefined}
                onClick={() => { setPage(id, queues?.[id]?.intent); setOpen(false); }}
              >
                <Icon size={17} aria-hidden="true" /> {label}{countFor(id)}
              </button>
            ))}
            </div>}
          </section>
        ))}
      </nav>
      <footer className="sidebar-footer">
        <button type="button" className="sidebar-logout" onClick={onLogout}>
          <LogOut size={17} aria-hidden="true" />
          Log out
        </button>
      </footer>
    </aside>
  );
}

function PortalMobileBottomNav({ nav, page, setPage, user }) {
  const priorityIds = user.role === "MEMBER"
    ? ["member-dashboard", "my-savings", "my-declaration", "my-loans", "member-more"]
    : ["dashboard", "members", "declarations", "loans", "reports"];
  const items = priorityIds
    .map((id) => nav.find(([navId]) => navId === id))
    .filter(Boolean);

  return <SharedMobileBottomNav
    active={user.role === "MEMBER" && !priorityIds.includes(page) ? "member-more" : page}
    items={items.map(([id, label, icon]) => ({
      id,
      label: id === "dashboard" || id === "member-dashboard" ? "Home" : id === "my-declaration" ? "Declare" : id === "declarations" ? "Declare" : label.replace("My ", "").replace("Monthly ", ""),
      icon,
    }))}
    onChange={setPage}
    label={`${user.role === "MEMBER" ? "Member" : user.role === "AUDITOR" ? "Auditor" : "Admin"} quick navigation`}
  />;
}

function Topbar({ user, page, setPage, onLogout, periodRef }) {
  const { unreadCount } = useNotificationUnread();
  const isMember = user.role === "MEMBER";
  const notificationsPage = isMember ? "my-notifications" : "notifications";

  return (
    <header className="topbar sticky top-0 z-[4] flex min-h-[76px] items-center justify-between gap-4 border-b border-mist bg-cream/95 px-6 py-3 shadow-soft backdrop-blur">
      <IconButton className="mobile-only" label="Open navigation" icon={Menu} onClick={() => window.dispatchEvent(new CustomEvent("open-mobile-nav"))} />
      <div className="mobile-topbar-title" aria-label={`${portalLabel(user.role)} current page`}>
        <span>Visionaries</span>
        <strong>{routeLabel(page)}</strong>
      </div>
      <div className="top-context min-w-0 flex-1">
        {!isMember ? (
          <div className="period-header" aria-label="Cycle and month context">
            <strong>{routeLabel(page)}</strong>
            <span ref={periodRef} aria-live="polite" />
          </div>
        ) : <span className="member-topbar-context">Transparent member access</span>}
      </div>
      <div className="top-actions flex shrink-0 items-center gap-2">
        <span className="top-notification-action relative inline-grid place-items-center overflow-visible">
          <IconButton label="Open notifications" icon={Bell} onClick={() => setPage?.(notificationsPage)} />
          {unreadCount > 0 ? <span className="top-unread-badge absolute -right-2 -top-2 inline-grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-cream bg-alert px-1 text-[10px] font-black leading-none text-cream" aria-label={`${unreadCount} unread notifications`}>{unreadCount > 99 ? "99+" : unreadCount}</span> : null}
        </span>
        <div className="top-account" aria-label={`${portalLabel(user.role)} account`}>
          <span className="top-account-avatar" aria-hidden="true">{userInitials(user.email)}</span>
          <span className="top-account-copy">
            <strong>{user.email || "Visionaries user"}</strong>
            <small>{portalLabel(user.role)}</small>
          </span>
          <UserRound size={17} aria-hidden="true" />
        </div>
        <IconButton className="desktop-logout" label="Log out" icon={LogOut} onClick={onLogout} />
      </div>
    </header>
  );
}

export function AppLayout({ queues, initialPeriod, user, page, setPage, onLogout, children }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(null);
  useEffect(() => {
    setOpen(false);
    document.getElementById("main-content")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [page]);

  useEffect(() => {
    if (!open) return;
    const sidebar = document.querySelector(".app-shell .sidebar");
    const previous = document.activeElement;
    sidebar.querySelector(".sidebar-close")?.focus();
    const media = window.matchMedia("(min-width: 1024px)");
    const close = () => setOpen(false);
    function keydown(event) {
      if (event.key === "Escape") close();
      if (event.key !== "Tab") return;
      const buttons = Array.from(sidebar.querySelectorAll("button")).filter(b => b.offsetWidth && !b.disabled);
      const first = buttons[0], last = buttons.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    media.addEventListener("change", close);
    document.addEventListener("keydown", keydown);
    return () => {
      media.removeEventListener("change", close);
      document.removeEventListener("keydown", keydown);
      if (sidebar.contains(document.activeElement)) previous?.focus();
    };
  }, [open]);
  const nav = navigationFor(user.role);

  useEffect(() => {
    const openNav = () => setOpen(true);
    window.addEventListener("open-mobile-nav", openNav);
    return () => window.removeEventListener("open-mobile-nav", openNav);
  }, []);

  return (
    <div className={cx("app-shell grid min-h-screen grid-cols-1 bg-cream text-charcoal lg:grid-cols-[252px_1fr]", user.role === "MEMBER" ? "member-shell" : "admin-shell")} data-portal-role={user.role.toLowerCase()} data-current-page={page}>
      <a className="skip-link fixed left-3 top-3 z-[100] -translate-y-[160%] bg-charcoal px-3 py-2.5 font-extrabold text-cream no-underline focus:translate-y-0" href="#main-content">Skip to main content</a>
      <Sidebar key={user.id || user.email || user.role} queues={queues} nav={nav} page={page} setPage={setPage} open={open} setOpen={setOpen} user={user} onLogout={onLogout} />
      <div className="main min-w-0">
        <Topbar periodRef={setTarget} user={user} page={page} setPage={setPage} onLogout={onLogout} />
        {open && <button className="overlay" aria-label="Close navigation" onClick={() => setOpen(false)}><X aria-hidden="true" /></button>}
        <main id="main-content" className="content px-6 py-6" tabIndex="-1">
          <WorkspaceRole.Provider value={user.role}>
          <PeriodHeader.Provider value={target}>
            <PeriodWorkspace initialPeriod={initialPeriod} bypass={user.role === "MEMBER"} page={page}>{children}</PeriodWorkspace>
          </PeriodHeader.Provider>
          </WorkspaceRole.Provider>
        </main>
        <PortalMobileBottomNav nav={nav} page={page} setPage={setPage} user={user} />
      </div>
    </div>
  );
}

export function Page({ title, actions, children, className = "" }) {
  const titleId = useMemo(() => `page-title-${String(title || "page").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, [title]);
  const renderedActions = useMemo(() => actions, [actions]);
  return (
    <section className={className || undefined} aria-labelledby={titleId}>
      <div className="page-head mb-5 flex min-w-0 items-center justify-between gap-4 border-l-4 border-emerald pl-3.5">
        <h1 id={titleId} className="text-[26px] font-bold leading-tight text-charcoal">{title}</h1>
        {renderedActions ? <div className="button-row flex flex-wrap items-center gap-2.5" aria-label={`${title} actions`}>{renderedActions}</div> : null}
      </div>
      {children}
    </section>
  );
}

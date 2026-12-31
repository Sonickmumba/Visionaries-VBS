import { NotificationBoundary, ReadFailure } from "../contexts/NotificationDestination.jsx";
import { NotificationDetail } from "./NotificationDetail.jsx";
import { money } from "../utils/money.js";
import { DeliveryPreferences } from "./DeliveryPreferences.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { Banknote, ClipboardCheck, TriangleAlert, Undo2, Megaphone, Clock, ArrowLeft, Bell, FileBarChart, RefreshCw } from "lucide-react";
import { api } from "../api/client.js";
import { Alert, Badge, Button, EmptyState, Field, Modal, Skeleton, Textarea } from "../components/ui/index.jsx";
import { useNotificationUnread } from "../contexts/NotificationUnreadContext.jsx";
import { Page } from "../layouts/AppLayouts.jsx";
import "../styles/notifications.css";


const dayFormat = new Intl.DateTimeFormat(undefined, {weekday:"long", year:"numeric", month:"short", day:"numeric"});
const timeFormat = new Intl.DateTimeFormat(undefined, {hour:"numeric", minute:"2-digit"});

function titleCase(value) {
  return String(value || "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
}

function eventTone(event) {
  if (event.severity === "WARNING") return "amber";
  if (event.severity === "DANGER") return "red";
  if (/APPROVED|COMPLETED|POSTED|DISBURSED/.test(event.type || "")) return "green";
  return "blue";
}

function eventAmount(event) {
  const metadata = event.metadata || {};
  const value = metadata.amount
    ?? metadata.approvedAmount
    ?? metadata.approved_amount
    ?? metadata.requestedAmount
    ?? metadata.requested_amount
    ?? metadata.savingsAmount
    ?? metadata.savings_amount
    ?? metadata.penaltyAmount
    ?? metadata.penalty_amount
    ?? metadata.commonInterestPool
    ?? metadata.common_interest_pool
    ?? metadata.totalCommonInterestCharged
    ?? metadata.total_common_interest_charged;
  return value === null || value === undefined ? "" : money(value);
}

export function notificationsViewModel(events = []) {
  return {
    total: events.length,
    declarationCount: events.filter((event) => String(event.type || "").startsWith("DECLARATION")).length,
    loanCount: events.filter((event) => String(event.type || "").startsWith("LOAN")).length,
    financialCount: events.filter((event) => /PENALTY|COMMON_INTEREST|MONTHLY_CLOSING|SAVINGS|CONTRIBUTION|EXPENSE|SHAREOUT|LEDGER/.test(String(event.type || ""))).length,
  };
}

export async function loadNotifications({ notificationsApi = api, filter = "all", cursor, signal } = {}) {
  const params = new URLSearchParams({ limit: 50, filter, includeCount: 0 });
  if (cursor) params.set("cursor", cursor);
  return signal ? notificationsApi("/notifications?" + params,{signal}) : notificationsApi("/notifications?" + params);
}

function eventIcon(type) {
  if (type.endsWith("_REMINDER")) return Clock;
  if (type === "GROUP_ANNOUNCEMENT") return Megaphone;
  if (type.includes("REVERSED")) return Undo2;
  if (type.startsWith("PENALTY")) return TriangleAlert;
  if (type.startsWith("DECLARATION")) return ClipboardCheck;
  return /LOAN|SAVINGS|EXPENSE|INTEREST|SHAREOUT/.test(type) ? Banknote : Bell;
}

// Collapse consecutive repeats within a date and page, preserving every receipt and link.
export function noticeRuns(events) {
  const runs = [];
  for (const event of events) {
    const prior = runs.at(-1)?.[0];
    if (prior && prior.type === event.type && prior.title === event.title &&
        prior.message === event.message && prior.cycleMonthId === event.cycleMonthId &&
        prior.cycleMemberId === event.cycleMemberId && prior.cycleId === event.cycleId &&
        eventAmount(prior) === eventAmount(event)) runs.at(-1).push(event);
    else runs.push([event]);
  }
  return runs;
}

export function NotificationCard({ event, onOpenTarget, onMarkRead, saving, bulk }) {
  const Icon = eventIcon(event.type || "");
  const created = Date.parse(event.createdAt);
  const amount = eventAmount(event);
  const month = event.metadata?.monthNumber ? `Month ${event.metadata.monthNumber}` : "";
  const unread = !event.readAt;
  return (
    <article className={`notification-card ${unread ? "unread" : "read"}`.trim()}>
      <div className="notification-icon"><Icon size={18} aria-hidden="true" /></div>
      <div>
        <div className="notification-card-head">
          <strong>{event.title}</strong>
          <div className="notification-card-badges">
            {unread ? <Badge text="Unread" tone="amber" /> : <Badge text="Read" tone="green" />}
            <Badge text={titleCase(event.type)} tone={eventTone(event)} />
          </div>
        </div>
        <p>{event.message}</p>
        <div className="notification-meta">
          <span>{Number.isFinite(created) ? <time dateTime={event.createdAt}>{timeFormat.format(created)}</time> : "Time unavailable"}</span>
          {amount ? <span>{amount}</span> : null}
          {event.metadata?.cycleName && <span>{event.metadata.cycleName}</span>}
          {month ? <span>{month}</span> : null}
        </div>
      </div>
      <div className="notification-actions">
        {event.actionTarget || event.actionUrl || (event.sourceId && event.sourceTable) ? (
          <Button type="button" size="sm" variant="secondary" icon={FileBarChart} disabled={bulk} onClick={() => onOpenTarget?.(event)}>View</Button>
        ) : null}
        {unread ? (
          <Button type="button" size="sm" variant="secondary" disabled={saving || bulk} onClick={() => onMarkRead?.(event)}>Mark read</Button>
        ) : null}
      </div>
    </article>
  );
}

function Announcement({ notificationsApi }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await notificationsApi("/notifications/announcements", { method: "POST", body: { title, message } });
      setTitle("");
      setMessage("");
      setSent(true);
      setOpen(false);
    } catch (err) {
      setError("Could not queue the announcement.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {sent && <span role="status">Announcement queued</span>}
    <Button type="button" onClick={() => { setOpen(true); setSent(false); }}>New announcement</Button>
    <Modal open={open} title="Group announcement" onClose={() => !busy && setOpen(false)}>
      <form onSubmit={submit} className="grid gap-4">
        <p>This message will appear in everyone's notification feed.</p>
        {error && <Alert title="Announcement failed" tone="danger">{error}</Alert>}
        <Field label="Title" value={title} onChange={setTitle} required maxLength={100} />
        <Textarea label="Message" value={message} onChange={setMessage} required maxLength={1000} />
        <Button type="submit" loading={busy} disabled={!title.trim() || !message.trim()}>Send to everyone</Button>
      </form>
    </Modal>
  </>;
}

export function NotificationsPage({ notificationsApi = api, initialEvents = null, setPage, role = "ADMIN" }) {
  const shared = useNotificationUnread();
  const [events, setEvents] = useState(initialEvents || []);
  const [loading, setLoading] = useState(initialEvents === null);
  const pending = React.useRef(new Set());
  const [saving, setSaving] = useState(new Set());
  const [failures, setFailures] = useState(new Set());
  const navigating = React.useRef(false);
  const [loadError, setLoadError] = useState("");
  const restored = typeof window !== "undefined" && window.history.state?.inbox;
  const [filter, setFilter] = useState(restored?.filter || "all");
  const [history, setHistory] = useState(restored?.history || []);
  const [next, setNext] = useState(null);
  const [reload, setReload] = useState(0);
  const cursor = history.at(-1);
  const connected = shared.connected;
  const error = loadError || (shared.error && "Unread count unavailable. Refresh to retry.");
  const unreadCount = initialEvents === null ? shared.unreadCount : events.filter(e => !e.readAt).length;

  function refresh() {
    if (shared.sync) shared.sync();
    else setReload(value => value + 1);
  }

  useEffect(() => {
    if (initialEvents !== null) return;
    let active = true;
    const controller = new AbortController();
    loadNotifications({ notificationsApi, filter, cursor, signal:controller.signal }).then(result => {
      if (!active) return;
      setLoadError("");
      setEvents(result.data);
      setNext(result.next);
      if (!result.data.length && cursor) setHistory(previous => previous.slice(0,-1));
    }).catch(err => {
      if (active) setLoadError("Notifications could not load.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; controller.abort(); };
  }, [initialEvents, notificationsApi, filter, cursor, shared.revision, reload]);

  function navigate(category, cursors) {
    setLoading(initialEvents === null);
    setEvents(initialEvents || []);
    setNext(null);
    setFilter(category);
    setHistory(cursors);
  }

  const view = useMemo(() => notificationsViewModel(events), [events]);
  const filteredEvents = useMemo(() => events.filter(event => {
    if (initialEvents === null) return filter !== "unread" || !event.readAt;
    if (filter === "mine") return event.personal;
    if (filter === "group") return event.audience === "ALL" && event.type !== "GROUP_ANNOUNCEMENT";
    if (filter === "announcements") return event.type === "GROUP_ANNOUNCEMENT";
    if (filter === "unread") return !event.readAt;
    if (filter === "declarations") return event.type.startsWith("DECLARATION");
    if (filter === "loans") return event.type.startsWith("LOAN");
    if (filter === "reminders") return event.type.endsWith("_REMINDER");
    if (filter === "financial") return /PENALTY|COMMON_INTEREST|MONTHLY_CLOSING|SAVINGS|CONTRIBUTION|EXPENSE|SHAREOUT|LEDGER/.test(event.type);
    return true;
  }), [events, filter, initialEvents]);
  const groupedEvents = useMemo(() => filteredEvents.reduce((groups, event) => {
    const date = Date.parse(event.createdAt);
    const key = Number.isFinite(date) ? dayFormat.format(date) : "Date unavailable";
    if (!groups[key]) groups[key] = [];
    groups[key].push(event);
    return groups;
  }, {}), [filteredEvents]);
  function rememberInbox() {
    const state = window.history.state;
    if (state?.workspace) window.history.replaceState({...state,inbox:{filter,history}}, "");
  }
  const openReports = () => {
    rememberInbox();
    setPage?.(role === "MEMBER" ? "my-reports" : "reports");
  };
  async function markRead(event) {
    const key = event?.id ?? "all";
    const active = pending.current;
    if (event?.readAt || active.has(key) || active.has("all") || (!event && active.size)) return;
    active.add(key);
    setSaving(new Set(active));
    setFailures(previous => {
      const next = new Set(previous);
      next.delete(key);
      return next;
    });
    try {
      await notificationsApi(event ? "/notifications/read?includeCount=0" : "/notifications/read-all?includeCount=0", {
        method: "POST", body: event ? { notificationIds: [event.id] } : {},
      });
      if (!event) {
        setHistory([]);
        setFailures(new Set());
      }
      const readAt = new Date().toISOString();
      // A bulk receipt only covers the server snapshot, never arrivals during the request.
      const submitted = event ? null : new Set(events.map(item => item.id));
      setEvents(current => current.map(item => !item.readAt &&
        (event ? item.id === key : submitted.has(item.id)) ? {...item, readAt} : item));
    } catch {
      setFailures(previous => new Set(previous).add(key));
    } finally {
      active.delete(key);
      setSaving(new Set(active));
      shared.broadcastRead?.();
      refresh();
    }
  }
  const retryRead = id => markRead({id});
  const markEventRead = event => markRead(event);
  const markAllRead = () => markRead();
  const [detail, setDetail] = useState(null);
  const openTarget = event => {
    if (navigating.current || pending.current.has("all")) return;
    if (event.sourceId && event.sourceTable) {
      setDetail(event);
      return;
    }
    navigateRelated(event, !event.readAt && !pending.current.has(event.id));
  };
  function navigateRelated(event, acknowledge = false) {
    if (navigating.current || !setPage) return;
    navigating.current = true;
    const target = event.actionTarget || {};
    const fallbackPage = role === "MEMBER" ? "my-reports" : "reports";
    const savings = event.type === "SAVINGS_POSTED";
    const contribution = event.type === "CONTRIBUTION_POSTED";
    const page = role === "MEMBER" ? (savings || contribution ? "my-reports" : target.memberPage) : target.adminPage;
    rememberInbox();
    setPage(page || fallbackPage, {
      fromInbox:true, receiptId:acknowledge ? event.id : undefined,
      report: contribution ? "member-statements" : target.report || (event.type.startsWith("EXPENSE_") ? "expenses" : savings ? "savings" : undefined),
      cycleMemberId: event.cycleMemberId,
      memberCode: event.metadata?.memberCode,
      cycleId:event.cycleId, monthId:event.cycleMonthId, sourceId:event.sourceId,
    });
    queueMicrotask(() => { navigating.current = false; });
  }
  const backPage = role === "MEMBER" ? "member-dashboard" : "dashboard";

  return (
    <div className={role === "MEMBER" ? "member-notifications-shell" : "admin-notifications-shell"}>
      <Page
        title="Notifications"
        className="notifications-page"
        actions={<Button type="button" icon={RefreshCw} onClick={refresh} loading={loading}>Refresh</Button>}
      >
        {detail && <NotificationBoundary key={detail.id} onBack={() => setDetail(null)}>
          <NotificationDetail saving={saving.has(detail.id)} readFailed={failures.has(detail.id)}
          onRetryRead={() => retryRead(detail.id)} event={detail} api={notificationsApi}
          onBack={() => setDetail(null)} onLoaded={() => markEventRead(detail)}
          onRelated={detail.actionTarget && setPage ? () => navigateRelated(detail) : null} />
        </NotificationBoundary>}
        {!detail && failures.has("all") && <Alert tone="warning" title="Bulk read status could not be confirmed">
          Check the refreshed inbox before using Mark all read again. It includes newly arrived messages.
        </Alert>}
        {!detail && [...failures].some(key => key !== "all") &&
          <ReadFailure onRetry={() => retryRead([...failures].find(key => key !== "all"))} />}
        {error ? <Alert tone="danger" title="Notifications failed">{error}</Alert> : null}
        <section className="notifications-hero">
          <div className="notifications-mobile-topbar">
            <button type="button" aria-label="Back" onClick={() => setPage?.(backPage)}><ArrowLeft size={18} aria-hidden="true" /></button>
            <h1>Notifications</h1>
            <button type="button" aria-label="Refresh notifications" onClick={refresh}><RefreshCw size={18} aria-hidden="true" /></button>
          </div>
          <div>
            <span>{connected ? "Live Updates" : "Periodic updates"}</span>
            <h2>Group Activity Feed</h2>
            <p>Declarations, loans, penalties, common interest, savings, expenses, reminders and share-outs in one transparent feed.</p>
          </div>
        </section>
        <div className="mb-3 flex flex-wrap gap-2">
          <DeliveryPreferences api={notificationsApi} />
          <Button type="button" variant="secondary" icon={FileBarChart} onClick={openReports}>Open Reports</Button>
          {role === "ADMIN" && <Announcement notificationsApi={notificationsApi} />}
        </div>
        <div className="notifications-filter-bar" role="group" aria-label="Filter notifications">
          {[
            ["all", initialEvents === null ? "All" : `All ${view.total}`],
            ["mine", "My activity"],
            ["group", "Group activity"],
            ["announcements", "Announcements"],
            ["unread", `Unread ${unreadCount}`],
            ["declarations", initialEvents === null ? "Declarations" : `Declarations ${view.declarationCount}`],
            ["loans", initialEvents === null ? "Loans" : `Loans ${view.loanCount}`],
            ["reminders", "Reminders"],
            ["financial", initialEvents === null ? "Financial" : `Financial ${view.financialCount}`],
          ].map(([id, label]) => (
            <button key={id} type="button" className={filter === id ? "active" : ""} aria-pressed={filter === id} onClick={() => id !== filter && navigate(id, [])}>{label}</button>
          ))}
        </div>
        {filter === "group" && <p>Shared activity includes your own public transactions.</p>}
        <section className="panel">
          <div className="panel-head notifications-panel-head">
            <h2>Recent Notifications</h2>
            <div className="button-row compact">
              <Badge text={connected ? "Streaming" : "Offline fallback"} tone={connected ? "green" : "amber"} />
              <Button type="button" size="sm" variant="secondary" onClick={markAllRead} disabled={saving.size > 0 || !unreadCount} title="Mark every notification in your inbox as read across all pages and filters">Mark all read</Button>
            </div>
          </div>
          {loading ? <Skeleton lines={8} /> : filteredEvents.length ? (
            <div className="notification-list">
              {Object.entries(groupedEvents).map(([date, dateEvents]) => (
                <section className="notification-date-group" key={date} aria-labelledby={`notifications-${date.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}>
                  <h3 className="notification-date-heading" id={`notifications-${date.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}>{date}</h3>
                  {noticeRuns(dateEvents).map(run => {
                    const cards = run.map(event => <NotificationCard key={event.id} event={event} saving={saving.has(event.id)} bulk={saving.has("all")} onOpenTarget={openTarget} onMarkRead={markEventRead} />);
                    return run.length === 1 ? cards : <details key={run[0].id}>
                      <summary className="cursor-pointer py-3 font-bold">{run[0].title} · {run.length} events · {run.filter(e => !e.readAt).length} unread</summary>
                      {cards}
                    </details>;
                  })}
                </section>
              ))}
            </div>
          ) : (
            <EmptyState title="No matching notifications" message="Try another category or wait for new group activity." />
          )}
          {(cursor || next) && <nav className="button-row compact" aria-label="Notification pages">
            <Button type="button" variant="secondary" disabled={loading || !cursor} onClick={() => navigate(filter, history.slice(0,-1))}>Newer</Button>
            <span>Page {history.length + 1}</span>
            <Button type="button" disabled={loading || !next} onClick={() => navigate(filter, [...history, next])}>Older</Button>
          </nav>}
        </section>
      </Page>
    </div>
  );
}

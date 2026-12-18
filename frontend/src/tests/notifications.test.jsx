import React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  NotificationCard,
  NotificationsPage,
  loadNotifications,
  notificationsViewModel,
} from "../pages/NotificationsPage.jsx";

const events = [
  {
    id: "1",
    type: "DECLARATION_SUBMITTED",
    title: "Declaration submitted",
    message: "A member submitted a declaration for group review.",
    severity: "INFO",
    createdAt: "2026-06-22T10:00:00Z",
    actionUrl: "reports:declarations",
    actionTarget: { adminPage: "declarations", memberPage: "my-reports", report: "declarations" },
    metadata: { savingsAmount: "15000", monthNumber: 2 },
  },
  {
    id: "2",
    type: "LOAN_DISBURSED",
    title: "Loan disbursed",
    message: "An approved loan was disbursed and posted to the ledger.",
    severity: "INFO",
    createdAt: "2026-06-22T10:05:00Z",
    metadata: { amount: "5000" },
  },
  {
    id: "3",
    type: "PENALTY_ASSESSED",
    title: "Penalty assessed",
    message: "An administrator assessed a member penalty.",
    severity: "WARNING",
    createdAt: "2026-06-22T10:10:00Z",
    metadata: { amount: "100" },
  },
];

describe("notifications", () => {
  it("summarizes notification categories", () => {
    expect(notificationsViewModel(events)).toMatchObject({
      total: 3,
      declarationCount: 1,
      loanCount: 1,
      financialCount: 1,
    });
  });

  it("loads recent notifications from the API", async () => {
    const notificationsApi = async (path) => {
      expect(path).toBe("/notifications?limit=50&filter=all&includeCount=0");
      return { data: events };
    };

    await expect(loadNotifications({ notificationsApi })).resolves.toEqual({ data: events });
  });

  it("keeps the unread filter when fetching older pages", async () => {
    const notificationsApi = async path => {
      const params = new URL(path, "https://example.test").searchParams;
      expect(params.get("cursor")).toBe("previous-id");
      expect(params.get("filter")).toBe("unread");
      return { data: events, next: "next-id" };
    };
    const result = await loadNotifications({ notificationsApi, filter: "unread", cursor: "previous-id" });
    expect(result.next).toBe("next-id");
  });

  it("renders the real-time transparency feed", () => {
    const html = renderToStaticMarkup(<NotificationsPage initialEvents={events} setPage={() => {}} />);

    expect(html).toContain("Notifications");
    expect(html).toContain("notifications-mobile-topbar");
    expect(html).toContain("Refresh notifications");
    expect(html).toContain("Group Activity Feed");
    expect(html).toContain("Declarations, loans, penalties, common interest");
    expect(html).not.toContain('aria-label="Reconnecting"');
    expect(html).not.toContain('aria-label="Live"');
    expect(html).toContain("Declaration submitted");
    expect(html).toContain("Loan disbursed");
    expect(html).toContain("Penalty assessed");
    expect(html).toContain("K15,000");
    expect(html).toContain("Month 2");
    expect(html).toContain("Open Reports");
    expect(html).toContain("Mark all read");
    expect(html).toContain('aria-label="Filter notifications"');
    expect(html).toContain("All 3");
    expect(html).toContain("New announcement");
    expect(html).toContain("Reminders");
    expect(html).toContain("Declarations 1");
    expect(html).toContain("Loans 1");
    expect(html).toContain("Financial 1");
    expect(html).toContain("Monday, Jun 22");
  });

  it("renders member notifications without duplicating alerts in the bottom nav", () => {
    const html = renderToStaticMarkup(<NotificationsPage initialEvents={events} setPage={() => {}} role="MEMBER" />);

    expect(html).toContain("member-notifications-shell");
    expect(html).not.toContain("New announcement");
    expect(html).toContain("Reports");
    expect(html).not.toContain("Alerts");
    expect(html).not.toContain("Primary mobile navigation");
  });

  it("renders a notification card with report action", () => {
    const html = renderToStaticMarkup(<NotificationCard event={events[0]} onOpenTarget={() => {}} />);

    expect(html).toContain("Declaration Submitted");
    expect(html).toContain("View");
    expect(html).toContain("Unread");
    expect(html).toContain("Mark read");
    expect(html).toContain("K15,000");
  });

  it("renders read notifications without a per-card mark-read action", () => {
    const html = renderToStaticMarkup(<NotificationCard event={{ ...events[0], readAt: "2026-06-22T10:15:00Z" }} onOpenTarget={() => {}} />);

    expect(html).toContain("Read");
    expect(html).toContain("View");
    expect(html).not.toContain("Mark read");
  });

  it("keeps real-time stream wiring and responsive styles", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src/pages/NotificationsPage.jsx"), "utf8");
    const contextSource = fs.readFileSync(path.join(process.cwd(), "src/contexts/NotificationUnreadContext.jsx"), "utf8");
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles/notifications.css"), "utf8");

    expect(contextSource).toContain("new EventSource");
    expect(contextSource).toContain("/notifications/stream");
    expect(contextSource).toContain("withCredentials: true");
    expect(contextSource).toContain("unreadCount");
    expect(contextSource).toContain("refreshUnreadCount");
    expect(contextSource).toContain("/notifications/unread-count");
    expect(contextSource).toContain("read-sync");
    expect(source).toContain("/notifications/read-all");
    expect(source).toContain("Notification pages");
    expect(contextSource).not.toContain("localStorage");
    expect(source).not.toContain("useSharedTracker && events.length");
    expect(source).toContain("markEventRead");
    expect(source).toContain("markAllRead");
    expect(source).toContain("actionTarget");
    expect(source).toContain("target.adminPage");
    expect(source).toContain("target.memberPage");
    expect(source).toContain("member-notifications-shell");
    expect(source).toContain("notifications-filter-bar");
    expect(source).toContain("notification-date-group");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(css).toContain(".notifications-mobile-topbar");
    expect(css).toContain(".member-notifications-shell .mobile-bottom-nav");
    expect(css).toContain("width: 100vw");
    expect(css).toContain(".notifications-hero");
    expect(css).toContain(".notification-card");
    expect(css).toContain(".notification-card.unread");
    expect(css).toContain(".notification-actions");
    expect(css).toContain("@media (max-width: 767px)");
  });
});

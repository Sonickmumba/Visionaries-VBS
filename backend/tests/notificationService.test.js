import { EventEmitter } from "node:events";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  archiveExpiredNotifications,
  clearNotificationsForTests,
  closeSessionStreams,
  listNotifications,
  markNotificationsRead,
  publishPersistentNotification,
  publishActivityNotification,
  publishNotification,
  recentNotifications,
  streamNotifications,
} from "../src/services/notificationService.js";

describe("notification service", () => {
  beforeEach(() => {
    clearNotificationsForTests();
  });

  it("ends only the signed-out session's streams and expires the others at their deadline", async () => {
    vi.useFakeTimers();
    try {
      const closed = [];
      for (const streamKey of ["phone","desktop"]) {
        const req = Object.assign(new EventEmitter(), {
          user: {id:"same"}, query:{replay:"0"}, session:{streamKey, authenticatedAt:Date.now()},
        });
        await streamNotifications(req, {setHeader(){}, write(){}, end:()=>closed.push(streamKey)});
      }
      await closeSessionStreams("same","phone");
      expect(closed).toEqual(["phone"]);
      vi.advanceTimersByTime(86400001);
      expect(closed).toEqual(["phone","desktop"]);
    } finally {
      clearNotificationsForTests();
      vi.useRealTimers();
    }
  });

  it("publishes bounded real-time transparency events", () => {
    const event = publishNotification({
      type: "DECLARATION_SUBMITTED",
      title: "Declaration submitted",
      message: "A member submitted a declaration for group review.",
      cycleId: "cycle-1",
      cycleMonthId: "month-1",
      cycleMemberId: "cm-1",
      sourceTable: "declarations",
      sourceId: "dec-1",
      actionUrl: "reports:declarations",
      metadata: { savingsAmount: 15000 },
    });

    expect(event.id).toBe("1");
    expect(event.createdAt).toBeTruthy();
    expect(recentNotifications()).toEqual([event]);
    expect(event.metadata.savingsAmount).toBe(15000);
  });

  it("keeps newest notifications first and honors limit", () => {
    publishNotification({ type: "FIRST", title: "First" });
    publishNotification({ type: "SECOND", title: "Second" });

    expect(recentNotifications({ limit: 1 }).map((event) => event.type)).toEqual(["SECOND"]);
  });

  it("persists notification events before broadcasting them", async () => {
    const db = {
      query: async () => ({
        rows: [{
          id: "11111111-1111-4111-8111-111111111111",
          type: "COMMON_INTEREST_POSTED",
          title: "Common interest posted",
          message: "Common interest for Month 3 has been posted.",
          audience: "ALL",
          severity: "INFO",
          cycle_id: null,
          cycle_month_id: null,
          cycle_member_id: null,
          source_table: null,
          source_id: null,
          action_url: null,
          action_target: { adminPage: "common-interest" },
          metadata: { monthNumber: 3 },
          created_at: "2026-06-22T10:00:00.000Z",
        }],
      }),
    };

    const event = await publishPersistentNotification(db, {
      type: "COMMON_INTEREST_POSTED",
      title: "Common interest posted",
      message: "Common interest for Month 3 has been posted.",
      actionTarget: { adminPage: "common-interest" },
      metadata: { monthNumber: 3 },
    });

    expect(event.id).toBe("11111111-1111-4111-8111-111111111111");
    expect(recentNotifications()[0]).toMatchObject({ id: event.id, type: "COMMON_INTEREST_POSTED" });
  });

  it("propagates persistence failures without creating a phantom live event", async () => {
    const unavailable = async () => { throw new Error("database unavailable"); };
    await expect(publishPersistentNotification(unavailable, { type: "LOAN_DISBURSED" }))
      .rejects.toThrow("database unavailable");
    expect(recentNotifications()).toEqual([]);
  });

  it("supports direct notification recipients", async () => {
    const calls = [];
    const db = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes("INSERT INTO notifications")) {
          return {
            rows: [{
              id: "11111111-1111-4111-8111-111111111111",
              type: "SYSTEM_EVENT",
              title: "Direct notice",
              message: "Private member notice.",
              audience: "ALL",
              severity: "INFO",
              recipient_mode: "USERS",
              metadata: {},
              created_at: "2026-06-22T10:00:00.000Z",
            }],
          };
        }
        return { rows: [], rowCount: 1 };
      },
    };

    const event = await publishPersistentNotification(db, {
      type: "SYSTEM_EVENT",
      title: "Direct notice",
      message: "Private member notice.",
      recipientUserIds: ["00000000-0000-0000-0000-000000000001"],
    });

    expect(event.recipientUserIds).toEqual(["00000000-0000-0000-0000-000000000001"]);
    expect(calls[0].params).toContain("USERS");
    expect(calls[1].sql).toContain("notification_recipients");
  });

  it("lists persisted notifications with unread state and writes read receipts", async () => {
    const calls = [];
    const db = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes("SELECT n.*, r.read_at")) {
          return {
            rows: [{
              id: "11111111-1111-4111-8111-111111111111",
              type: "DECLARATION_SUBMITTED",
              title: "Mary submitted a declaration",
              message: "Mary declared K15,000 savings for Month 2.",
              audience: "ALL",
              severity: "INFO",
              metadata: { savingsAmount: 15000 },
              created_at: "2026-06-22T10:00:00.000Z",
              read_at: null,
            }],
          };
        }
        if (sql.includes("COUNT(*)::int AS unread_count")) {
          return { rows: [{ unread_count: 3 }] };
        }
        return { rows: [], rowCount: 1 };
      },
    };

    const listed = await listNotifications(db, {
      user: { id: "00000000-0000-0000-0000-000000000001", role: "MEMBER" },
      limit: 10,
    });
    const marked = await markNotificationsRead(db, {
      user: { id: "00000000-0000-0000-0000-000000000001", role: "MEMBER" },
      notificationIds: ["11111111-1111-4111-8111-111111111111"],
    });

    expect(listed.unreadCount).toBe(3);
    expect(listed.data[0]).toMatchObject({ id: "11111111-1111-4111-8111-111111111111", readAt: null });
    expect(marked.read).toBe(1);
    expect(calls.at(-1).sql).toContain("notification_read_receipts");
  });

  it("syncs read changes only to sessions of the same user without replaying feed items", async () => {
    vi.useFakeTimers();
    const sessions = ["first", "first", "other"].map(id => ({
      req: Object.assign(new EventEmitter(), { user: { id, role: "MEMBER" }, query: { replay: "0" } }),
      writes: [],
    }));
    try {
      for (const { req, writes } of sessions) {
        await streamNotifications(req, { setHeader() {}, write: line => writes.push(line) });
      }
      await markNotificationsRead(async () => ({ rowCount: 1 }), { user: sessions[0].req.user, all: true });
      vi.advanceTimersByTime(150);
      expect(sessions.map(({ writes }) => writes.some(line => line.includes("event: read-sync"))))
        .toEqual([true, true, false]);
      expect(recentNotifications()).toEqual([]);
    } finally {
      vi.useRealTimers();
      sessions.forEach(({ req }) => req.emit("close"));
    }
  });

  it("coalesces live refreshes without broadcasting direct activity to other members", async () => {
    vi.useFakeTimers();
    const req = Object.assign(new EventEmitter(), { user: { id: "member" }, query: { signals: "1" } });
    const frames = [];
    try {
      await streamNotifications(req, { setHeader() {}, write: data => frames.push(data) });
      publishNotification({ recipientUserIds: ["other"] });
      vi.advanceTimersByTime(200);
      expect(frames).toHaveLength(1);
      for (let i = 0; i < 2000; i++) publishNotification({ title: "Group update" });
      vi.advanceTimersByTime(200);
      expect(frames).toHaveLength(2);
      expect(frames[1]).toContain("event: read-sync");
    } finally {
      req.emit("close");
      vi.useRealTimers();
    }
  });

  it("disconnects slow streams and keeps delivering to healthy sessions", async () => {
    vi.useFakeTimers();
    const slow = Object.assign(new EventEmitter(), { user: { id: "slow" }, query: { replay: "0" } });
    const fast = Object.assign(new EventEmitter(), { user: { id: "fast" }, query: { replay: "0" } });
    let closed = 0;
    const writes = [];
    try {
      await streamNotifications(slow, {
        setHeader() {}, write: line => line.startsWith("event: ready"), destroy() { closed++; },
      });
      await streamNotifications(fast, { setHeader() {}, write: line => writes.push(line) });
      publishNotification({ title: "First" });
      vi.advanceTimersByTime(150);
      publishNotification({ title: "Second" });
      vi.advanceTimersByTime(150);
      expect(closed).toBe(1);
      expect(writes.filter(line => line.includes("event: read-sync"))).toHaveLength(2);
      expect(writes.join("")).not.toMatch(/First|Second|event: notification/);
    } finally {
      vi.useRealTimers();
      slow.emit("close");
      fast.emit("close");
    }
  });

  it("archives expired notifications by retention policy", async () => {
    const db = {
      query: async (sql, params) => {
        expect(sql).toContain("archived_at = now()");
        expect(sql).toContain("expires_at IS NOT NULL");
        expect(params).toEqual([30, "Test retention"]);
        return { rows: [], rowCount: 4 };
      },
    };

    await expect(archiveExpiredNotifications(db, { retentionDays: 30, reason: "Test retention" })).resolves.toEqual({ archived: 4 });
  });

  it("enriches declaration notifications with member, amount, month, and routing target", async () => {
    const db = {
      query: async () => ({
        rows: [{ first_name: "Mary", last_name: "Phiri", member_code: "M001", month_number: 2 }],
      }),
    };

    await publishActivityNotification(db, {
      type: "DECLARATION_SUBMITTED",
      cycleId: "cycle-1",
      cycleMonthId: "month-2",
      cycleMemberId: "cm-1",
      sourceTable: "declarations",
      sourceId: "dec-1",
      metadata: { savingsAmount: 15000 },
    });

    const [event] = recentNotifications();
    expect(event.title).toBe("Mary Phiri submitted a declaration");
    expect(event.message).toBe("Mary Phiri declared K15,000 savings for Month 2.");
    expect(event.actionTarget).toEqual({ adminPage: "declarations", memberPage: "my-reports", report: "declarations" });
    expect(event.metadata).toMatchObject({ memberName: "Mary Phiri", monthNumber: 2 });
  });

  it("enriches approved declarations when routes pass the query function directly", async () => {
    const dbQuery = async () => ({
      rows: [{ first_name: "Mary", last_name: "Phiri", member_code: "M001", month_number: 2 }],
    });

    await publishActivityNotification(dbQuery, {
      type: "DECLARATION_APPROVED",
      cycleId: "cycle-1",
      cycleMonthId: "month-2",
      cycleMemberId: "cm-1",
      sourceTable: "declarations",
      sourceId: "dec-1",
      metadata: { savingsAmount: 30000, loanRequestAmount: 10000 },
    });

    const [event] = recentNotifications();
    expect(event.title).toBe("Mary Phiri declaration approved");
    expect(event.message).toBe("Mary Phiri's declaration for Month 2 was approved: declared K30,000 savings and requested a K10,000 loan.");
    expect(event.metadata).toMatchObject({ memberName: "Mary Phiri", monthNumber: 2 });
  });
});

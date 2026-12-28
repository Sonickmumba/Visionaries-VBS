import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { workflowClient } from "./workflowClient.js";
import { PassThrough, Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
  clientQuery: vi.fn(),
}));

vi.mock("../src/db/pool.js", () => ({
  query: mocks.query,
  withTransaction: mocks.withTransaction,
  pool: {},
}));

vi.mock("../src/middleware/auth.js", () => ({
  requireAuth(req, _res, next) {
    req.user = {
      id: "00000000-0000-0000-0000-000000000001",
      email: "admin@example.com",
      role: req.headers["x-test-role"] || "ADMIN",
      is_active: true,
    };
    next();
  },
  requireRole(...roles) {
    return (req, _res, next) => {
      if (!roles.includes(req.user.role)) {
        const error = new Error("Forbidden");
        error.status = 403;
        return next(error);
      }
      return next();
    };
  },
}));

const { app } = await import("../src/app.js");
const { clearNotificationsForTests } = await import("../src/services/notificationService.js");

function inject({ method = "GET", url, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = new Readable({
      read() {
        this.push(payload);
        this.push(null);
      },
    });
    req.method = method;
    req.url = url;
    req.headers = {
      "idempotency-key": "workflow-test",
      host: "localhost",
      ...(body ? { "content-type": "application/json", "content-length": String(payload.length) } : {}),
      ...headers,
    };
    req.socket = new PassThrough();
    req.socket.remoteAddress = "127.0.0.1";
    req.connection = req.socket;

    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(name, value) {
        this.headers[String(name).toLowerCase()] = value;
      },
      getHeader(name) {
        return this.headers[String(name).toLowerCase()];
      },
      removeHeader(name) {
        delete this.headers[String(name).toLowerCase()];
      },
      write(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        return true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.from(chunk));
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = text;
        }
        resolve({ status: this.statusCode, body: parsed, text, headers: this.headers });
      },
      on(event, handler) {
        if (event === "error") this._errorHandler = handler;
      },
      once(event, handler) {
        this.on(event, handler);
      },
      emit(event, error) {
        if (event === "error") {
          if (this._errorHandler) this._errorHandler(error);
          reject(error);
        }
      },
    };

    app.handle(req, res, reject);
  });
}

describe("API integration smoke tests", () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.clientQuery.mockReset();
    mocks.withTransaction.mockReset();
    mocks.withTransaction.mockImplementation(work => work(workflowClient(mocks.clientQuery)));
    clearNotificationsForTests();
  });

  it("serves health checks without authentication", async () => {
    const response = await inject({ url: "/health" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
    expect(response.body.requestId).toBeTruthy();
  });

  it("blocks non-admin settings access", async () => {
    const response = await inject({
      url: "/api/settings/context",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("Forbidden");
  });

  it("returns settings context for admins", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "u1", email: "admin@example.com", role: "ADMIN", is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: "c1", name: "Main Cycle", status: "ACTIVE" }] })
      .mockResolvedValueOnce({ rows: [{ id: "c1", name: "Main Cycle", status: "ACTIVE", rounding_scale: 2, rounding_mode: "HALF_UP" }] })
      .mockResolvedValueOnce({ rows: [{ id: "p1", code: "FAILURE_TO_DECLARE", amount: 100 }] })
      .mockResolvedValueOnce({ rows: [{ key: "notification_preferences", value: { emailEnabled: false } }] });

    const response = await inject({ url: "/api/settings/context" });

    expect(response.status).toBe(200);
    expect(response.body.data.users).toHaveLength(1);
    expect(response.body.data.activeCycle.name).toBe("Main Cycle");
    expect(response.body.data.penaltyTypes[0].code).toBe("FAILURE_TO_DECLARE");
    expect(response.body.data.appSettings.notification_preferences.emailEnabled).toBe(false);
    expect(response.body.data.roundingModes).toContain("HALF_UP");
  });

  it("returns recent notifications for authenticated users", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{
          id: "11111111-1111-4111-8111-111111111111",
          type: "DECLARATION_SUBMITTED",
          title: "Declaration submitted",
          message: "A member submitted a declaration for group review.",
          audience: "ALL",
          severity: "INFO",
          action_url: "reports:declarations",
          action_target: { adminPage: "declarations", memberPage: "my-reports", report: "declarations" },
          metadata: { savingsAmount: 15000 },
          created_at: "2026-06-22T10:00:00.000Z",
          read_at: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ unread_count: 4 }] });

    const response = await inject({
      url: "/api/notifications?limit=10",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.unreadCount).toBe(4);
    expect(response.body.data[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      type: "DECLARATION_SUBMITTED",
      title: "Declaration submitted",
      actionUrl: "reports:declarations",
    });
    expect(mocks.query.mock.calls[1][0]).toContain("COUNT(*)::int AS unread_count");
  });

  it("returns notification unread count without loading the feed", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ unread_count: 27 }] });

    const response = await inject({
      url: "/api/notifications/unread-count",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ unreadCount: 27 });
    expect(mocks.query.mock.calls[0][0]).toContain("COUNT(*)::int AS unread_count");
    expect(mocks.query.mock.calls[0][0]).not.toContain("SELECT n.*, r.read_at");
  });

  it("marks one notification as read and returns the reduced unread count", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ unread_count: 26 }] });

    const response = await inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { "x-test-role": "MEMBER" },
      body: { notificationIds: ["11111111-1111-4111-8111-111111111111"] },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ read: 1, unreadCount: 26 });
    expect(mocks.query.mock.calls[0][0]).toContain("notification_read_receipts");
    expect(mocks.query.mock.calls[1][0]).toContain("COUNT(*)::int AS unread_count");
  });

  it("marks the full signed-in inbox read without accepting a target user", async () => {
    mocks.query.mockResolvedValueOnce({ rowCount: 41 }).mockResolvedValueOnce({ rows: [{ unread_count: 0 }] });
    const response = await inject({
      method: "POST", url: "/api/notifications/read-all", headers: { "x-test-role": "MEMBER" },
      body: { userId: "another-user" },
    });
    expect(response.body).toEqual({ read: 41, unreadCount: 0 });
    expect(mocks.query.mock.calls[0][1]).not.toContain("another-user");
  });

  it("archives expired notifications for administrators", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [], rowCount: 2 });

    const response = await inject({
      method: "POST",
      url: "/api/notifications/archive-expired",
      body: { reason: "Monthly retention run" },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ archived: 2 });
    expect(mocks.query.mock.calls[0][0]).toContain("archived_at = now()");
  });

  it("invites users through settings with an audit trail", async () => {
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "11111111-1111-4111-8111-111111111111",
          email: "new.member@example.com",
          role: "MEMBER",
          is_active: false,
          email_verified_at: null,
          email_verification_sent_at: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [{id:"token",expires_at:new Date()}] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/settings/users",
      body: {
        email: "new.member@example.com",
        role: "MEMBER",
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.email).toBe("new.member@example.com");
    expect(mocks.clientQuery.mock.calls[1][0]).toContain("INSERT INTO users");
    expect(mocks.clientQuery.mock.calls[2][0]).toContain("INSERT INTO auth_email_tokens");
    expect(mocks.clientQuery.mock.calls[3][0]).toContain("INSERT INTO auth_email_jobs");
    expect(response.body.data.invitationDelivery).toEqual({queued:true});
    expect(mocks.clientQuery.mock.calls[4][0]).toContain("INSERT INTO audit_logs");
  });

  it("prevents disabling the last active administrator", async () => {
    const admin = {
      id: "00000000-0000-0000-0000-000000000001",
      email: "admin@example.com",
      role: "ADMIN",
      is_active: true,
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [admin] })
      .mockResolvedValueOnce({ rows: [{ id: admin.id }] });

    const response = await inject({
      method: "PATCH",
      url: `/api/settings/users/${admin.id}`,
      body: { isActive: false, reason: "Testing admin guard" },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("You cannot deactivate your own administrator account");
  });

  it("prevents duplicate penalty type codes per cycle", async () => {
    mocks.clientQuery.mockResolvedValueOnce({ rows: [{ id: "existing-type" }] });

    const response = await inject({
      method: "POST",
      url: "/api/settings/penalty-types",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        code: "failure to declare",
        name: "Failure to Declare",
        amount: 100,
        isConvertibleToLoan: true,
        isActive: true,
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Penalty type code already exists for this cycle");
  });

  it("updates draft rounding policy with an audit trail", async () => {
    const before = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "DRAFT",
      rounding_scale: 2,
      rounding_mode: "HALF_UP",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ ...before, rounding_scale: 3, rounding_mode: "DOWN" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "PATCH",
      url: `/api/settings/cycles/${before.id}/rounding-policy`,
      body: {
        roundingScale: 3,
        roundingMode: "down",
        reason: "Committee approved rounding precision",
      },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.rounding_mode).toBe("DOWN");
    expect(mocks.clientQuery.mock.calls[2][0]).toContain("INSERT INTO audit_logs");
  });

  it("validates override reasons through the API", async () => {
    const response = await inject({
      method: "POST",
      url: "/api/overrides",
      body: {
        targetTable: "common_interest_allocations",
        targetId: "11111111-1111-4111-8111-111111111111",
        fieldName: "final_charge",
        overriddenValue: 25,
        reason: "",
      },
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Validation failed");
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it("blocks members from audit trail access", async () => {
    const response = await inject({
      url: "/api/audit",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("lists filtered audit logs with pagination metadata", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "audit-1",
          action: "OVERRIDE",
          entity_table: "common_interest_allocations",
          reason: "Committee approved",
          actor_email: "admin@example.com",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "override-1", reason: "Committee approved" }] })
      .mockResolvedValueOnce({ rows: [{ id: "reversal-1", reversal_reason: "Correction" }] });

    const response = await inject({
      url: "/api/audit?action=OVERRIDE&entityTable=common_interest_allocations&reason=committee&page=2&limit=10",
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.overrides).toHaveLength(1);
    expect(response.body.reversals).toHaveLength(1);
    expect(response.body.pagination).toEqual({ page: 2, limit: 10, total: 1, totalPages: 1 });
    expect(mocks.query.mock.calls[0][0]).toContain("COUNT(*)::int AS count");
    expect(mocks.query.mock.calls[1][0]).toContain("LIMIT $4 OFFSET $5");
    expect(mocks.query.mock.calls[1][1]).toEqual(["OVERRIDE", "common_interest_allocations", "%committee%", 10, 10]);
    expect(mocks.query.mock.calls[2][0]).toContain("o.target_table = $1");
  });

  it("exports audit logs as CSV", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: "audit-1", action: "POST", entity_table: "ledger_transactions" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({ url: "/api/audit?format=csv" });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.text).toContain("id,action,entity_table");
    expect(response.text).toContain("\"POST\"");
  });

  it("supports member list status filters and pagination metadata", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: "member-1", first_name: "Mary", is_active: true, active_cycle_member_id: "cm-1", active_cycle_member_status: "ACTIVE" }] });

    const response = await inject({ url: "/api/members?status=active&page=2&limit=5" });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({ active_cycle_member_id: "cm-1", active_cycle_member_status: "ACTIVE" });
    expect(response.body.pagination).toEqual({ page: 2, limit: 5, total: 1, totalPages: 1 });
    expect(mocks.query.mock.calls[0][1]).toEqual(["%%", true]);
    expect(mocks.query.mock.calls[1][0]).toContain("acm.status = 'ACTIVE'");
    expect(mocks.query.mock.calls[1][0]).not.toContain("ac.status = 'ACTIVE'");
  });

  it("keeps member picker pages bounded and independent of the ledger", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ total: 125 }] }).mockResolvedValueOnce({ rows: [] });
    const response = await inject({url:"/api/members?view=picker&status=ACTIVE&search=Ana&page=5&limit=25"});
    expect(response.body.pagination).toMatchObject({ page:5, totalPages:5 });
    expect(mocks.query.mock.calls[1][0]).not.toContain("ledger_transactions");
    expect(mocks.query.mock.calls[1][1]).toEqual(["%Ana%",true,25,100]);
  });

  it("requests a bounded loan history beyond the first hundred records", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id:"m" }] })
      .mockResolvedValueOnce({rows:[{id:"cm"}]})
      .mockResolvedValueOnce({rows:Array.from({ length:21 }, (_,id) => ({id}))});
    const response = await inject({url:"/api/members/11111111-1111-4111-8111-111111111111?section=loans&page=6"});
    expect(response.body.data).toHaveLength(20);
    expect(response.body.hasMore).toBe(true);
    expect(mocks.query.mock.calls[2][1]).toEqual([["cm"],21,100,expect.arrayContaining(["LOAN_DISBURSEMENT"])]);
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it("loads profile totals without reading a truncated statement", async () => {
    mocks.query.mockResolvedValueOnce({rows:[{id:"m"}]}).mockResolvedValueOnce({rows:[{id:"cm"}]})
      .mockResolvedValueOnce({rows:[{savings:"50500"}]});
    const response = await inject({url:"/api/members/11111111-1111-4111-8111-111111111111?section=overview"});
    expect(response.body.overview.savings).toBe("50500");
    expect(mocks.query.mock.calls[2][0]).toContain("reversed_transaction_id");
    expect(mocks.query.mock.calls[2][0]).not.toContain("LIMIT");
  });

  it("blocks members from opening another member profile", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{ id: "member-1", user_id: "someone-else", first_name: "Mary" }],
    });

    const response = await inject({
      url: "/api/members/11111111-1111-4111-8111-111111111111",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(403);
  });

  it("enrolls a member through the members endpoint with audit logging", async () => {
    const cycleMember = {
      id: "33333333-3333-4333-8333-333333333333",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      member_id: "22222222-2222-4222-8222-222222222222",
      status: "ACTIVE",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [{ id: cycleMember.cycle_id }] })
      .mockResolvedValueOnce({ rows: [{ id: cycleMember.member_id }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [cycleMember] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/members/enroll",
      body: { cycleId: cycleMember.cycle_id, memberId: cycleMember.member_id },
    });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject(cycleMember);
    expect(mocks.clientQuery.mock.calls[3][0]).toContain("ON CONFLICT");
    expect(mocks.clientQuery.mock.calls[4][0]).toContain("INSERT INTO audit_logs");
  });

  it("enrolls a member through the canonical cycle endpoint", async () => {
    const cycleMember = {
      id: "33333333-3333-4333-8333-333333333333",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      member_id: "22222222-2222-4222-8222-222222222222",
      status: "ACTIVE",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [{ id: cycleMember.cycle_id }] })
      .mockResolvedValueOnce({ rows: [{ id: cycleMember.member_id }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [cycleMember] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: `/api/cycles/${cycleMember.cycle_id}/members`,
      body: { memberId: cycleMember.member_id },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("ACTIVE");
    expect(mocks.withTransaction).toHaveBeenCalledOnce();
  });

  it("updates cycle participation status", async () => {
    const before = {
      id: "33333333-3333-4333-8333-333333333333",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      member_id: "22222222-2222-4222-8222-222222222222",
      status: "ACTIVE",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ ...before, status: "INACTIVE", left_at: "2026-06-07" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "PATCH",
      url: `/api/cycles/${before.cycle_id}/members/${before.id}`,
      body: { status: "INACTIVE", reason: "Member paused participation" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("INACTIVE");
  });

  it("returns cycle months through the canonical endpoint", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "month-1", month_number: 1 }] });

    const response = await inject({ url: "/api/cycles/11111111-1111-4111-8111-111111111111/months" });

    expect(response.status).toBe(200);
    expect(response.body.data[0].month_number).toBe(1);
  });

  it("requires an audit reason for active cycle critical rule changes", async () => {
    mocks.clientQuery.mockResolvedValueOnce({
      rows: [{
        id: "11111111-1111-4111-8111-111111111111",
        status: "ACTIVE",
        savings_cap: 30000,
        minimum_borrowing_amount: 20000,
        savings_interest_rate: 0.15,
        loan_interest_rate: 0.15,
        common_interest_rate: 0.15,
        social_fund_amount: 240,
        membership_fee_amount: 80,
        declaration_start_day: 28,
        declaration_end_day: 3,
        payout_start_day: 4,
        payout_end_day: 5,
        start_date: "2026-01-01",
        end_date: "2026-12-31",
      }],
    });

    const response = await inject({
      method: "PATCH",
      url: "/api/cycles/11111111-1111-4111-8111-111111111111",
      body: { savingsCap: 35000 },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Changing critical rules on a non-draft cycle requires an audit reason");
  });

  it("blocks cycle activation until months are generated", async () => {
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111", status: "DRAFT" }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const response = await inject({
      method: "POST",
      url: "/api/cycles/11111111-1111-4111-8111-111111111111/activate",
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Generate cycle months before activating the cycle");
  });

  it("returns an empty declaration queue when cycle and month do not match", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      url: "/api/declarations/queue?cycleMonthId=11111111-1111-4111-8111-111111111111&cycleId=22222222-2222-4222-8222-222222222222",
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ cycleMonth: null, declarations: [], missed: [] });
  });

  it("returns 404 for missing declaration detail", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      url: "/api/declarations/11111111-1111-4111-8111-111111111111",
    });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("Declaration not found");
  });

  it("blocks resubmitting an approved declaration", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "month-1", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "member-1", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "month-1", status: "OPEN" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "month-1",
          within_window: true, declaration_window_start: "2020-01-01",
          declaration_window_end: "2030-01-03",
        }],
      });
    mocks.clientQuery.mockResolvedValueOnce({ rows: [{ id: "decl-1", status: "APPROVED" }] });

    const response = await inject({
      method: "POST",
      url: "/api/declarations",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        savingsAmount: 100,
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("This declaration is closed and cannot be replaced by a new submission");
  });

  it("returns savings activity with cap progress totals", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          cycle_id: "11111111-1111-4111-8111-111111111111",
          savings_cap: 30000,
          first_name: "Mary",
          last_name: "Phiri",
          member_code: "M001",
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "ledger-1",
          transaction_type: "SAVINGS_DEPOSIT",
          amount: "1000",
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          savings_principal: "1000",
          savings_interest: "150",
          social_fund_paid: "240",
          membership_fee_paid: "80",
        }],
      });

    const response = await inject({
      url: "/api/savings/member/33333333-3333-4333-8333-333333333333",
    });

    expect(response.status).toBe(200);
    expect(response.body.data[0].transaction_type).toBe("SAVINGS_DEPOSIT");
    expect(response.body.member.first_name).toBe("Mary");
    expect(response.body.totals.savings_principal).toBe("1000");
    expect(response.body.totals.savings_cap).toBe(30000);
    expect(response.body.totals.savings_cap_remaining).toBe(29000);
  });

  it("excludes reversed social fund and membership payments from savings posting context", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{
          id: "11111111-1111-4111-8111-111111111111",
          savings_cap: 30000,
          social_fund_amount: 240,
          membership_fee_amount: 80,
        }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "22222222-2222-4222-8222-222222222222", month_number: 1, status: "OPEN" }],
      })
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          first_name: "Karen",
          last_name: "Chileshe",
          social_fund_paid: false,
          membership_fee_paid: false,
        }],
      });

    const response = await inject({ url: "/api/savings/posting-context" });

    expect(response.status).toBe(200);
    expect(response.body.data.members[0]).toMatchObject({
      first_name: "Karen",
      social_fund_paid: false,
      membership_fee_paid: false,
    });
    expect(mocks.query.mock.calls[2][0]).toContain("contribution_rev.reversed_transaction_id = contribution_lt.id");
    expect(mocks.query.mock.calls[2][0]).toContain("contribution_rev.id IS NULL");
    expect(mocks.query.mock.calls[2][0]).toContain("contribution_lt.is_reversal = FALSE");
  });

  it("posts one-time contributions through the canonical contributions API", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "44444444-4444-4444-8444-444444444444",
          transaction_type: "SOCIAL_FUND_PAYMENT",
          amount: 240,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "55555555-5555-4555-8555-555555555555",
          contribution_type: "SOCIAL_FUND",
          amount: 240,
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/contributions",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        contributionType: "SOCIAL_FUND",
        amount: 240,
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.contribution_type).toBe("SOCIAL_FUND");
    expect(mocks.clientQuery.mock.calls[1][0]).toContain("INSERT INTO ledger_transactions");
    expect(mocks.clientQuery.mock.calls[4][0]).toContain("INSERT INTO contribution_payments");
  });

  it("prevents duplicate one-time contributions", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery.mockResolvedValueOnce({ rows: [{ id: "existing-contribution" }] });

    const response = await inject({
      method: "POST",
      url: "/api/contributions",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        contributionType: "MEMBERSHIP_FEE",
        amount: 80,
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("This one-time contribution has already been recorded for the member in this cycle");
  });

  it("blocks contribution postings into locked months", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "LOCKED" }] });

    const response = await inject({
      method: "POST",
      url: "/api/contributions",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        contributionType: "SOCIAL_FUND",
        amount: 240,
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("This month is locked. Use a reversal or authorized override workflow.");
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it("lists contribution activity through the canonical contributions API", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{
        id: "55555555-5555-4555-8555-555555555555",
        contribution_type: "MEMBERSHIP_FEE",
        amount: "80",
        transaction_type: "MEMBERSHIP_FEE_PAYMENT",
      }],
    });

    const response = await inject({
      url: "/api/contributions/member/33333333-3333-4333-8333-333333333333",
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].transaction_type).toBe("MEMBERSHIP_FEE_PAYMENT");
  });

  it("blocks members from approving loan requests", async () => {
    const response = await inject({
      method: "POST",
      url: "/api/loans/requests/11111111-1111-4111-8111-111111111111/approve",
      headers: { "x-test-role": "MEMBER" },
      body: { approvedAmount: 1000 },
    });

    expect(response.status).toBe(403);
  });

  it("approves loan requests with an audit trail", async () => {
    const before = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "PENDING",
      requested_amount: "1000",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ ...before, status: "APPROVED", approved_amount: "1000" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/loans/requests/11111111-1111-4111-8111-111111111111/approve",
      body: { approvedAmount: 1000 },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("APPROVED");
    expect(mocks.clientQuery.mock.calls[2][0]).toContain("INSERT INTO audit_logs");
  });

  it("enforces the payout window for loan disbursements", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery.mockResolvedValueOnce({
      rows: [{
        id: "22222222-2222-4222-8222-222222222222",
        status: "OPEN",
        payout_window_start: "2020-01-04",
        payout_window_end: "2020-01-05",
      }],
    });

    const response = await inject({
      method: "POST",
      url: "/api/loans/disbursements",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        originType: "ORIGINAL_LOAN",
        amount: 1000,
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Loan disbursements are only allowed during the payout window");
    expect(mocks.clientQuery).toHaveBeenCalledOnce();
  });

  it("disburses approved loans and preserves origin through ledger and disbursement rows", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "PAYOUT_PERIOD" }] });
    mocks.clientQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "44444444-4444-4444-8444-444444444444",
          status: "APPROVED",
          cycle_id: "11111111-1111-4111-8111-111111111111",
          cycle_month_id: "22222222-2222-4222-8222-222222222222",
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          origin_type: "TOP_UP",
          approved_amount: "1000",
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "55555555-5555-4555-8555-555555555555", transaction_type: "LOAN_TOP_UP" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "66666666-6666-4666-8666-666666666666",
          origin_type: "TOP_UP",
          amount: "1000",
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/loans/disbursements",
      body: {
        loanRequestId: "44444444-4444-4444-8444-444444444444",
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        originType: "TOP_UP",
        amount: 1000,
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.origin_type).toBe("TOP_UP");
    expect(mocks.clientQuery.mock.calls[2][0]).toContain("INSERT INTO ledger_transactions");
    expect(mocks.clientQuery.mock.calls[5][0]).toContain("INSERT INTO loan_disbursements");
  });

  it("records principal and interest repayments separately", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "principal-ledger" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "interest-ledger" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "77777777-7777-4777-8777-777777777777",
          principal_amount: "400",
          interest_amount: "60",
          principal_ledger_transaction_id: "principal-ledger",
          interest_ledger_transaction_id: "interest-ledger",
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/loans/repayments",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        principalAmount: 400,
        interestAmount: 60,
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.principal_ledger_transaction_id).toBe("principal-ledger");
    expect(response.body.data.interest_ledger_transaction_id).toBe("interest-ledger");
    expect(mocks.clientQuery.mock.calls[0][1][3]).toBe("PRINCIPAL_REPAYMENT");
    expect(mocks.clientQuery.mock.calls[3][1][3]).toBe("LOAN_INTEREST_REPAYMENT");
  });

  it("returns loan member activity with cumulative borrowed and outstanding summary", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "ledger-1", transaction_type: "LOAN_DISBURSEMENT", amount: "1000" }] })
      .mockResolvedValueOnce({
        rows: [{
          cumulative_borrowed: "1200",
          original_loans: "1000",
          top_ups: "200",
          converted_penalty_loans: "0",
          interest_assessed: "150",
          principal_repaid: "300",
          interest_repaid: "50",
          outstanding_balance: "1000",
        }],
      });

    const response = await inject({
      url: "/api/loans/member/33333333-3333-4333-8333-333333333333",
    });

    expect(response.status).toBe(200);
    expect(response.body.data[0].transaction_type).toBe("LOAN_DISBURSEMENT");
    expect(response.body.summary.cumulative_borrowed).toBe("1200");
    expect(response.body.summary.outstanding_balance).toBe("1000");
  });

  it("assesses configurable penalties using the penalty type amount and posts ledger/audit records", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [{ id: "44444444-4444-4444-8444-444444444444", amount: "100", code: "FAILURE_TO_DECLARE" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "assessment-ledger", transaction_type: "PENALTY_ASSESSMENT" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "55555555-5555-4555-8555-555555555555",
          amount_assessed: "100",
          status: "ASSESSED",
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/penalties",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        cycleMemberId: "33333333-3333-4333-8333-333333333333",
        penaltyTypeId: "44444444-4444-4444-8444-444444444444",
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.amount_assessed).toBe("100");
    expect(mocks.clientQuery.mock.calls[2][0]).toContain("INSERT INTO ledger_transactions");
    expect(mocks.clientQuery.mock.calls[7][0]).toContain("INSERT INTO audit_logs");
  });

  it("updates penalty payment status and audits the payment", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ status: "OPEN" }] });
    const before = {
      id: "55555555-5555-4555-8555-555555555555",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      cycle_month_id: "22222222-2222-4222-8222-222222222222",
      cycle_member_id: "33333333-3333-4333-8333-333333333333",
      amount_assessed: "100",
      amount_paid: "0",
      status: "ASSESSED",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ id: "payment-ledger", transaction_type: "PENALTY_PAYMENT" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...before, amount_paid: "40", status: "PARTIALLY_PAID" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/pay",
      body: { amount: 40 },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("PARTIALLY_PAID");
    expect(response.body.data.amount_paid).toBe("40");
  });

  it("paginates penalty lists with cycle, month, and status filters", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "55555555-5555-4555-8555-555555555555",
          status: "ASSESSED",
          penalty_name: "Failure to Declare",
          first_name: "Mary",
          last_name: "Phiri",
        }],
      });

    const response = await inject({
      url: "/api/penalties?cycleId=11111111-1111-4111-8111-111111111111&cycleMonthId=22222222-2222-4222-8222-222222222222&status=ASSESSED&page=2&limit=5",
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.pagination).toEqual({ page: 2, limit: 5, total: 1, totalPages: 1 });
    expect(mocks.query.mock.calls[0][0]).toContain("COUNT(*)::int AS total");
    expect(mocks.query.mock.calls[1][0]).toContain("LIMIT $4 OFFSET $5");
    expect(mocks.query.mock.calls[1][1]).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "ASSESSED",
      5,
      5,
    ]);
  });

  it("replays idempotent penalty payments without reposting ledger entries", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ status: "OPEN" }] });
    mocks.clientQuery.mockResolvedValueOnce({
      rows: [{
        response_status: 200,
        response_body: {
          data: {
            id: "55555555-5555-4555-8555-555555555555",
            status: "PARTIALLY_PAID",
            amount_paid: "40",
          },
        },
        request_hash: "f78a55155e8c087f90016b4b8d51cb68fec992a9587a2a25b8f8307c9b01dd6f",
      }],
    });

    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/pay",
      headers: { "idempotency-key": "penalty-payment-1" },
      body: { amount: 40 },
    });

    expect(response.status).toBe(200);
    expect(response.headers["idempotency-replayed"]).toBe("true");
    expect(response.body.data.status).toBe("PARTIALLY_PAID");
    expect(mocks.clientQuery).toHaveBeenCalledTimes(1);
  });

  it("converts unpaid penalties to auditable loan principal", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ status: "OPEN" }] });
    const before = {
      id: "55555555-5555-4555-8555-555555555555",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      cycle_month_id: "22222222-2222-4222-8222-222222222222",
      cycle_member_id: "33333333-3333-4333-8333-333333333333",
      amount_assessed: "100",
      amount_paid: "25",
      status: "PARTIALLY_PAID",
      is_convertible_to_loan: true,
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ id: "converted-ledger", transaction_type: "CONVERTED_PENALTY_LOAN" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "loan-disbursement", source_penalty_id: before.id, origin_type: "CONVERTED_PENALTY", amount: "75" }] })
      .mockResolvedValueOnce({ rows: [{ ...before, status: "CONVERTED_TO_LOAN", converted_loan_disbursement_id: "loan-disbursement" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/convert-to-loan",
      body: { reason: "Member requested conversion" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("CONVERTED_TO_LOAN");
    expect(response.body.data.converted_loan_disbursement_id).toBe("loan-disbursement");
    expect(mocks.clientQuery.mock.calls[4][0]).toContain("INSERT INTO loan_disbursements");
  });

  it("requires a reason when waiving penalties", async () => {
    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/waive",
      body: { reason: "" },
    });

    expect(response.status).toBe(400);
  });

  it("waives outstanding penalties with a ledger adjustment and audit trail", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ status: "OPEN" }] });
    const before = {
      id: "55555555-5555-4555-8555-555555555555",
      cycle_id: "11111111-1111-4111-8111-111111111111",
      cycle_month_id: "22222222-2222-4222-8222-222222222222",
      cycle_member_id: "33333333-3333-4333-8333-333333333333",
      amount_assessed: "100",
      amount_paid: "30",
      status: "PARTIALLY_PAID",
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({ rows: [{ id: "waiver-ledger", transaction_type: "ADMIN_ADJUSTMENT" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...before, status: "WAIVED", notes: "Committee approved" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/waive",
      body: { reason: "Committee approved" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("WAIVED");
    expect(mocks.clientQuery.mock.calls[1][1][3]).toBe("ADMIN_ADJUSTMENT");
  });

  it("blocks duplicate common-interest calculation while active assessments exist", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", cycle_id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", status: "OPEN" }] });
    mocks.clientQuery.mockResolvedValueOnce({ rows: [
      { id: "44444444-4444-4444-8444-444444444444", has_live_assessments: true },
    ] });

    const response = await inject({
      method: "POST",
      url: "/api/common-interest/calculate",
      body: {
        cycleId: "11111111-1111-4111-8111-111111111111",
        cycleMonthId: "22222222-2222-4222-8222-222222222222",
        allocationMethod: "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL",
      },
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Common-interest assessments already exist for this month. Reverse or override them before recalculating.");
    expect(mocks.clientQuery).toHaveBeenCalledTimes(1);
    expect(mocks.clientQuery.mock.calls[0][0]).toContain("JOIN ledger_transactions");
    expect(mocks.clientQuery.mock.calls[0][0]).toContain("FOR UPDATE");
  });

  it("runs monthly closing end-to-end with penalties, interest, common interest, summaries, and optional locking", async () => {
    const cycleId = "11111111-1111-4111-8111-111111111111";
    const cycleMonthId = "22222222-2222-4222-8222-222222222222";
    const cycleMemberId = "33333333-3333-4333-8333-333333333333";
    const userId = "00000000-0000-0000-0000-000000000001";
    const cycle = {
      id: cycleId,
      savings_interest_rate: "0.15",
      loan_interest_rate: "0.15",
      common_interest_rate: "0.15",
      minimum_borrowing_amount: "20000",
      rounding_scale: 2,
      rounding_mode: "HALF_UP",
    };
    const previousSums = {
      savings_deposit: "1000",
      savings_interest: "150",
      new_loan: "2000",
      original_loan: "2000",
      top_up: "0",
      converted_penalty_loan: "0",
      principal_repaid: "0",
      loan_interest_assessed: "0",
      interest_repaid: "0",
      common_interest_assessed: "0",
      common_interest_paid: "0",
      penalties_assessed: "0",
      penalties_paid: "0",
      penalties_converted: "0",
    };
    const currentSums = {
      savings_deposit: "1000",
      savings_interest: "0",
      new_loan: "0",
      original_loan: "0",
      top_up: "0",
      converted_penalty_loan: "0",
      principal_repaid: "0",
      loan_interest_assessed: "0",
      interest_repaid: "0",
      common_interest_assessed: "375",
      common_interest_paid: "0",
      penalties_assessed: "100",
      penalties_paid: "0",
      penalties_converted: "0",
    };

    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: cycleMonthId, cycle_id: cycleId }] })
      .mockResolvedValueOnce({ rows: [{ id: cycleMonthId, status: "OPEN" }] });
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [cycle] })
      .mockResolvedValueOnce({ rows: [{ next: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: "closing-run", cycle_id: cycleId, cycle_month_id: cycleMonthId, run_number: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ cycle_member_id: cycleMemberId }] })
      .mockResolvedValueOnce({ rows: [{ id: "penalty-type", amount: "100" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }) // penalty header
      .mockResolvedValueOnce({ rows: [] }) // penalty lines
      .mockResolvedValueOnce({ rows: [] }) // penalty record
      .mockResolvedValueOnce({ rows: [
        { ...previousSums, cycle_member_id: cycleMemberId, current_month: false },
        { ...currentSums, cycle_member_id: cycleMemberId, current_month: true },
      ] })
      .mockResolvedValueOnce({ rows: [] }) // interest headers
      .mockResolvedValueOnce({ rows: [] }) // interest lines
      .mockResolvedValueOnce({ rows: [] }) // existing common interest
      .mockResolvedValueOnce({ rows: [cycle] })
      .mockResolvedValueOnce({ rows: [{ id: cycleMonthId, cycle_id: cycleId }] })
      .mockResolvedValueOnce({ rows: [{ contributions: "3000", loans: "500" }] })
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: cycleMemberId,
          first_name: "Mary",
          last_name: "Phiri",
          member_code: "M001",
          borrowed: "0",
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: "common-interest-run",
          total_pool_contributions: "3000",
          unborrowed_money: "2500",
          common_interest_pool: "375",
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "common-interest-allocation", final_charge: "375" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [
        { ...previousSums, cycle_member_id: cycleMemberId, current_month: false },
        { ...currentSums, cycle_member_id: cycleMemberId, current_month: true },
      ] })
      .mockResolvedValueOnce({
        rows: [{
          id: "snapshot-1",
          declaration_status: "MISSED",
          savings_interest: "322.5",
          loan_interest_assessed: "300",
          common_interest_charge: "375",
          penalties_assessed: "100",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ social_fund: "240", membership_fees: "80" }] })
      .mockResolvedValueOnce({
        rows: [{
          id: "summary-1",
          total_savings_deposits: "1000",
          total_savings_interest: "322.5",
          total_loan_interest_assessed: "300",
          total_common_interest_charged: "375",
          total_penalties_assessed: "100",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "closing-run", status: "APPROVED" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/monthly-closing/run",
      body: {
        cycleId,
        cycleMonthId,
        lock: true,
        allocationMethod: "ONLY_NON_BORROWERS_EQUAL",
      },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.run.status).toBe("APPROVED");
    expect(response.body.data.summary.total_common_interest_charged).toBe("375");
    expect(response.body.data.snapshots).toHaveLength(1);
    expect(response.body.data.commonInterest.allocations).toHaveLength(1);
    expect(mocks.clientQuery.mock.calls.some((call) => call[0].includes("INSERT INTO penalties"))).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[1]?.[3] === "SAVINGS_INTEREST")).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[1]?.[13] === "LOAN_INTEREST_ASSESSMENT")).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[0].includes("INSERT INTO member_monthly_snapshots"))).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[0].includes("INSERT INTO cycle_month_summaries"))).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[0].includes("UPDATE cycle_months SET status = 'LOCKED'"))).toBe(true);
    expect(mocks.clientQuery.mock.calls.some((call) => call[0].includes("INSERT INTO audit_logs") && call[1]?.[1] === "APPROVE")).toBe(true);
    expect(mocks.clientQuery.mock.calls.find((call) => call[1]?.[3] === "SAVINGS_INTEREST")[1][4]).toBe(322.5);
    expect(mocks.clientQuery.mock.calls.find((call) => call[1]?.[13] === "LOAN_INTEREST_ASSESSMENT")[1][14]).toBe(300);
    expect(mocks.clientQuery.mock.calls.find((call) => call[0].includes("INSERT INTO common_interest_allocations"))[1][10]).toBe(375);
  });

  it("blocks members from opening another member report", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      url: "/api/reports/member-statement?cycleMemberId=33333333-3333-4333-8333-333333333333",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("You can only access your own cycle records");
  });

  it("rejects group reports outside the member's cycle", async () => {
    mocks.query.mockResolvedValueOnce({rows:[{id:"cycle"}]}).mockResolvedValueOnce({rows:[]});
    const response = await inject({url:"/api/reports/center?report=loan-schedule", headers:{"x-test-role":"MEMBER"}});
    expect(response.status).toBe(403);
  });

  it("allows members to open the read-only reports center for all cycle members", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111", name: "Main Cycle", minimum_borrowing_amount: 20000 }] })
      .mockResolvedValueOnce({ rows: [{ id: "33333333-3333-4333-8333-333333333333" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", month_number: 1, status: "OPEN" }] })
      .mockResolvedValueOnce({
        rows: [
          { cycle_member_id: "33333333-3333-4333-8333-333333333333", first_name: "Mary", last_name: "Phiri" },
          { cycle_member_id: "44444444-4444-4444-8444-444444444444", first_name: "John", last_name: "Banda" },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { cycle_member_id: "33333333-3333-4333-8333-333333333333", first_name: "Mary", last_name: "Phiri", savings_principal: "1000" },
          { cycle_member_id: "44444444-4444-4444-8444-444444444444", first_name: "John", last_name: "Banda", savings_principal: "2000" },
        ],
      });

    const response = await inject({
      url: "/api/reports/center?report=member-statements",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.rows).toHaveLength(2);
    expect(response.body.data.rows.map((row) => row.first_name)).toEqual(["Mary", "John"]);
    expect(mocks.query.mock.calls[3][0]).not.toContain("m.user_id");
    expect(mocks.query.mock.calls[2][0]).not.toContain("m.user_id");
  });

  it("allows members to view group converted-penalty reports without admin actions", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111", name: "Main Cycle" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222", month_number: 1 }] })
      .mockResolvedValueOnce({rows:[{id:"member-1"}]})
      .mockResolvedValueOnce({
        rows: [{
          id: "penalty-1",
          first_name: "Mary",
          last_name: "Phiri",
          amount_assessed: "100",
          converted_loan_amount: "100",
        }],
      });

    const response = await inject({
      url: "/api/reports/converted-penalties",
      headers: { "x-test-role": "MEMBER" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.rows).toHaveLength(1);
    expect(mocks.query.mock.calls[2][0]).toContain("m.user_id");
    expect(mocks.query.mock.calls[3][0]).not.toContain("m.user_id");
  });

  it("returns member statements with month filters and reversal-aware ledger totals", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          first_name: "Mary",
          last_name: "Phiri",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "ledger-1", transaction_type: "SAVINGS_DEPOSIT", amount: "1000" }] })
      .mockResolvedValueOnce({ rows: [{ id: "snapshot-1", savings_deposit: "1000" }] })
      .mockResolvedValueOnce({
        rows: [{
          savings_principal: "1000",
          savings_interest: "150",
          borrowed: "0",
        }],
      });

    const response = await inject({
      url: "/api/reports/member-statement?cycleMemberId=33333333-3333-4333-8333-333333333333&cycleMonthId=22222222-2222-4222-8222-222222222222",
    });

    expect(response.status).toBe(200);
    expect(response.body.data.transactions).toHaveLength(1);
    expect(response.body.data.snapshots).toHaveLength(1);
    expect(mocks.query.mock.calls[1][0]).toContain("LEFT JOIN ledger_transactions rev");
    expect(mocks.query.mock.calls[1][0]).toContain("lt.cycle_month_id = $2");
    expect(mocks.query.mock.calls[3][0]).toContain("rev.id IS NULL");
    expect(mocks.query.mock.calls[3][1]).toEqual([
      "33333333-3333-4333-8333-333333333333",
      "22222222-2222-4222-8222-222222222222",
    ]);
  });

  it("exports savings reports as CSV", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111", savings_cap: 30000 }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222" }] })
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          member_code: "M001",
          first_name: "Mary",
          last_name: "Phiri",
          principal_deposited: "1000",
          interest_earned: "150",
          cap_remaining: "29000",
        }],
      });

    const response = await inject({ url: "/api/reports/savings?format=csv" });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.text).toContain("cycle_member_id,member_code,first_name,last_name");
    expect(response.text).toContain("\"Mary\"");
    expect(mocks.query.mock.calls[2][0]).toContain("LEFT JOIN ledger_transactions rev");
  });

  it("treats missing declaration rows as missed in compliance reports", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "11111111-1111-4111-8111-111111111111" }] })
      .mockResolvedValueOnce({ rows: [{ id: "22222222-2222-4222-8222-222222222222" }] })
      .mockResolvedValueOnce({
        rows: [{
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          first_name: "Mary",
          last_name: "Phiri",
          status: "MISSED",
        }],
      });

    const response = await inject({ url: "/api/reports/declarations?status=MISSED" });

    expect(response.status).toBe(200);
    expect(response.body.data.totals.missed).toBe(1);
    expect(mocks.query.mock.calls[2][0]).toContain("COALESCE(d.status, 'MISSED') AS status");
    expect(mocks.query.mock.calls[2][0]).toContain("OR d.id IS NULL");
  });

  it("reverses unpaid assessed penalties through immutable ledger reversal", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ status: "OPEN" }] });
    const before = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "ASSESSED",
      amount_paid: "0",
      assessment_ledger_transaction_id: "assessment-ledger",
      converted_loan_disbursement_id: null,
    };
    mocks.clientQuery
      .mockResolvedValueOnce({ rows: [before] })
      .mockResolvedValueOnce({
        rows: [{
          id: "assessment-ledger",
          cycle_id: "11111111-1111-4111-8111-111111111111",
          cycle_month_id: "22222222-2222-4222-8222-222222222222",
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          amount: "100",
          transaction_type: "PENALTY_ASSESSMENT",
          source_table: "penalties",
          source_id: before.id,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: "entry-1",
          cycle_id: "11111111-1111-4111-8111-111111111111",
          cycle_member_id: "33333333-3333-4333-8333-333333333333",
          account_type: "PENALTY",
          debit: "100",
          credit: "0",
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "reversal-ledger" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...before, status: "REVERSED", notes: "Duplicate assessment" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await inject({
      method: "POST",
      url: "/api/penalties/55555555-5555-4555-8555-555555555555/reverse",
      body: { reason: "Duplicate assessment" },
    });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("REVERSED");
    expect(mocks.clientQuery.mock.calls[4][0]).toContain("INSERT INTO ledger_transactions");
  });
});

describe("UI8 read-only financial views", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  beforeEach(() => mocks.query.mockReset());

  it.each(["/reviews/queues", "/expenses/summary?cycleMonthId="+id, "/loans/activity?cycleId="+id+"&view=active"])("keeps %s restricted", async path => {
    const response = await inject({url:"/api"+path,headers:{"x-test-role":"MEMBER"}});
    expect(response.status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("limits repayment history before returning it", async () => {
    mocks.query.mockResolvedValueOnce({rows:Array.from({length:26}, (_,i) => ({id:i}))});
    const response = await inject({url:"/api/loans/activity?view=repayments&cycleId="+id});
    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(25);
    expect(response.body.hasMore).toBe(true);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("ORDER BY lt.posted_at DESC"),[id,26,0]);
  });

  it("groups only posted and pending expenses across the selected cycle", async () => {
    mocks.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({
      rows:[{contributions:"100",loans:"50",expenses:"60"}]
    });
    const response = await inject({url:"/api/expenses/summary?cycleMonthId="+id});
    expect(response.status).toBe(200);
    expect(response.body.availableBeforeFloor).toBe("-10.00");
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("status IN ('POSTED','PENDING')"),[id]);
  });
});

it("reconciles UI8 read models in an isolated PostgreSQL database", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const id = async (sql, params = []) => (await db.query(sql + " RETURNING id", params)).rows[0].id;
    const user = { id: await id("INSERT INTO users(email,password_hash,role) VALUES ('test@example.org','unused','ADMIN')") };
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const month = n => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-01-01'::date+$2*31,'2026-01-30'::date+$2*31,
      '2026-01-01','2026-01-02','2026-01-03','2026-01-04')`, [cycleId,n]);
    const cycleMonthId = await month(1);

    mocks.query.mockReset().mockImplementation((sql, params) => db.query(sql, params));
    const ledger = (type, amount) => id(`INSERT INTO ledger_transactions
      (cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount,posted_by)
      VALUES ($1,$2,$3,$4,$5,$6)`, [cycleId,cycleMonthId,cycleMemberId,type,amount,user.id]);
    await ledger("LOAN_DISBURSEMENT", 100000);
    await ledger("PRINCIPAL_REPAYMENT", 62500);
    const fee = await ledger("GROUP_EXPENSE", 300);
    await db.query(`INSERT INTO expenses(cycle_id,cycle_month_id,category_id,category_name,
      expense_date,amount,description,payment_method,reference,status,created_by,decided_by,ledger_transaction_id)
      SELECT $1,$2,id,name,'2026-02-01',300,'Fee','BANK','test','POSTED',$3,$3,$4
      FROM expense_categories WHERE name='Transaction fees'`,[cycleId,cycleMonthId,user.id,fee]);
    async function get(path) {
      const result = await inject({url:"/api/"+path});
      expect(result.status, path+" "+result.text.slice(0,120)).toBe(200);
      return result.body;
    }
    const active = await get("loans/activity?view=active&cycleId="+cycleId);
    expect(active.data[0].amount).toBe("37500.00");
    const member = await get("loans/member/"+cycleMemberId+"?monthly=1");
    expect(member.summary.outstanding_balance).toBe(active.data[0].amount);
    expect(member.snapshots).toEqual([]);
    expect((await get("loans/member/"+cycleMemberId+"/requests")).data).toEqual([]);
    expect((await get("reviews/queues")).data.month_id).toBe(cycleMonthId);
    expect((await get("expenses/summary?cycleMonthId="+cycleMonthId)).data).toEqual([
      {category:"Transaction fees",month_total:"300.00",cycle_total:"300.00"}
    ]);
    await get("savings/contributions/member/"+cycleMemberId);
    await get("penalties/member/"+cycleMemberId);
    expect(mocks.query.mock.calls.every(([sql]) => /^\s*(SELECT|WITH)/i.test(sql))).toBe(true);
  } finally {
    mocks.query.mockReset();
    await db.close();
  }
}, 30000);

it("previews, closes and locks only a disposable UI9 cycle", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const id = async (sql, params = []) => (await db.query(sql + " RETURNING id", params)).rows[0].id;
    const user = { id: await id("INSERT INTO users(email,password_hash,role) VALUES ('test@example.org','unused','ADMIN')") };
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const month = n => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-01-01'::date+$2*31,'2026-01-30'::date+$2*31,
      '2026-01-01','2026-01-02','2026-01-03','2026-01-04')`, [cycleId,n]);
    const cycleMonthId = await month(1);

    mocks.query.mockReset().mockImplementation((sql, params) => db.query(sql, params));

    const {postLedger} = await import("../src/services/ledgerService.js");
    const {executeClosing} = await import("../src/services/executeClosing.js");
    const body = {cycleId,cycleMonthId,allocationMethod:"ALL_MEMBERS_EQUAL",lock:true};
    await postLedger(db, {
      cycleId,cycleMonthId,cycleMemberId,transactionType:"SAVINGS_DEPOSIT",amount:10000,postedBy:user.id,
      entries:[{accountType:"CASH_POOL",debit:10000},{accountType:"SAVINGS_PRINCIPAL",credit:10000}],
    });
    const response = await inject({url:"/api/monthly-closing/preview?" + new URLSearchParams(body)});
    expect(response.status).toBe(200);
    expect(response.body.data.totals).toMatchObject({openingSavings:0,closingSavings:11500,savingsInterest:1500,openingLoans:0,closingLoans:0});
    expect(response.body.data.checks).toMatchObject({negative:0,pool:1500,posted:"0"});
    expect(mocks.query.mock.calls.every(([sql]) => /^\s*(SELECT|WITH)/i.test(sql))).toBe(true);
    const close = () => db.transaction(client => executeClosing(client,{user,body}));
    const receipt = await close();
    expect(receipt.run.status).toBe("APPROVED");
    expect((await db.query("SELECT status,locked_by FROM cycle_months WHERE id=$1",[cycleMonthId])).rows[0])
      .toEqual({status:"LOCKED",locked_by:user.id});
    for (const report of ["savings-schedule","loan-schedule","expenses","allocations"]) {
      const result = await inject({url:"/api/reports/center?" + new URLSearchParams({cycleId,cycleMonthId,report})});
      expect(result.status,report).toBe(200);
      const rows = result.body.data.rows;
      if (report === "savings-schedule") {
        expect(rows[0]).toMatchObject({savings_deposit:"10000.00",savings_interest:"1500.00",accumulated_savings_carried_forward:"11500.00"});
        expect(rows[0].exact_accumulated_savings).toMatch(/^11500[.]0+$/);
      } else if (report === "loan-schedule") expect(Number(rows[0].loan_carried_forward)).toBe(0);
      else expect(rows).toEqual([]);
    }
    const ledger = await inject({url:"/api/ledger?cycleName=Test&monthNumber=1&search=Member&transactionType=SAVINGS_INTEREST"});
    expect(ledger.status).toBe(200);
    expect(ledger.body.data).toMatchObject([{amount:"1500.00",reversed:false}]);
    const reference = ledger.body.data[0].id;
    const audit = await inject({url:"/api/audit?section=reversals&search="+reference});
    expect(audit.status).toBe(200);
    expect(audit.body.reversals).toEqual([]);
    for (const report of ["cycle-summary","monthly-pool","member-statements","loans","savings","declarations","penalties","common-interest"]) {
      const result = await inject({url:"/api/reports/center?" + new URLSearchParams({cycleId,cycleMonthId,report})});
      expect(result.status,report).toBe(200);
    }
    await expect(close()).rejects.toThrow(/locked/);
    const entries = await db.query("SELECT amount FROM ledger_transactions WHERE cycle_month_id=$1 AND transaction_type='SAVINGS_INTEREST'",[cycleMonthId]);
    expect(entries.rows).toEqual([{amount:"1500.00"}]);
    expect((await db.query("SELECT * FROM ledger_discrepancies")).rows).toEqual([]);
  } finally {
    mocks.query.mockReset();
    await db.close();
  }
},30000);

it("reconciles UI11 statements, the residual and posted ledger in an isolated cycle", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const id = async (sql, params = []) => (await db.query(sql + " RETURNING id", params)).rows[0].id;
    const user = { id: await id("INSERT INTO users(email,password_hash,role) VALUES ('test@example.org','unused','ADMIN')") };
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const signedIn = await id(`INSERT INTO users(id,email,password_hash,role)
      VALUES ('00000000-0000-0000-0000-000000000001','ada@example.org','unused','MEMBER')`);
    const memberId = await id("INSERT INTO members(first_name,last_name,user_id) VALUES ('Ada','Test',$1)",[signedIn]);
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const month = n => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-01-01'::date+$2*31,'2026-01-30'::date+$2*31,
      '2026-01-01','2026-01-02','2026-01-03','2026-01-04')`, [cycleId,n]);
    const cycleMonthId = await month(1);

    mocks.query.mockReset().mockImplementation((sql, params) => db.query(sql, params));

    const {buildShareoutPreview, getShareout, postShareout} = await import("../src/services/shareoutService.js");
    const ids = [cycleMemberId];
    for (const name of ["Ben","Cara"]) {
      const member = await id("INSERT INTO members(first_name,last_name) VALUES ($1,'Test')",[name]);
      ids.push(await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)",[cycleId,member]));
    }
    const entry = (member,type,value) => db.query(
      "INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,$4,$5)",
      [cycleId,cycleMonthId,member,type,value]);
    for (const member of ids) await entry(member,"SAVINGS_DEPOSIT",100);
    await entry(ids[0],"SOCIAL_FUND_PAYMENT",1);
    await entry(ids[1],"LOAN_DISBURSEMENT",25);
    const url = "/api/shareout/review?cycleId="+cycleId;
    expect((await inject({url,headers:{"x-test-role":"MEMBER"}})).status).toBe(403);
    const review = await inject({url});
    expect(review.body.data.readiness.unlockedMonths).toBe(1);
    expect(review.body.data.ledger.principal).toBe("300.00");
    expect(mocks.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
    await db.exec("BEGIN");
    await entry(null,"GROUP_EXPENSE",0.40);
    const adjusted = await buildShareoutPreview(db,{cycleId,persist:true,generatedBy:user.id});
    expect(adjusted.totals).toMatchObject({totalGroupSurplus:0.69,totalSurplusAllocated:0.69,totalDeductions:25,totalNetShareout:275.69});
    await entry(null,"GROUP_EXPENSE",2);
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[cycleMonthId]);
    const blocked = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(blocked.totals.totalSurplusAllocated).toBe(0);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toThrow(/surplus deficit/);
    await db.exec("ROLLBACK");
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[cycleMonthId]);
    const preview = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(preview.members.map(m => m.netShareout)).toEqual([100.38,75.38,100.39]);
    const post = () => db.transaction(tx => postShareout(tx,{cycleId,postedBy:user.id}));
    const result = await post();
    expect(result.shareout.total_net_shareout).toBe("276.15");
    for (const [i,member] of ids.entries()) {
      const personal = await getShareout(db,{cycleId,cycleMemberId:member});
      expect(personal.members).toHaveLength(1);
      expect(Number(personal.members[0].net_shareout)).toBe(preview.members[i].netShareout);
      expect(personal.members[0].posted_ledger_transaction_id).toBeTruthy();
      expect(personal.members[0].paid_at).toBeNull();
    }
    const headers = {"x-test-role":"MEMBER"};
    const own = await inject({url:"/api/shareout?cycleId="+cycleId+"&cycleMemberId="+ids[1],headers});
    expect(own.body.data.members.map(m => m.first_name)).toEqual(["Ada"]);
    const group = await inject({url:"/api/reports/center?report=allocations&cycleId="+cycleId,headers});
    expect(group.body.data.rows.map(m => m.net_shareout)).toEqual(["100.38","75.38","100.39"]);
    expect(group.body.data.rows[0]).not.toHaveProperty("user_id");
    await expect(post()).rejects.toThrow(/already has a posted shareout/);
    expect((await inject({url})).body.data.ledger.posted).toBe("276.15");
  } finally {
    mocks.query.mockReset();
    await db.close();
  }
},30000);

it("isolates UI12 inbox views and reports only safe delivery outcomes", async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  try {
    const dir = new URL("../migrations/",import.meta.url);
    for (const file of readdirSync(dir).filter(name=>name.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file,dir),"utf8"));
    }
    await db.exec(`INSERT INTO users(email,password_hash,role,membership_state)
      SELECT 'sample-'||i||'@example.org','unused','MEMBER','APPROVED' FROM generate_series(1,101) i`);
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    const headers = {"x-test-role":"MEMBER"};
    const user = "00000000-0000-0000-0000-000000000001";
    await db.query("INSERT INTO users(id,email,password_hash,role) VALUES ($1,'test@example.org','unused','MEMBER')",[user]);
    const member = (await db.query("INSERT INTO members(user_id,first_name,last_name) VALUES ($1,'Test','Member') RETURNING id",[user])).rows[0];
    await db.exec(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const cm = (await db.query("INSERT INTO cycle_members(cycle_id,member_id) SELECT id,$1 FROM cycles RETURNING id",[member.id])).rows[0];
    const notice = (await db.query(`INSERT INTO notifications(type,title,message,cycle_member_id)
      VALUES ('LOAN_DISBURSED','Loan','Own',$1) RETURNING id`,[cm.id])).rows[0];
    await db.exec(`INSERT INTO notifications(type,title,message)
      SELECT 'PENALTY_ASSESSED','Penalty','Peer' FROM generate_series(1,10000);
      INSERT INTO notifications(type,title,message) VALUES ('GROUP_ANNOUNCEMENT','Meeting','Shared');
      INSERT INTO notifications(type,title,message,recipient_mode) VALUES ('LOAN_BALANCE_REMINDER','Private','Other member','USERS');`);
    const channel = (await db.query(`INSERT INTO notification_channels(user_id,channel,destination,keys,opted_at)
      VALUES ($1,'email','private@example.org','{"secret":"internal"}',now()-interval '1 hour') RETURNING id`,[user])).rows[0];
    await db.query("INSERT INTO notification_deliveries(subscription_id,bucket,notification_id,outcome) VALUES ($1,now(),$2,'failed')",[channel.id,notice.id]);
    const inbox = filter => inject({url:"/api/notifications?includeCount=0&limit=50&filter="+filter,headers});
    const mine = await inbox("mine");
    expect(mine.body.data.map(row=>row.id)).toEqual([notice.id]);
    const group = await inbox("group");
    expect(group.body.data).toHaveLength(50);
    expect(group.body.data.every(row=>row.message==="Peer")).toBe(true);
    expect(group.body.next).toBeTruthy();
    expect((await inbox("announcements")).body.data.map(row=>row.title)).toEqual(["Meeting"]);
    const settings = await inject({url:"/api/notifications/channels",headers});
    expect(settings.body).toMatchObject({emailVerified:false,delivery:{email:{latest:"failed",currentContact:false}}});
    expect(JSON.stringify(settings.body)).not.toMatch(/example.org|internal|secret/);
    expect((await inject({url:"/api/settings/context",headers})).status).toBe(403);
    expect((await inject({url:"/api/settings/context"})).status).toBe(200);
    const first = await inject({url:"/api/settings/context?page=1"});
    expect(first.body.data.users).toHaveLength(50);
    const last = await inject({url:"/api/settings/users?page=3&search=sample-"});
    expect(last.body.counts.matches).toBe(101);
    expect(last.body.data).toHaveLength(1);
    expect(last.body.data[0]).not.toHaveProperty("password_hash");
    expect(mocks.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
  } finally {
    mocks.query.mockReset();
    await db.close();
  }
},30000);

it("protects cumulative expense corrections and preserves credits separately from debts", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    const actor = await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const july = await month(1), august = await month(2);
    const member = async name => id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)",
      [cycleId,await id("INSERT INTO members(first_name,last_name) VALUES ($1,'Test')",[name])]);
    const a = await member("A"), b = await member("B");
    const entry = (type,value,account=a) => id(`INSERT INTO ledger_transactions
      (cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,$4,$5)`,
      [cycleId,july,account,type,value]);
    await entry("SAVINGS_DEPOSIT",542000);
    await entry("MEMBERSHIP_FEE_PAYMENT",2480);
    await entry("SOCIAL_FUND_PAYMENT",7440);
    await entry("LOAN_DISBURSEMENT",551620);
    const categoryId = (await db.query("SELECT id FROM expense_categories WHERE name='Transaction fees'")).rows[0].id;
    let key = 0;
    const post = (path,body) => inject({method:"POST",url:"/api/"+path,body,headers:{"idempotency-key":"fee-"+(++key)}});
    const expense = await post("expenses",{cycleId,cycleMonthId:july,categoryId,amount:"300",
      reference:"JUL",expenseDate:"2026-07-31",paymentMethod:"BANK",description:"Fee"});
    expect(expense.status).toBe(200);
    const approve = () => post("expenses/"+expense.body.data.id+"/decision",{decision:"APPROVE"});
    const reverse = tx => post("ledger/"+tx+"/reverse",{reason:"Test correction"});
    const options = cycleMonthId => ({cycleId,cycleMonthId,allocationMethod:"ALL_MEMBERS_EQUAL"});
    const calculate = monthId => post("common-interest/calculate", options(monthId));
    const preview = async monthId => (await inject({url:"/api/common-interest/preview?cycleId="+cycleId+
      "&cycleMonthId="+monthId})).body.data;
    expect((await preview(july)).commonInterestPool).toBe(45);
    const first = await calculate(august);
    expect(first.status).toBe(201);
    expect((await approve()).status).toBe(409);
    expect((await calculate(august)).status).toBe(409);
    const charges = first.body.data.allocations;
    expect((await reverse(charges[0].ledger_transaction_id)).status).toBe(201);
    expect((await approve()).status).toBe(409);
    const { executeClosing } = await import("../src/services/executeClosing.js");
    const close = () => db.transaction(tx => executeClosing(tx,{user:{id:actor},body:options(august)}));
    await expect(close()).rejects.toMatchObject({status:409});
    expect((await reverse(charges[1].ledger_transaction_id)).status).toBe(201);
    expect((await preview(august)).existingRun.has_live_assessments).toBe(false);
    const posted = await approve();
    expect(posted.status).toBe(200);
    expect((await approve()).status).toBe(409);
    const surplus = async () => (await inject({url:"/api/shareout/surplus?cycleId="+cycleId})).body.data;
    expect((await surplus()).rows).toMatchObject([
      {netPostedExpenses:300,interestEarned:1443,closingBalance:11063},
      {netPostedExpenses:0,openingBalance:11063,closingBalance:12722.45},
    ]);
    expect(await preview(august)).toMatchObject({netPostedExpenses:300,commonInterestPool:0});
    expect((await calculate(august)).status).toBe(201);
    expect((await reverse(posted.body.data.ledger_transaction_id)).status).toBe(201);
    expect((await surplus()).rows[0]).toMatchObject({netPostedExpenses:0,closingBalance:11408});
    expect(await preview(august)).toMatchObject({netPostedExpenses:0,commonInterestPool:45});
    expect((await calculate(august)).status).toBe(201);
    await entry("COMMON_INTEREST_PAYMENT",30,a);
    await entry("COMMON_INTEREST_PAYMENT",15,b);
    await expect(close()).rejects.toMatchObject({status:409});
    expect((await db.query("SELECT id FROM monthly_closing_runs")).rows).toHaveLength(0);
    const review = await inject({url:"/api/shareout/review?cycleId="+cycleId});
    expect(review.body.data.ledger).toMatchObject({excess_paid:"7.50",still_due:"7.50",excess_members:1,
      active_members:2,fee_payers:1});
    expect((await db.query("SELECT id FROM ledger_transactions WHERE transaction_type='GROUP_EXPENSE'")).rows).toHaveLength(1);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("blocks uncovered pools atomically and allows valid allocations and zero pools", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    const actor = await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const july = await month(1), august = await month(2);
    const member = async name => id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)",
      [cycleId,await id("INSERT INTO members(first_name,last_name) VALUES ($1,'Test')",[name])]);
    const a = await member("A"), b = await member("B");
    const entry = (type,value,account=a) => id(`INSERT INTO ledger_transactions
      (cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,$4,$5)`,
      [cycleId,july,account,type,value]);
    const { executeClosing } = await import("../src/services/executeClosing.js");
    const method = "ONLY_NON_BORROWERS_EQUAL";
    const options = {cycleId,cycleMonthId:july,allocationMethod:method,lock:true};
    const close = body => db.transaction(tx => executeClosing(tx,{user:{id:actor},body}));
    const count = async table => (await db.query("SELECT count(*)::int n FROM "+table)).rows[0].n;
    await entry("SAVINGS_DEPOSIT",41000);
    await entry("LOAN_DISBURSEMENT",20000,a);
    await entry("LOAN_DISBURSEMENT",20000,b);
    for (const allocationMethod of [method,"NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL"]) {
      const body = {...options,allocationMethod};
      const params = new URLSearchParams({cycleId,cycleMonthId:july,allocationMethod});
      const preview = await inject({url:"/api/common-interest/preview?"+params});
      expect(preview.body.data).toMatchObject({commonInterestPool:150,allocations:[],allocationError:expect.stringMatching(/No active members/)});
      const closing = await inject({url:"/api/monthly-closing/preview?"+params});
      expect(closing.body.data.checks).toMatchObject({pool:150,charges:"0",allocationError:preview.body.data.allocationError});
      const response = await inject({method:"POST",url:"/api/common-interest/calculate",body,
        headers:{"idempotency-key":"uncovered-"+allocationMethod}});
      expect(response.status).toBe(409);
      await expect(close(body)).rejects.toMatchObject({status:409});
      expect(await count("common_interest_runs")).toBe(0);
      expect(await count("monthly_closing_runs")).toBe(0);
      expect(await count("ledger_transactions")).toBe(3);
    }
    const all = {...options,allocationMethod:"ALL_MEMBERS_EQUAL"};
    const posted = await inject({method:"POST",url:"/api/common-interest/calculate",body:all,
      headers:{"idempotency-key":"covered-all"}});
    expect(posted.status).toBe(201);
    const previewError = async (path, allocationMethod) => {
      const params = new URLSearchParams({cycleId,cycleMonthId:july,allocationMethod});
      const response = await inject({url:"/api/"+path+"/preview?"+params});
      expect(response.status).toBe(200);
      const data = response.body.data;
      return (data.checks ?? data).allocationError;
    };
    for (const route of ["monthly-closing","common-interest"]) {
      expect(await previewError(route,method)).toMatch(/selected method differs/);
      expect(await previewError(route,all.allocationMethod)).toBeNull();
    }
    await expect(close(options)).rejects.toThrow(/selected method differs/);
    const replacement = await member("Replacement");
    const deactivate = id => db.query("UPDATE cycle_members SET status='INACTIVE' WHERE id=$1",[id]);
    await deactivate(b);
    expect(await previewError("monthly-closing",all.allocationMethod)).toMatch(/Eligible members/);
    await expect(close(all)).rejects.toThrow(/Eligible members/);
    await deactivate(replacement);
    await db.query("UPDATE cycle_members SET status='ACTIVE' WHERE id=$1",[b]);
    expect(await count("monthly_closing_runs")).toBe(0);
    expect(await count("common_interest_runs")).toBe(1);
    expect(await count("ledger_transactions")).toBe(5);
    // Simulate an incomplete historical allocation in this disposable database.
    const allocation = posted.body.data.allocations[0];
    await db.query("UPDATE common_interest_allocations SET final_charge=74.99 WHERE id=$1",[allocation.id]);
    await expect(close(all)).rejects.toThrow(/entire pool/);
    expect(await count("monthly_closing_runs")).toBe(0);
    await db.query("UPDATE common_interest_allocations SET final_charge=75 WHERE id=$1",[allocation.id]);
    // Offsetting edits still sum to the pool but change both member charges.
    await db.query("UPDATE common_interest_allocations SET final_charge=CASE WHEN id=$1 THEN 74 ELSE 76 END",[allocation.id]);
    await expect(close(all)).rejects.toThrow(/Eligible members/);
    await db.query("UPDATE common_interest_allocations SET final_charge=75");
    const valid = await close(all);
    expect(valid.commonInterest.reused).toBe(true);
    expect(valid.summary.total_common_interest_charged).toBe("150.00");
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,$3,'LOAN_DISBURSEMENT',1000)`,[cycleId,august,a]);
    const zero = await close({...options,cycleMonthId:august});
    expect(zero.summary.common_interest_pool).toBe("0.00");
    expect(zero.commonInterest.allocations).toHaveLength(0);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

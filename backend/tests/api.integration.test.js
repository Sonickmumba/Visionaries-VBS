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
      .mockResolvedValueOnce({ rows: [] }) // No locked periods or live assessments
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
      .mockResolvedValueOnce({ rows: [{ id: "penalty-type", code: "FAILURE_TO_DECLARE", amount: "100" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [
        { ...previousSums, cycle_member_id: cycleMemberId, current_month: false },
        { ...currentSums, cycle_member_id: cycleMemberId, current_month: true },
      ] })
      .mockResolvedValueOnce({ rows: [] }) // penalty header
      .mockResolvedValueOnce({ rows: [] }) // penalty lines
      .mockResolvedValueOnce({ rows: [] }) // penalty record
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
    expect(response.body).toMatchObject({totalPoolContributions:100,netPostedExpenses:60,
      netPoolFunds:"40.00",availableBeforeFloor:"-10.00",unborrowedMoney:0});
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
    const {getCycleFinancialPosition} = await import("../src/services/commonInterestService.js");
    const positionFor = monthId => getCycleFinancialPosition(db.query.bind(db),cycleId,monthId);
    const locked = await positionFor(cycleMonthId);
    expect(locked).toMatchObject({source:"LOCKED",net_pool_funds:"10000.00",net_posted_expenses:"0.00",pool_contributions:"10000.00",loans_issued:"0.00",
      common_interest_pool:"1500.00",unborrowed_money:"10000.00"});
    await db.exec("BEGIN");
    const next = await month(2);
    expect((await positionFor(null)).cycle_month_id).toBe(next);
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[next]);
    expect(await positionFor(null)).toMatchObject({source:"INCOMPLETE",cycle_month_id:next,pool_contributions:null,net_pool_funds:null});
    expect(await positionFor(cycleMonthId)).toEqual(locked);
    await db.exec("ROLLBACK");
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

    const nextMonth = await month(2);
    const type = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'FAILURE_TO_DECLARE','Missed',50)",[cycleId]);
    const previewNext = async () => (await inject({url:"/api/monthly-closing/preview?" +
      new URLSearchParams({...body,cycleMonthId:nextMonth})})).body.data.members[0];
    const assess = amount => postLedger(db, {
      cycleId,cycleMonthId:nextMonth,cycleMemberId,transactionType:"PENALTY_ASSESSMENT",amount,postedBy:user.id,
      entries:[{accountType:"PENALTY",debit:amount},{accountType:"ADJUSTMENT",credit:amount}],
    });
    await assess(200);
    expect(await previewNext()).toMatchObject({penaltiesAssessed:200,pendingPenalty:50,penaltyAmount:250});
    await assess(50);
    await db.query(`INSERT INTO penalties(cycle_id,cycle_month_id,cycle_member_id,penalty_type_id,amount_assessed)
      VALUES ($1,$2,$3,$4,50)`,[cycleId,nextMonth,cycleMemberId,type]);
    expect(await previewNext()).toMatchObject({penaltiesAssessed:250,pendingPenalty:0,penaltyAmount:250});
    const nextClose = await db.transaction(client => executeClosing(client,{user,body:{...body,cycleMonthId:nextMonth}}));
    expect(Number(nextClose.snapshots[0].penalties_assessed)).toBe(250);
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
    // A paid amount, waiver and conversion are distinct uses of assessments.
    await db.exec("BEGIN");
    const penaltyType = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'CHECK','Check',100)",[cycleId]);
    for (const [index,status] of ["PARTIALLY_PAID","WAIVED","CONVERTED_TO_LOAN"].entries()) {
      await db.query(`INSERT INTO penalties(cycle_id,cycle_month_id,cycle_member_id,penalty_type_id,amount_assessed,amount_paid,status)
        VALUES ($1,$2,$3,$4,100,25,$5)`,[cycleId,cycleMonthId,ids[index],penaltyType,status]);
      await entry(ids[index],"PENALTY_ASSESSMENT",100);
      await entry(ids[index],"PENALTY_PAYMENT",25);
    }
    await entry(ids[2],"CONVERTED_PENALTY_LOAN",75);
    await entry(ids[1],"ADMIN_ADJUSTMENT",500);
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount,source_table)
      VALUES ($1,$2,$3,'ADMIN_ADJUSTMENT',75,'penalties')`,[cycleId,cycleMonthId,ids[1]]);
    const schedule = async () => (await inject({url:"/api/shareout/surplus?cycleId="+cycleId})).body.data;
    const reversedId = await id(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,$3,'PENALTY_ASSESSMENT',300)`,[cycleId,cycleMonthId,ids[0]]);
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount,is_reversal,reversed_transaction_id)
      VALUES ($1,$2,$3,'REVERSAL',300,true,$4)`,[cycleId,cycleMonthId,ids[0],reversedId]);
    await db.query(`INSERT INTO penalties(cycle_id,cycle_month_id,cycle_member_id,penalty_type_id,amount_assessed,status)
      VALUES ($1,$2,$3,$4,300,'REVERSED')`,[cycleId,cycleMonthId,ids[0],penaltyType]);
    const reconciled = await schedule();
    expect(reconciled.totals.penaltyReview).toEqual({assessed:"300",paid:"75",due:"75",converted:"75",waived:"75",mismatches:0});
    expect(reconciled.rows[0].penaltyReview).toEqual(reconciled.totals.penaltyReview);
    await db.exec("SAVEPOINT unassigned_penalty");
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,'PENALTY_PAYMENT',50)`,[cycleId,ids[0]]);
    expect((await schedule()).totals.penaltyReview).toMatchObject({paid:"75",mismatches:1});
    await db.exec("ROLLBACK TO unassigned_penalty");
    expect(reconciled.totals).toMatchObject({penaltyBasis:225,closingBalance:259.90});
    const netPreview = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(netPreview.totals).toMatchObject({totalGroupSurplus:259.90,totalSurplusAllocated:259.90,totalUnpaidPenalties:75});
    expect(netPreview.members.map(row=>row.groupSurplusShare)).toEqual([86.63,86.63,86.64]);
    await db.exec("SAVEPOINT reconciled_post");
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE cycle_id=$1",[cycleId]);
    await buildShareoutPreview(db,{cycleId,persist:true,generatedBy:user.id});
    const settled = await postShareout(db,{cycleId,postedBy:user.id});
    expect(settled.totals).toMatchObject({totalGroupSurplus:259.90,totalNetShareout:384.90});
    expect((await schedule()).totals.penaltyBasis).toBe(225);
    await db.exec("ROLLBACK TO reconciled_post");
    await db.query("UPDATE ledger_transactions SET cycle_member_id=$1 WHERE transaction_type='PENALTY_PAYMENT' AND cycle_member_id=$2",[ids[0],ids[1]]);
    expect((await schedule()).totals.penaltyReview).toMatchObject({paid:"75",mismatches:2});
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE cycle_id=$1",[cycleId]);
    const penaltyFlagged = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(penaltyFlagged.readiness.warnings.join(" ")).toMatch(/penalty register/);
    expect(penaltyFlagged.totals.totalSurplusAllocated).toBe(259.90);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toThrow(/penalty register/);
    await db.exec("ROLLBACK");
    // Login suspension preserves entitlement. Inactive group membership excludes the enrolment.
    await db.exec("BEGIN");
    await db.query("UPDATE users SET is_active=false WHERE id=$1",[signedIn]);
    expect((await inject({url})).body.data.readiness.entitlement.eligible).toBe(3);
    await buildShareoutPreview(db,{cycleId,persist:true,generatedBy:user.id});
    await db.query("UPDATE members SET is_active=false WHERE id=$1",[memberId]);
    const suspended = (await inject({url})).body.data.readiness.entitlement;
    expect(suspended).toMatchObject({eligible:2,inactiveMemberships:1,excluded:1,unresolved:1});
    expect(suspended.rows[0]).toMatchObject({decision:"REVIEW",cycle_member_status:"ACTIVE",membership_active:false});
    expect((await getShareout(db,{cycleId})).members).toHaveLength(0);
    const revised = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(revised.members.map(m=>m.cycle_member_id)).toEqual(ids.slice(1));
    expect(revised.totals.totalSurplusAllocated).toBe(revised.totals.totalGroupSurplus);
    expect(revised.members.map(m=>m.groupSurplusShare)).toEqual([0.57,0.58]);
    await db.exec("SAVEPOINT inactive_group");
    await entry(ids[0],"COMMON_INTEREST_ASSESSMENT",9);
    const ledger = (await inject({url})).body.data.ledger;
    expect([Number(ledger.active_due),Number(ledger.inactive_due)]).toEqual([0,9]);
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE cycle_id=$1",[cycleId]);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toThrow(/excluded participant/);
    await db.exec("ROLLBACK TO inactive_group");
    await db.query("UPDATE members SET is_active=true WHERE id=$1",[memberId]);
    await db.query("UPDATE cycle_members SET status='REMOVED' WHERE id=$1",[ids[0]]);
    const excluded = (await inject({url})).body.data.readiness.entitlement;
    expect(excluded).toMatchObject({eligible:2,excluded:1,unresolved:1});
    expect(excluded.rows[0]).toMatchObject({decision:"REVIEW",balances:{savings:"100",social:"1"}});
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE cycle_id=$1",[cycleId]);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toThrow(/excluded participant/);
    await db.exec("ROLLBACK");
    await db.exec("BEGIN");
    await db.query("UPDATE cycle_members SET status='INACTIVE' WHERE cycle_id=$1",[cycleId]);
    const empty = await buildShareoutPreview(db,{cycleId,persist:false});
    expect(empty.members).toHaveLength(0);
    expect(empty.readiness.warnings.join(" ")).toMatch(/No active cycle participants/);
    await db.exec("ROLLBACK");
    await db.exec("BEGIN");
    await buildShareoutPreview(db,{cycleId,persist:true,generatedBy:user.id});
    const newcomer = await id("INSERT INTO members(first_name,last_name) VALUES ('Late','Test')");
    await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)",[cycleId,newcomer]);
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE cycle_id=$1",[cycleId]);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toThrow(/participants or amounts changed/);
    await db.exec("ROLLBACK");
    // A zero ledger net must not hide debts or move a credit to another account.
    await db.exec("BEGIN");
    await entry(ids[0],"COMMON_INTEREST_ASSESSMENT",10);
    await entry(ids[0],"COMMON_INTEREST_PAYMENT",2);
    await entry(ids[1],"COMMON_INTEREST_PAYMENT",15);
    await entry(ids[2],"COMMON_INTEREST_ASSESSMENT",7);
    await db.query("UPDATE cycle_members SET status='INACTIVE' WHERE id=$1",[ids[2]]);
    const checks = (await inject({url})).body.data;
    expect(checks.ledger).toMatchObject({active_due:"8.00",inactive_due:"7.00",still_due:"15.00",
      excess_paid:"15.00",net_interest:"0.00",excess_members:1});
    expect(checks.ledger.exceptions).toMatchObject([
      {cycle_member_id:ids[1],credit:"15.00",status:"ACTIVE"},
      {cycle_member_id:ids[2],due:"7.00",status:"INACTIVE"},
    ]);
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[cycleMonthId]);
    const flagged = await buildShareoutPreview(db,{cycleId,persist:true,generatedBy:user.id});
    expect(flagged.members).toHaveLength(2);
    expect(flagged.totals.totalUnpaidCommonInterest).toBe(8);
    expect(flagged.readiness.warnings.join(" ")).toMatch(/inactive.*overpayments/);
    await expect(postShareout(db,{cycleId,postedBy:user.id})).rejects.toMatchObject({status:409});
    expect((await db.query("SELECT status FROM cycle_shareouts")).rows).toEqual([{status:"DRAFT"}]);
    await db.exec("ROLLBACK");
    await db.exec("BEGIN");
    await entry(ids[2],"COMMON_INTEREST_ASSESSMENT",5);
    await db.query("UPDATE cycle_members SET status='REMOVED' WHERE id=$1",[ids[2]]);
    expect((await inject({url})).body.data.ledger.inactive_due).toBe("5.00");
    await entry(ids[2],"COMMON_INTEREST_PAYMENT",5);
    expect((await inject({url})).body.data.ledger.exceptions).toEqual([]);
    await db.exec("ROLLBACK");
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
    expect(result.reconciliation).toMatchObject({positive:3, negative:0, net:"276.15",
      lowestShare:"0.38", highestShare:"0.39", inconsistent:0, differences:[]});
    expect((await getShareout(db,{cycleId})).reconciliation).toEqual(result.reconciliation);
    // A later group deactivation must never rewrite a posted entitlement.
    await db.query("UPDATE members SET is_active=false WHERE id=$1",[memberId]);
    for (const [i,member] of ids.entries()) {
      const personal = await getShareout(db,{cycleId,cycleMemberId:member});
      expect(personal.reconciliation).toBeUndefined();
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
    await db.exec(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      SELECT id,1,current_date,current_date,current_date,current_date,current_date,current_date FROM cycles`);
    const notice = (await db.query(`INSERT INTO notifications(type,title,message,cycle_member_id,cycle_id,cycle_month_id)
      SELECT 'LOAN_DISBURSED','Loan','Own',$1,cycle_id,id FROM cycle_months RETURNING id`,[cm.id])).rows[0];
    await db.exec(`INSERT INTO notifications(type,title,message,cycle_id,cycle_month_id)
      SELECT 'PENALTY_ASSESSED','Penalty','Peer',cycle_id,id FROM cycle_months CROSS JOIN generate_series(1,10000);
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
    await db.query("UPDATE members SET user_id=$1 WHERE id=(SELECT member_id FROM cycle_members WHERE id=$2)",[actor,a]);
    const position = async monthId => {
      const params = "?cycleMonthId=" + monthId;
      const admin = await inject({url:"/api/reports/dashboard"+params});
      const member = await inject({url:"/api/reports/member-statement/"+a+params,headers:{"x-test-role":"MEMBER"}});
      expect(admin.status).toBe(200);
      expect(member.status).toBe(200);
      expect(member.body.data.financialPosition).toEqual(admin.body.data.financialPosition);
      const value = admin.body.data.financialPosition;
      const live = await preview(monthId);
      expect(value.cycle_month_id).toBe(monthId);
      expect(value.source).toBe("LIVE");
      expect(Number(value.pool_contributions)).toBe(live.totalPoolContributions);
      expect(Number(value.loans_issued)).toBe(live.totalLoansIssued);
      expect(Number(value.unborrowed_money)).toBe(live.unborrowedMoney);
      expect(Number(value.common_interest_pool)).toBe(live.commonInterestPool);
      return value;
    };
    // The same fixture is observed before approval, after posting and after reversal.
    // Independent expectations catch a shared deduction error across all readers.
    const { buildShareoutPreview } = await import("../src/services/shareoutService.js");
    const reconcileJuly = async ({ expenseAmount, pending, net, available, unborrowed, interest, surplus }) => {
      const get = async url => {
        const result = await inject({url:"/api/"+url});
        expect(result.status, url).toBe(200);
        return result.body;
      };
      const amounts = {totalPoolContributions:551920, netPostedExpenses:expenseAmount,
        netPoolFunds:net, availableBeforeFloor:available, unborrowedMoney:unborrowed};
      expect(await get("expenses/summary?cycleMonthId="+july)).toMatchObject(amounts);
      expect(await preview(july)).toMatchObject({...amounts,commonInterestPool:interest});
      const checks = (await get("monthly-closing/preview?"+new URLSearchParams(options(july)))).data.checks;
      expect(checks).toMatchObject({...amounts,pool:interest});
      expect(Number(checks.pending)).toBe(pending);
      expect(Number(checks.posted)).toBe(expenseAmount);
      const expected = {net_pool_funds:net,net_posted_expenses:expenseAmount.toFixed(2),
        unborrowed_money:unborrowed.toFixed(2),common_interest_pool:interest.toFixed(2)};
      expect(await position(july)).toMatchObject(expected);
      const report = (await get("reports/center?report=monthly-pool&cycleId="+cycleId)).data.rows;
      expect(report[0]).toMatchObject(expected);
      const payout = await buildShareoutPreview(db,{cycleId,persist:false});
      expect(payout.surplusRows[0].closingBalance).toBe(surplus);
      expect(payout.surplusRows[1].netPostedExpenses).toBe(0);
      expect(payout.totals.totalSurplusAllocated).toBe(payout.totals.totalGroupSurplus);
      const shares = payout.members.map(m => m.groupSurplusShare);
      expect(shares).toHaveLength(2);
      expect(Math.round(100*(Math.max(...shares)-Math.min(...shares)))).toBeLessThanOrEqual(1);
    };
    const noFee = {expenseAmount:0,pending:0,net:"551920.00",available:"300.00",
      unborrowed:300,interest:45,surplus:11408};
    await reconcileJuly({...noFee,pending:300});
    expect((await position(july))).toMatchObject({pool_contributions:"551920.00",loans_issued:"551620.00",
      common_interest_pool:"45.00",unborrowed_money:"300.00"});
    await db.exec("BEGIN");
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,$3,'SAVINGS_DEPOSIT',500),($1,$2,$3,'LOAN_TOP_UP',100),
      ($1,$2,$3,'CONVERTED_PENALTY_LOAN',200)`,[cycleId,august,a]);
    expect((await position(august)).unborrowed_money).toBe("700.00");
    expect((await position(july)).total_accumulated_savings).toBe("542000.00");
    await db.exec("ROLLBACK");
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
    const notice = await id(`INSERT INTO notifications(type,title,message,cycle_id,cycle_month_id,source_table,source_id)
      VALUES ('EXPENSE_POSTED','Expense','Fee',$1,$2,'expenses',$3)`,[cycleId,july,expense.body.data.id]);
    const detail = () => inject({url:"/api/notifications/"+notice+"/detail",headers:{"x-test-role":"MEMBER"}});
    const actual = await detail();
    expect(actual.status).toBe(200);
    expect(actual.body.data).toMatchObject({id:expense.body.data.id,status:"POSTED",month_number:1});
    expect(actual.body.data).not.toHaveProperty("reference");
    expect(actual.body.data).not.toHaveProperty("notes");
    for (const change of ["audience='ADMIN'", "archived_at=now()", "recipient_mode='USERS'",
        "source_table='users'", "source_id=gen_random_uuid()", "cycle_month_id='"+august+"'"]) {
      await db.exec("BEGIN");
      await db.query("UPDATE notifications SET "+change+" WHERE id=$1",[notice]);
      expect((await detail()).status,change).toBe(404);
      await db.exec("ROLLBACK");
    }
    expect((await approve()).status).toBe(409);
    expect(await position(august)).toMatchObject({common_interest_pool:"0.00",net_pool_funds:"551620.00",
      net_posted_expenses:"300.00",pool_contributions:"551920.00"});
    // Exercise every projection on the real migrated schema, without adding to the fixture balances.
    await db.exec("BEGIN");
    for (const table of ["declarations","loan_requests","loan_disbursements","loan_repayments",
      "contribution_payments","penalties","ledger_transactions","common_interest_runs","monthly_closing_runs","cycle_shareouts"]) {
      await db.query("UPDATE notifications SET source_table=$2,source_id=gen_random_uuid() WHERE id=$1",[notice,table]);
      expect((await detail()).status,table).toBe(404);
    }
    const principal = await entry("PRINCIPAL_REPAYMENT",100);
    const interest = await entry("LOAN_INTEREST_REPAYMENT",10);
    const paymentId = await id(`INSERT INTO loan_repayments(cycle_id,cycle_month_id,cycle_member_id,principal_amount,
      interest_amount,principal_ledger_transaction_id,interest_ledger_transaction_id) VALUES ($1,$2,$3,100,10,$4,$5)`,
      [cycleId,july,a,principal,interest]);
    await db.query(`UPDATE notifications SET type='LOAN_REPAYMENT_POSTED',source_table='loan_repayments',
      source_id=$2,cycle_member_id=$3 WHERE id=$1`,[notice,paymentId,a]);
    expect((await detail()).body.data.status).toBe("POSTED");
    const undo = (tx,amount) => id(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,
      transaction_type,amount,reversed_transaction_id,is_reversal) VALUES ($1,$2,$3,'REVERSAL',$4,$5,TRUE)`,
      [cycleId,july,a,amount,tx]);
    const undoPrincipal = await undo(principal,100);
    expect((await detail()).body.data).toMatchObject({status:"PARTIALLY_REVERSED",principal_reversal_id:undoPrincipal});
    const undoInterest = await undo(interest,10);
    expect((await detail()).body.data).toMatchObject({status:"REVERSED",interest_reversal_id:undoInterest});
    await db.query("UPDATE notifications SET cycle_member_id=$2 WHERE id=$1",[notice,b]);
    expect((await detail()).status).toBe(404);
    await db.exec("ROLLBACK");
    const paidFee = {expenseAmount:300,pending:0,net:"551620.00",available:"0.00",
      unborrowed:0,interest:0,surplus:11063};
    await reconcileJuly(paidFee);
    await db.exec("BEGIN");
    await entry("LOAN_TOP_UP",0.01);
    await reconcileJuly({...paidFee,available:"-0.01"});
    await db.exec("ROLLBACK");
    const closingChecks = (await inject({url:"/api/monthly-closing/preview?"+new URLSearchParams(options(july))})).body.data.checks;
    expect(closingChecks).toMatchObject({netPoolFunds:"551620.00",netPostedExpenses:300,totalPoolContributions:551920});
    const poolReport = async () => (await inject({url:"/api/reports/center?report=monthly-pool&cycleId="+cycleId})).body.data.rows;
    const reportRows = await poolReport();
    expect(reportRows[0]).toMatchObject({source:"LIVE",total_pool_contributions:"551920.00",
      net_pool_funds:"551620.00",net_posted_expenses:"300.00",cumulative_loans_issued:"551620.00",
      unborrowed_money:"0.00",common_interest_pool:"0.00"});
    const poolSummary = (await inject({url:"/api/reports/pool-summary?cycleId="+cycleId})).body.data;
    expect(poolSummary.rows).toEqual(reportRows);
    expect(poolSummary.totals.netPoolFunds).toBe("551620.00");
    const surplus = async () => (await inject({url:"/api/shareout/surplus?cycleId="+cycleId})).body.data;
    expect((await surplus()).rows).toMatchObject([
      {netPostedExpenses:300,interestEarned:1443,closingBalance:11063},
      {netPostedExpenses:0,openingBalance:11063,closingBalance:12722.45},
    ]);
    expect(await preview(july)).toMatchObject({monthPostedExpenses:300,reversedExpensesThroughMonth:0});
    expect(await preview(august)).toMatchObject({monthPostedExpenses:0,netPostedExpenses:300,netPoolFunds:"551620.00",
      reversedExpensesThroughMonth:0,availableBeforeFloor:"0.00",commonInterestPool:0});
    expect((await calculate(august)).status).toBe(201);
    const savedPool = async () => (await inject({url:"/api/common-interest/runs/"+august})).body.data;
    expect(await savedPool()).toMatchObject({total_pool_contributions:"551920.00",net_pool_funds:"551620.00"});
    expect((await reverse(posted.body.data.ledger_transaction_id)).status).toBe(201);
    expect((await detail()).body.data).toMatchObject({status:"REVERSED",reversal_id:expect.any(String)});
    await reconcileJuly(noFee);
    expect((await poolReport())[0]).toMatchObject({net_pool_funds:"551920.00",common_interest_pool:"45.00"});
    expect(await savedPool()).toMatchObject({net_pool_funds:null,net_posted_expenses:null});
    expect((await surplus()).rows[0]).toMatchObject({netPostedExpenses:0,closingBalance:11408});
    for (const month of [july,august]) {
      expect(await preview(month)).toMatchObject({monthPostedExpenses:0,netPostedExpenses:0,
        reversedExpensesThroughMonth:300,netPoolFunds:"551920.00",availableBeforeFloor:"300.00",commonInterestPool:45});
    }
    expect((await calculate(august)).status).toBe(201);
    expect((await position(august)).common_interest_pool).toBe("45.00");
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
    expect(valid.commonInterest.poolBreakdown.netPoolFunds).toBe("41000.00");
    expect(valid.summary.total_common_interest_charged).toBe("150.00");
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,$3,'LOAN_DISBURSEMENT',1000)`,[cycleId,august,a]);
    const zero = await close({...options,cycleMonthId:august});
    expect(zero.summary.common_interest_pool).toBe("0.00");
    expect(zero.commonInterest.poolBreakdown.netPoolFunds).toBe("41000.00");
    const locked = (await inject({url:"/api/reports/pool-summary?cycleId="+cycleId})).body.data;
    expect(locked.rows.map(row => row.source)).toEqual(["LOCKED","LOCKED"]);
    expect(locked.totals.totalPoolContributions).toBe(41000);
    expect(locked.totals.netPoolFunds).toBe("41000.00");
    expect(zero.commonInterest.allocations).toHaveLength(0);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("reviews login, membership and cycle exit separately without changing the ledger", async () => {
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
    const memberId = async cm => (await db.query("SELECT member_id FROM cycle_members WHERE id=$1",[cm])).rows[0].member_id;
    const first = await memberId(a), second = await memberId(b);
    const login = await id("INSERT INTO users(email,password_hash,role,is_active) VALUES ('login@example.invalid','x','MEMBER',true)");
    await db.query("UPDATE members SET user_id=$1 WHERE id=$2",[login,first]);
    const path = m => "/api/members/"+m;
    const preview = async m => (await inject({url:path(m)+"/impact"})).body.data;
    const act = (action,revision,acknowledgeParticipation=false) => inject({method:"POST",url:path(first)+"/"+action,
      body:{revision,acknowledgeParticipation,reason:"Test review"}});
    const exit = (cm,revision) => inject({method:"PATCH",url:"/api/cycles/"+cycleId+"/members/"+cm,
      body:{revision,reason:"Leave cycle",status:"INACTIVE"}});
    expect((await inject({url:path(first)+"/impact",headers:{"x-test-role":"MEMBER"}})).status).toBe(403);
    const initial = await preview(first);
    expect(initial.cycles[0].can_exit).toBe(true);
    await entry("SAVINGS_DEPOSIT",100);
    await entry("LOAN_DISBURSEMENT",50);
    await entry("COMMON_INTEREST_PAYMENT",7);
    expect((await exit(a,initial.revision)).status).toBe(409);
    const current = await preview(first);
    expect(current.cycles[0]).toMatchObject({can_exit:false,savings:"100.00",loan:"50.00",common_interest:"-7.00"});
    expect((await exit(a,current.revision)).status).toBe(409);
    expect((await act("suspend-login",current.revision)).status).toBe(200);
    const suspended = await preview(first);
    expect(suspended.member).toMatchObject({login_active:false,is_active:true});
    expect((await act("deactivate",suspended.revision)).status).toBe(409);
    expect((await act("deactivate",suspended.revision,true)).status).toBe(200);
    const off = await preview(first);
    expect(off.cycles[0].status).toBe("ACTIVE");
    expect(off.member.is_active).toBe(false);
    expect((await act("activate",off.revision)).status).toBe(409);
    expect((await act("activate",off.revision,true)).status).toBe(200);
    expect((await act("activate",off.revision,true)).status).toBe(409);
    expect((await preview(first)).member.login_active).toBe(false);
    await db.query("UPDATE users SET is_active=true, membership_state='APPROVED' WHERE id=$1",[login]);
    const enabled = await preview(first);
    expect((await act("deactivate",enabled.revision,true)).status).toBe(200);
    const disabled = await preview(first);
    expect(disabled.member.suspended_by_membership).toBe(true);
    expect((await act("activate",disabled.revision,true)).status).toBe(200);
    expect((await preview(first)).member.login_active).toBe(true);
    expect((await act("deactivate",enabled.revision,true)).status).toBe(409);
    expect((await exit(b,(await preview(second)).revision)).status).toBe(200);
    expect((await preview(second)).member.is_active).toBe(true);
    expect((await preview(second)).cycles[0].status).toBe("INACTIVE");
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(3);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("protects exited participants from new commitments while allowing repayments", async () => {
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
    const ref = {cycleId,cycleMonthId:july,cycleMemberId:a};
    let key = 0;
    const submit = (path,fields) => inject({method:"POST",url:"/api/"+path,
      headers:{"idempotency-key":"participation-"+(++key)},body:{...ref,...fields}});
    await entry("LOAN_DISBURSEMENT",100);
    for (const status of ["INACTIVE","REMOVED"]) {
      await db.query("UPDATE cycle_members SET status=$1 WHERE id=$2",[status,a]);
      for (const [path,fields] of [
        ["loans/requests",{requestedAmount:20}],
        ["loans/requests",{requestedAmount:20,originType:"TOP_UP"}],
        ["declarations",{savingsAmount:10,saveAsDraft:true}],
        ["declarations",{savingsAmount:10,principalRepaymentAmount:5}],
        ["declarations",{loanRequestAmount:10}],
        ["savings/deposits",{amount:1}],
        ["savings/contributions",{amount:240,contributionType:"SOCIAL_FUND"}],
        ["contributions",{amount:80,contributionType:"MEMBERSHIP_FEE"}],
      ]) {
        const result = await submit(path,fields);
        expect(result.status,path+JSON.stringify(result.body)).toBe(409);
        expect(result.body.error).toMatch(/active cycle participation/);
      }
      for (const type of ["LOAN_TOP_UP","LOAN_DISBURSEMENT","SAVINGS_DEPOSIT","PENALTY_ASSESSMENT","COMMON_INTEREST_ASSESSMENT","CONVERTED_PENALTY_LOAN"]) {
        await expect(entry(type,10)).rejects.toMatchObject({code:"VB003"});
      }
    }
    for (const table of ["loan_requests","declarations"]) {
      expect((await db.query("SELECT id FROM "+table)).rows).toHaveLength(0);
    }
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(1);
    const rejected = await submit("loans/repayments",{principalAmount:90,interestAmount:10.30});
    expect(rejected.status).toBe(409);
    expect(rejected.body.details).toEqual({code:"REPAYMENT_EXCESS",requested:"100.30",balance:"100.00",excess:"0.30"});
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(1);
    expect((await db.query("SELECT id FROM loan_repayments")).rows).toHaveLength(0);
    expect((await submit("loans/repayments",{principalAmount:10})).status).toBe(201);
    expect((await submit("declarations",{principalRepaymentAmount:5,saveAsDraft:true})).status).toBe(201);
    await db.query("UPDATE cycle_members SET status='ACTIVE' WHERE id=$1",[a]);
    const declaration = await id(`INSERT INTO declarations(cycle_id,cycle_month_id,cycle_member_id,
      savings_amount,principal_repayment_amount,loan_interest_repayment_amount)
      VALUES ($1,$2,$3,25,80,10.01)`, [cycleId,august,a]);
    const approval = await submit("declarations/"+declaration+"/approve-inputs",{reason:"Review repayment"});
    expect(approval.status).toBe(409);
    expect(approval.body.details).toEqual({code:"REPAYMENT_EXCESS",requested:"90.01",balance:"90.00",excess:"0.01"});
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(2);
    expect((await db.query("SELECT status FROM declarations WHERE id=$1",[declaration])).rows[0].status).toBe("SUBMITTED");
    expect((await submit("loans/repayments",{principalAmount:80,interestAmount:10})).status).toBe(201);
    expect((await submit("loans/requests",{requestedAmount:20})).status).toBe(201);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("keeps historical eligibility through a dated exit, rejoin and late enrolment", async () => {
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
    const september = await month(3);
    const memberId = (await db.query("SELECT member_id FROM cycle_members WHERE id=$1",[a])).rows[0].member_id;
    const review = async () => (await inject({url:`/api/members/${memberId}/impact`})).body.data;
    const change = (revision,status,effectiveMonthId) => inject({method:"PATCH",
      url:`/api/cycles/${cycleId}/members/${a}`,body:{revision,status,effectiveMonthId,reason:"Committee review"}});
    const enrolled = (memberId,effectiveMonthId) => inject({method:"POST",url:"/api/members/enroll",
      body:{cycleId,memberId,effectiveMonthId}});
    await db.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[july]);
    const before = await review();
    expect((await change(before.revision,"INACTIVE",july)).status).toBe(409);
    expect((await change(before.revision,"INACTIVE",august)).status).toBe(200);
    expect((await enrolled(memberId,september)).status).toBe(409);
    expect((await change(before.revision,"ACTIVE",september)).status).toBe(409);
    const exited = await review();
    expect(exited.cycles[0].periods.map(p => p.participating)).toEqual([true,false,false]);
    expect(exited.cycles[0].rejoin_months).toEqual([september]);
    expect((await change(exited.revision,"ACTIVE",september)).status).toBe(409);
    const rejoin = (revision,effectiveMonthId,role="ADMIN") => inject({method:"PATCH",
      headers:{"x-test-role":role},url:`/api/cycles/${cycleId}/members/${a}`,
      body:{revision,status:"ACTIVE",effectiveMonthId,acknowledgeParticipation:true,reason:"Return approved"}});
    expect((await rejoin(exited.revision,september,"MEMBER")).status).toBe(403);
    for (const period of [undefined,july,august]) expect((await rejoin(exited.revision,period)).status).toBe(409);
    expect((await inject({method:"POST",url:"/api/cycles/"+cycleId+"/members",body:{memberId}})).status).toBe(409);
    await db.query("UPDATE members SET is_active=false WHERE id=$1",[memberId]);
    const off = await review();
    expect(off.cycles[0].rejoin_months).toEqual([]);
    expect((await rejoin(off.revision,september)).status).toBe(409);
    expect((await inject({method:"POST",url:`/api/members/${memberId}/activate`,
      body:{revision:off.revision,acknowledgeParticipation:true,reason:"Restore group only"}})).status).toBe(200);
    const restored = await review();
    expect(restored.cycles[0].status).toBe("INACTIVE");
    await db.exec("BEGIN");
    await db.query("UPDATE cycle_members SET status='REMOVED' WHERE id=$1",[a]);
    const removed = await review();
    expect(removed.cycles[0].rejoin_months).toEqual([]);
    expect((await rejoin(removed.revision,september)).status).toBe(400);
    await db.exec("ROLLBACK");
    expect((await rejoin(exited.revision,september)).status).toBe(409);
    expect((await rejoin(restored.revision,september)).status).toBe(200);
    expect((await rejoin(restored.revision,september)).status).toBe(409);
    expect((await db.query("SELECT id FROM cycle_members WHERE member_id=$1",[memberId])).rows).toEqual([{id:a}]);
    expect((await db.query("SELECT from_month,status FROM cycle_participation_events WHERE cycle_member_id=$1 ORDER BY id",[a])).rows)
      .toEqual([{from_month:2,status:"INACTIVE"},{from_month:3,status:"ACTIVE"}]);
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(0);
    expect((await review()).cycles[0].periods.map(p => p.participating)).toEqual([true,false,true]);
    await expect(db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,$3,'SAVINGS_DEPOSIT',1)`,[cycleId,august,a])).rejects.toMatchObject({code:"VB003"});
    const context = (await inject({url:"/api/savings/posting-context"})).body.data;
    expect(context.members.map(m => m.cycle_member_id)).toEqual([b]);
    expect(context.settlementMembers.map(m => m.cycle_member_id)).toEqual([a]);
    await expect(db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_member_id,transaction_type,amount)
      VALUES ($1,$2,'SOCIAL_FUND_PAYMENT',240)`,[cycleId,a])).rejects.toMatchObject({code:"VB004"});
    const late = await id("INSERT INTO members(first_name,last_name) VALUES ('Late','Member')");
    expect((await enrolled(late,july)).status).toBe(409);
    expect((await enrolled(late,september)).status).toBe(201);
    const roster = await db.query(`SELECT mo.month_number,count(*)::int AS total FROM cycle_members cm
      JOIN cycle_months mo ON mo.cycle_id=cm.cycle_id WHERE participates_in_month(cm.id,cm.status,mo.id)
      GROUP BY mo.month_number ORDER BY mo.month_number`);
    expect(roster.rows.map(r => r.total)).toEqual([2,1,3]);
    const dashboard = await inject({url:"/api/reports/dashboard"});
    expect(dashboard.body.data.activeMembers).toBe(1);
    for (const [period,expected] of [[july,2],[august,1],[september,3]]) {
      const params = new URLSearchParams({cycleId,cycleMonthId:period});
      const interest = await inject({url:"/api/common-interest/preview?"+params});
      expect(interest.body.data.members).toHaveLength(expected);
      const queue = await inject({url:"/api/declarations/queue?"+params});
      expect(queue.body.data.missed).toHaveLength(expected);
    }
  } finally { await db.close(); }
},30000);

it("holds new commitments during an exit review while preserving settlement and accruals", async () => {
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
    const september = await month(3);
    const memberId = (await db.query("SELECT member_id FROM cycle_members WHERE id=$1",[a])).rows[0].member_id;
    const review = async () => (await inject({url:`/api/members/${memberId}/impact`})).body.data;
    const change = (revision,status,effectiveMonthId) => inject({method:"PATCH",
      url:`/api/cycles/${cycleId}/members/${a}`,body:{revision,status,effectiveMonthId,reason:"Committee review"}});
    const enrolled = (memberId,effectiveMonthId) => inject({method:"POST",url:"/api/members/enroll",
      body:{cycleId,memberId,effectiveMonthId}});
    await entry("LOAN_DISBURSEMENT",100);
    const before = await review();
    expect(before.cycles[0].can_request_exit).toBe(true);
    expect((await change(before.revision,"REQUEST_EXIT")).status).toBe(409);
    expect((await change(before.revision,"REQUEST_EXIT",august)).status).toBe(200);
    const pending = await review();
    expect(pending.cycles[0]).toMatchObject({status:"ACTIVE",exit_pending_from:2,can_exit:false,rejoin_months:[]});
    expect((await enrolled(memberId)).status).toBe(409);
    expect((await change(pending.revision,"ACTIVE",august)).status).toBe(409);
    expect((await change(before.revision,"WITHDRAW_EXIT")).status).toBe(409);
    expect((await change(pending.revision,"INACTIVE",august)).status).toBe(409);
    await entry("SAVINGS_DEPOSIT",10);
    const write = (type,amount=1) => id(`INSERT INTO ledger_transactions
      (cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,$4,$5)`,
      [cycleId,august,a,type,amount]);
    for (const type of ["SAVINGS_DEPOSIT","LOAN_TOP_UP","LOAN_DISBURSEMENT","CONVERTED_PENALTY_LOAN","SOCIAL_FUND_PAYMENT","MEMBERSHIP_FEE_PAYMENT"])
      await expect(write(type)).rejects.toMatchObject({code:"VB005"});
    for (const type of ["LOAN_INTEREST_ASSESSMENT","SAVINGS_INTEREST","COMMON_INTEREST_ASSESSMENT","PENALTY_ASSESSMENT","PRINCIPAL_REPAYMENT"])
      await write(type);
    let key=0;
    const submit = (path,body) => inject({method:"POST",url:"/api/"+path,
      headers:{"idempotency-key":"exit-review-"+(++key)},body:{cycleId,cycleMonthId:august,cycleMemberId:a,...body}});
    for (const [path,body] of [["loans/requests",{requestedAmount:50}],["declarations",{savingsAmount:10,principalRepaymentAmount:1,saveAsDraft:true}]]) {
      const response = await submit(path,body);
      expect(response.status).toBe(409);
      expect(response.body.error).toMatch(/pending settlement/);
    }
    expect((await submit("declarations",{principalRepaymentAmount:1,saveAsDraft:true})).status).toBe(201);
    const readiness = async () => (await inject({url:"/api/shareout/review?cycleId="+cycleId})).body.data.readiness;
    expect((await readiness()).pendingExits).toBe(1);
    await db.query("UPDATE declarations SET status='CANCELLED'");
    await db.query("UPDATE cycle_months SET status='LOCKED'");
    const posted = await submit("shareout/post",{});
    expect(posted.status).toBe(409);
    expect(posted.body.error).toMatch(/pending settlement/);
    expect((await db.query("SELECT id FROM cycle_shareouts")).rows).toHaveLength(0);
    const close = await inject({method:"PATCH",url:"/api/cycles/"+cycleId+"/status",body:{status:"CLOSED",reason:"Test"}});
    expect(close.status).toBe(409);
    const current = await review();
    expect((await change(current.revision,"WITHDRAW_EXIT")).status).toBe(200);
    expect((await readiness()).pendingExits).toBe(0);
    expect((await review()).cycles[0].loan).toEqual(current.cycles[0].loan);
    expect((await db.query("SELECT id FROM cycle_participation_events")).rows).toHaveLength(0);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("reconciles membership conflicts without writing or confusing a separate login suspension with an exit", async () => {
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
    const memberId = async cm => (await db.query("SELECT member_id FROM cycle_members WHERE id=$1",[cm])).rows[0].member_id;
    const first = await memberId(a), second = await memberId(b);
    const login = await id("INSERT INTO users(email,password_hash,role,is_active) VALUES ('login@example.invalid','x','MEMBER',true)");
    await db.query("UPDATE members SET user_id=$1 WHERE id=$2",[login,first]);
    const url = "/api/members/reconciliation";
    const read = async (suffix="") => (await inject({url:url+suffix})).body;
    for (const role of ["AUDITOR","MEMBER"]) {
      expect((await inject({url,headers:{"x-test-role":role}})).status).toBe(403);
    }
    expect((await inject({url:url+"?after=bad"})).status).toBe(400);
    await db.query("UPDATE users SET is_active=false WHERE id=$1",[login]);
    expect((await read()).data).toEqual([]);
    await db.query("UPDATE members SET first_name='B tEst  ' WHERE id=$1",[second]);
    expect((await read()).data).toMatchObject([{id:second,cycles:[{repeated_surname:true,recorded:false}]}]);
    await db.query("UPDATE cycle_members SET status='INACTIVE' WHERE id=$1",[b]);
    expect((await read()).data).toEqual([]);
    await db.query("UPDATE members SET first_name='Contest' WHERE id=$1",[second]);
    await db.query("UPDATE cycle_members SET status='ACTIVE' WHERE id=$1",[b]);
    expect((await read()).data).toEqual([]);
    await entry("LOAN_DISBURSEMENT",100);
    await db.query("UPDATE users SET is_active=true WHERE id=$1",[login]);
    await db.query("UPDATE members SET is_active=false WHERE id=$1",[first]);
    const flagged = await inject({url});
    expect(flagged.headers["cache-control"]).toBe("no-store");
    expect(flagged.body.data).toMatchObject([{id:first,login_conflict:true,cycles:[{inactive_group:true,recorded:true}]}]);
    await db.query("UPDATE cycle_members SET status='INACTIVE' WHERE id=$1",[a]);
    expect((await read()).data[0].cycles[0].excluded_activity).toBe(true);
    await db.query("UPDATE members SET is_active=false WHERE id=$1",[second]);
    for (let i=0;i<25;i++) await member("Extra"+i);
    await db.query("UPDATE members SET is_active=false");
    const page = await read();
    expect(page.data).toHaveLength(25);
    const tail = await read("?after="+page.next);
    expect(tail.data).toHaveLength(2);
    expect(tail.next).toBeNull();
    const all = [...page.data,...tail.data];
    expect(new Set(all.map(r=>r.id)).size).toBe(27);
    expect(all.find(r=>r.id===second).cycles[0].recorded).toBe(false);
    expect((await db.query("SELECT amount FROM ledger_transactions")).rows).toEqual([{amount:"100.00"}]);
    expect((await db.query("SELECT id FROM cycle_participation_events")).rows).toHaveLength(0);
    expect(mocks.query.mock.calls.every(([sql])=>/^\s*SELECT/i.test(sql))).toBe(true);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("settles the final ngwee exactly and only once across payment retries", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const cycleMonthId = await month(1);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const penaltyTypeId = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'TEST','Test',50)", [cycleId]);
    const post = (path, body, key) => inject({
      method:"POST", url:"/api/penalties"+path, body, headers:{"idempotency-key":key},
    });
    const ref = {cycleId,cycleMonthId,cycleMemberId,penaltyTypeId};
    expect((await post("", {...ref, amount:50.001}, "invalid-assessment")).status).toBe(400);
    const created = await post("", ref, "assessment");
    expect(created.status).toBe(201);
    const pay = (amount,key) => post("/"+created.body.data.id+"/pay", {amount}, key);
    expect((await pay(49.99,"first")).body.data.status).toBe("PARTIALLY_PAID");
    expect((await pay(0.001,"too-small")).status).toBe(400);
    expect((await pay(0.02,"too-much")).status).toBe(400);
    const last = await pay(0.01,"final");
    expect(last.body.data).toMatchObject({status:"PAID",amount_paid:"50.00"});
    expect((await pay(0.01,"final")).body).toEqual(last.body);
    expect((await pay(0.01,"extra")).status).toBe(409);
    expect((await db.query(`SELECT count(*)::int AS payments,sum(amount) AS total
      FROM ledger_transactions WHERE transaction_type='PENALTY_PAYMENT'`)).rows)
      .toEqual([{payments:2,total:"50.00"}]);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
}, 30000);

it("keeps missed charges consistent across the queue, preview, replacement and closing", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const cycleMonthId = await month(1);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const penaltyTypeId = await id(`INSERT INTO penalty_types(cycle_id,code,name,amount,is_active)
      VALUES ($1,'FAILURE_TO_DECLARE','Missed',50,false)`,[cycleId]);
    const ref = {cycleId,cycleMonthId,cycleMemberId,penaltyTypeId,amount:50};
    const params = new URLSearchParams({cycleId,cycleMonthId});
    const preview = async () => (await inject({url:"/api/monthly-closing/preview?"+params})).body.data.members[0].pendingPenalty;
    const queue = async () => (await inject({url:"/api/declarations/queue?"+params})).body.data.missed[0];
    let key = 0;
    const post = (path,body=ref) => inject({method:"POST",url:"/api/"+path,body,headers:{"idempotency-key":"p2-"+(++key)}});
    const missed = "declarations/missed";
    const { executeClosing } = await import("../src/services/executeClosing.js");
    const close = () => executeClosing(db,{
      user:{id:"00000000-0000-0000-0000-000000000001"},
      body:{cycleId,cycleMonthId,lock:true,allocationMethod:"ALL_MEMBERS_EQUAL"},
    });
    const chargeCount = async () => (await db.query("SELECT count(*)::int AS n FROM penalties")).rows[0].n;
    expect(await preview()).toBe(0);
    expect((await queue()).failure_penalty_type_id).toBeNull();
    expect((await post(missed)).status).toBe(409);
    await db.exec("BEGIN");
    await close();
    expect(await chargeCount()).toBe(0);
    await db.exec("ROLLBACK");
    await db.exec("UPDATE penalty_types SET is_active=true");
    expect(await preview()).toBe(50);
    // Exercise a second month without carrying any of these test postings into the queue scenario.
    await db.exec("BEGIN");
    const august = await month(2);
    await db.query("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'AUTO_MISSED_REPAYMENT','Repayment',200)",[cycleId]);
    await db.query("INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,'LOAN_DISBURSEMENT',1000)",[cycleId,cycleMonthId,cycleMemberId]);
    expect(await preview()).toBe(50);
    await close();
    const augustPreview = async () => (await inject({url:"/api/monthly-closing/preview?"+new URLSearchParams({cycleId,cycleMonthId:august})})).body.data.members[0];
    expect(await augustPreview()).toMatchObject({pendingPenalty:250,loanBroughtForward:1150});
    const receipt = await id("INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) VALUES ($1,$2,$3,'LOAN_INTEREST_REPAYMENT',1)",[cycleId,august,cycleMemberId]);
    expect((await augustPreview()).pendingPenalty).toBe(50);
    await db.query(`INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount,is_reversal,reversed_transaction_id)
      VALUES ($1,$2,$3,'LOAN_INTEREST_REPAYMENT',1,true,$4)`,[cycleId,august,cycleMemberId,receipt]);
    expect((await augustPreview()).pendingPenalty).toBe(250);
    await executeClosing(db,{user:{id:"00000000-0000-0000-0000-000000000001"},
      body:{cycleId,cycleMonthId:august,lock:true,allocationMethod:"ALL_MEMBERS_EQUAL"}});
    expect(await chargeCount()).toBe(3);
    const closingNotices = await db.query(`SELECT payload FROM notification_outbox WHERE payload->>'type'='MONTHLY_CLOSING_COMPLETED'
      AND payload->>'cycleMonthId'=$1`,[august]);
    expect(closingNotices.rows).toHaveLength(1);
    expect(closingNotices.rows[0].payload.metadata).toMatchObject({automaticPenalties:2,automaticPenaltyAmount:"250.00"});
    expect(await augustPreview()).toMatchObject({pendingPenalty:0,penaltiesAssessed:250});
    expect((await db.query("SELECT penalties_assessed,loan_carried_forward FROM member_monthly_snapshots WHERE cycle_month_id=$1",[august])).rows[0])
      .toMatchObject({penalties_assessed:"250.00",loan_carried_forward:"1322.50"});
    await db.exec("ROLLBACK");
    expect((await post(missed,{...ref,amount:40})).status).toBe(409);
    const second = await id("INSERT INTO members(first_name,last_name) VALUES ('Second','Member')");
    const other = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)",[cycleId,second]);
    const queueRef = {...ref,cycleMemberId:other};
    expect((await post(missed,queueRef)).status).toBe(201);
    expect((await post(missed,queueRef)).status).toBe(409);
    const created = await post("penalties");
    expect(created.status).toBe(201);
    const original = created.body.data.id;
    for (const status of ["WAIVED","REVERSED"]) {
      await db.query("UPDATE penalties SET status=$1 WHERE id=$2",[status,original]);
      expect((await queue()).failure_penalty_status).toBe(status);
      expect((await post(missed)).status).toBe(409);
      expect(await preview()).toBe(0);
      await db.exec("BEGIN");
      await close();
      expect(await chargeCount()).toBe(2);
      await db.exec("ROLLBACK");
      if (status==="WAIVED") expect((await post("penalties")).status).toBe(409);
    }
    expect((await post("penalties")).status).toBe(201);
    expect((await post("penalties")).status).toBe(409);
    expect(await chargeCount()).toBe(3);
    await expect(db.query(`INSERT INTO penalties(cycle_id,cycle_month_id,cycle_member_id,penalty_type_id,amount_assessed)
      VALUES ($1,$2,$3,$4,50)`,[cycleId,cycleMonthId,cycleMemberId,penaltyTypeId]))
      .rejects.toMatchObject({code:"23505",constraint:"one_current_penalty_assessment"});
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("reconciles penalty instalments, retries, protected periods and audit history atomically", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const cycleMonthId = await month(1);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const penaltyTypeId = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'TEST','Test',50)", [cycleId]);
    let seq = 0;
    const post = (path,body,key="p3-"+(++seq)) => inject({
      method:"POST",url:"/api/"+path,body,headers:{"idempotency-key":key},
    });
    const created = await post("penalties",{cycleId,cycleMonthId,cycleMemberId,penaltyTypeId,amount:200});
    const penalty = created.body.data;
    const pay = async amount => (await post("penalties/"+penalty.id+"/pay",{amount})).body.data.payment_ledger_transaction_id;
    const undo = (tx,key) => post("ledger/"+tx+"/reverse",{reason:"Receipt correction"},key);
    const register = async () => (await db.query("SELECT * FROM penalties WHERE id=$1",[penalty.id])).rows[0];
    const {getCycleFinancialPosition} = await import("../src/services/commonInterestService.js");
    const position = () => getCycleFinancialPosition(db.query.bind(db),cycleId,cycleMonthId);
    expect((await undo(penalty.assessment_ledger_transaction_id)).status).toBe(409);
    const first = await pay(49.99);
    const middle = await pay(0.01);
    const last = await pay(150);
    expect((await position()).pool_contributions).toBe("200.00");
    const result = await undo(middle,"receipt-1");
    expect(result.status).toBe(201);
    expect((await undo(middle,"receipt-1")).body).toEqual(result.body);
    expect((await undo(middle)).status).toBe(409);
    expect(await register()).toMatchObject({amount_paid:"199.99",status:"PARTIALLY_PAID",payment_ledger_transaction_id:last});
    expect((await undo(last)).status).toBe(201);
    expect(await register()).toMatchObject({amount_paid:"49.99",payment_ledger_transaction_id:first});
    expect((await undo(first)).status).toBe(201);
    expect(await register()).toMatchObject({amount_paid:"0.00",status:"ASSESSED",payment_ledger_transaction_id:null});
    expect(Number((await position()).pool_contributions)).toBe(0);
    const full = await pay(200);
    await db.exec("UPDATE cycle_months SET status='LOCKED'");
    expect((await undo(full)).status).toBe(409);
    await db.exec("UPDATE cycle_months SET status='OPEN'; UPDATE penalties SET amount_paid=199,status='PARTIALLY_PAID'");
    expect((await undo(full)).status).toBe(409);
    await db.exec("UPDATE penalties SET amount_paid=200,status='PAID'");
    expect((await undo(full)).status).toBe(201);
    expect(await register()).toMatchObject({amount_paid:"0.00",status:"ASSESSED"});
    const audits = await db.query("SELECT after_data FROM audit_logs WHERE entity_table='penalties' AND action='REVERSE'");
    expect(audits.rows).toHaveLength(4);
    expect(audits.rows.map(r=>r.after_data.reversed_payment_id)).toContain(full);
    const final = await pay(20);
    expect((await post("penalties/"+penalty.id+"/waive",{reason:"Approved waiver"})).status).toBe(200);
    expect((await undo(final)).status).toBe(409);
    expect((await register()).status).toBe("WAIVED");
    expect((await position()).pool_contributions).toBe("20.00");
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

it("preserves locked assessments and reports instalments in the receipt month", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    mocks.query.mockReset().mockImplementation((sql,params) => db.query(sql,params));
    mocks.withTransaction.mockReset().mockImplementation(work => db.transaction(work));
    const id = async (sql,params=[]) => (await db.query(sql+" RETURNING id",params)).rows[0].id;
    await id(`INSERT INTO users(id,email,password_hash,role,email_verified_at)
      VALUES ('00000000-0000-0000-0000-000000000001','test@example.invalid','unused','ADMIN',now())`);
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
    const month = number => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,$2,'2026-07-01','2026-07-31',current_date,current_date,current_date,current_date)`,[cycleId,number]);
    const cycleMonthId = await month(1);
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ('Test','Member')");
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,memberId]);
    const penaltyTypeId = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,'TEST','Test',50)", [cycleId]);
    let seq = 0;
    const post = (path,body,key="p3-"+(++seq)) => inject({
      method:"POST",url:"/api/"+path,body,headers:{"idempotency-key":key},
    });
    const created = await post("penalties",{cycleId,cycleMonthId,cycleMemberId,penaltyTypeId,amount:200});
    const penalty = created.body.data;
    const second = await month(2), third = await month(3);
    const { executeClosing } = await import("../src/services/executeClosing.js");
    const { calculateGroupSurplusSchedule } = await import("../src/services/shareoutService.js");
    const close = cycleMonthId => db.transaction(tx=>executeClosing(tx,{
      user:{id:"00000000-0000-0000-0000-000000000001"},
      body:{cycleId,cycleMonthId,allocationMethod:"ALL_MEMBERS_EQUAL",lock:true},
    }));
    const history = "/api/penalties/"+penalty.id+"/history";
    const pay = (paymentMonthId,amount,key) => post("penalties/"+penalty.id+"/pay",{paymentMonthId,amount},key);
    const undo = tx => post("ledger/"+tx+"/reverse",{reason:"Correct receipt"});
    const snapshot = async () => (await db.query("SELECT * FROM member_monthly_snapshots WHERE cycle_month_id=$1",[cycleMonthId])).rows[0];
    await close(cycleMonthId);
    const original = await snapshot();
    expect(original.penalties_paid).toBe("0.00");
    await expect(db.query("UPDATE penalties SET amount_assessed=300")).rejects.toMatchObject({code:"VB001"});
    await expect(db.query("UPDATE penalties SET amount_paid=20,status='PARTIALLY_PAID'")).rejects.toMatchObject({code:"VB001"});
    expect((await pay(cycleMonthId,50)).status).toBe(409);
    expect((await pay(third,50)).status).toBe(409);
    expect((await pay(undefined,50)).status).toBe(409);
    const register = await inject({url:"/api/penalties?cycleId="+cycleId});
    expect(register.body.data[0].payment_month).toEqual({id:second,number:2});
    const receipt = await pay(second,50);
    expect(receipt.status).toBe(200);
    expect((await undo(receipt.body.data.payment_ledger_transaction_id)).status).toBe(201);
    const {storeActivities} = await import("../src/services/notificationService.js");
    const {notificationDetail} = await import("../src/services/notificationDetail.js");
    const read = db.query.bind(db);
    const events = await storeActivities(read,(await read("SELECT id,payload FROM notification_outbox")).rows);
    const paymentEvent = events.find(e => e.type==="PENALTY_PAYMENT_POSTED");
    expect(paymentEvent.metadata).toMatchObject({assessmentMonth:1,outstanding:"150.00",amount:50});
    expect(paymentEvent.message).toContain("Assessed in Month 1");
    const viewer = {id:"00000000-0000-0000-0000-000000000001", role:"ADMIN"};
    const paymentDetail = await notificationDetail(read, viewer, paymentEvent.id);
    expect(paymentDetail).toMatchObject({month_number:2,assessment_month:1,status:"REVERSED",penalty_type:"Test"});
    expect(+paymentDetail.outstanding_amount).toBe(200);
    expect(paymentDetail).not.toHaveProperty("notes");
    expect(await notificationDetail(read,{...viewer,role:"MEMBER"},paymentEvent.id)).toBeNull();
    const assessmentEvent = events.find(e => e.type==="PENALTY_ASSESSED");
    expect(+(await notificationDetail(read,viewer,assessmentEvent.id)).outstanding_amount).toBe(200);

    const corrected = await pay(second,50,"corrected");
    expect(corrected.body.data.status).toBe("PARTIALLY_PAID");
    await close(second);
    expect((await pay(second,50,"corrected")).body).toEqual(corrected.body);
    expect((await undo(corrected.body.data.payment_ledger_transaction_id)).status).toBe(409);
    expect((await pay(second,1)).status).toBe(409);
    expect((await pay(third,150.01)).status).toBe(400);
    const last = await pay(third,150);
    expect(last.body.data).toMatchObject({cycle_month_id:cycleMonthId,amount_paid:"200.00",status:"PAID"});
    await close(third);
    expect(await snapshot()).toEqual(original);
    const summary = await calculateGroupSurplusSchedule(db,{cycleId});
    expect(summary.totals.penaltyReview.mismatches).toBe(0);
    expect(summary.rows.map(r=>Number(r.penaltyReview.paid))).toEqual([0,50,150]);
    expect(summary.rows.map(r=>r.penaltyBasis)).toEqual([200,0,0]);
    expect(summary.totals.exactClosing).toBe("304.175");
    expect((await inject({url:history})).body.data).toHaveLength(4);
    expect((await inject({url:history+"?limit=2"})).body.hasMore).toBe(true);
    expect((await inject({url:history,headers:{"x-test-role":"MEMBER"}})).body.data).toEqual([]);
    await db.query("UPDATE members SET user_id=$1 WHERE id=$2",["00000000-0000-0000-0000-000000000001",memberId]);
    expect((await inject({url:history,headers:{"x-test-role":"MEMBER"}})).body.data).toHaveLength(4);
    const visibleReceipt = await notificationDetail(read,{...viewer,role:"MEMBER"},paymentEvent.id);
    expect(visibleReceipt).toMatchObject({penalty_status:"PAID",status:"REVERSED",assessment_month:1,month_number:2});
    expect(+visibleReceipt.outstanding_amount).toBe(0);
    for (const [period,opening,paid,due] of [[cycleMonthId,0,0,200],[second,200,50,150],[third,150,150,0]]) {
      const params = new URLSearchParams({cycleId,cycleMonthId:period});
      const statement = await inject({url:"/api/reports/member-statement/"+cycleMemberId+"?"+params});
      expect(statement.status).toBe(200);
      expect(+statement.body.data.totals.penalties_outstanding).toBe(due);
      for (const prefix of ["penalties?","center?report=penalties&"]) {
        const report = await inject({url:"/api/reports/"+prefix+params});
        expect(report.status).toBe(200);
        const row = report.body.data.rows[0];
        expect([+row.opening_due,+row.amount_paid,+row.outstanding_amount]).toEqual([opening,paid,due]);
      }
    }
    const exportResult = await inject({url:"/api/reports/group-surplus?format=csv&cycleId="+cycleId});
    expect(exportResult.status).toBe(200);
    expect(exportResult.body).toContain("penalties_assessed,penalties_paid");
    expect(exportResult.body).not.toContain("penalties_collected");
    // A partial payment is collected once. Only the unpaid remainder is resolved.
    const fourth = await month(4);
    for (const [status,amount,paid] of [["WAIVED",50,10],["CONVERTED_TO_LOAN",200,60],["REVERSED",50,0],["PARTIALLY_PAID",100,30]]) {
      const type = await id("INSERT INTO penalty_types(cycle_id,code,name,amount) VALUES ($1,$2,'Fixture',50)",[cycleId,status]);
      await db.query(`INSERT INTO penalties(cycle_id,cycle_month_id,cycle_member_id,penalty_type_id,status,amount_assessed,amount_paid)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,[cycleId,fourth,cycleMemberId,type,status,amount,paid]);
    }
    for (const path of ["penalties?cycleId="+cycleId+"&","penalties/member/"+cycleMemberId+"?"]) {
      const result = await inject({url:"/api/"+path+"limit=1"});
      expect(result.body.data).toHaveLength(1);
      const summary = result.body.summary;
      expect([summary.total,+summary.assessed,+summary.paid,+summary.waived,+summary.converted,+summary.outstanding])
        .toEqual([5,550,300,40,140,70]);
    }
    const dashboard = await inject({url:"/api/reports/dashboard?cycleId="+cycleId});
    expect(+dashboard.body.data.totals.penalties).toBe(70);
    const report = await inject({url:"/api/reports/center?report=penalties&cycleId="+cycleId+"&cycleMonthId="+fourth});
    expect(report.body.data.totals).toMatchObject({assessed:350,paid:100,waived:40,converted:140,outstanding:70});
    const statements = await inject({url:"/api/reports/center?report=member-statements&cycleId="+cycleId});
    expect(+statements.body.data.rows[0].penalties_outstanding).toBe(70);
  } finally {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    await db.close();
  }
},30000);

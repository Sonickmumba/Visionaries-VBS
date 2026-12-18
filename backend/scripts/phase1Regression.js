// Run only against a local PostgreSQL server with permission to create a temporary database.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import request from "supertest";
import { fileURLToPath } from "node:url";

const server = new URL(process.env.TEST_DATABASE_URL);
const host = server.searchParams.get("host") || server.hostname;
assert(host.startsWith("/") || ["127.0.0.1", "localhost"].includes(host));
const admin = new pg.Client({ connectionString: server.href });
await admin.connect();
const db = "vision_test_" + randomUUID().replaceAll("-", "");
await admin.query("CREATE DATABASE " + db);
let pool;
try {
  server.pathname = "/" + db;
  Object.assign(process.env, {
    DUAL_APPROVAL: "false", DATABASE_URL: server.href, NODE_ENV: "test", ADMIN_MFA_REQUIRED: "false",
    REDIS_URL: "", RESEND_API_KEY: "", RESEND_ENABLE_TEST_DELIVERY: "false",
  });
  for (const file of ["migrate", "seed"]) {
    execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/" + file + ".js", import.meta.url))],
      { stdio: "inherit" });
  }
  const { env } = await import("../src/config/env.js");
  execFileSync(process.execPath, [fileURLToPath(new URL("../src/db/migrate.js", import.meta.url))]);
  const { app } = await import("../src/app.js");
  const database = await import("../src/db/pool.js");
  pool = database.pool;
  const { query, withTransaction } = database;
  const { createAuthEmailToken } = await import("../src/services/emailVerificationService.js");
  await request(app).get("/ready").expect(200);
  const agent = request.agent(app);
  const login = await agent.post("/api/auth/login").send({ email: "admin@example.com", password: "password123" }).expect(200);
  const userId = login.body.user.id;
  const { rows: [ids] } = await query(`SELECT m.cycle_id AS "cycleId", m.id AS "cycleMonthId",
    c.id AS "cycleMemberId" FROM cycle_months m JOIN cycle_members c ON c.cycle_id=m.cycle_id
    WHERE m.month_number=1 LIMIT 1`);
  const params = Object.values(ids);
  const post = (path, data, key = randomUUID()) => agent.post("/api/" + path)
    .set("Idempotency-Key", key).send({ ...ids, ...data });
  await query(`UPDATE cycle_months SET declaration_window_start=(now() AT TIME ZONE 'Africa/Lusaka')::date,
    declaration_window_end=(now() AT TIME ZONE 'Africa/Lusaka')::date WHERE id=$1`, [ids.cycleMonthId]);
  // Fail the notification insert inside a synthetic write. Neither row may commit.
  await query("ALTER TABLE notification_outbox ADD CONSTRAINT simulate_failure CHECK(false)");
  const failed = await post("declarations", { savingsAmount: 10 });
  assert(failed.status >= 400);
  assert.equal((await query("SELECT id FROM declarations")).rowCount,0);
  await query("ALTER TABLE notification_outbox DROP CONSTRAINT simulate_failure");
  const declaration = await post("declarations", { savingsAmount: 10 }).expect(201);
  assert.equal(declaration.body.data.status, "SUBMITTED");
  await agent.post("/api/loans/repayments").send({ ...ids, principalAmount: 1 }).expect(400);
  const edited = await agent.patch("/api/declarations/" + declaration.body.data.id)
    .set("Idempotency-Key", randomUUID()).send({ notes: "Only editing notes" }).expect(200);
  assert.equal(Number(edited.body.data.savings_amount), 10);
  const loan = await post("loans/requests", { requestedAmount: 100 }).expect(201);
  const loanRequestId = loan.body.data.id;
  await post("loans/requests/" + loanRequestId + "/approve", { approvedAmount: 100 }).expect(200);
  const payOut = () => post("loans/disbursements", { loanRequestId, amount: 100, originType: "ORIGINAL_LOAN" });
  const race = async (a, b) => (await Promise.all([a,b])).map(r => r.status).sort();
  assert.deepEqual(await race(payOut(), payOut()), [201,409]);
  const repay = (principalAmount, key) => post("loans/repayments", { principalAmount }, key);
  const same = await Promise.all([repay(10,"same"),repay(10,"same")]);
  assert(same.every(r => r.status === 201));
  assert.equal(same[0].body.data.id, same[1].body.data.id);
  await repay(12,"same").expect(409);
  assert.deepEqual(await race(repay(60),repay(60)), [201,409]);
  await post("loans/repayments", { principalAmount: 29, interestAmount: 2 }).expect(409);
  await repay(30).expect(201);
  assert.equal((await query("SELECT sum(principal_amount) AS n FROM loan_repayments")).rows[0].n, "100.00");
  const { rows: [cycle] } = await query("SELECT savings_cap FROM cycles WHERE id=$1", [ids.cycleId]);
  const deposit = () => post("savings/deposits", { amount: Number(cycle.savings_cap) });
  assert.deepEqual(await race(deposit(), deposit()), [201,400]);
  const target = Number(process.env.TEST_GROUP_SIZE || 500);
  assert(Number.isInteger(target) && target >= 10 && target <= 10000);
  await query(`WITH extra AS (
    INSERT INTO members(first_name, last_name)
    SELECT 'Test', n::text FROM generate_series(1, $2::int -
      (SELECT count(*)::int FROM cycle_members WHERE cycle_id=$1)) n RETURNING id
  ) INSERT INTO cycle_members(cycle_id,member_id) SELECT $1,id FROM extra`, [ids.cycleId, target]);
  env.dualApproval = true;
  await query(`INSERT INTO users(email,password_hash,role,email_verified_at)
    SELECT 'checker@example.com',password_hash,'ADMIN',now() FROM users WHERE id=$1`, [userId]);
  const checker = request.agent(app);
  await checker.post("/api/auth/login").send({ email: "checker@example.com", password: "password123" }).expect(200);
  const ledgerId = (await query("SELECT id FROM ledger_transactions WHERE transaction_type='SAVINGS_DEPOSIT' LIMIT 1")).rows[0].id;
  const path = "ledger/" + ledgerId + "/reverse";
  const reason = "Database test reversal";
  const proposed = await post(path, { reason }).expect(202);
  const list = await checker.get("/api/reviews").expect(200);
  const item = list.body.data[0];
  assert.equal(item.id, proposed.body.reviewId);
  assert.equal(item.can_review, true);
  const decide = (actor, body) => actor.post("/api" + item.path).set("X-Review-Id", item.id)
    .set("Idempotency-Key",randomUUID()).send(body);
  await decide(agent, item.payload).expect(409);
  await decide(checker, { reason: "Modified" }).expect(409);
  assert.deepEqual(await race(decide(checker,item.payload),decide(checker,item.payload)), [201,409]);
  const pending = await payOut().expect(202);
  const changed = (await checker.get("/api/reviews")).body.data[0];
  await checker.post("/api/loans/disbursements").set("X-Review-Id",pending.body.reviewId)
    .set("Idempotency-Key",randomUUID()).send({ ...changed.payload, amount:101 }).expect(409);
  await checker.post("/api/reviews/" + changed.id + "/reject").send({}).expect(200);
  await query("INSERT INTO audit_logs(action,entity_table) VALUES ('SECURITY_CSRF_REJECTED','security_events'), ('SECURITY_RATE_LIMITED','security_events')");
  await assert.rejects(query("DELETE FROM audit_logs WHERE false"), { code: "42501" });
  await assert.rejects(query("TRUNCATE audit_logs"), { code: "42501" });
  assert.equal((await query("SELECT * FROM ledger_discrepancies")).rowCount, 0);
  const page = await agent.get("/api/loans/requests?page=1&limit=1").expect(200);
  assert.equal(page.body.pagination.total, 1);
  assert.equal(Number(page.body.totals.requested), 100);
  assert.equal(Number(page.body.data[0].cumulative_borrowed), 100);
  assert.equal((await agent.get("/api/loans/requests?page=2&limit=1")).body.data.length,0);
  const declarations = await agent.get("/api/declarations?page=1&limit=1").expect(200);
  assert.equal(declarations.body.pagination.total, 1);
  const close = key => post("monthly-closing/run", { lock: true }, key);
  const start = performance.now();
  const closes = await Promise.all([close("first"),close("second")]);
  assert.deepEqual(closes.map(r => r.status).sort(), [201,409]);
  const winner = closes.find(r => r.status === 201);
  assert.equal(winner.body.data.snapshots.length, target);
  console.log("Concurrent closing of", target, "members took", Math.round(performance.now() - start), "ms");
  const replay = await close(closes[0].status === 201 ? "first" : "second").expect(201);
  assert.equal(replay.headers["idempotency-replayed"], "true");
  assert.equal((await query("SELECT * FROM ledger_discrepancies")).rowCount, 0);
  if (host.startsWith("/") && process.env.TEST_RESTORE === "true") {
    const dir = mkdtempSync(join(tmpdir(), "vb-drill-"));
    const file = join(dir, "test.enc");
    const recovery = fileURLToPath(new URL("./recovery.js", import.meta.url));
    const options = { env: { ...process.env, PGHOST: host, PGDATABASE: db,
      BACKUP_KEY_HEX: randomBytes(32).toString("hex") }, stdio: "inherit" };
    try {
      execFileSync(process.execPath, [recovery, "backup", file], options);
      execFileSync(process.execPath, [recovery, "drill", file], options);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const { processClosingJob } = await import("../src/services/closingJobs.js");
  const third = (await query("SELECT id FROM cycle_months WHERE cycle_id=$1 AND month_number=3", [ids.cycleId])).rows[0];
  const { closingBalances, getClosingLedgerSums } = await import("../src/services/monthlyClosingService.js");
  for (const cycleMonthId of [ids.cycleMonthId, third.id]) {
    const scopeIds = { ...ids, cycleMonthId };
    const grouped = (await closingBalances(query,scopeIds))(ids.cycleMemberId);
    for (const scope of ["current","previous"]) {
      assert.deepEqual(grouped[scope], await getClosingLedgerSums(query,{...scopeIds,scope}));
    }
  }
  const submit = (month, key) => post("monthly-closing/run", { cycleMonthId: month, lock:true }, key)
    .set("Prefer","respond-async");
  const accepted = await submit(third.id,"async-test").expect(202);
  const statusPath = "/api/monthly-closing/jobs/" + accepted.body.jobId;
  await checker.get(statusPath).expect(404);
  assert.equal((await agent.get(statusPath)).body.status,"QUEUED");
  await submit(third.id,"competing").expect(409);
  assert.deepEqual((await Promise.all([processClosingJob(),processClosingJob()])).sort(),[false,true]);
  const receipt = (await agent.get(statusPath).expect(200)).body;
  assert.equal(receipt.status,"COMPLETED");
  assert.equal(receipt.result.snapshotCount,target);
  assert.equal((await submit(third.id,"async-test")).body.jobId,accepted.body.jobId);
  const invalid = await submit(third.id,"locked-job").expect(202);
  await processClosingJob();
  assert.equal((await agent.get("/api/monthly-closing/jobs/" + invalid.body.jobId)).body.status,"FAILED");
  const { processOutboxBatch } = await import("../src/services/notificationOutbox.js");
  const before = (await query("SELECT id, payload FROM notification_outbox")).rows;
  for (const type of ["SAVINGS_POSTED","LEDGER_REVERSED","DECLARATION_UPDATED"]) {
    assert.equal(before.filter(row => row.payload.type === type).length,1);
  }
  assert.equal(before.filter(row => row.payload.type === "MONTHLY_CLOSING_COMPLETED").length,2);
  assert.equal(before.filter(row => row.payload.type === "LOAN_REPAYMENT_POSTED").length,3);
  assert.equal(before.filter(row => row.payload.type === "LOAN_DISBURSED").length,1);
  assert.equal(before.filter(row => row.payload.type === "DECLARATION_SUBMITTED").length,1);
  await assert.rejects(withTransaction(async client => {
    await processOutboxBatch(client);
    throw new Error("worker interrupted");
  }), /worker interrupted/);
  assert.equal((await query("SELECT id FROM notifications")).rowCount,0);
  const batches = await Promise.all([withTransaction(processOutboxBatch), withTransaction(processOutboxBatch)]);
  assert.equal(batches.flatMap(batch => batch.events).length,before.length);
  const inbox = await agent.get("/api/notifications").expect(200);
  assert.equal(inbox.body.data.length,before.length);
  assert(inbox.body.data.every(event => event.audience === "ALL"));
  assert.equal((await query("SELECT id FROM notification_outbox")).rowCount,0);
  // Simulate replay after commit, an invalid recipient and a valid direct message together.
  const direct = randomUUID();
  const broken = randomUUID();
  const privateNotice = id => ({ type: "TEST_PRIVATE", recipientUserIds: [id] });
  await query(`INSERT INTO notification_outbox(id,payload) VALUES ($1,$2),($3,$4),($5,$6)`,
    [before[0].id,before[0].payload,direct,privateNotice(userId),broken,privateNotice(randomUUID())]);
  const mixed = await withTransaction(processOutboxBatch);
  assert.deepEqual(mixed.events.map(event => event.id),[direct]);
  assert.deepEqual(mixed.events[0].recipientUserIds,[userId]);
  assert.equal((await query("SELECT id FROM notifications WHERE id=$1",[broken])).rowCount,0);
  const retry = await query("SELECT attempts,last_error,available_at>created_at AS delayed FROM notification_outbox");
  assert.deepEqual(retry.rows,[{ attempts:1,last_error:"23503",delayed:true }]);
  await query("UPDATE notification_outbox SET attempts=9,available_at=now() WHERE id=$1",[broken]);
  await withTransaction(processOutboxBatch);
  assert.equal((await query("SELECT id FROM notification_outbox WHERE failed_at IS NOT NULL")).rowCount,1);
  await query(`UPDATE notification_outbox SET attempts=0,failed_at=NULL,available_at=now(),payload=$2 WHERE id=$1`,
    [broken,privateNotice(userId)]);
  const recovered = await withTransaction(processOutboxBatch);
  assert.deepEqual(recovered.events.map(event => event.id),[broken]);
  assert.equal((await query("SELECT id FROM notifications")).rowCount,before.length+2);
  assert.equal((await query("SELECT id FROM notification_outbox")).rowCount,0);
  const peer = await checker.get("/api/notifications").expect(200);
  assert.equal(peer.body.data.length,before.length);
  console.log("Transactional notifications verified",before.length);
  assert.equal((await query("SELECT id FROM monthly_closing_runs WHERE cycle_month_id=$1",[third.id])).rowCount,1);
  assert.equal((await query("SELECT * FROM ledger_discrepancies")).rowCount,0);
  const other = await query("SELECT id FROM cycle_months WHERE cycle_id = $1 AND month_number=2", [ids.cycleId]);
  params[1] = other.rows[0].id;
  const insert = `INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
    VALUES ($1,$2,$3,'SAVINGS_DEPOSIT',10)`;
  const closer = await pool.connect();
  try {
    await closer.query("BEGIN");
    await closer.query("SELECT status FROM cycle_months WHERE id=$1 FOR UPDATE", [params[1]]);
    const writer = query(insert, params);
    await closer.query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1", [params[1]]);
    await closer.query("COMMIT");
    await assert.rejects(writer, { code: "VB001" });
  } finally {
    closer.release(true);
  }
  // Insert an unmatched header only in the disposable database, then roll it back.
  const probe = await pool.connect();
  try {
    await probe.query("BEGIN");
    await probe.query("INSERT INTO ledger_transactions(cycle_id, transaction_type, amount) VALUES ($1,'ADMIN_ADJUSTMENT',1)", [ids.cycleId]);
    assert.equal((await probe.query("SELECT * FROM ledger_discrepancies")).rowCount, 1);
  } finally { await probe.query("ROLLBACK"); probe.release(); }
  await query("UPDATE users SET role='AUDITOR' WHERE id=$1", [userId]);
  await post("declarations", { savingsAmount: 20 }).expect(403);
  await post("loans/requests", { requestedAmount: 10 }).expect(403);
  await agent.post("/api/auth/forgot-password").send({ email: "admin@example.com" }).expect(200);
  const resetTokens = await query("SELECT token_hash FROM auth_email_tokens WHERE token_type='PASSWORD_RESET'");
  assert.equal(resetTokens.rows.length, 1);
  assert.match(resetTokens.rows[0].token_hash, /^[a-f0-9]{64}$/);
  await query(`INSERT INTO user_sessions(sid, sess, expire)
    VALUES ('test', $1, now() + interval '1 hour')`, [JSON.stringify({ passport: { user: userId } })]);
  const token = await withTransaction(client => createAuthEmailToken(client, { userId, tokenType: "PASSWORD_RESET" }));
  const reset = () => agent.post("/api/auth/reset-password").send({ token, password: "Changed#12345" });
  await reset().expect(200);
  await reset().expect(409);
  assert.equal((await query("SELECT sid FROM user_sessions WHERE sid='test'")).rowCount, 0);
  assert.equal((await query("SELECT id FROM auth_email_tokens WHERE token_type='PASSWORD_RESET' AND used_at IS NULL")).rowCount, 0);
  await agent.post("/api/auth/login").send({ email: "admin@example.com", password: "Changed#12345" }).expect(200);
  console.log("Phase 1–3 PostgreSQL checks passed");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE " + db);
  await admin.end();
}

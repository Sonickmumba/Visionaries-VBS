// Run only against a local PostgreSQL server with permission to create a temporary database.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
  const { app } = await import("../src/app.js");
  const database = await import("../src/db/pool.js");
  pool = database.pool;
  const { query } = database;
  const size = Number(process.env.TEST_GROUP_SIZE || 500);
  assert(Number.isInteger(size) && size >= 20 && size <= 10000);
  const perMonth = Number(process.env.TEST_TRANSACTIONS_PER_MONTH || 5);
  assert(Number.isInteger(perMonth) && perMonth >= 5 && size * perMonth <= 100000);
  const { rows: [ids] } = await query(`SELECT cycle_id AS "cycleId", id AS "cycleMonthId"
    FROM cycle_months WHERE month_number=10 LIMIT 1`);
  await query(`WITH extra AS (
    INSERT INTO members(first_name,last_name)
    SELECT 'Fixture',n::text FROM generate_series(1,$2::int-(SELECT count(*)::int FROM cycle_members WHERE cycle_id=$1)) n
    RETURNING id)
    INSERT INTO cycle_members(cycle_id,member_id) SELECT $1,id FROM extra`, [ids.cycleId,size]);
  await query(`WITH tx AS (
    INSERT INTO ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount)
    SELECT cm.cycle_id,m.id,cm.id,CASE WHEN n=5 THEN 'LOAN_DISBURSEMENT' ELSE 'SAVINGS_DEPOSIT' END::ledger_transaction_type,
      CASE WHEN n=5 THEN 20 ELSE 50 END
    FROM cycle_members cm JOIN cycle_months m ON m.cycle_id=cm.cycle_id CROSS JOIN generate_series(1,$1::int) n
    WHERE m.month_number<=10 RETURNING *)
    INSERT INTO ledger_entries(ledger_transaction_id,cycle_id,cycle_member_id,account_type,debit,credit)
    SELECT id,cycle_id,cycle_member_id,
      CASE WHEN n=1 THEN 'CASH_POOL' WHEN transaction_type='SAVINGS_DEPOSIT' THEN 'SAVINGS_PRINCIPAL' ELSE 'LOAN_PRINCIPAL' END::ledger_account_type,
      CASE WHEN (n=1)=(transaction_type='SAVINGS_DEPOSIT') THEN amount ELSE 0 END,
      CASE WHEN (n=1)=(transaction_type='SAVINGS_DEPOSIT') THEN 0 ELSE amount END
    FROM tx CROSS JOIN generate_series(1,2) n`, [perMonth]);
  await query("ANALYZE");
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email: "admin@example.com", password: "password123" }).expect(200);
  let calls = 0;
  pool.on("connect", instrument);
  function instrument(client) {
    const original = client.query;
    client.query = function(...args) { calls++; return original.apply(this,args); };
  }
  const client = await pool.connect();
  instrument(client);
  client.release();
  const preview = () => agent.get("/api/monthly-closing/preview").query(ids).expect(200);
  const metrics = { members: size, ledgerRows: size*perMonth*10 };
  async function timed(name, work) {
    const before = calls;
    const start = performance.now();
    const result = await work();
    metrics[name] = { ms: Math.round(performance.now()-start), queries: calls-before };
    return result;
  }
  const data = (await timed("preview",preview)).body.data;
  assert.equal(data.members.length,size);
  const report = await timed("statements", () => agent.get("/api/reports/center")
    .query({ ...ids, report: "member-statements" }).expect(200));
  assert.equal(report.body.data.rows.length,size);
  for (const member of report.body.data.rows) {
    assert.equal(Number(member.savings_principal), (perMonth-1)*500);
    assert.equal(Number(member.borrowed),200);
  }
  const filtered = await agent.get("/api/reports/center").query({
    ...ids,report:"member-statements",cycleMemberId:report.body.data.rows[0].cycle_member_id,
  }).expect(200);
  assert.deepEqual(filtered.body.data.rows,[report.body.data.rows[0]]);
  const result = (await timed("close", () => agent.post("/api/monthly-closing/run")
    .set("Idempotency-Key",randomUUID()).send({...ids,lock:true}).expect(201))).body.data;
  assert.equal(result.snapshots.length,size);
  assert.equal((await query("SELECT * FROM ledger_discrepancies")).rowCount,0);
  const clean = row => Object.fromEntries(Object.entries(row).filter(([k]) =>
    !/^(id|.*_id|.*_at|created_by|approved_by|generated_by)$/.test(k)));
  const hash = createHash("sha256").update(JSON.stringify([data.totals,clean(result.summary),
    result.snapshots.map(row => JSON.stringify(clean(row))).sort()])).digest("hex");
  if (process.env.EXPECTED_HASH) assert.equal(hash,process.env.EXPECTED_HASH);
  if (process.env.TEST_CONCURRENCY) {
    const n = Number(process.env.TEST_CONCURRENCY);
    assert(Number.isInteger(n) && n>0 && n<=100);
    const times = await timed("concurrentPreviews", () => Promise.all(Array.from({length:n},async () => {
      const start = performance.now();
      const response = await preview();
      assert.equal(response.body.data.members.length,size);
      return performance.now()-start;
    })));
    times.sort((a,b) => a-b);
    metrics.concurrentPreviews.p95 = Math.round(times[Math.ceil(n*0.95)-1]);
    metrics.concurrentPreviews.clients = n;
  }
  console.log("BENCHMARK", JSON.stringify({ ...metrics, hash }));
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE " + db);
  await admin.end();
}

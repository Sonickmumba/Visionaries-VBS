// Run only against a local PostgreSQL server with permission to create a temporary database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import request from "supertest";
import { fileURLToPath } from "node:url";

const server = new URL(process.env.TEST_DATABASE_URL);
const host = server.searchParams.get("host") || server.hostname;
assert(host.startsWith("/") || ["127.0.0.1", "localhost"].includes(host));
const admin = new pg.Client({ connectionString: server.href });
await admin.connect();
const db = "expense_test_" + randomUUID().replaceAll("-", "");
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
  const { query } = database;
  await query(`INSERT INTO users(email,password_hash,role,email_verified_at)
    SELECT 'checker@example.com',password_hash,'ADMIN',now() FROM users WHERE role='ADMIN' LIMIT 1`);
  await query(`INSERT INTO users(email,password_hash,role,email_verified_at)
    SELECT 'audit@example.com',password_hash,'AUDITOR',now() FROM users WHERE role='ADMIN' LIMIT 1`);
  const login = async name => {
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: name + "@example.com", password: "password123" }).expect(200);
    return agent;
  };
  const [maker, checker, auditor, member] = await Promise.all(["admin","checker","audit","mary"].map(login));
  const write = (agent, path, body, key = randomUUID(), method = "post") =>
    agent[method]("/api/" + path).set("Idempotency-Key",key).send(body);
  const { rows: [month] } = await query(`SELECT id AS "cycleMonthId",cycle_id AS "cycleId",
    period_start::text AS "expenseDate" FROM cycle_months WHERE month_number=1`);
  const { cycleMonthId } = month;
  const { rows:[cm] } = await query("SELECT id FROM cycle_members WHERE cycle_id=$1 LIMIT 1",[month.cycleId]);
  const payment = { cycleId:month.cycleId, cycleMonthId, cycleMemberId:cm.id };
  await write(maker,"contributions",{ ...payment, contributionType:"MEMBERSHIP_FEE", amount:80 }).expect(201);
  await write(maker,"savings/contributions",{ ...payment, contributionType:"SOCIAL_FUND", amount:240 }).expect(201);
  const list = agent => agent.get("/api/expenses").query({cycleMonthId});
  await list(member).expect(403);
  await list(auditor).expect(200);
  const category = (await write(maker,"expenses/categories",{name:"Transfer costs"}).expect(200)).body.data;
  const input = { ...month, categoryId: category.id, amount:"300.25", paymentMethod:"BANK",
    description:"Transfer", reference:"REF-1" };
  await write(auditor,"expenses",input).expect(403);
  await write(maker,"expenses",{...input,amount:"1.005"}).expect(400);
  await write(maker,"expenses",{...input,expenseDate:"2030-01-01"}).expect(400);
  await write(maker,"expenses",{...input,cycleId:randomUUID()}).expect(400);
  const draft = (await write(maker,"expenses",{...input,draft:true}).expect(200)).body.data;
  const path = "expenses/" + draft.id;
  await write(checker,path,input,randomUUID(),"patch").expect(409);
  await write(maker,path,input,randomUUID(),"patch").expect(200);
  await write(maker,"expenses",{...input,reference:"ref-1"}).expect(409);
  const approval = {decision:"APPROVE"};
  env.dualApproval = true;
  await write(maker,path+"/decision",approval).expect(403);
  const setCategory = active => write(maker,"expenses/categories/"+category.id,
    {name:"New name",active},randomUUID(),"patch").expect(200);
  await setCategory(false);
  await write(checker,path+"/decision",approval).expect(409);
  await setCategory(true);
  assert.equal((await query("SELECT id FROM ledger_transactions WHERE transaction_type='GROUP_EXPENSE'")).rowCount,0);
  const key = randomUUID();
  const approve = key => write(checker,path+"/decision",approval,key);
  const pair = await Promise.all([approve(key),approve(key)]);
  assert.deepEqual(pair.map(r=>r.status),[200,200]);
  const tx = pair[0].body.data.ledger_transaction_id;
  assert.equal(tx,pair[1].body.data.ledger_transaction_id);
  assert.equal(pair[0].body.data.category_name,"Transfer costs");
  await approve(randomUUID()).expect(409);
  const lines = (await query(`SELECT account_type,debit,credit,transaction_date::text AS day FROM ledger_entries e
    JOIN ledger_transactions t ON t.id=e.ledger_transaction_id WHERE t.id=$1 ORDER BY account_type::text`,[tx])).rows;
  assert.deepEqual(lines,[
    {account_type:"CASH_POOL",debit:"0.00",credit:"300.25",day:month.expenseDate},
    {account_type:"GROUP_EXPENSE",debit:"300.25",credit:"0.00",day:month.expenseDate},
  ]);
  const reverse = "ledger/"+tx+"/reverse";
  const reason = { reason:"Correction test" };
  const review = (await write(maker,reverse,reason).expect(202)).body.reviewId;
  await write(checker,reverse,reason).set("X-Review-Id",review).expect(201);
  assert.equal((await list(maker)).body.data[0].status,"REVERSED");
  env.dualApproval = false;
  const pending = (await write(maker,"expenses",input).expect(200)).body.data;
  await write(maker,"expenses/"+pending.id+"/decision",{decision:"REJECT",reason:"Wrong receipt"}).expect(200);
  const one = (await write(maker,"expenses",input).expect(200)).body.data;
  const decide = () => write(maker,"expenses/"+one.id+"/decision",approval);
  const race = await Promise.all([decide(),decide()]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const posted = race.find(r=>r.status===200).body.data;
  const next = (await list(maker).query({limit:1})).body.next;
  assert(next);
  assert.notEqual((await list(maker).query({limit:1,cursor:next})).body.data[0].id,next);
  if (process.env.EXPENSE_LOAD_TEST === "1") {
    await query(`INSERT INTO expenses(cycle_id,cycle_month_id,category_id,category_name,expense_date,
      amount,description,payment_method,reference,status,created_by)
      SELECT cycle_id,cycle_month_id,category_id,category_name,expense_date,
        amount,description,payment_method,'load-'||n,'PENDING',created_by
      FROM expenses CROSS JOIN generate_series(1,100000) n WHERE id=$1`,[posted.id]);
    await query("ANALYZE expenses");
    const start = performance.now();
    const first = (await list(maker).query({status:"PENDING"}).expect(200)).body;
    assert(first.next);
    const second = (await list(maker).query({status:"PENDING",cursor:first.next}).expect(200)).body;
    assert.equal(new Set([...first.data,...second.data].map(r=>r.id)).size,60);
    console.log("Two filtered pages across 100000 pending expenses in",Math.round(performance.now()-start),"ms");
  }
  await query("UPDATE cycle_months SET status='LOCKED' WHERE id=$1",[cycleMonthId]);
  await write(maker,"expenses",{...input,reference:"locked"}).expect(409);
  await write(maker,"ledger/"+posted.ledger_transaction_id+"/reverse",reason).expect(409);
  assert.equal((await query("SELECT * FROM ledger_discrepancies")).rowCount,0);
  assert.equal((await query("SELECT id FROM ledger_transactions WHERE transaction_type='GROUP_EXPENSE'")).rowCount,2);
  assert.equal((await query("SELECT id FROM ledger_transactions WHERE is_reversal")).rowCount,1);
  assert.equal((await query("SELECT id FROM monthly_closing_runs")).rowCount,0);
  const announcement = { title: "Meeting", message: "Group meeting on Friday" };
  const route = "notifications/announcements";
  await write(member,route,announcement).expect(403);
  await write(auditor,route,announcement).expect(403);
  const announceKey = randomUUID();
  await write(maker,route,announcement,announceKey).expect(201);
  await write(maker,route,announcement,announceKey).expect(201);
  const { processOutboxBatch } = await import("../src/services/notificationOutbox.js");
  await database.withTransaction(processOutboxBatch);
  const feed = async actor => (await actor.get("/api/notifications").expect(200)).body.data;
  const group = await feed(member);
  assert.equal(group.filter(e => e.type==="CONTRIBUTION_POSTED").length,2);
  assert.equal(group.filter(e => e.type==="EXPENSE_POSTED").length,2);
  assert.equal(group.filter(e => e.type==="EXPENSE_REVERSED").length,1);
  assert.equal(group.filter(e => e.type==="GROUP_ANNOUNCEMENT").length,1);
  assert(!group.some(e => ["EXPENSE_PENDING","EXPENSE_REJECTED"].includes(e.type)));
  assert(!JSON.stringify(group).includes("REF-1"));
  const staff = await feed(checker);
  assert.equal(staff.filter(e => e.type==="EXPENSE_PENDING").length,3);
  assert.equal(staff.filter(e => e.type==="EXPENSE_REJECTED").length,1);
  console.log("Expense lifecycle, authorisation, retries, concurrent decisions, month locks and ledger checks passed");
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+db);
  await admin.end();
}

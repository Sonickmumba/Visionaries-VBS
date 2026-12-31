// From backend, set TEST_DATABASE_URL to a local PostgreSQL maintenance database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(url.hostname) && !url.search);
const admin = new pg.Client({ connectionString: url.href });
const name = "m8_" + randomUUID().replaceAll("-", "");
await admin.connect();
await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
url.pathname = "/" + name;
const pool = new pg.Pool({ connectionString: url.href, statement_timeout: 10000 });
Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "test", REDIS_URL: "", BREVO_API_KEY: "", RESEND_API_KEY: "" });

async function transaction(work) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

async function race(work) {
  const results = await Promise.allSettled([transaction(work), transaction(work)]);
  const errors = results.filter(r => r.status === "rejected").map(r => r.reason);
  assert.deepEqual(errors.map(e => e.status), [409], errors.map(e => e.message).join(", "));
  return results.find(r => r.status === "fulfilled").value;
}

try {
  const { executeClosing } = await import("../src/services/executeClosing.js");
  const { postLedgerBatch } = await import("../src/services/ledgerService.js");
  const { postShareout } = await import("../src/services/shareoutService.js");
  const { audit } = await import("../src/services/auditService.js");
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
  assert.equal((await one("SELECT current_database() db")).db, name);
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of fs.readdirSync(migrations).filter(f => f.endsWith(".sql")).sort()) {
    await pool.query(fs.readFileSync(new URL(file, migrations), "utf8"));
  }
  const id = async (sql, params) => (await one(sql + " RETURNING id", params)).id;
  const user = { id: await id(`INSERT INTO users(email,password_hash,role)
    VALUES ('mock@example.invalid','unused','ADMIN')`) };
  const cycleId = await id(`INSERT INTO cycles(name,status,start_date,end_date,savings_cap,
    minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
    declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
    VALUES ('test','ACTIVE','2026-07-01','2026-12-31',30000,20000,.15,.15,.15,28,3,4,5)`);
  const members = [];
  for (let i = 1; i <= 3; i++) {
    const memberId = await id("INSERT INTO members(first_name,last_name) VALUES ($1,'test')", [String(i)]);
    members.push(await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId, memberId]));
  }
  const period = [];
  for (let i = 1; i <= 6; i++) {
    period.push(await id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      SELECT $1,$2,d,(d + interval '1 month')::date - 1,d,d+2,d+3,d+4
      FROM (SELECT make_date(2026,6+$2::int,1) d) dates`, [cycleId, i]));
  }
  await transaction(db => postLedgerBatch(db, members.map(cycleMemberId => ({
    cycleId, cycleMonthId: period[0], cycleMemberId, postedBy: user.id,
    transactionType: "SAVINGS_DEPOSIT", amount: 1000,
    entries: [{ accountType: "CASH_POOL", debit: 1000 }, { accountType: "SAVINGS_PRINCIPAL", credit: 1000 }],
  }))));
  for (const [i, cycleMonthId] of period.entries()) {
    const body = { cycleId, cycleMonthId, lock: true, allocationMethod: "ALL_MEMBERS_EQUAL" };
    const result = await race(db => executeClosing(db, { body, user, headers: {}, get: () => null }));
    assert.equal(result.snapshots.length, 3);
    assert(Math.abs(Number(result.summary.exact_accumulated_savings) - 3000 * 1.15 ** (i + 1)) < 1e-8);
  }
  const post = db => postShareout(db, { cycleId, postedBy: user.id, auditFn: audit });
  await assert.rejects(transaction(async db => {
    await post(db);
    throw new Error("Injected pre-commit failure");
  }), /Injected pre-commit failure/);
  const count = async sql => Number((await one("SELECT count(*) n FROM " + sql)).n);
  assert.equal(await count("cycle_shareouts WHERE status='POSTED'"), 0);
  await race(post);
  assert.equal(await count("cycle_shareouts WHERE status='POSTED'"), 1);
  assert.equal(await count("member_shareouts"), 3);
  assert.equal(await count("ledger_discrepancies"), 0);
  const audits = async filter => Number((await one(
    "SELECT count(DISTINCT entity_id) n FROM audit_logs WHERE actor_user_id=$1 AND reason IS NOT NULL AND " + filter, [user.id])).n);
  assert.equal(await audits("entity_table='monthly_closing_runs' AND action='APPROVE'"), 6);
  assert.equal(await audits("entity_table='cycle_shareouts' AND action='POST'"), 1);
  console.log("Six closing races, rollback, competing share-outs, ledger and audit passed");
} finally {
  await pool.end();
  await admin.query("DROP DATABASE " + name);
  await admin.end();
}

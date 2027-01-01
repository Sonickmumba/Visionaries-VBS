// TEST_DATABASE_URL must point to a local maintenance database with CREATEDB.
// The application pool is imported only after switching to a fresh database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL);
assert(["localhost","127.0.0.1"].includes(url.hostname) && !url.search);
const name = "p9_" + randomUUID().replaceAll("-", "");
const admin = new pg.Client({ connectionString: url.href });
let pool;
await admin.connect();
await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
try {
  url.pathname = "/" + name;
  Object.assign(process.env, { DATABASE_URL:url.href, NODE_ENV:"test", DUAL_APPROVAL:"false",
    DB_POOL_MAX:"20", REDIS_URL:"", BREVO_API_KEY:"", RESEND_API_KEY:"" });
  const db = await import("../src/db/pool.js");
  pool = db.pool;
  const query = pool.query.bind(pool);
  const one = async (sql, params) => (await query(sql, params)).rows[0];
  assert.equal((await one("SELECT current_database() AS db")).db, name);
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    await query(fs.readFileSync(new URL(file,dir),"utf8"));
  }
  const { penaltiesRouter } = await import("../src/modules/penalties/routes.js");
  const { ledgerRouter } = await import("../src/modules/ledger/routes.js");
  const { errorHandler } = await import("../src/middleware/errorHandler.js");
  const { calculateGroupSurplusSchedule } = await import("../src/services/shareoutService.js");
  const { executeClosing } = await import("../src/services/executeClosing.js");
  const id = async (sql, args) => (await one(sql+" RETURNING id",args)).id;
  const user = { role:"ADMIN", is_active:true, id:await id(
    "INSERT INTO users(email,password_hash,role) VALUES ('p9@example.invalid','unused','ADMIN')") };
  const secondAdmin = { ...user, id:await id(
    "INSERT INTO users(email,password_hash,role) VALUES ('second@example.invalid','unused','ADMIN')") };
  const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
    minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
    declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
    VALUES ('P9','2026-07-01','2026-12-31','ACTIVE',30000,20000,.15,.15,.15,28,3,4,5)`);
  const month = n => id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
    declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
    VALUES ($1,$2,current_date,current_date,current_date,current_date,current_date,current_date)`,[cycleId,n]);
  const cycleMonthId = await month(1);
  const next = await month(2);
  const penaltyTypeId = await id(`INSERT INTO penalty_types(cycle_id,code,name,amount,is_convertible_to_loan)
    VALUES ($1,'TEST','Test',200,true)`,[cycleId]);
  const add = n => query(`WITH m AS (INSERT INTO members(first_name,last_name)
    SELECT 'Test',i::text FROM generate_series(1,$1::int)i RETURNING id)
    INSERT INTO cycle_members(cycle_id,member_id) SELECT $2,id FROM m RETURNING id`,[n,cycleId]);
  const members = (await add(5)).rows;

  // Exercise the real router, validators, error mapping and transaction pool
  // with a synthetic authenticated admin. No web server or delivery workers.
  function request(url, body, key=randomUUID(), router=penaltiesRouter, actor=user) {
    return new Promise((resolve,reject) => {
      const req = { url, path:url, body, user:actor, method:body?"POST":"GET", query:{}, isAuthenticated:()=>true,
        headers:{"idempotency-key":key}, get:()=>null };
      const res = { code:200, set(){return this;}, status(code){this.code=code;return this;},
        json(result){resolve({code:this.code,...result});} };
      router.handle(req,res,err=>err ? errorHandler(err,req,res,reject) : reject(new Error(url)));
    });
  }
  const burst = (n, fn) => Promise.all(Array.from({length:n},(_,i)=>fn(i)));
  function check(results, code, count) {
    assert(results.every(r=>r.code===code || r.code===409), JSON.stringify(results.find(r=>r.code!==code && r.code!==409)));
    assert.equal(results.filter(r=>r.code===code).length,count);
  }
  const assess = i => request("/",{cycleId,cycleMonthId,cycleMemberId:members[i].id,penaltyTypeId,amount:200});
  const charges = await burst(20,()=>assess(0));
  check(charges,201,1);
  const pid = charges.find(r=>r.code===201).data.id;
  const current = async pid => (await request("/")).data.find(p=>p.id===pid);
  const version = (await current(pid)).record_version;
  assert(version);
  const pay = (amount,key,expectedVersion) => request("/"+pid+"/pay",{amount,expectedVersion},key);
  const key = randomUUID();
  const payments = await burst(20,()=>pay(50,key,version));
  check(payments,200,20);
  assert.equal(new Set(payments.map(r=>r.data.payment_ledger_transaction_id)).size,1);
  assert.equal((await pay(25,key,version)).code,409);
  assert.equal(+(await current(pid)).amount_paid,50);
  for (const action of ["waive","convert-to-loan","reverse"]) {
    const stale = await request("/"+pid+"/"+action,{reason:"Old review",expectedVersion:version});
    assert.equal(stale.details.code,"PENALTY_CHANGED");
  }
  const reviewed = (await current(pid)).record_version;
  const competing = await burst(20,i=>request("/"+pid+"/pay",{amount:50,expectedVersion:reviewed},
    randomUUID(),penaltiesRouter,i%2 ? user : secondAdmin));
  check(competing,200,1);
  assert.equal(competing.filter(r=>r.details?.code==="PENALTY_CHANGED").length,19);
  check(await burst(20,()=>pay(50)),200,2);
  assert.equal(+(await current(pid)).amount_paid,200);
  const tx = payments[0].data.payment_ledger_transaction_id;
  check(await burst(12,()=>request("/"+tx+"/reverse",{reason:"Test reversal"},randomUUID(),ledgerRouter)),201,1);
  assert.equal(+(await current(pid)).amount_paid,150);
  assert.equal((await one("SELECT count(*)::int n FROM ledger_transactions WHERE transaction_type='PENALTY_PAYMENT'")).n,4);
  assert.equal((await one("SELECT count(*)::int n FROM notification_outbox WHERE payload->>'type'='PENALTY_PAYMENT_POSTED'")).n,4);
  assert.equal((await one("SELECT count(*)::int n FROM audit_logs WHERE entity_table='penalties' AND action='POST' AND reason='Penalty payment posted'")).n,4);

  for (const [i,action] of ["waive","convert-to-loan","reverse"].entries()) {
    const charge = (await assess(i+1)).data.id;
    const expectedVersion = (await current(charge)).record_version;
    check(await Promise.all([request("/"+charge+"/pay",{amount:50,expectedVersion}),
      request("/"+charge+"/"+action,{reason:"Concurrent review",expectedVersion})]),200,1);
  }
  const last = (await assess(4)).data.id;
  const close = () => db.withTransaction(client=>executeClosing(client,{user,
    body:{cycleId,cycleMonthId,allocationMethod:"ALL_MEMBERS_EQUAL",lock:true}}));
  const [receipt] = await Promise.all([request("/"+last+"/pay",{amount:25}),close()]);
  assert([200,409].includes(receipt.code));
  const snapshot = await one("SELECT penalties_paid FROM member_monthly_snapshots WHERE cycle_member_id=$1",[members[4].id]);
  assert.equal(+snapshot.penalties_paid,receipt.code===200?25:0);
  assert.equal((await pay(50)).code,409);
  check(await burst(10,()=>request("/"+pid+"/pay",{amount:50,paymentMonthId:next})),200,1);
  assert.equal((await calculateGroupSurplusSchedule(query,{cycleId})).totals.penaltyReview.mismatches,0);
  console.log("Assessment, replay, stale review, payment, reversal, closing and reconciliation passed");

  const size = 50000;
  await add(size);
  await query(`INSERT INTO penalties(cycle_id,cycle_member_id,cycle_month_id,penalty_type_id,amount_assessed)
    SELECT cycle_id,id,$1,$2,50 FROM cycle_members WHERE NOT(id=ANY($3::uuid[]))`,
    [next,penaltyTypeId,members.map(m=>m.id)]);
  await query("ANALYZE penalties");
  const times=[];
  for(let i=0;i<10;i++) {
    const start=performance.now();
    const result=await request("/");
    times.push(Math.round(performance.now()-start));
    assert.equal(result.data.length,50);
    assert.equal(result.summary.total,size+5);
  }
  console.log("Register records",size+5,"median ms",times.sort((a,b)=>a-b)[5]);
} finally {
  await pool?.end();
  await admin.query("DROP DATABASE "+name);
  await admin.end();
}

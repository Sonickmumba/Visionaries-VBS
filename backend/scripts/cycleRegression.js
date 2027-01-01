// From backend, set TEST_DATABASE_URL to a local PostgreSQL maintenance database.
// npm run test:cycle-replay -- ../work/p11/records.json [new-report.csv]
// Keep the row-level financial fixture and outputs outside version control.
import { repaymentConflict } from "../src/services/repaymentConflict.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(url.hostname) && !url.search);
const admin = new pg.Client({ connectionString: url.href });
const name = "p10_" + randomUUID().replaceAll("-", "");
await admin.connect();
await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
url.pathname = "/" + name;
const pool = new pg.Pool({ connectionString: url.href, statement_timeout: 10000 });
Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "test", REDIS_URL: "", BREVO_API_KEY: "", RESEND_API_KEY: "" });

try {
  const { executeClosing } = await import("../src/services/executeClosing.js");
  const { postLedgerBatch } = await import("../src/services/ledgerService.js");
  const { buildShareoutPreview } = await import("../src/services/shareoutService.js");
  const { decimal } = await import("../src/services/precision.js");
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
  assert.equal((await one("SELECT current_database() db")).db, name);
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of fs.readdirSync(migrations).filter(f => f.endsWith(".sql")).sort()) {
    await pool.query(fs.readFileSync(new URL(file, migrations), "utf8"));
  }
  const fixture = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const {records}=fixture;
  const report=["Scenario,Excel row,Excel net including settlement,App savings,App loan with interest,App unpaid penalties,App unpaid common interest,App surplus share,App net before settlement,Settlement scenario,App net with settlement"];
  assert.equal(records.length, 6);
  for (const automatic of [false, true]) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const one = async (sql, params) => (await db.query(sql, params)).rows[0];
      const id = async (sql, params) => (await one(sql + " RETURNING id", params)).id;
      const user = { id: await id(`INSERT INTO users(email,password_hash,role)
        VALUES ('mock@example.invalid','unused','ADMIN')`) };
      const cycleId = await id(`INSERT INTO cycles(name,status,start_date,end_date,savings_cap,
        minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
        declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
        VALUES ('test','ACTIVE','2026-07-01','2026-12-31',30000,20000,.15,.15,.15,28,3,4,5)`);
      const members = [null];
      for (let i = 1; i <= 31; i++) {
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
      const types = {};
      for (const [amount, code] of [[50,"FAILURE_TO_DECLARE"],[200,"AUTO_MISSED_REPAYMENT"]]) {
        types[amount] = await id(`INSERT INTO penalty_types(cycle_id,code,name,amount,is_active)
          VALUES ($1,$2,$2,$3,$4)`,[cycleId,code,amount,automatic]);
      }
      const control = members.map(()=>({saving:decimal(0), debt:decimal(0)}));
      let cash = decimal(9920), excluded=decimal(0);
      const results = [];
      for (const [i, m] of records.entries()) {
        const cycleMonthId = period[i];
        if (i===2) {
          await db.query(`INSERT INTO cycle_participation_events(cycle_member_id,from_month,previous_status,status,reason,changed_by)
            VALUES ($1,3,'ACTIVE','INACTIVE','Absent from schedules',$2)`,[members[20],user.id]);
          await db.query("UPDATE cycle_members SET status='INACTIVE' WHERE id=$1",[members[20]]);
        }
        const batch=[], charges=[];
        let received=decimal(0), saving=decimal(0), debt=decimal(0);
        function add(row,transactionType,amount,debit,credit,sourceId) {
          if(!amount) return;
          return batch.push({cycleId,cycleMonthId,cycleMemberId:members[row],transactionType,amount,
            postedBy:user.id,description:"Replay",sourceTable:sourceId?"penalties":null,sourceId,
            entries:[{accountType:debit,debit:amount},{accountType:credit,credit:amount}]})-1;
        }
        for(let r=1;r<=31;r++){
          if(i>=2 && r===20) continue;
          const read=k=>m[k]?.[Array.isArray(m[k])?r-1:r]??0;
          const deposit=read("save"), loan=read("loans"), principal=read("principal"), interest=read("interest");
          const ci=m.ci?.[r]??m.ciDefault??0;
          const late=m.fifty?.includes(r), due=m.due?.includes(r);
          const paid=(late?50:0)+(m.paid200?.includes(r)?200:0);
          const x=control[r];
          x.saving=x.saving.plus(deposit).times("1.15");
          x.debt=x.debt.times("1.15").minus(principal).minus(interest).plus(loan).plus(due?200:0).plus(read("extra"));
          saving=saving.plus(x.saving);
          debt=debt.plus(x.debt);
          received=received.plus(principal).plus(interest).plus(ci).plus(paid);
          cash=cash.plus(deposit).minus(loan);
          if(!late) await db.query(`INSERT INTO declarations(cycle_id,cycle_month_id,cycle_member_id,status)
            VALUES ($1,$2,$3,'APPROVED')`,[cycleId,cycleMonthId,members[r]]);
          const receipt=(type,value,account)=>add(r,type,value,"CASH_POOL",account);
          if(!i){
            receipt("MEMBERSHIP_FEE_PAYMENT",80,"MEMBERSHIP_FEE");
            receipt("SOCIAL_FUND_PAYMENT",240,"SOCIAL_FUND");
          }
          receipt("SAVINGS_DEPOSIT",deposit,"SAVINGS_PRINCIPAL");
          receipt("PRINCIPAL_REPAYMENT",principal,"LOAN_PRINCIPAL");
          receipt("LOAN_INTEREST_REPAYMENT",interest,"LOAN_INTEREST");
          receipt("COMMON_INTEREST_PAYMENT",ci,"COMMON_INTEREST");
          add(r,"LOAN_DISBURSEMENT",loan,"LOAN_PRINCIPAL","CASH_POOL");
          for(const value of [paid, due && !automatic ? 200 : 0]){
            if(!value) continue;
            const paid=value===200 && due ? 0 : value;
            const key=randomUUID(), amount=paid||200;
            const assessment=add(r,"PENALTY_ASSESSMENT",amount,"PENALTY","ADJUSTMENT",key);
            const payment=add(r,"PENALTY_PAYMENT",paid,"CASH_POOL","PENALTY",key);
            charges.push({key,r,amount,paid,assessment,payment});
          }
        }
        cash=cash.plus(received).minus(m.fee);
        for(const [value,expected] of [[saving,m.savings],[debt,m.debt],[cash,m.cash],[received,m.received],[cash.times(".15"),m.common]])
          assert(value.eq(expected),m.month+" "+value+" vs "+expected);
        add(0,"GROUP_EXPENSE",m.fee,"GROUP_EXPENSE","CASH_POOL");
        // Prove the original receipt fails before continuing a separate, capped diagnostic.
        const cap=m.cap;
        if(cap){
          excluded=excluded.plus(cap[1]);
          await db.query("SAVEPOINT original");
          await assert.rejects(postLedgerBatch(db,batch),{code:"VB002"});
          await db.query("ROLLBACK TO original");
          const line=batch.find(t=>t.cycleMemberId===members[cap[0]] && t.transactionType==="LOAN_INTEREST_REPAYMENT");
          const rejection=await repaymentConflict({code:"VB002"}, db.query.bind(db), {
            cycleMemberId:line.cycleMemberId, principalAmount:m.principal?.[cap[0]], interestAmount:line.amount
          });
          assert.equal(rejection.details.excess,decimal(cap[1]).toFixed(2));
          line.amount=line.entries[0].debit=line.entries[1].credit=decimal(line.amount).minus(cap[1]).toNumber();
        }
        const ids=await postLedgerBatch(db,batch);
        for(const c of charges) await db.query(`INSERT INTO penalties(id,cycle_id,cycle_month_id,cycle_member_id,
          penalty_type_id,amount_assessed,amount_paid,status,assessment_ledger_transaction_id,payment_ledger_transaction_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[c.key,cycleId,cycleMonthId,members[c.r],types[c.amount],
          c.amount,c.paid,c.paid?"PAID":"ASSESSED",ids[c.assessment],ids[c.payment]]);
        const allocationMethod=i<4?"NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL":"ALL_MEMBERS_EQUAL";
        const {summary,commonInterest}=await executeClosing(db,{body:{cycleId,cycleMonthId,lock:true,allocationMethod},user,headers:{},get:()=>null});
        assert(decimal(summary.exact_accumulated_savings).eq(saving));
        const expectedCash=cash.minus(excluded);
        assert(expectedCash.eq(commonInterest.run.unborrowed_money));
        assert(expectedCash.times(".15").toFixed(2)===commonInterest.run.common_interest_pool);
        assert(decimal(summary.exact_loan_balance).minus(summary.exact_loan_interest).eq(m.appDebt));
        results.push([m.month,commonInterest.run.unborrowed_money,commonInterest.run.common_interest_pool,
          decimal(summary.exact_loan_balance).minus(summary.exact_loan_interest).toString()]);
      }
      const unpaid=(await db.query("SELECT cycle_member_id,cycle_month_id FROM penalties WHERE amount_paid=0")).rows;
      for(const [i,month] of period.entries()){
        const rows=unpaid.filter(x=>x.cycle_month_id===month).map(x=>members.indexOf(x.cycle_member_id));
        assert.deepEqual(rows.sort((a,b)=>a-b), (automatic?records[i].autoDue:records[i].due)??[]);
      }
      const p=await buildShareoutPreview(db,{cycleId,persist:false});
      assert.equal(p.members.length,30);
      assert.equal(p.totals.totalNetShareout,automatic?fixture.autoNet:fixture.net);
      assert.equal(p.totals.totalGroupSurplus,p.totals.totalSurplusAllocated);
      assert.equal(p.surplusRows.length,6);
      for(const [i,row] of p.surplusRows.entries()){
        assert.equal(row.closingBalance,automatic?records[i].autoSurplus:records[i].surplus);
      }
      let net=decimal(0);
      for(const member of p.members){
        const r=members.indexOf(member.cycle_member_id);
        assert(r>0 && r!==20);
        const x=control[r], settlement=fixture.settlement[r]??0;
        const excel=x.saving.minus(x.debt.times("1.15")).minus(decimal(records.at(-1).common).div(30)).plus(settlement);
        net=net.plus(excel);
        report.push([automatic?"Automatic":"Recorded",r,excel,member.accumulatedSavings,member.outstandingLoanBalance,
          member.unpaidPenalties,member.unpaidCommonInterest,member.groupSurplusShare,member.netShareout,settlement,
          decimal(member.netShareout).plus(settlement)].join(","));
      }
      assert.equal(net.toFixed(6),fixture.excelNet);
      assert(p.readiness.warnings.some(w=>w.includes("excluded participant")));
      console.log(automatic?"Automatic":"Recorded",results,p.surplusRows.map(x=>[x.closingBalance,x.penaltyReview.assessed]),p.totals,p.readiness.warnings);
      assert.equal(p.surplusTotals.penaltyReview.mismatches,0);
      assert.equal((await one("SELECT count(*) n FROM ledger_discrepancies")).n,"0");
      assert.equal((await one("SELECT count(*) n FROM audit_logs WHERE entity_table='monthly_closing_runs' AND action='APPROVE'")).n,"6");
      await assert.rejects(buildShareoutPreview(db,{cycleId,persist:false,forPosting:true}),/readiness issues/);
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  }
  if(process.argv[3]) fs.writeFileSync(process.argv[3],report.join("\n")+"\n",{mode:0o600,flag:"wx"});
} finally {
  await pool.end();
  await admin.query("DROP DATABASE " + name);
  await admin.end();
}

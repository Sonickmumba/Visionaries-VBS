import { expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";

it("previews, rejects wrong confirmation and resets only the selected cycle", async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  try {
    const dir = new URL("../migrations/",import.meta.url);
    for (const f of readdirSync(dir).filter(f=>f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(f,dir),"utf8"));
    }
    const sql = readFileSync(new URL("../scripts/reset-cycle-transactions.sql",import.meta.url),"utf8");
    const scalar = async (s,p=[]) => Object.values((await db.query(s,p)).rows[0])[0];
    const member = await scalar("insert into members(first_name,last_name) values ('Mock','Member') returning id");
    const cycles=[];
    for(const name of ["First","Second"]){
      const id=await scalar(`insert into cycles(name,start_date,end_date,savings_cap,minimum_borrowing_amount,
        savings_interest_rate,loan_interest_rate,common_interest_rate,declaration_start_day,declaration_end_day,
        payout_start_day,payout_end_day) values ($1,current_date,current_date,30000,20000,.15,.15,.15,28,3,4,5) returning id`,[name]);
      cycles.push(id);
      const cm=await scalar('insert into cycle_members(cycle_id,member_id) values ($1,$2) returning id',[id,member]);
      const month=await scalar(`insert into cycle_months(cycle_id,month_number,period_start,period_end,declaration_window_start,
        declaration_window_end,payout_window_start,payout_window_end,status,locked_at)
        values ($1,1,current_date,current_date,current_date,current_date,current_date,current_date,'OPEN',null) returning id`,[id]);
      const decl=await scalar("insert into declarations(cycle_id,cycle_member_id,cycle_month_id) values ($1,$2,$3) returning id",[id,cm,month]);
      await db.query("insert into ledger_transactions(cycle_id,cycle_month_id,cycle_member_id,transaction_type,amount) values ($1,$2,$3,'SAVINGS_DEPOSIT',100)",[id,month,cm]);
      await db.query("insert into notifications(cycle_id,type,title,message,source_table) values ($1,'DECLARATION_SUBMITTED','test','test','declarations'),($1,'GROUP_ANNOUNCEMENT','test','test',null)",[id]);
      await db.query("insert into idempotency_keys(key,route,request_hash,response_status,response_body) values ($1,'post /api/declarations','test',200,$2)",[name,JSON.stringify({value:{id:decl}})]);
      await db.query("insert into notification_outbox(payload) values ($1)",[JSON.stringify({type:"DECLARATION_SUBMITTED",sourceTable:"declarations",cycleId:id})]);
      await db.query("insert into notification_reminder_runs values ($1,'PAYOUT',current_date)",[month]);
      await db.query("update cycle_months set status='LOCKED',locked_at=now() where id=$1",[month]);
    }
    const preview=sql.replace('uuid := NULL',`uuid := '${cycles[0]}'`);
    const reset=preview.replace("text := ''","text := 'RESET First'");
    await db.exec(sql);
    await db.exec(preview);
    await expect(db.exec(reset.replace('RESET First','RESET Second'))).rejects.toThrow(/mismatch/);
    expect(await scalar("select count(*) from declarations")).toBe(2);
    expect(await scalar("select count(*) from audit_logs")).toBe(0);
    // Force a late FK failure after declarations and auxiliary rows are deleted.
    await db.exec("create table test_hold (tx uuid references ledger_transactions(id)); insert into test_hold select id from ledger_transactions");
    await expect(db.exec(reset)).rejects.toThrow(/foreign key/i);
    expect(await scalar("select count(*) from declarations")).toBe(2);
    expect(await scalar("select count(*) from notifications")).toBe(4);
    expect(await scalar("select count(*) from notification_outbox")).toBe(2);
    await db.exec("drop table test_hold");
    await db.exec(reset.replace("boolean := true","boolean := false"));
    expect(await scalar("select count(*) from cycle_months where status='LOCKED'")).toBe(2);
    await db.exec(reset);
    expect(await scalar("select count(*) from notification_reminder_runs")).toBe(1);
    expect(await scalar("select payload->>'cycleId' from notification_outbox")).toBe(cycles[1]);
    for(const table of ['declarations','ledger_transactions']){
      expect((await db.query('select cycle_id from '+table)).rows).toEqual([{cycle_id:cycles[1]}]);
    }
    expect(await scalar("select count(*) from cycles")).toBe(2);
    expect(await scalar("select count(*) from cycle_members")).toBe(2);
    expect(await scalar("select count(*) from members")).toBe(1);
    expect(await scalar("select count(*) from notifications")).toBe(3);
    expect((await db.query("select key from idempotency_keys")).rows).toEqual([{key:"Second"}]);
    expect(await scalar("select cycle_id from cycle_months where status='LOCKED'")).toBe(cycles[1]);
  } finally { await db.close(); }
},30000);

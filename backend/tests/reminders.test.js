import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { expect, it } from "vitest";
import { scheduleReminders } from "../src/services/reminderService.js";
import { processOutboxBatch } from "../src/services/notificationOutbox.js";
import { postLedger } from "../src/services/ledgerService.js";

it("uses Lusaka calendar days once, skips locked months and stops nudging after a repayment", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    const dir = new URL("../migrations/", import.meta.url);
    for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync(new URL(file, dir), "utf8"));
    }
    const id = async (sql, params = []) => (await db.query(sql + " RETURNING id", params)).rows[0].id;
    const postedBy = await id("INSERT INTO users(email,password_hash,role) VALUES ('test@example.org','unused','MEMBER')");
    const cycleId = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const member = await id("INSERT INTO members(first_name,last_name,user_id) VALUES ('Test','Member',$1)",[postedBy]);
    const cycleMemberId = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [cycleId,member]);
    const cycleMonthId = await id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,1,'2026-01-01','2026-01-31','2026-01-28','2026-02-03','2026-02-04','2026-02-05')`, [cycleId]);
    const fields = { cycleId, cycleMonthId, cycleMemberId, postedBy, description: "Test" };
    await postLedger(db, { ...fields, transactionType: "LOAN_DISBURSEMENT", amount:100,
      entries:[{accountType:"LOAN_PRINCIPAL",debit:100},{accountType:"CASH_POOL",credit:100}] });
    const run = time => db.transaction(client => scheduleReminders(client,time));
    const flush = async () => (await db.transaction(processOutboxBatch)).events;
    expect(await run("2026-01-28T05:59:00Z")).toBe(0);
    expect(await run("2026-01-28T06:00:00Z")).toBe(1);
    expect(await run("2026-01-28T09:00:00Z")).toBe(0);
    const first = await flush();
    expect(first).toHaveLength(2);
    expect(first.find(e => e.type === "LOAN_BALANCE_REMINDER")).toMatchObject({
      recipientUserIds:[postedBy], metadata:{amount:"100.00"},
    });
    expect(first.find(e => e.type === "DECLARATION_REMINDER").message).toContain("2026-02-03");
    await postLedger(db, { ...fields, transactionType:"PRINCIPAL_REPAYMENT", amount:10,
      entries:[{accountType:"CASH_POOL",debit:10},{accountType:"LOAN_PRINCIPAL",credit:10}] });
    expect(await run("2026-02-01T06:00:00Z")).toBe(1);
    expect((await flush()).map(e => e.type)).toEqual(["DECLARATION_REMINDER"]);
    expect(await run("2026-02-02T06:00:00Z")).toBe(0);
    expect(await run("2026-02-04T06:00:00Z")).toBe(1);
    expect((await flush()).map(e => e.type)).toEqual(["PAYOUT_REMINDER"]);
    await db.exec("UPDATE cycle_months SET status='LOCKED'");
    expect(await run("2026-02-05T06:00:00Z")).toBe(0);
    expect((await db.query("SELECT id FROM ledger_transactions")).rows).toHaveLength(2);
  } finally { await db.close(); }
},20000);

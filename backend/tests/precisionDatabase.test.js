import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { expect, it } from "vitest";
import { executeClosing } from "../src/services/executeClosing.js";
import { postLedger, reverseLedgerTransaction } from "../src/services/ledgerService.js";
import { closingBalances, getClosingLedgerSums } from "../src/services/monthlyClosingService.js";

it("persists fractions once per unlocked close and drops them on reversal", async () => {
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
    const body = { cycleId, cycleMonthId, allocationMethod: "ALL_MEMBERS_EQUAL" };
    await postLedger(db, {
      cycleId, cycleMonthId, cycleMemberId, transactionType: "SAVINGS_DEPOSIT",
      postedBy: user.id, amount: 10.10, description: "Deposit",
      entries: [{ accountType: "CASH_POOL", debit: 10.10 }, { accountType: "SAVINGS_PRINCIPAL", credit: 10.10 }],
    });
    const close = () => db.transaction(client => executeClosing(client, { user, body }));
    const first = (await close()).snapshots[0];
    expect(first.exact_savings_interest).toBe("1.515000000000000000");
    expect(first.savings_interest).toBe("1.52");
    expect((await close()).snapshots[0].savings_posting_id).toBe(first.savings_posting_id);
    const next = { cycleId, cycleMonthId: await month(2), cycleMemberId, scope: "previous" };
    const opening = await getClosingLedgerSums(db, next);
    expect(Number(opening.savingsResidual)).toBe(-0.005);
    const second = await executeClosing(db, { user, body: { ...body, cycleMonthId: next.cycleMonthId } });
    expect(second.summary.exact_accumulated_savings).toBe("13.357250000000000000");
    await reverseLedgerTransaction(db, { ledgerTransactionId: first.savings_posting_id, reason: "Test reversal", postedBy: user.id });
    const { previous } = (await closingBalances(db, next))(cycleMemberId);
    expect(Number(previous.savingsResidual)).toBe(0);
    expect(previous.savingsInterest).toBe(0);
    // Isolate a tiny deposit in a new cycle. Both interest calculations
    // round to zero but their sub-ngwee amounts must survive closing.
    const tiny = await id(`INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Small','2027-01-01','2027-12-31','DRAFT',30000,20000,0.15,0.15,0.15,28,3,4,5)`);
    const tinyMember = await id("INSERT INTO cycle_members(cycle_id,member_id) VALUES ($1,$2)", [tiny,memberId]);
    const tinyMonth = await id(`INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      VALUES ($1,1,'2027-01-01','2027-01-31','2027-01-01','2027-01-02','2027-01-03','2027-01-04')`, [tiny]);
    await postLedger(db, {
      cycleId: tiny, cycleMonthId: tinyMonth, cycleMemberId: tinyMember, transactionType: "SAVINGS_DEPOSIT",
      postedBy: user.id, amount: 0.01, description: "Tiny deposit",
      entries: [{ accountType: "CASH_POOL", debit: 0.01 }, { accountType: "SAVINGS_PRINCIPAL", credit: 0.01 }],
    });
    const small = await executeClosing(db, { user, body: { ...body, cycleId: tiny, cycleMonthId: tinyMonth } });
    expect(small.snapshots[0].exact_savings_interest).toBe("0.001500000000000000");
    expect(small.snapshots[0].savings_posting_id).toBeNull();
    expect(small.commonInterest.allocations[0].ledger_transaction_id).toBeNull();
    expect(small.commonInterest.allocations[0].exact_charge).toBe("0.001500000000000000");
    expect((await db.query("SELECT * FROM ledger_discrepancies")).rows).toEqual([]);
  } finally {
    await db.close();
  }
}, 30000);

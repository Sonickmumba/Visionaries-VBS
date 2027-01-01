import { conflict } from "../utils/httpError.js";

// A fee changes every later month's pool. Serialize only within its cycle.
// Take this lock before period locks, in a separate statement so subsequent
// READ COMMITTED queries see any writer that finished while we waited.
export async function lockInterestCycle(client, cycleId) {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('interest-cycle:' || lower($1::text), 0))",
    [cycleId]
  );
}

// Both the correction workflow and the preview use this test. A run with
// zero charges or fully reversed assessments can be calculated again.
export const hasLiveAssessments = `EXISTS (
  SELECT FROM common_interest_allocations a
  JOIN ledger_transactions t ON t.id=a.ledger_transaction_id
  WHERE a.common_interest_run_id=cir.id AND NOT t.is_reversal
    AND NOT EXISTS (SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id=t.id)
)`;

export async function guardExpenseChange(client, cycleId, cycleMonthId) {
  return guardPoolCorrection(client, cycleId, cycleMonthId, "EXPENSE");
}

export async function guardPoolCorrection(client, cycleId, cycleMonthId, kind) {
  if (!cycleMonthId || !cycleId) throw conflict("Cannot verify the " + kind.toLowerCase() + " period.");
  if (kind === "RECEIPT") {
    // Independent receipts can post together. Closing and corrections take
    // the exclusive form of this lock and see all committed receipts.
    await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('interest-cycle:' || lower($1::text), 0))", [cycleId]);
  } else {
    await lockInterestCycle(client, cycleId);
  }
  const { rows } = await client.query(
    `SELECT cm.month_number FROM cycle_months cm
     LEFT JOIN common_interest_runs cir ON cir.cycle_month_id=cm.id
     WHERE cm.cycle_id=$1
       AND cm.month_number >= (SELECT month_number FROM cycle_months WHERE id=$2 AND cycle_id=$1)
       AND (cm.status='LOCKED' OR ${hasLiveAssessments})
     ORDER BY cm.month_number LIMIT 1`,
    [cycleId, cycleMonthId]
  );
  if (rows.length) {
    throw conflict("A locked month or active common-interest assessment prevents this correction. Review the affected periods first.",
      { code: kind + "_PERIOD_PROTECTED", monthNumber: rows[0].month_number });
  }
}

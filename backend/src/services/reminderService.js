import { withTransaction } from "../db/pool.js";
import { enqueueActivity } from "./notificationOutbox.js";

// A posted balance is a reminder trigger only. Never assess interest or penalties here.
async function remindBorrowers(client, month) {
  await client.query(
    `WITH balances AS (
       SELECT lt.cycle_member_id,
         SUM(CASE WHEN lt.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
           THEN -lt.amount ELSE lt.amount END) AS outstanding,
         bool_or(lt.cycle_month_id=$1 AND lt.transaction_type IN
           ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')) AS paid
       FROM ledger_transactions lt
       WHERE lt.cycle_id=$2 AND lt.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP',
         'CONVERTED_PENALTY_LOAN','LOAN_INTEREST_ASSESSMENT','PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
         AND NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=lt.id)
       GROUP BY lt.cycle_member_id
     )
     INSERT INTO notification_outbox(payload)
     SELECT jsonb_build_object('type','LOAN_BALANCE_REMINDER','cycleId',cm.cycle_id,
       'cycleMonthId',$1::uuid,'cycleMemberId',cm.id,'recipientUserIds',jsonb_build_array(u.id),
       'metadata',jsonb_build_object('amount',b.outstanding::text,'day',$3::text))
     FROM balances b JOIN cycle_members cm ON cm.id=b.cycle_member_id
     JOIN members m ON m.id=cm.member_id JOIN users u ON u.id=m.user_id
     WHERE participates_in_month(cm.id,cm.status,$1::uuid) AND u.is_active AND b.outstanding>0 AND b.paid IS NOT TRUE
       AND NOT EXISTS (SELECT FROM declarations d WHERE d.cycle_member_id=cm.id AND d.cycle_month_id=$1
         AND d.status IN ('SUBMITTED','APPROVED','LATE')
         AND (d.principal_repayment_amount>0 OR d.loan_interest_repayment_amount>0))`,
    [month.id, month.cycle_id, month.day]
  );
}

// The day claim and every resulting message commit together, even with several API instances.
export async function scheduleReminders(client, now = null) {
  const { rows } = await client.query(`
    WITH clock AS (SELECT COALESCE($1::timestamptz,now()) AT TIME ZONE 'Africa/Lusaka' AS local_time)
    SELECT m.id,m.cycle_id,m.month_number,w.kind,w.deadline::text,local_time::date::text AS day
    FROM cycle_months m JOIN cycles c ON c.id=m.cycle_id
    CROSS JOIN clock CROSS JOIN app_settings s
    CROSS JOIN LATERAL (VALUES
      ('DECLARATION',m.declaration_window_start,m.declaration_window_end,'declarationReminderDays'),
      ('PAYOUT',m.payout_window_start,m.payout_window_end,'payoutReminderDays')
    ) w(kind,starts,deadline,preference)
    WHERE s.key='notification_preferences' AND c.status='ACTIVE'
      AND m.status IN ('OPEN','DECLARATION_PERIOD','PAYOUT_PERIOD','REOPENED')
      AND local_time::time >= time '08:00' AND local_time::date BETWEEN w.starts AND w.deadline
      AND (s.value->w.preference) @> jsonb_build_array(extract(day from local_time)::int)
      AND NOT EXISTS (SELECT FROM notification_reminder_runs r WHERE r.cycle_month_id=m.id
        AND r.kind=w.kind AND r.local_day=local_time::date)
    ORDER BY m.id,w.kind FOR UPDATE OF m SKIP LOCKED`, [now]);
  let scheduled = 0;
  for (const month of rows) {
    const claim = await client.query(`INSERT INTO notification_reminder_runs VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING kind`, [month.id,month.kind,month.day]);
    if (!claim.rows.length) continue;
    await enqueueActivity(client, {
      type: month.kind + "_REMINDER", cycleId: month.cycle_id, cycleMonthId: month.id,
      metadata: { deadline: month.deadline, day: month.day },
    });
    if (month.kind === "DECLARATION") await remindBorrowers(client, month);
    scheduled++;
  }
  return scheduled;
}

export function startReminders() {
  let timer, stopped = false;
  async function check() {
    try {
      await withTransaction(client => scheduleReminders(client));
    } catch (error) {
      console.warn("Notification reminder scheduling failed", error.code || error.name);
    } finally {
      if (!stopped) timer = setTimeout(check, 60000 + Math.random() * 5000).unref();
    }
  }
  void check();
  return () => { stopped = true; clearTimeout(timer); };
}

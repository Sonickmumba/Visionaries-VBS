import { conflict } from "../utils/httpError.js";
import { audit } from "./auditService.js";

// Called inside the ledger reversal transaction. Serialize with closing first,
// then take the same penalty row lock as payments, waivers and conversions.
export async function reversePenaltyPayment(client, payment, { postedBy, reason, req }) {
  if (payment.source_table !== "penalties" || !payment.source_id || !payment.cycle_member_id) {
    throw conflict("Payment has no verified penalty link. Review the ledger.");
  }
  const { rows: [before] } = await client.query(
    `SELECT p.* FROM penalties p JOIN cycles c ON c.id=p.cycle_id
     WHERE p.id=$1 AND p.cycle_id=$2 AND p.cycle_member_id=$3
       AND c.status='ACTIVE' FOR UPDATE OF p FOR SHARE OF c`,
    [payment.source_id, payment.cycle_id, payment.cycle_member_id]
  );
  if (!before || !["PAID", "PARTIALLY_PAID"].includes(before.status) || before.converted_loan_disbursement_id) {
    throw conflict("Only payments on paid or partially paid penalties in an active cycle can be reversed.");
  }

  // A separate statement sees payments committed while waiting for the lock.
  // Use the member/type index and exact NUMERIC sums. Never overwrite a mismatch.
  const { rows: [after] } = await client.query(
    `WITH live AS (
       SELECT t.id,t.amount,t.posted_at,m.month_number
       FROM ledger_transactions t JOIN cycle_months m ON m.id=t.cycle_month_id AND m.cycle_id=t.cycle_id
       WHERE t.cycle_member_id=$1 AND t.transaction_type='PENALTY_PAYMENT'
         AND t.source_table='penalties' AND t.source_id=$2 AND NOT t.is_reversal
         AND t.cycle_id=$4
         AND (t.id=$3 OR NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=t.id))
     ), payments AS (
       SELECT sum(amount) AS paid,
         coalesce(sum(amount) FILTER (WHERE id<>$3),0) AS remaining,
         bool_or(id=$3 AND amount>0) AS found,
         (SELECT id FROM live WHERE id<>$3 ORDER BY month_number DESC,posted_at DESC,id DESC LIMIT 1) AS latest
       FROM live
     )
     UPDATE penalties p SET amount_paid=x.remaining, payment_ledger_transaction_id=x.latest,
       status=CASE WHEN x.remaining=0 THEN 'ASSESSED' ELSE 'PARTIALLY_PAID' END::penalty_status,
       updated_at=now()
     FROM payments x WHERE p.id=$2 AND x.found AND x.paid=p.amount_paid
       AND x.remaining>=0 AND p.amount_paid<=p.amount_assessed
       AND (p.status='PAID')=(p.amount_paid=p.amount_assessed)
     RETURNING p.*`,
    [payment.cycle_member_id, before.id, payment.id, payment.cycle_id]
  );
  if (!after) throw conflict("Penalty payments do not match the register. Reconcile before reversing.");
  await audit(client, {
    actorUserId: postedBy, action: "REVERSE", entityTable: "penalties", entityId: before.id,
    beforeData: before, afterData: { ...after, reversed_payment_id: payment.id }, reason, req,
  });
}

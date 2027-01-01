// The register is current. Rebuild a month's opening, receipts and closing
// from later linked instalments so a new payment cannot rewrite an old report.
// Same-month historical payments may predate source links.
function periodQuery(memberOnly = false) {
  const cycle = memberOnly ? "(SELECT cycle_id FROM cycle_members WHERE id=$1)" : "$1";
  return `WITH period AS (
  SELECT month_number FROM cycle_months WHERE cycle_id=${cycle} AND id=$2
), receipts AS (
  SELECT t.source_id,
    sum(t.amount) FILTER (WHERE m.month_number=period.month_number) AS received,
    sum(t.amount) FILTER (WHERE m.month_number>period.month_number) AS later
  FROM ledger_transactions t JOIN cycle_months m ON m.id=t.cycle_month_id CROSS JOIN period
  WHERE t.cycle_id=${cycle} ${memberOnly ? "AND t.cycle_member_id=$1" : ""} AND t.source_table='penalties' AND t.transaction_type='PENALTY_PAYMENT'
    AND NOT t.is_reversal AND m.month_number>=period.month_number
    AND NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=t.id)
  GROUP BY t.source_id
), balances AS (
  SELECT p.id,p.cycle_member_id,p.cycle_id,p.cycle_month_id,p.penalty_type_id,p.assessed_at,
    p.amount_assessed AS original_amount,p.amount_paid-coalesce(r.later,0) AS paid_to_date,
    coalesce(r.received,0) AS received, origin.month_number=period.month_number AS new_charge,
    p.status AS current_status
  FROM penalties p JOIN cycle_months origin ON origin.id=p.cycle_month_id CROSS JOIN period
  LEFT JOIN receipts r ON r.source_id=p.id
  WHERE p.cycle_id=${cycle} ${memberOnly ? "AND p.cycle_member_id=$1" : ""} AND origin.month_number<=period.month_number
), period_penalties AS (
  SELECT b.*,
    CASE WHEN new_charge THEN original_amount ELSE 0 END AS amount_assessed,
    CASE WHEN new_charge THEN paid_to_date ELSE received END AS amount_paid,
    CASE WHEN new_charge THEN 0 ELSE original_amount-paid_to_date+received END AS opening_due,
    CASE WHEN current_status IN ('REVERSED','WAIVED','CONVERTED_TO_LOAN') THEN 0
         ELSE original_amount-paid_to_date END AS outstanding_amount,
    CASE WHEN current_status IN ('REVERSED','WAIVED','CONVERTED_TO_LOAN') THEN current_status
         WHEN paid_to_date=0 THEN 'ASSESSED' WHEN paid_to_date=original_amount THEN 'PAID'
         ELSE 'PARTIALLY_PAID' END AS status
  FROM balances b
  WHERE new_charge OR (current_status NOT IN ('REVERSED','WAIVED','CONVERTED_TO_LOAN')
    AND original_amount-paid_to_date+received>0)
)`;

}
export const periodPenalties = periodQuery();

// A conversion or waiver settles only the unpaid portion. Keep the original
// assessment for audit, but exclude reversals from effective totals.
const remainder = "greatest(p.amount_assessed-p.amount_paid,0)";
export const due = `CASE WHEN p.status IN ('ASSESSED','PARTIALLY_PAID') THEN ${remainder} ELSE 0 END`;
const waived = `CASE WHEN p.status='WAIVED' THEN ${remainder} ELSE 0 END`;
const converted = `CASE WHEN p.status='CONVERTED_TO_LOAN' THEN ${remainder} ELSE 0 END`;

export const penaltySummary = `
  coalesce(sum(p.amount_assessed) FILTER (WHERE p.status<>'REVERSED'),0) AS assessed,
  coalesce(sum(p.amount_paid) FILTER (WHERE p.status<>'REVERSED'),0) AS paid,
  coalesce(sum(${waived}),0) AS waived,
  coalesce(sum(${converted}),0) AS converted,
  coalesce(sum(${due}),0) AS outstanding`;

export function penaltyColumns(period) {
  return `${waived} AS waived_amount, ${converted} AS converted_amount,
    ${period ? "p.outstanding_amount" : due} AS outstanding_amount`;
}

export const memberPenaltyBalance = `(SELECT sum(${due}) FROM penalties p WHERE p.cycle_member_id=$1)`;
export const periodMemberBalance = `(${periodQuery(true)}
  SELECT sum(outstanding_amount) FROM period_penalties WHERE cycle_member_id=$1)`;

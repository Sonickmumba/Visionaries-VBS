import { query } from "../db/pool.js";

// Access is checked by the member ledger route before reading closing records.
export async function monthlyBalances(memberId) {
  const { rows } = await query(
    `SELECT cm.month_number, s.cycle_month_id, s.savings_brought_forward,
       s.savings_deposit, s.savings_interest, s.accumulated_savings_carried_forward,
       s.exact_savings_interest, s.exact_accumulated_savings, s.loan_brought_forward,
       s.loan_interest_assessed, s.interest_repaid, s.principal_repaid, s.new_loan_amount,
       s.top_up_amount, s.converted_penalty_loan_amount, s.loan_carried_forward,
       s.exact_loan_interest, s.exact_loan_balance
     FROM member_monthly_snapshots s JOIN cycle_months cm ON cm.id=s.cycle_month_id
     WHERE s.cycle_member_id=$1 ORDER BY cm.month_number DESC`, [memberId]);
  return rows;
}

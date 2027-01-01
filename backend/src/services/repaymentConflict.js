import { rounded } from "./precision.js";
import { conflict } from "../utils/httpError.js";

// Only diagnose a rejected write after rollback. The trigger remains authoritative.
// A competing posting may change the balance between rejection and this read.
export async function repaymentConflict(error, query, attempt) {
  if (error.code !== "VB002" || !attempt) return error;
  const code = "REPAYMENT_EXCESS";
  try {
    const { rows } = await query(
      `SELECT COALESCE(SUM(CASE WHEN t.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
         THEN -t.amount ELSE t.amount END),0) AS outstanding
       FROM ledger_transactions t
       WHERE t.cycle_member_id=$1 AND NOT t.is_reversal
         AND t.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN',
           'LOAN_INTEREST_ASSESSMENT','PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT')
         AND NOT EXISTS (SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id=t.id)`,
      [attempt.cycleMemberId]
    );
    const requested = rounded(attempt.principalAmount).plus(rounded(attempt.interestAmount));
    const balance = rounded(rows[0].outstanding);
    const excess = requested.minus(balance);
    if (balance.isNegative() || !excess.gt(0)) {
      return conflict("Repayment rejected. The current balance needs review. Refresh the loan statement before retrying.", { code });
    }
    const details = { code, requested: requested.toFixed(2), balance: balance.toFixed(2), excess: excess.toFixed(2) };
    return conflict(
      `Nothing posted. The combined repayment of K${details.requested} exceeds the latest loan balance of K${details.balance} by K${details.excess}. Check the receipt and loan statement before retrying.`,
      details
    );
  } catch {
    return conflict("Repayment exceeded the loan balance. Nothing posted. Refresh the loan statement before retrying.", { code });
  }
}

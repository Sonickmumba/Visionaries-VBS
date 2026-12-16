import { accrue, currencyPolicy, decimal, precise } from "./precision.js";
import { loanBase, classifyBorrowing, money, roundingPolicyFromCycle } from "./finance.js";

export function emptyClosingSums() {
  return {
    savingsResidual: "0",
    loanResidual: "0",
    savingsDeposit: 0,
    savingsInterest: 0,
    newLoan: 0,
    originalLoan: 0,
    topUp: 0,
    convertedPenaltyLoan: 0,
    principalRepaid: 0,
    loanInterestAssessed: 0,
    interestRepaid: 0,
    commonInterestAssessed: 0,
    commonInterestPaid: 0,
    penaltiesAssessed: 0,
    penaltiesPaid: 0,
    penaltiesConverted: 0,
  };
}

// Ledger columns already contain only ngwee. Keep sub-ngwee adjustments as strings.
function normalizeSums(row = {}) {
  return {
    savingsResidual: row.savings_residual ?? "0",
    loanResidual: row.loan_residual ?? "0",
    savingsDeposit: Number(row.savings_deposit ?? 0),
    savingsInterest: Number(row.savings_interest ?? 0),
    newLoan: Number(row.new_loan ?? 0),
    originalLoan: Number(row.original_loan ?? 0),
    topUp: Number(row.top_up ?? 0),
    convertedPenaltyLoan: Number(row.converted_penalty_loan ?? 0),
    principalRepaid: Number(row.principal_repaid ?? 0),
    loanInterestAssessed: Number(row.loan_interest_assessed ?? 0),
    interestRepaid: Number(row.interest_repaid ?? 0),
    commonInterestAssessed: Number(row.common_interest_assessed ?? 0),
    commonInterestPaid: Number(row.common_interest_paid ?? 0),
    penaltiesAssessed: Number(row.penalties_assessed ?? 0),
    penaltiesPaid: Number(row.penalties_paid ?? 0),
    penaltiesConverted: Number(row.penalties_converted ?? 0),
  };
}

const aggregateColumns = `COALESCE(SUM(CASE WHEN lt.transaction_type = 'SAVINGS_DEPOSIT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS savings_deposit,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'SAVINGS_INTEREST' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS savings_interest,
       COALESCE(SUM(CASE WHEN lt.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN') AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS new_loan,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'LOAN_DISBURSEMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS original_loan,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'LOAN_TOP_UP' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS top_up,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'CONVERTED_PENALTY_LOAN' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS converted_penalty_loan,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'PRINCIPAL_REPAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS principal_repaid,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'LOAN_INTEREST_ASSESSMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS loan_interest_assessed,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'LOAN_INTEREST_REPAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS interest_repaid,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'COMMON_INTEREST_ASSESSMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS common_interest_assessed,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'COMMON_INTEREST_PAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS common_interest_paid,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'PENALTY_ASSESSMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS penalties_assessed,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'PENALTY_PAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS penalties_paid,
       COALESCE(SUM(CASE WHEN lt.transaction_type = 'CONVERTED_PENALTY_LOAN' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS penalties_converted`;

// Aggregate fractions independently: joining individual snapshots to ledger
// entries would multiply amounts for months with more than one transaction.
const residuals = `SELECT r.cycle_member_id, SUM(r.savings_residual) AS savings_residual,
      SUM(r.loan_residual) AS loan_residual
    FROM monthly_interest_residuals r
    JOIN cycle_months cm ON cm.id = r.cycle_month_id
    JOIN cycle_months chosen ON chosen.id = $2 AND chosen.cycle_id = r.cycle_id
    WHERE r.cycle_id = $1 AND cm.month_number < chosen.month_number
    GROUP BY r.cycle_member_id`;

// One indexed scan separates opening history and current activity for all members.
export async function closingBalances(client, { cycleId, cycleMonthId }) {
  const query = typeof client === "function" ? client : client.query.bind(client);
  const { rows } = await query(
    `WITH activity AS (SELECT lt.cycle_member_id, cm.month_number = chosen.month_number AS current_month,
       ${aggregateColumns}
     FROM ledger_transactions lt
     JOIN cycle_months cm ON cm.id = lt.cycle_month_id
     JOIN cycle_months chosen ON chosen.id = $2 AND chosen.cycle_id = lt.cycle_id
     LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
     WHERE lt.cycle_id=$1 AND NOT lt.is_reversal AND lt.cycle_member_id IS NOT NULL
       AND cm.month_number <= chosen.month_number
     GROUP BY lt.cycle_member_id, (cm.month_number = chosen.month_number))
     SELECT activity.*, CASE WHEN NOT current_month THEN fractions.savings_residual END AS savings_residual,
       CASE WHEN NOT current_month THEN fractions.loan_residual END AS loan_residual
     FROM activity LEFT JOIN (${residuals}) fractions USING (cycle_member_id)`,
    [cycleId,cycleMonthId]);
  const balances = new Map();
  for (const row of rows) {
    const pair = balances.get(row.cycle_member_id) || {};
    pair[row.current_month ? "current" : "previous"] = normalizeSums(row);
    balances.set(row.cycle_member_id, pair);
  }
  return id => {
    const pair = balances.get(id);
    return { previous: pair?.previous || emptyClosingSums(), current: pair?.current || emptyClosingSums() };
  };
}

export async function getClosingLedgerSums(client, { cycleId, cycleMemberId, cycleMonthId, scope }) {
  const query = typeof client === "function" ? client : client.query.bind(client);
  const previous = scope === "previous";
  const result = await query(
    `WITH activity AS (
       SELECT ${aggregateColumns}
       FROM ledger_transactions lt
       JOIN cycle_months cm ON cm.id = lt.cycle_month_id
       LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
       WHERE lt.cycle_id = $1 AND lt.cycle_member_id = $3 AND lt.is_reversal = FALSE
         AND cm.month_number ${previous ? "<" : "="} (SELECT month_number FROM cycle_months WHERE id = $2)
     )
     SELECT * FROM activity LEFT JOIN (${residuals}) fractions ON fractions.cycle_member_id = $3 AND ${previous ? "TRUE" : "FALSE"}`,
    [cycleId, cycleMonthId, cycleMemberId]
  );
  return normalizeSums(result.rows[0]);
}

export function calculateMemberMonthlyClosing({
  cycle,
  declarationStatus,
  previous = emptyClosingSums(),
  current = emptyClosingSums(),
}) {
  const roundingPolicy = currencyPolicy(roundingPolicyFromCycle(cycle));
  const savingsOpening = decimal(previous.savingsDeposit).plus(previous.savingsInterest)
    .plus(previous.savingsResidual ?? 0);
  const loanOpening = decimal(previous.newLoan).plus(previous.loanInterestAssessed)
    .minus(previous.principalRepaid).minus(previous.interestRepaid).plus(previous.loanResidual ?? 0);
  const savings = accrue(savingsOpening.plus(current.savingsDeposit),
    cycle.savings_interest_rate, roundingPolicy, previous.savingsResidual);
  const loan = accrue(loanBase(loanOpening, current.newLoan, current.principalRepaid, current.interestRepaid),
    cycle.loan_interest_rate, roundingPolicy, previous.loanResidual);
  const cumulativeBorrowed = money(decimal(previous.newLoan).plus(current.newLoan), roundingPolicy);
  const compliance = classifyBorrowing(cumulativeBorrowed, cycle.minimum_borrowing_amount);

  return {
    declarationStatus,
    borrowingStatus: compliance.status,
    borrowingShortfall: compliance.shortfall,
    exact: {
      savingsBroughtForward: precise(savingsOpening),
      savingsInterest: savings.interest,
      accumulatedSavings: savings.closing,
      loanBroughtForward: precise(loanOpening),
      loanInterest: loan.interest,
      loanBalance: loan.closing,
    },
    savingsBroughtForward: money(savingsOpening, roundingPolicy),
    savingsDeposit: current.savingsDeposit,
    savingsInterest: savings.posting,
    accumulatedSavingsCarriedForward: money(savings.closing, roundingPolicy),
    cumulativeSavingsPrincipal: money(decimal(previous.savingsDeposit).plus(current.savingsDeposit), roundingPolicy),
    loanBroughtForward: money(loanOpening, roundingPolicy),
    newLoanAmount: current.originalLoan,
    topUpAmount: current.topUp,
    convertedPenaltyLoanAmount: current.convertedPenaltyLoan,
    loanInterestAssessed: loan.posting,
    principalRepaid: current.principalRepaid,
    interestRepaid: current.interestRepaid,
    loanCarriedForward: money(loan.closing, roundingPolicy),
    cumulativeBorrowedAmount: cumulativeBorrowed,
    commonInterestCharge: current.commonInterestAssessed,
    commonInterestPaid: current.commonInterestPaid,
    penaltiesAssessed: current.penaltiesAssessed,
    penaltiesPaid: current.penaltiesPaid,
    penaltiesConvertedToLoan: current.penaltiesConverted,
  };
}

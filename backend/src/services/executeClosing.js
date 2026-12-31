import { decimal } from "./precision.js";
import { lockInterestCycle } from "./interestGuard.js";
import { insertRows } from "../db/batch.js";
import { conflict } from "../utils/httpError.js";
import { audit } from "./auditService.js";
import { postCommonInterestRun } from "./commonInterestService.js";
import { postLedgerBatch } from "./ledgerService.js";
import { enqueueActivity } from "./notificationOutbox.js";
import { calculateMemberMonthlyClosing, closingBalances } from "./monthlyClosingService.js";

export async function executeClosing(client, req) {
  await lockInterestCycle(client, req.body.cycleId);
  const { rows: [month] } = await client.query(
    "SELECT status FROM cycle_months WHERE id = $1 AND cycle_id = $2 FOR UPDATE",
    [req.body.cycleMonthId, req.body.cycleId]
  );
  if (!month || month.status === "LOCKED") throw conflict("Month is unavailable or locked");
  const cycle = (await client.query("SELECT * FROM cycles WHERE id = $1", [req.body.cycleId])).rows[0];
  const runNumberResult = await client.query("SELECT COALESCE(MAX(run_number),0) + 1 AS next FROM monthly_closing_runs WHERE cycle_month_id = $1", [req.body.cycleMonthId]);
  const run = (await client.query(
    `INSERT INTO monthly_closing_runs (cycle_id, cycle_month_id, run_number, started_by)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [req.body.cycleId, req.body.cycleMonthId, runNumberResult.rows[0].next, req.user.id]
  )).rows[0];
  await audit(client, {
    actorUserId: req.user.id,
    action: "CREATE",
    entityTable: "monthly_closing_runs",
    entityId: run.id,
    afterData: run,
    reason: "Monthly closing started",
    req,
  });

  const activeMembers = await client.query(
    `SELECT cm.id AS cycle_member_id, d.id AS declaration_id, d.status AS declaration_status,
            posted.savings, posted.loans
     FROM cycle_members cm
     LEFT JOIN declarations d ON d.cycle_member_id = cm.id AND d.cycle_month_id = $2
     LEFT JOIN (
       SELECT lt.cycle_member_id,
              max(lt.id::text) FILTER (WHERE lt.transaction_type = 'SAVINGS_INTEREST') AS savings,
              max(lt.id::text) FILTER (WHERE lt.transaction_type = 'LOAN_INTEREST_ASSESSMENT') AS loans
       FROM ledger_transactions lt
       WHERE lt.cycle_id = $1 AND lt.cycle_month_id = $2 AND NOT lt.is_reversal
         AND lt.transaction_type IN ('SAVINGS_INTEREST', 'LOAN_INTEREST_ASSESSMENT')
         AND NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id = lt.id)
       GROUP BY lt.cycle_member_id
     ) posted ON posted.cycle_member_id = cm.id
     WHERE cm.cycle_id = $1 AND participates_in_month(cm.id,cm.status,$2::uuid)`,
    [req.body.cycleId, req.body.cycleMonthId]
  );

  const penaltyType = (await client.query("SELECT * FROM penalty_types WHERE cycle_id = $1 AND code = 'FAILURE_TO_DECLARE' LIMIT 1", [req.body.cycleId])).rows[0];
  const assessed = penaltyType ? await client.query(
    `SELECT cycle_member_id FROM penalties WHERE cycle_month_id=$1 AND penalty_type_id=$2 AND status <> 'WAIVED'`,
    [req.body.cycleMonthId, penaltyType.id]) : { rows: [] };
  const alreadyAssessed = new Set(assessed.rows.map(row => row.cycle_member_id));
  const missed = penaltyType ? activeMembers.rows.filter(member =>
    (!member.declaration_id || member.declaration_status === "MISSED") &&
    !alreadyAssessed.has(member.cycle_member_id)) : [];
  const penaltyIds = await postLedgerBatch(client, missed.map(member => ({
    cycleId: req.body.cycleId,
    cycleMonthId: req.body.cycleMonthId,
    cycleMemberId: member.cycle_member_id,
    transactionType: "PENALTY_ASSESSMENT",
    amount: penaltyType.amount,
    description: "Failure to declare penalty",
    sourceTable: "monthly_closing_runs",
    sourceId: run.id,
    postedBy: req.user.id,
    entries: [
      { accountType: "PENALTY", debit: penaltyType.amount },
      { accountType: "ADJUSTMENT", credit: penaltyType.amount },
    ],
  })));
  await insertRows(client, `INSERT INTO penalties
    (cycle_id, cycle_month_id, cycle_member_id, penalty_type_id, declaration_id,
     amount_assessed, assessed_by, assessment_ledger_transaction_id, notes)`,
    missed.map((member,index) => [
      req.body.cycleId,
      req.body.cycleMonthId,
      member.cycle_member_id,
      penaltyType.id,
      member.declaration_id || null,
      penaltyType.amount,
      req.user.id,
      penaltyIds[index],
      "Auto-assessed during monthly closing",
    ]));
  const initial = await closingBalances(client, req.body);
  const interest = [];
  const calculations = new Map();
  for (const member of activeMembers.rows) {
    const { previous, current } = initial(member.cycle_member_id);
    const calculation = calculateMemberMonthlyClosing({
      cycle,
      declarationStatus: member.declaration_status || "MISSED",
      previous,
      current,
    });

    calculations.set(member.cycle_member_id, calculation);
    if (calculation.savingsInterest > 0 && !member.savings) {
      interest.push({
        cycleId: req.body.cycleId,
        cycleMonthId: req.body.cycleMonthId,
        cycleMemberId: member.cycle_member_id,
        transactionType: "SAVINGS_INTEREST",
        amount: calculation.savingsInterest,
        description: "Monthly savings interest",
        sourceTable: "monthly_closing_runs",
        sourceId: run.id,
        postedBy: req.user.id,
        entries: [
          { accountType: "SAVINGS_INTEREST", debit: calculation.savingsInterest },
          { accountType: "ADJUSTMENT", credit: calculation.savingsInterest },
        ],
      });
    }

    if (calculation.loanInterestAssessed > 0 && !member.loans) {
      interest.push({
        cycleId: req.body.cycleId,
        cycleMonthId: req.body.cycleMonthId,
        cycleMemberId: member.cycle_member_id,
        transactionType: "LOAN_INTEREST_ASSESSMENT",
        amount: calculation.loanInterestAssessed,
        description: "Monthly loan interest",
        sourceTable: "monthly_closing_runs",
        sourceId: run.id,
        postedBy: req.user.id,
        entries: [
          { accountType: "LOAN_INTEREST", debit: calculation.loanInterestAssessed },
          { accountType: "ADJUSTMENT", credit: calculation.loanInterestAssessed },
        ],
      });
    }
  }

  const postingIds = await postLedgerBatch(client, interest);
  const postings = new Map(activeMembers.rows.map(member => [member.cycle_member_id, member]));
  interest.forEach((posting, index) => {
    const key = posting.transactionType === "SAVINGS_INTEREST" ? "savings" : "loans";
    postings.get(posting.cycleMemberId)[key] = postingIds[index];
  });
  const commonInterest = await postCommonInterestRun(client, {
    cycleId: req.body.cycleId,
    cycleMonthId: req.body.cycleMonthId,
    allocationMethod: req.body.allocationMethod,
    userId: req.user.id,
    req,
    allowExisting: true,
  });

  const finalBalances = await closingBalances(client, req.body);
  const snapshotRows = activeMembers.rows.map(member => {
    // Only interest postings were added since the first read. Keep the exact
    // projection and pair it with the amounts actually present on the ledger.
    const { current } = finalBalances(member.cycle_member_id);
    const calculation = calculations.get(member.cycle_member_id);
    return [
      req.body.cycleId,
      req.body.cycleMonthId,
      member.cycle_member_id,
      run.id,
      calculation.declarationStatus,
      calculation.borrowingStatus,
      calculation.savingsBroughtForward,
      calculation.savingsDeposit,
      current.savingsInterest,
      calculation.accumulatedSavingsCarriedForward,
      calculation.cumulativeSavingsPrincipal,
      calculation.loanBroughtForward,
      calculation.newLoanAmount,
      calculation.topUpAmount,
      calculation.convertedPenaltyLoanAmount,
      current.loanInterestAssessed,
      calculation.principalRepaid,
      calculation.interestRepaid,
      calculation.loanCarriedForward,
      calculation.cumulativeBorrowedAmount,
      calculation.borrowingShortfall,
      current.commonInterestAssessed,
      calculation.commonInterestPaid,
      calculation.penaltiesAssessed,
      calculation.penaltiesPaid,
      calculation.penaltiesConvertedToLoan,
      calculation.exact.savingsInterest,
      calculation.exact.accumulatedSavings,
      calculation.exact.loanInterest,
      calculation.exact.loanBalance,
      member.savings,
      member.loans,
    ];
  });
  const snapshots = await insertRows(client,
    `INSERT INTO member_monthly_snapshots
        (cycle_id, cycle_month_id, cycle_member_id, monthly_closing_run_id, declaration_status,
         borrowing_compliance_status, savings_brought_forward, savings_deposit, savings_interest,
         accumulated_savings_carried_forward, cumulative_savings_principal, loan_brought_forward,
         new_loan_amount, top_up_amount, converted_penalty_loan_amount, loan_interest_assessed,
         principal_repaid, interest_repaid, loan_carried_forward, cumulative_borrowed_amount,
         borrowing_shortfall, common_interest_charge, common_interest_paid, penalties_assessed,
         penalties_paid, penalties_converted_to_loan,
         exact_savings_interest, exact_accumulated_savings, exact_loan_interest, exact_loan_balance, savings_posting_id, loan_posting_id)`, snapshotRows,
    `ON CONFLICT (cycle_month_id, cycle_member_id) DO UPDATE SET
         monthly_closing_run_id = EXCLUDED.monthly_closing_run_id,
         declaration_status = EXCLUDED.declaration_status,
         borrowing_compliance_status = EXCLUDED.borrowing_compliance_status,
         savings_brought_forward = EXCLUDED.savings_brought_forward,
         savings_deposit = EXCLUDED.savings_deposit,
         savings_interest = EXCLUDED.savings_interest,
         accumulated_savings_carried_forward = EXCLUDED.accumulated_savings_carried_forward,
         cumulative_savings_principal = EXCLUDED.cumulative_savings_principal,
         loan_brought_forward = EXCLUDED.loan_brought_forward,
         new_loan_amount = EXCLUDED.new_loan_amount,
         top_up_amount = EXCLUDED.top_up_amount,
         converted_penalty_loan_amount = EXCLUDED.converted_penalty_loan_amount,
         loan_interest_assessed = EXCLUDED.loan_interest_assessed,
         principal_repaid = EXCLUDED.principal_repaid,
         interest_repaid = EXCLUDED.interest_repaid,
         loan_carried_forward = EXCLUDED.loan_carried_forward,
         cumulative_borrowed_amount = EXCLUDED.cumulative_borrowed_amount,
         borrowing_shortfall = EXCLUDED.borrowing_shortfall,
         common_interest_charge = EXCLUDED.common_interest_charge,
         common_interest_paid = EXCLUDED.common_interest_paid,
         penalties_assessed = EXCLUDED.penalties_assessed,
         penalties_paid = EXCLUDED.penalties_paid,
         penalties_converted_to_loan = EXCLUDED.penalties_converted_to_loan,
         exact_savings_interest = EXCLUDED.exact_savings_interest,
         exact_accumulated_savings = EXCLUDED.exact_accumulated_savings,
         exact_loan_interest = EXCLUDED.exact_loan_interest,
         exact_loan_balance = EXCLUDED.exact_loan_balance,
         savings_posting_id = EXCLUDED.savings_posting_id,
         loan_posting_id = EXCLUDED.loan_posting_id
       RETURNING *`);

  const monthLedgerTotals = (await client.query(
    `SELECT
      COALESCE(SUM(CASE WHEN lt.transaction_type = 'SOCIAL_FUND_PAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS social_fund,
      COALESCE(SUM(CASE WHEN lt.transaction_type = 'MEMBERSHIP_FEE_PAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS membership_fees
     FROM ledger_transactions lt
     LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
     WHERE lt.cycle_id = $1
       AND lt.cycle_month_id = $2
       AND lt.is_reversal = FALSE`,
    [req.body.cycleId, req.body.cycleMonthId]
  )).rows[0];

  const summary = (await client.query(
    `INSERT INTO cycle_month_summaries
      (cycle_id, cycle_month_id, monthly_closing_run_id, total_savings_deposits, total_savings_interest,
       total_accumulated_savings, total_social_fund, total_membership_fees,
       total_loans_issued, total_top_ups, total_converted_penalty_loans,
       total_principal_repaid, total_loan_interest_assessed, total_loan_interest_repaid,
       total_outstanding_loans, total_pool_contributions, unborrowed_money, common_interest_pool,
       total_common_interest_charged, total_common_interest_paid,
       total_penalties_assessed, total_penalties_paid, total_penalties_converted,
         exact_savings_interest, exact_accumulated_savings, exact_loan_interest, exact_loan_balance)
     SELECT $1,$2,$3,
       COALESCE(SUM(savings_deposit),0), COALESCE(SUM(savings_interest),0),
       COALESCE(SUM(accumulated_savings_carried_forward),0), $4, $5,
       COALESCE(SUM(new_loan_amount),0), COALESCE(SUM(top_up_amount),0),
       COALESCE(SUM(converted_penalty_loan_amount),0), COALESCE(SUM(principal_repaid),0),
       COALESCE(SUM(loan_interest_assessed),0), COALESCE(SUM(interest_repaid),0),
       COALESCE(SUM(loan_carried_forward),0), $6, $7, $8, COALESCE(SUM(common_interest_charge),0),
       COALESCE(SUM(common_interest_paid),0), COALESCE(SUM(penalties_assessed),0),
       COALESCE(SUM(penalties_paid),0), COALESCE(SUM(penalties_converted_to_loan),0),
       SUM(exact_savings_interest), SUM(exact_accumulated_savings), SUM(exact_loan_interest), SUM(exact_loan_balance)
     FROM member_monthly_snapshots WHERE cycle_month_id = $2
     ON CONFLICT (cycle_month_id) DO UPDATE SET
       monthly_closing_run_id = EXCLUDED.monthly_closing_run_id,
       total_savings_deposits = EXCLUDED.total_savings_deposits,
       total_savings_interest = EXCLUDED.total_savings_interest,
       total_accumulated_savings = EXCLUDED.total_accumulated_savings,
       total_social_fund = EXCLUDED.total_social_fund,
       total_membership_fees = EXCLUDED.total_membership_fees,
       total_loans_issued = EXCLUDED.total_loans_issued,
       total_top_ups = EXCLUDED.total_top_ups,
       total_converted_penalty_loans = EXCLUDED.total_converted_penalty_loans,
       total_principal_repaid = EXCLUDED.total_principal_repaid,
       total_loan_interest_assessed = EXCLUDED.total_loan_interest_assessed,
       total_loan_interest_repaid = EXCLUDED.total_loan_interest_repaid,
       total_outstanding_loans = EXCLUDED.total_outstanding_loans,
       total_pool_contributions = EXCLUDED.total_pool_contributions,
       unborrowed_money = EXCLUDED.unborrowed_money,
       common_interest_pool = EXCLUDED.common_interest_pool,
       total_common_interest_charged = EXCLUDED.total_common_interest_charged,
       total_common_interest_paid = EXCLUDED.total_common_interest_paid,
       total_penalties_assessed = EXCLUDED.total_penalties_assessed,
       total_penalties_paid = EXCLUDED.total_penalties_paid,
       total_penalties_converted = EXCLUDED.total_penalties_converted,
         exact_savings_interest = EXCLUDED.exact_savings_interest,
         exact_accumulated_savings = EXCLUDED.exact_accumulated_savings,
         exact_loan_interest = EXCLUDED.exact_loan_interest,
         exact_loan_balance = EXCLUDED.exact_loan_balance
     RETURNING *`,
    [
      req.body.cycleId,
      req.body.cycleMonthId,
      run.id,
      Number(monthLedgerTotals.social_fund || 0),
      Number(monthLedgerTotals.membership_fees || 0),
      Number(commonInterest.run.total_pool_contributions || 0),
      Number(commonInterest.run.unborrowed_money || 0),
      Number(commonInterest.run.common_interest_pool || 0),
    ]
  )).rows[0];

  // Reconcile actual ledger-derived charges before approval or locking.
  // Throwing here rolls back the entire closing, including queued jobs.
  if (!decimal(summary.total_common_interest_charged).eq(commonInterest.run.common_interest_pool)) {
    throw conflict("Posted common-interest charges do not match the pool. Reconcile the assessments before closing.");
  }

  const approvedRun = (await client.query(
    "UPDATE monthly_closing_runs SET status = 'APPROVED', completed_at = now(), approved_by = $2, approved_at = now() WHERE id = $1 RETURNING *",
    [run.id, req.user.id]
  )).rows[0];
  if (req.body.lock) {
    await client.query("UPDATE cycle_months SET status = 'LOCKED', locked_at = now(), locked_by = $2 WHERE id = $1", [req.body.cycleMonthId, req.user.id]);
  }
  await audit(client, {
    actorUserId: req.user.id,
    action: "APPROVE",
    entityTable: "monthly_closing_runs",
    entityId: run.id,
    afterData: { ...approvedRun, summaryId: summary.id, snapshots: snapshots.length, locked: req.body.lock },
    reason: req.body.lock ? "Monthly closing approved and month locked" : "Monthly closing approved",
    req,
  });
  const result = { run: approvedRun, summary, snapshots, commonInterest };
  await enqueueActivity(client, {
    type: "MONTHLY_CLOSING_COMPLETED",
    title: "Monthly closing completed",
    message: req.body.lock ? "Monthly closing was completed and the month was locked." : "Monthly closing was completed.",
    cycleId: result.run?.cycle_id,
    cycleMonthId: result.run?.cycle_month_id,
    sourceTable: "monthly_closing_runs",
    sourceId: result.run?.id,
    actionUrl: "reports:cycle-closing",
    metadata: {
      locked: Boolean(req.body.lock),
      snapshots: result.snapshots?.length || 0,
      totalSavingsDeposits: result.summary?.total_savings_deposits,
      totalLoansIssued: result.summary?.total_loans_issued,
      totalCommonInterestCharged: result.summary?.total_common_interest_charged,
      totalPenaltiesAssessed: result.summary?.total_penalties_assessed,
    },
  });
  return result;
}

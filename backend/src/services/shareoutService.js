import { reconcileShareout } from "./shareoutReconciliation.js";
import { classifyEntitlements } from "./shareoutEntitlement.js";
import { reviewLedger } from "./interestReconciliation.js";
import { splitPool } from "./allocation.js";
import { accrue, currencyPolicy, decimal, precise } from "./precision.js";
import { money, roundingPolicyFromCycle } from "./finance.js";
import { randomUUID } from "node:crypto";
import { insertRows } from "../db/batch.js";
import { lockInterestCycle } from "./interestGuard.js";
import { postLedgerBatch } from "./ledgerService.js";
import { badRequest, conflict, notFound } from "../utils/httpError.js";

function runQuery(db) {
  return typeof db === "function" ? db : db.query.bind(db);
}

function memberName(row) {
  return `${row?.first_name || ""} ${row?.last_name || ""}`.trim() || "Member";
}

export function calculateSurplusMonth({ openingBalance, socialFundCollected, membershipCollected, penaltiesCollected, netPostedExpenses = 0, interestRate, roundingPolicy }) {
  const base = decimal(openingBalance).plus(socialFundCollected ?? 0)
    .plus(membershipCollected ?? 0).plus(penaltiesCollected ?? 0).minus(netPostedExpenses);
  const exact = accrue(base, base.lt(0) ? 0 : interestRate, roundingPolicy);
  return {
    netPostedExpenses: money(netPostedExpenses, roundingPolicy),
    exactOpening: precise(openingBalance, roundingPolicy),
    exactInterest: exact.interest,
    exactClosing: exact.closing,
    openingBalance: money(openingBalance, roundingPolicy),
    socialFundCollected: money(socialFundCollected, roundingPolicy),
    membershipCollected: money(membershipCollected, roundingPolicy),
    penaltiesCollected: money(penaltiesCollected, roundingPolicy),
    interestEarned: money(exact.interest, roundingPolicy),
    closingBalance: money(exact.closing, roundingPolicy),
  };
}

async function getCycle(db, cycleId) {
  const query = runQuery(db);
  const result = await query("SELECT * FROM cycles WHERE id = $1", [cycleId]);
  if (!result.rows[0]) throw notFound("Cycle not found");
  return result.rows[0];
}

async function getCycleMonths(db, cycleId) {
  const query = runQuery(db);
  const result = await query(
    `SELECT cm.*, mcr.id AS monthly_closing_run_id,
       CASE WHEN EXISTS (SELECT 1 FROM cycle_shareouts cs WHERE cs.cycle_id=$1 AND cs.status='POSTED')
            THEN gsm.penalties_collected END AS posted_penalty_basis
     FROM cycle_months cm
     LEFT JOIN group_surplus_months gsm ON gsm.cycle_month_id=cm.id
     LEFT JOIN cycle_month_summaries cms ON cms.cycle_month_id = cm.id
     LEFT JOIN monthly_closing_runs mcr ON mcr.id = cms.monthly_closing_run_id
     WHERE cm.cycle_id = $1
     ORDER BY cm.month_number`,
    [cycleId]
  );
  return result.rows;
}

async function getSurplusCollections(db, cycleId) {
  const query = runQuery(db);
  const result = await query(
    `SELECT * FROM (WITH receipts AS (
       SELECT t.cycle_month_id, t.cycle_member_id, p.cycle_month_id AS origin, t.amount
       FROM ledger_transactions t JOIN penalties p ON p.id=t.source_id AND p.cycle_id=t.cycle_id
         AND p.cycle_member_id=t.cycle_member_id
       WHERE t.cycle_id=$1 AND t.transaction_type='PENALTY_PAYMENT' AND t.source_table='penalties'
         AND t.cycle_month_id<>p.cycle_month_id AND NOT t.is_reversal
         AND NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=t.id)
     ), ledger AS (
       SELECT lt.cycle_month_id, lt.cycle_member_id,
         SUM(lt.amount) FILTER (WHERE transaction_type='SOCIAL_FUND_PAYMENT') AS social,
         SUM(lt.amount) FILTER (WHERE transaction_type='MEMBERSHIP_FEE_PAYMENT') AS membership,
         SUM(lt.amount) FILTER (WHERE transaction_type='GROUP_EXPENSE') AS expenses,
         SUM(lt.amount) FILTER (WHERE transaction_type='PENALTY_ASSESSMENT') AS assessed,
         SUM(lt.amount) FILTER (WHERE transaction_type='PENALTY_PAYMENT') AS paid,
         SUM(lt.amount) FILTER (WHERE transaction_type='CONVERTED_PENALTY_LOAN') AS converted,
         SUM(lt.amount) FILTER (WHERE transaction_type='ADMIN_ADJUSTMENT') AS waived
       FROM ledger_transactions lt
       WHERE lt.cycle_id=$1 AND NOT lt.is_reversal
         AND (lt.transaction_type IN ('SOCIAL_FUND_PAYMENT','MEMBERSHIP_FEE_PAYMENT',
              'GROUP_EXPENSE','PENALTY_ASSESSMENT','PENALTY_PAYMENT','CONVERTED_PENALTY_LOAN')
              OR (lt.transaction_type='ADMIN_ADJUSTMENT' AND lt.source_table='penalties'))
         AND NOT EXISTS (SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=lt.id)
       GROUP BY lt.cycle_month_id,lt.cycle_member_id
     ), register AS (
       SELECT cycle_month_id,cycle_member_id,
         SUM(amount_assessed) AS assessed, SUM(amount_paid) AS paid,
         SUM(amount_assessed-amount_paid) FILTER (WHERE status='CONVERTED_TO_LOAN') AS converted,
         SUM(amount_assessed-amount_paid) FILTER (WHERE status='WAIVED') AS waived,
         SUM(amount_assessed-amount_paid) FILTER (WHERE status IN ('ASSESSED','PARTIALLY_PAID')) AS due
       FROM penalties WHERE cycle_id=$1 AND status<>'REVERSED'
       GROUP BY cycle_month_id,cycle_member_id
     )
     , movements AS (
       -- Reconcile the lifetime register against its assessment month.
       -- Keep cash in the actual receipt month for the paid column.
       SELECT cycle_month_id,cycle_member_id,sum(amount) AS adjustment FROM (
         SELECT origin AS cycle_month_id,cycle_member_id,amount FROM receipts
         UNION ALL SELECT cycle_month_id,cycle_member_id,-amount FROM receipts
       ) changes GROUP BY cycle_month_id,cycle_member_id
     )
     SELECT cycle_month_id, COALESCE(SUM(l.social),0) AS social_fund_collected,
       COALESCE(SUM(l.membership),0) AS membership_collected,
       COALESCE(SUM(l.expenses),0) AS net_posted_expenses,
       COALESCE(SUM(l.assessed),0) AS penalties_collected,
       COALESCE(SUM(l.paid),0) AS paid, COALESCE(SUM(l.converted),0) AS converted,
       COALESCE(SUM(r.waived),0) AS waived, COALESCE(SUM(r.due),0) AS due,
       COUNT(*) FILTER (WHERE COALESCE(l.assessed,0)<>COALESCE(r.assessed,0)
         OR COALESCE(l.paid,0)+COALESCE(m.adjustment,0)<>COALESCE(r.paid,0)
         OR COALESCE(l.converted,0)<>COALESCE(r.converted,0)
         OR COALESCE(l.waived,0)<>COALESCE(r.waived,0)
         OR COALESCE(r.assessed,0)<>COALESCE(r.paid,0)+COALESCE(r.converted,0)
              +COALESCE(r.waived,0)+COALESCE(r.due,0)) AS mismatches
     FROM ledger l FULL JOIN register r USING(cycle_month_id,cycle_member_id)
     FULL JOIN movements m USING(cycle_month_id,cycle_member_id)
     GROUP BY cycle_month_id) AS monthly_collections`,
    [cycleId]
  );
  return new Map(result.rows.map((row) => [row.cycle_month_id, row]));
}

export async function calculateGroupSurplusSchedule(db, { cycleId, calculatedBy = null, persist = false }) {
  const query = runQuery(db);
  const cycle = await getCycle(db, cycleId);
  if (persist) {
    await lockInterestCycle({ query }, cycleId);
    const existingPosted = await query("SELECT id FROM cycle_shareouts WHERE cycle_id = $1 AND status = 'POSTED' LIMIT 1", [cycleId]);
    if (existingPosted.rows[0]) throw conflict("This cycle already has a posted shareout");
  }
  const months = await getCycleMonths(db, cycleId);
  const collections = await getSurplusCollections(db, cycleId);
  const roundingPolicy = currencyPolicy(roundingPolicyFromCycle(cycle));

  let openingBalance = 0;
  const rows = [];
  for (const month of months) {
    const collected = collections.get(month.id) || {};
    // Assessment-month basis. Payments and conversions settle the original
    // charge, and only the unpaid remainder of a partial waiver is excluded.
    // Preserve the saved basis when viewing previously posted cycles.
    const basis = month.posted_penalty_basis ?? decimal(collected.penalties_collected)
      .minus(collected.waived ?? 0).toFixed();
    const calculated = calculateSurplusMonth({
      openingBalance,
      socialFundCollected: collected.social_fund_collected,
      membershipCollected: collected.membership_collected,
      netPostedExpenses: collected.net_posted_expenses,
      penaltiesCollected: basis,
      interestRate: cycle.common_interest_rate,
      roundingPolicy,
    });
    const row = {
      cycle_id: cycle.id,
      cycle_month_id: month.id,
      monthly_closing_run_id: month.monthly_closing_run_id || null,
      month_number: month.month_number,
      interest_rate: cycle.common_interest_rate,
      ...calculated,
      // Legacy penaltiesCollected is the amount included in surplus, not receipts.
      penaltyBasis: calculated.penaltiesCollected,
      penaltyReview: {
        assessed: decimal(collected.penalties_collected).toFixed(),
        paid: decimal(collected.paid).toFixed(),
        converted: decimal(collected.converted).toFixed(),
        waived: decimal(collected.waived).toFixed(),
        due: decimal(collected.due).toFixed(),
        mismatches: Number(collected.mismatches ?? 0),
      },
    };
    rows.push(row);
    openingBalance = calculated.exactClosing;

    if (persist) {
      await query(
        `INSERT INTO group_surplus_months
          (cycle_id, cycle_month_id, monthly_closing_run_id, month_number, interest_rate,
           opening_balance, social_fund_collected, membership_collected, penalties_collected,
           net_posted_expenses, interest_earned, closing_balance, calculated_by, calculated_at, updated_at,
           exact_opening_balance, exact_interest_earned, exact_closing_balance)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now(),$14,$15,$16)
         ON CONFLICT (cycle_month_id) DO UPDATE SET
           monthly_closing_run_id = EXCLUDED.monthly_closing_run_id,
           month_number = EXCLUDED.month_number,
           interest_rate = EXCLUDED.interest_rate,
           exact_opening_balance = EXCLUDED.exact_opening_balance,
           exact_interest_earned = EXCLUDED.exact_interest_earned,
           exact_closing_balance = EXCLUDED.exact_closing_balance,
           opening_balance = EXCLUDED.opening_balance,
           social_fund_collected = EXCLUDED.social_fund_collected,
           membership_collected = EXCLUDED.membership_collected,
           penalties_collected = EXCLUDED.penalties_collected,
           net_posted_expenses = EXCLUDED.net_posted_expenses,
           interest_earned = EXCLUDED.interest_earned,
           closing_balance = EXCLUDED.closing_balance,
           calculated_by = EXCLUDED.calculated_by,
           calculated_at = now(),
           updated_at = now()
         RETURNING *`,
        [
          row.cycle_id,
          row.cycle_month_id,
          row.monthly_closing_run_id,
          row.month_number,
          row.interest_rate,
          row.openingBalance,
          row.socialFundCollected,
          row.membershipCollected,
          row.penaltiesCollected,
          row.netPostedExpenses,
          row.interestEarned,
          row.closingBalance,
          calculatedBy,
          row.exactOpening, row.exactInterest, row.exactClosing,
        ]
      );
    }
  }

  // An unassigned or foreign month cannot appear in a cycle schedule. Keep
  // its discrepancies visible even when there are no corresponding rows.
  const scheduledMonths = new Set(months.map(month => month.id));
  let unscheduledMismatches = 0;
  for (const [monthId, collection] of collections) {
    if (!scheduledMonths.has(monthId)) unscheduledMismatches += Number(collection.mismatches ?? 0);
  }
  const deficits = rows.filter(row => decimal(row.exactClosing).lt(0));
  const warnings = [];
  if (deficits.length) {
    warnings.push(`Group surplus deficit in month(s) ${deficits.map(row => row.month_number).join(", ")}. Review expenses before posting share-out.`);
  }
  return {
    cycle,
    rows,
    warnings,
    totals: rows.reduce((acc, row) => ({
      penaltyReview: {
        ...Object.fromEntries(["assessed","paid","converted","waived","due"].map(key =>
          [key, decimal(acc.penaltyReview[key]).plus(row.penaltyReview[key]).toFixed()])),
        mismatches: acc.penaltyReview.mismatches + row.penaltyReview.mismatches,
      },
      exactClosing: row.exactClosing,
      exactInterest: decimal(acc.exactInterest).plus(row.exactInterest).toFixed(),
      socialFundCollected: money(decimal(acc.socialFundCollected).plus(row.socialFundCollected), roundingPolicy),
      membershipCollected: money(decimal(acc.membershipCollected).plus(row.membershipCollected), roundingPolicy),
      netPostedExpenses: money(decimal(acc.netPostedExpenses).plus(row.netPostedExpenses), roundingPolicy),
      penaltyBasis: money(decimal(acc.penaltyBasis).plus(row.penaltyBasis), roundingPolicy),
      penaltiesCollected: money(decimal(acc.penaltiesCollected).plus(row.penaltiesCollected), roundingPolicy),
      interestEarned: money(decimal(acc.exactInterest).plus(row.exactInterest), roundingPolicy),
      closingBalance: row.closingBalance,
    }), {
      penaltyReview: { assessed:"0", paid:"0", converted:"0", waived:"0", due:"0", mismatches:unscheduledMismatches },
      socialFundCollected: 0,
      membershipCollected: 0,
      netPostedExpenses: 0,
      penaltyBasis: 0,
      penaltiesCollected: 0,
      exactClosing: "0",
      exactInterest: "0",
      interestEarned: 0,
      closingBalance: 0,
    }),
  };
}

export async function getShareoutReadiness(db, cycleId, reviewedLedger, entitlement, penaltyReview) {
  // Preview already loaded the reconciliation. Standalone readiness uses
  // one grouped read regardless of the number of members or months.
  if (!penaltyReview) {
    const collections = await getSurplusCollections(db, cycleId);
    penaltyReview = { mismatches: 0 };
    for (const row of collections.values()) penaltyReview.mismatches += Number(row.mismatches ?? 0);
  }
  entitlement ??= classifyEntitlements(await getMemberShareoutInputs(db,cycleId),true).summary;
  const query = runQuery(db);
  const result = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status <> 'LOCKED')::int AS unlocked_months,
       COUNT(*)::int AS total_months,
       (SELECT COUNT(*)::int FROM cycle_members WHERE cycle_id=$1 AND exit_pending_from IS NOT NULL) AS pending_exits
     FROM cycle_months
     WHERE cycle_id = $1`,
    [cycleId]
  );
  const pendingDeclarations = await query(
    "SELECT COUNT(*)::int AS count FROM declarations WHERE cycle_id = $1 AND status IN ('SUBMITTED','LATE','DRAFT')",
    [cycleId]
  );
  const pendingLoans = await query(
    "SELECT COUNT(*)::int AS count FROM loan_requests WHERE cycle_id = $1 AND status = 'PENDING'",
    [cycleId]
  );
  const ledger = reviewedLedger ?? await reviewLedger(query, cycleId);
  const warnings = [];
  if (penaltyReview.mismatches) {
    warnings.push("Reconcile penalty register and ledger differences before posting share-out.");
  }
  if (!entitlement.eligible) warnings.push("No active cycle participants are eligible for share-out.");
  if (entitlement.unresolved) warnings.push(`${entitlement.unresolved} excluded participant(s) have balances or contributions to review before posting.`);
  if (result.rows[0]?.pending_exits) warnings.push(`${result.rows[0].pending_exits} exit(s) pending settlement. Review before posting share-out.`);
  if (decimal(ledger.inactive_due).gt(0)) warnings.push("Reconcile common interest owed by inactive or removed members before posting share-out.");
  if (decimal(ledger.unassigned_due).gt(0)) warnings.push("Resolve unassigned common-interest charges before posting share-out.");
  if (decimal(ledger.excess_paid).gt(0)) warnings.push("Resolve common-interest overpayments before posting share-out. Credits are not automatically refunded.");
  if (result.rows[0]?.total_months === 0) warnings.push("No cycle months have been generated.");
  if (result.rows[0]?.unlocked_months > 0) warnings.push(`${result.rows[0].unlocked_months} cycle month(s) are not locked.`);
  if (pendingDeclarations.rows[0]?.count > 0) warnings.push(`${pendingDeclarations.rows[0].count} declaration(s) are still awaiting review.`);
  if (pendingLoans.rows[0]?.count > 0) warnings.push(`${pendingLoans.rows[0].count} loan request(s) are still pending.`);
  return {
    entitlement,
    pendingExits: result.rows[0]?.pending_exits || 0,
    unlockedMonths: result.rows[0]?.unlocked_months || 0,
    totalMonths: result.rows[0]?.total_months || 0,
    pendingDeclarations: pendingDeclarations.rows[0]?.count || 0,
    pendingLoans: pendingLoans.rows[0]?.count || 0,
    warnings,
  };
}

async function getMemberShareoutInputs(db, cycleId) {
  const query = runQuery(db);
  const result = await query(
    `SELECT * FROM (WITH latest_snapshots AS (
       SELECT DISTINCT ON (mms.cycle_member_id) mms.*
       FROM member_monthly_snapshots mms
       JOIN cycle_months cmn ON cmn.id = mms.cycle_month_id
       WHERE mms.cycle_id = $1
       ORDER BY mms.cycle_member_id, cmn.month_number DESC
     ),
     ledger_totals AS (
       SELECT cm.id AS cycle_member_id,
         COALESCE(SUM(lt.amount) FILTER (WHERE rev.id IS NULL AND lt.transaction_type='SOCIAL_FUND_PAYMENT'),0) AS social_fund,
         COALESCE(SUM(lt.amount) FILTER (WHERE rev.id IS NULL AND lt.transaction_type='MEMBERSHIP_FEE_PAYMENT'),0) AS membership_fee,
         COALESCE(SUM(CASE WHEN lt.transaction_type = 'SAVINGS_DEPOSIT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS savings_principal,
         COALESCE(SUM(CASE WHEN lt.transaction_type = 'SAVINGS_INTEREST' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS savings_interest,
         COALESCE(SUM(CASE WHEN lt.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN','LOAN_INTEREST_ASSESSMENT') AND rev.id IS NULL THEN lt.amount ELSE 0 END),0)
           - COALESCE(SUM(CASE WHEN lt.transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT') AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS outstanding_loan_balance,
         COALESCE(SUM(CASE WHEN lt.transaction_type = 'COMMON_INTEREST_ASSESSMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0)
           - COALESCE(SUM(CASE WHEN lt.transaction_type = 'COMMON_INTEREST_PAYMENT' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS unpaid_common_interest
       FROM cycle_members cm
       LEFT JOIN ledger_transactions lt ON lt.cycle_member_id = cm.id AND lt.cycle_id = $1 AND lt.is_reversal = FALSE
       LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
       WHERE cm.cycle_id = $1
       GROUP BY cm.id
     ),
     penalty_totals AS (
       SELECT p.cycle_member_id,
         COALESCE(SUM(CASE
           WHEN p.status IN ('ASSESSED','PARTIALLY_PAID') THEN p.amount_assessed - p.amount_paid
           ELSE 0
         END),0) AS unpaid_penalties
       FROM penalties p
       WHERE p.cycle_id = $1
       GROUP BY p.cycle_member_id
     )
     SELECT cm.id AS cycle_member_id, cm.member_id, cm.status AS cycle_member_status,
       m.member_code, m.first_name, m.last_name, m.is_active AS membership_active, cm.exit_pending_from,
       lt.social_fund, lt.membership_fee, lt.outstanding_loan_balance AS ledger_loan,
       lt.unpaid_common_interest AS common_balance,
       COALESCE(ls.exact_loan_balance,ls.loan_carried_forward,lt.outstanding_loan_balance,0) AS signed_loan,
       COALESCE(ls.exact_accumulated_savings, ls.accumulated_savings_carried_forward, lt.savings_principal + lt.savings_interest, 0) AS accumulated_savings,
       COALESCE(lt.savings_principal,0) AS savings_principal,
       COALESCE(lt.savings_interest,0) AS savings_interest,
       GREATEST(COALESCE(ls.exact_loan_balance, ls.loan_carried_forward, lt.outstanding_loan_balance, 0), 0) AS outstanding_loan_balance,
       GREATEST(COALESCE(pt.unpaid_penalties,0), 0) AS unpaid_penalties,
       GREATEST(COALESCE(lt.unpaid_common_interest,0), 0) AS unpaid_common_interest
     FROM cycle_members cm
     JOIN members m ON m.id = cm.member_id
     LEFT JOIN latest_snapshots ls ON ls.cycle_member_id = cm.id
     LEFT JOIN ledger_totals lt ON lt.cycle_member_id = cm.id
     LEFT JOIN penalty_totals pt ON pt.cycle_member_id = cm.id
     WHERE cm.cycle_id = $1
     ) roster ORDER BY first_name, last_name, cycle_member_id`,
    [cycleId]
  );
  return result.rows;
}

export async function buildShareoutPreview(db, { cycleId, generatedBy = null, persist = true, forPosting = false }) {
  const cycle = await getCycle(db, cycleId);
  const roundingPolicy = currencyPolicy(roundingPolicyFromCycle(cycle));
  const surplus = await calculateGroupSurplusSchedule(db, { cycleId, calculatedBy: generatedBy, persist });
  // The cycle lock serializes enrolment changes. Group deactivation separately
  // locks the member, so hold those rows through the final entitlement check.
  if (forPosting) {
    await runQuery(db)(`SELECT m.id FROM members m JOIN cycle_members cm ON cm.member_id=m.id
      WHERE cm.cycle_id=$1 ORDER BY m.id FOR SHARE OF m`,[cycleId]);
  }
  const {members,summary} = classifyEntitlements(await getMemberShareoutInputs(db,cycleId));
  const readiness = await getShareoutReadiness(db, cycleId, undefined, summary, surplus.totals.penaltyReview);
  readiness.warnings.push(...surplus.warnings);
  if (forPosting && readiness.warnings.length) {
    throw conflict("Shareout cannot be posted until readiness issues are resolved: " + readiness.warnings.join(" "));
  }
  const hasDeficit = surplus.warnings.length > 0;
  const eligibleMemberCount = members.length;
  const shares = splitPool(hasDeficit ? 0 : surplus.totals.closingBalance, eligibleMemberCount, roundingPolicy.scale);
  const memberRows = members.map((member, index) => {
    const groupSurplusShare = shares[index];
    const accumulatedSavings = money(member.accumulated_savings, roundingPolicy);
    const grossShareout = money(decimal(accumulatedSavings).plus(groupSurplusShare), roundingPolicy);
    const outstandingLoanBalance = money(member.outstanding_loan_balance, roundingPolicy);
    const unpaidPenalties = money(member.unpaid_penalties, roundingPolicy);
    const unpaidCommonInterest = money(member.unpaid_common_interest, roundingPolicy);
    const totalDeductions = money(decimal(outstandingLoanBalance).plus(unpaidPenalties).plus(unpaidCommonInterest), roundingPolicy);
    const netShareout = money(decimal(grossShareout).minus(totalDeductions), roundingPolicy);
    return {
      ...member,
      accumulatedSavings,
      savingsPrincipal: money(member.savings_principal, roundingPolicy),
      savingsInterest: money(member.savings_interest, roundingPolicy),
      groupSurplusShare,
      outstandingLoanBalance,
      unpaidPenalties,
      unpaidCommonInterest,
      otherAdjustments: 0,
      grossShareout,
      totalDeductions,
      netShareout,
      lineItems: [
        { type: "ACCUMULATED_SAVINGS", label: "Accumulated savings", amount: accumulatedSavings, sortOrder: 10 },
        { type: "GROUP_SURPLUS_SHARE", label: "Equal share of group surplus fund", amount: groupSurplusShare, sortOrder: 20 },
        { type: "OUTSTANDING_LOAN", label: "Less outstanding loan balance", amount: -outstandingLoanBalance, sortOrder: 30 },
        { type: "UNPAID_PENALTY", label: "Less unpaid penalties", amount: -unpaidPenalties, sortOrder: 40 },
        { type: "UNPAID_COMMON_INTEREST", label: "Less unpaid common interest", amount: -unpaidCommonInterest, sortOrder: 50 },
        { type: "NET_SHAREOUT", label: "Net shareout", amount: netShareout, sortOrder: 90 },
      ],
    };
  });

  const totals = memberRows.reduce((acc, row) => ({
    totalAccumulatedSavings: money(decimal(acc.totalAccumulatedSavings).plus(row.accumulatedSavings), roundingPolicy),
    totalGroupSurplus: surplus.totals.closingBalance,
    totalSurplusAllocated: money(decimal(acc.totalSurplusAllocated).plus(row.groupSurplusShare), roundingPolicy),
    totalOutstandingLoans: money(decimal(acc.totalOutstandingLoans).plus(row.outstandingLoanBalance), roundingPolicy),
    totalUnpaidPenalties: money(decimal(acc.totalUnpaidPenalties).plus(row.unpaidPenalties), roundingPolicy),
    totalUnpaidCommonInterest: money(decimal(acc.totalUnpaidCommonInterest).plus(row.unpaidCommonInterest), roundingPolicy),
    totalDeductions: money(decimal(acc.totalDeductions).plus(row.totalDeductions), roundingPolicy),
    totalNetShareout: money(decimal(acc.totalNetShareout).plus(row.netShareout), roundingPolicy),
  }), {
    totalAccumulatedSavings: 0,
    totalGroupSurplus: surplus.totals.closingBalance,
    totalSurplusAllocated: 0,
    totalOutstandingLoans: 0,
    totalUnpaidPenalties: 0,
    totalUnpaidCommonInterest: 0,
    totalDeductions: 0,
    totalNetShareout: 0,
  });

  if (eligibleMemberCount && !hasDeficit && !decimal(totals.totalSurplusAllocated).eq(totals.totalGroupSurplus)) {
    throw conflict("Allocated surplus differs from the available group surplus. Review before posting.");
  }

  // Reconciliation only. The existing settlement totals remain sums of
  // individual member currency amounts.
  const exactTotals = {
    accumulatedSavings: members.reduce((sum, m) => sum.plus(m.accumulated_savings), decimal(0)).toFixed(),
    outstandingLoans: members.reduce((sum, m) => sum.plus(m.outstanding_loan_balance), decimal(0)).toFixed(),
    groupSurplus: surplus.totals.exactClosing,
  };

  let shareout = null;
  if (persist) {
    const query = runQuery(db);
    const existingDraft = await query("SELECT * FROM cycle_shareouts WHERE cycle_id = $1 AND status = 'DRAFT' LIMIT 1", [cycleId]);
    if (existingDraft.rows[0]) {
      if (forPosting) {
        const saved = await query(
          "SELECT cycle_member_id,group_surplus_share,net_shareout,accumulated_savings,outstanding_loan_balance,unpaid_penalties,unpaid_common_interest FROM member_shareouts WHERE shareout_id=$1",
          [existingDraft.rows[0].id]);
        const draft = new Map(saved.rows.map(row => [row.cycle_member_id,row]));
        if (draft.size !== memberRows.length || memberRows.some(row => {
          const prior = draft.get(row.cycle_member_id);
          return !prior || !decimal(prior.group_surplus_share).eq(row.groupSurplusShare)
            || !decimal(prior.accumulated_savings).eq(row.accumulatedSavings)
            || !decimal(prior.outstanding_loan_balance).eq(row.outstandingLoanBalance)
            || !decimal(prior.unpaid_penalties).eq(row.unpaidPenalties)
            || !decimal(prior.unpaid_common_interest).eq(row.unpaidCommonInterest)
            || !decimal(prior.net_shareout).eq(row.netShareout);
        })) throw conflict("Share-out participants or amounts changed. Generate and review a new preview.");
      }
      shareout = (await query(
        `UPDATE cycle_shareouts SET
           total_accumulated_savings = $2,
           total_group_surplus = $3,
           total_surplus_allocated = $4,
           total_outstanding_loans = $5,
           total_unpaid_penalties = $6,
           total_unpaid_common_interest = $7,
           total_deductions = $8,
           total_net_shareout = $9,
           eligible_member_count = $10,
           warnings = $11::jsonb,
           generated_by = $12,
           generated_at = now(),
           updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          existingDraft.rows[0].id,
          totals.totalAccumulatedSavings,
          totals.totalGroupSurplus,
          totals.totalSurplusAllocated,
          totals.totalOutstandingLoans,
          totals.totalUnpaidPenalties,
          totals.totalUnpaidCommonInterest,
          totals.totalDeductions,
          totals.totalNetShareout,
          eligibleMemberCount,
          JSON.stringify(readiness.warnings),
          generatedBy,
        ]
      )).rows[0];
      await query("DELETE FROM member_shareouts WHERE shareout_id = $1", [shareout.id]);
    } else {
      shareout = (await query(
        `INSERT INTO cycle_shareouts
          (cycle_id, total_accumulated_savings, total_group_surplus, total_surplus_allocated,
           total_outstanding_loans, total_unpaid_penalties, total_unpaid_common_interest,
           total_deductions, total_net_shareout, eligible_member_count, warnings, generated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
         RETURNING *`,
        [
          cycleId,
          totals.totalAccumulatedSavings,
          totals.totalGroupSurplus,
          totals.totalSurplusAllocated,
          totals.totalOutstandingLoans,
          totals.totalUnpaidPenalties,
          totals.totalUnpaidCommonInterest,
          totals.totalDeductions,
          totals.totalNetShareout,
          eligibleMemberCount,
          JSON.stringify(readiness.warnings),
          generatedBy,
        ]
      )).rows[0];
    }

    for (const row of memberRows) row.memberShareoutId = randomUUID();
    await insertRows({ query }, `INSERT INTO member_shareouts
      (id, shareout_id, cycle_id, cycle_member_id, member_id, accumulated_savings, savings_principal,
       savings_interest, group_surplus_share, outstanding_loan_balance, unpaid_penalties,
       unpaid_common_interest, other_adjustments, gross_shareout, total_deductions, net_shareout)`,
      memberRows.map(row => [
        row.memberShareoutId, shareout.id, cycleId, row.cycle_member_id, row.member_id,
        row.accumulatedSavings, row.savingsPrincipal, row.savingsInterest, row.groupSurplusShare,
        row.outstandingLoanBalance, row.unpaidPenalties, row.unpaidCommonInterest,
        row.otherAdjustments, row.grossShareout, row.totalDeductions, row.netShareout,
      ]));
    await insertRows({ query }, `INSERT INTO shareout_line_items
      (member_shareout_id, shareout_id, cycle_id, cycle_member_id, line_item_type, label, amount, sort_order)`,
      memberRows.flatMap(row => row.lineItems.map(item => [
        row.memberShareoutId, shareout.id, cycleId, row.cycle_member_id,
        item.type, item.label, item.amount, item.sortOrder,
      ])));
  }

  return { cycle, shareout, reconciliation: shareout ? reconcileShareout(shareout, memberRows) : null,
    surplusRows: surplus.rows, surplusTotals: surplus.totals, readiness, members: memberRows, totals, exactTotals };
}

export async function getShareout(db, { cycleId, shareoutId = null, cycleMemberId = null }) {
  const query = runQuery(db);
  const shareoutResult = shareoutId
    ? await query("SELECT * FROM cycle_shareouts WHERE id = $1", [shareoutId])
    : await query("SELECT * FROM cycle_shareouts WHERE cycle_id = $1 ORDER BY CASE status WHEN 'POSTED' THEN 1 ELSE 2 END, generated_at DESC LIMIT 1", [cycleId]);
  const shareout = shareoutResult.rows[0] || null;
  if (!shareout) return null;

  const memberParams = [shareout.id];
  let memberWhere = "WHERE ms.shareout_id = $1";
  if (cycleMemberId) {
    memberParams.push(cycleMemberId);
    memberWhere += ` AND ms.cycle_member_id = $${memberParams.length}`;
  }
  if (shareout.status === "DRAFT") {
    const changed = await query(
      `SELECT EXISTS (
        SELECT 1 FROM cycle_members cm JOIN members m ON m.id=cm.member_id
        LEFT JOIN member_shareouts ms ON ms.cycle_member_id=cm.id AND ms.shareout_id=$1
        WHERE cm.cycle_id=$2 AND ((cm.status='ACTIVE' AND m.is_active) IS DISTINCT FROM (ms.id IS NOT NULL))
      ) AS stale`,[shareout.id,shareout.cycle_id]);
    if (changed.rows[0]?.stale) {
      return {shareout:{...shareout, warnings:[...(shareout.warnings || []),
        "Eligibility changed. Generate a new preview before reviewing allocations."]},members:[]};
    }
  }
  const members = await query(
    `SELECT ms.*, m.member_code, m.first_name, m.last_name
     FROM member_shareouts ms
     JOIN members m ON m.id = ms.member_id
     ${memberWhere}
     ORDER BY m.first_name, m.last_name`,
    memberParams
  );
  const lines = await query(
    `SELECT sli.*
     FROM shareout_line_items sli
     JOIN member_shareouts ms ON ms.id = sli.member_shareout_id
     ${memberWhere.replaceAll("ms.shareout_id", "sli.shareout_id")}
     ORDER BY sli.sort_order, sli.created_at`,
    memberParams
  );
  const linesByMember = new Map();
  for (const line of lines.rows) {
    const list = linesByMember.get(line.member_shareout_id) || [];
    list.push(line);
    linesByMember.set(line.member_shareout_id, list);
  }
  return {
    shareout,
    ...(!cycleMemberId && { reconciliation: reconcileShareout(shareout, members.rows) }),
    members: members.rows.map((member) => ({ ...member, lineItems: linesByMember.get(member.id) || [] })),
  };
}

export async function postShareout(db, { cycleId, postedBy = null, notes = null, req = null, auditFn = null }) {
  const query = runQuery(db);
  const preview = await buildShareoutPreview(db, { cycleId, generatedBy: postedBy, persist: true, forPosting: true });
  if (!preview.shareout) throw badRequest("Generate a shareout preview before posting");
  const lockedCycle = (await query("SELECT * FROM cycles WHERE id = $1 FOR UPDATE", [cycleId])).rows[0];
  if (!lockedCycle) throw notFound("Cycle not found");
  const postedExisting = await query("SELECT id FROM cycle_shareouts WHERE cycle_id = $1 AND status = 'POSTED' AND id <> $2 LIMIT 1", [cycleId, preview.shareout.id]);
  if (postedExisting.rows[0]) throw conflict("This cycle already has a posted shareout");

  const members = await query(
    `SELECT ms.*, m.first_name, m.last_name
     FROM member_shareouts ms
     JOIN members m ON m.id = ms.member_id
     WHERE ms.shareout_id = $1
     ORDER BY m.first_name, m.last_name`,
    [preview.shareout.id]
  );

  const postings = [];
  for (const member of members.rows) {
    const amount = Math.max(0, money(member.net_shareout, roundingPolicyFromCycle(lockedCycle)));
    if (amount > 0) {
      postings.push({
        cycleId,
        cycleMemberId: member.cycle_member_id,
        transactionType: "SHAREOUT_POSTING",
        amount,
        description: `Cycle shareout posted for ${memberName(member)}`,
        sourceTable: "member_shareouts",
        sourceId: member.id,
        postedBy,
        entries: [
          { accountType: "SHAREOUT_PAYABLE", debit: amount, memo: "Member shareout payable" },
          { accountType: "CASH_POOL", credit: amount, memo: "Shareout payable from pool" },
        ],
      });
    }
  }
  const ids = await postLedgerBatch({ query }, postings);
  const byMember = new Map(postings.map((posting, i) => [posting.sourceId, ids[i]]));
  await query(
    `UPDATE member_shareouts ms SET status = 'POSTED', posted_ledger_transaction_id = batch.tx, updated_at = now()
     FROM unnest($1::uuid[], $2::uuid[]) AS batch(id,tx)
     WHERE ms.id = batch.id AND ms.shareout_id = $3`,
    [members.rows.map(m => m.id), members.rows.map(m => byMember.get(m.id) ?? null), preview.shareout.id]
  );

  const shareout = (await query(
    `UPDATE cycle_shareouts
     SET status = 'POSTED', posted_by = $2, posted_at = now(), locked_at = now(), notes = $3, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [preview.shareout.id, postedBy, notes]
  )).rows[0];

  await query("UPDATE cycles SET status = 'CLOSED', updated_at = now() WHERE id = $1 AND status <> 'ARCHIVED'", [cycleId]);

  if (auditFn) {
    await auditFn(db, {
      actorUserId: postedBy,
      action: "POST",
      entityTable: "cycle_shareouts",
      entityId: shareout.id,
      afterData: shareout,
      reason: notes || "Cycle shareout posted",
      req,
    });
  }

  return { ...preview, shareout, members: (await getShareout(db, { shareoutId: shareout.id })).members };
}

import { hasLiveAssessments, lockInterestCycle } from "./interestGuard.js";
import { decimal } from "./precision.js";
import { insertRows } from "../db/batch.js";
import { allocateCommonInterest, classifyBorrowing, roundingPolicyFromCycle } from "./finance.js";
import { postLedgerBatch } from "./ledgerService.js";
import { audit } from "./auditService.js";
import { conflict } from "../utils/httpError.js";

// Both the posting preview and dashboards aggregate the same net cash movements.
const poolMovements = `COALESCE(SUM(CASE
        WHEN lt.transaction_type IN (
          'SAVINGS_DEPOSIT','SOCIAL_FUND_PAYMENT','MEMBERSHIP_FEE_PAYMENT',
          'PENALTY_PAYMENT','PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT',
          'COMMON_INTEREST_PAYMENT'
        ) AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS contributions,
      COALESCE(SUM(CASE WHEN lt.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP') AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS loans,
      COALESCE(SUM(CASE WHEN lt.transaction_type='GROUP_EXPENSE' AND rev.id IS NULL THEN lt.amount ELSE 0 END),0) AS expenses`;
const poolSql = `
     SELECT ${poolMovements},
      COALESCE(SUM(lt.amount) FILTER (WHERE lt.transaction_type='GROUP_EXPENSE'
        AND rev.id IS NULL AND lt.cycle_month_id=(SELECT id FROM selected_month)),0) AS month_expenses,
      COALESCE(SUM(lt.amount) FILTER (WHERE lt.transaction_type='GROUP_EXPENSE'
        AND rev.id IS NOT NULL),0) AS reversed_expenses,
      COALESCE(SUM(lt.amount) FILTER (WHERE lt.transaction_type IN ('SAVINGS_DEPOSIT','SAVINGS_INTEREST')
        AND rev.id IS NULL),0) AS savings
     FROM ledger_transactions lt
     JOIN cycle_months cmn ON cmn.id = lt.cycle_month_id
     LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
     WHERE lt.cycle_id = (SELECT cycle_id FROM selected_month)
       AND lt.is_reversal = FALSE
       AND cmn.month_number <= (SELECT month_number FROM selected_month)`;

function poolAmounts(row) {
  const totalPoolContributions = Number(row.contributions);
  const totalLoansIssued = Number(row.loans);
  const netPostedExpenses = Number(row.expenses || 0);
  // Keep the signed pre-loan amount separate from the zero-floored interest base.
  const net = decimal(row.contributions).minus(row.expenses || 0);
  const balance = net.minus(row.loans);
  return { totalPoolContributions, totalLoansIssued, netPostedExpenses, netPoolFunds: net.toFixed(2),
    monthPostedExpenses: Number(row.month_expenses || 0),
    reversedExpensesThroughMonth: Number(row.reversed_expenses || 0),
    availableBeforeFloor: balance.toFixed(2), unborrowedMoney: Math.max(0, balance.toNumber()) };
}

export async function poolThroughMonth(clientOrPool, cycleId, cycleMonthId) {
  const pool = await clientOrPool.query(
    `WITH selected_month AS (
       SELECT id,cycle_id,month_number FROM cycle_months WHERE id = $2 AND ($1::uuid IS NULL OR cycle_id=$1)
     ) ${poolSql}`,
    [cycleId, cycleMonthId]
  );
  return poolAmounts(pool.rows[0]);
}

// Historical records predate the net field. Never attach today's net to a
// different saved balance, even when both balances have a zero interest base.
function poolFields(row, saved = null) {
  const amounts = poolAmounts(row);
  if (saved && (saved.gross == null || saved.loans == null || saved.unborrowed == null ||
      !decimal(row.contributions).eq(saved.gross) || !decimal(row.loans).eq(saved.loans) ||
      !decimal(amounts.unborrowedMoney).eq(saved.unborrowed))) {
    return { net_pool_funds: null, net_posted_expenses: null };
  }
  return { net_pool_funds: amounts.netPoolFunds, net_posted_expenses: decimal(row.expenses).toFixed(2) };
}

export async function getRunWithPool(query, monthId) {
  const { rows: [row] } = await query(
    `WITH selected_month AS (
       SELECT id, cycle_id, month_number FROM cycle_months WHERE id=$1
     ), live AS (${poolSql})
     SELECT r.*, live.contributions, live.loans, live.expenses FROM common_interest_runs r
     JOIN selected_month m ON m.id=r.cycle_month_id AND m.cycle_id=r.cycle_id
     CROSS JOIN live`, [monthId]);
  if (!row) return null;
  const { contributions, loans, expenses, ...run } = row;
  return { ...run, ...poolFields({ contributions, loans, expenses }, { gross: run.total_pool_contributions,
    loans: run.total_loans_issued, unborrowed: run.unborrowed_money }) };
}

// Keep both dashboards and the default preview on the same period.
export const poolMonthOrder = `CASE status WHEN 'DECLARATION_PERIOD' THEN 1
  WHEN 'OPEN' THEN 2 WHEN 'PAYOUT_PERIOD' THEN 3 WHEN 'LOCKED' THEN 5 ELSE 4 END,
  CASE WHEN status='LOCKED' THEN -month_number ELSE month_number END`;

export async function getCycleFinancialPosition(query, cycleId, cycleMonthId = null) {
  if (!cycleId) return null;
  const { rows: [row] } = await query(
    `WITH selected_month AS (
       SELECT id, cycle_id, month_number, status FROM cycle_months
       WHERE cycle_id=$1 AND ($2::uuid IS NULL OR id=$2)
       ORDER BY ${poolMonthOrder} LIMIT 1
     ),
     live AS (${poolSql})
     SELECT t.id AS cycle_month_id, t.month_number, t.status, c.common_interest_rate,
       c.rounding_scale, c.rounding_mode, live.*,
       s.total_pool_contributions AS pool_contributions, r.total_loans_issued AS loans_issued,
       s.common_interest_pool, s.unborrowed_money, s.total_accumulated_savings,
       s.total_outstanding_loans AS summary_outstanding_loans
     FROM selected_month t JOIN cycles c ON c.id=t.cycle_id
     CROSS JOIN live
     LEFT JOIN cycle_month_summaries s ON t.status='LOCKED'
       AND s.cycle_id=t.cycle_id AND s.cycle_month_id=t.id
     LEFT JOIN common_interest_runs r ON r.cycle_id=s.cycle_id AND r.cycle_month_id=s.cycle_month_id`,
    [cycleId, cycleMonthId]
  );
  return row ? financialPosition(row) : null;
}

function financialPosition(row) {
  const { cycle_month_id, month_number, summary_outstanding_loans } = row;
  const position = { cycle_month_id, month_number, summary_outstanding_loans };
  if (row.status === "LOCKED") {
    const { pool_contributions, loans_issued, unborrowed_money, common_interest_pool, total_accumulated_savings } = row;
    const fields = poolFields(row, { gross: pool_contributions, loans: loans_issued, unborrowed: unborrowed_money });
    return { ...position, ...fields, pool_contributions, loans_issued, unborrowed_money, common_interest_pool,
      total_accumulated_savings, source: pool_contributions == null || loans_issued == null ? "INCOMPLETE" : "LOCKED" };
  }
  const { unborrowedMoney, netPoolFunds } = poolAmounts(row);
  // Reuse the allocation engine's rounding without fetching any participant rows.
  const { commonInterestPool } = allocateCommonInterest({
    members: [], unborrowedMoney, rate: row.common_interest_rate, roundingPolicy: roundingPolicyFromCycle(row),
  });
  return { ...position, source: "LIVE", pool_contributions: row.contributions, loans_issued: row.loans,
    net_pool_funds: netPoolFunds, net_posted_expenses: decimal(row.expenses).toFixed(2),
    unborrowed_money: decimal(unborrowedMoney).toFixed(2), common_interest_pool: decimal(commonInterestPool).toFixed(2),
    total_accumulated_savings: row.savings };
}

// Validate the settled charges in one pass, including zero-ngwee shares.
function coverage(pool, rows, field) {
  let total = decimal(0);
  let negative = 0;
  for (const row of rows) {
    const charge = decimal(row[field]);
    total = total.plus(charge);
    if (charge.lt(0) || decimal(row.assignedBase ?? row.assigned_base).lt(0)) negative++;
  }
  let allocationError = null;
  if (decimal(pool).gt(0) && !rows.length) {
    allocationError = "No active members qualify for this positive common-interest pool. Review eligibility or choose another allocation method before posting or closing.";
  } else if (negative || !total.eq(pool)) {
    allocationError = "Common-interest charges must be non-negative and add up to the entire pool. Review the allocation before posting or closing.";
  }
  return { allocationError, charges: total.toFixed(), negative };
}

export async function buildCommonInterestPreview(clientOrPool, { cycleId, cycleMonthId, allocationMethod }) {
  const cycle = (await clientOrPool.query("SELECT * FROM cycles WHERE id = $1", [cycleId])).rows[0];
  const cycleMonth = (await clientOrPool.query("SELECT * FROM cycle_months WHERE id = $1", [cycleMonthId])).rows[0];
  const totals = await poolThroughMonth(clientOrPool, cycleId, cycleMonthId);
  const { unborrowedMoney } = totals;
  const memberRows = await clientOrPool.query(
    `WITH selected_month AS (
       SELECT month_number FROM cycle_months WHERE id = $2
     )
     SELECT cm.id AS cycle_member_id, m.first_name, m.last_name, m.member_code,
      COALESCE(SUM(CASE
        WHEN lt.transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN')
          AND rev.id IS NULL
          AND cmn.month_number <= (SELECT month_number FROM selected_month)
        THEN lt.amount ELSE 0 END),0) AS borrowed
     FROM cycle_members cm
     JOIN members m ON m.id = cm.member_id
     LEFT JOIN ledger_transactions lt ON lt.cycle_member_id = cm.id AND lt.cycle_id = $1 AND lt.is_reversal = FALSE
     LEFT JOIN cycle_months cmn ON cmn.id = lt.cycle_month_id
     LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id = lt.id
     WHERE cm.cycle_id = $1
       AND participates_in_month(cm.id,cm.status,$2::uuid)
     GROUP BY cm.id, m.first_name, m.last_name, m.member_code
     ORDER BY m.first_name, m.last_name, cm.id`,
    [cycleId, cycleMonthId]
  );
  const classified = memberRows.rows.map((member) => {
    const c = classifyBorrowing(member.borrowed, cycle.minimum_borrowing_amount);
    return { ...member, cumulativeBorrowed: Number(member.borrowed), status: c.status, shortfall: c.shortfall };
  });
  const allocation = allocateCommonInterest({
    members: classified,
    unborrowedMoney,
    rate: cycle.common_interest_rate,
    method: allocationMethod,
    roundingPolicy: roundingPolicyFromCycle(cycle),
  });
  return {
    cycle,
    cycleMonth,
    allocationMethod,
    ...totals,
    commonInterestRate: Number(cycle.common_interest_rate),
    commonInterestPool: allocation.commonInterestPool,
    members: classified,
    allocations: allocation.allocations,
    ...coverage(allocation.commonInterestPool, allocation.allocations, "charge"),
  };
}

async function getRunAllocations(client, runId) {
  const { rows } = await client.query(
    `SELECT a.*, t.amount AS posted_amount, EXISTS (SELECT FROM ledger_transactions r
       WHERE r.reversed_transaction_id=a.ledger_transaction_id) AS reversed
     FROM common_interest_allocations a
     LEFT JOIN ledger_transactions t ON t.id=a.ledger_transaction_id
       AND t.cycle_id=a.cycle_id AND t.cycle_month_id=a.cycle_month_id
       AND t.cycle_member_id=a.cycle_member_id AND NOT t.is_reversal
       AND t.transaction_type='COMMON_INTEREST_ASSESSMENT'
     WHERE a.common_interest_run_id=$1 ORDER BY a.created_at, a.id`,
    [runId]
  );
  return rows;
}

// Compare by cycle membership, including eligible members whose share rounded
// to zero. Neither the pool total nor the recipient count identifies a roster.
function reuseError(run, rows, preview) {
  if (run.allocation_method !== preview.allocationMethod) {
    return "The selected method differs from the posted common-interest method. Select the posted method or reconcile the assessments before closing.";
  }
  if (!decimal(run.unborrowed_money).eq(preview.unborrowedMoney)
      || !decimal(run.common_interest_rate).eq(preview.cycle.common_interest_rate)
      || !decimal(run.common_interest_pool).eq(preview.commonInterestPool)
      || rows.some(row => row.reversed)) {
    return "Common-interest assessments are out of date or partially reversed. Review and reconcile them before closing.";
  }
  const check = coverage(run.common_interest_pool, rows, "final_charge");
  if (check.allocationError) return check.allocationError;
  if (preview.allocationError) return preview.allocationError;

  const expected = new Map(preview.allocations.map(item => [item.cycle_member_id, item]));
  const changed = "Eligible members or their common-interest allocations have changed. Reconcile the posted assessments before closing.";
  for (const row of rows) {
    const item = expected.get(row.cycle_member_id);
    if (!item || !decimal(row.assigned_base).eq(item.assignedBase)
        || !decimal(row.final_charge).eq(item.charge)
        || !decimal(row.posted_amount).eq(item.charge)
        || (preview.allocationMethod === "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL"
          && !decimal(row.borrowing_shortfall).eq(item.shortfall))) return changed;
    expected.delete(row.cycle_member_id);
  }
  return expected.size ? changed : null;
}

export async function reviewCommonInterest(client, options) {
  const preview = await buildCommonInterestPreview(client, options);
  const { rows: [existingRun] } = await client.query(
    `SELECT cir.*, ${hasLiveAssessments} AS has_live_assessments FROM common_interest_runs cir WHERE cir.cycle_month_id=$1`,
    [options.cycleMonthId]
  );
  if (existingRun?.has_live_assessments) {
    preview.allocationError = reuseError(existingRun, await getRunAllocations(client, existingRun.id), preview);
  }
  return { ...preview, existingRun: existingRun ?? null };
}

export async function postCommonInterestRun(client, {
  cycleId,
  cycleMonthId,
  allocationMethod,
  userId,
  req,
  allowExisting = false,
}) {
  await lockInterestCycle(client, cycleId);
  const existingRun = (await client.query(
    `SELECT cir.*, ${hasLiveAssessments} AS has_live_assessments
     FROM common_interest_runs cir WHERE cir.cycle_month_id=$1 FOR UPDATE OF cir`, [cycleMonthId]
  )).rows[0];
  if (existingRun) {
    if (existingRun.has_live_assessments) {
      if (allowExisting) {
        // Repeat the preview check under the cycle lock. A prior HTTP preview
        // cannot authorize reuse after a membership or ledger change.
        const current = await buildCommonInterestPreview(client, { cycleId, cycleMonthId, allocationMethod });
        const allocations = await getRunAllocations(client, existingRun.id);
        const issue = reuseError(existingRun, allocations, current);
        if (issue) throw conflict(issue);
        return { run: existingRun, allocations, reused: true, ...closingPool(current) };
      }
      throw conflict("Common-interest assessments already exist for this month. Reverse or override them before recalculating.");
    }
    // Existing recalculation replaces the run and its dependent allocations.
    // Retain the old calculation in the append-only audit trail as well.
    await audit(client, { actorUserId: userId, action: "REVERSE", entityTable: "common_interest_runs",
      entityId: existingRun.id, beforeData: { run: existingRun, allocations: await getRunAllocations(client, existingRun.id) },
      reason: "Superseded calculation with no live assessments", req });
    await client.query("DELETE FROM common_interest_runs WHERE id = $1", [existingRun.id]);
  }

  const preview = await buildCommonInterestPreview(client, { cycleId, cycleMonthId, allocationMethod });
  // The HTTP guard may have passed before waiting for a concurrent close.
  if (preview.cycleMonth.status === "LOCKED") throw conflict("Month is locked");
  if (preview.allocationError) throw conflict(preview.allocationError);
  const run = await client.query(
    `INSERT INTO common_interest_runs
      (cycle_id, cycle_month_id, allocation_method, total_pool_contributions, total_loans_issued, unborrowed_money, common_interest_rate, common_interest_pool, calculated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [cycleId, cycleMonthId, allocationMethod, preview.totalPoolContributions, preview.totalLoansIssued, preview.unborrowedMoney, preview.commonInterestRate, preview.commonInterestPool, userId]
  );
  const runRow = run.rows[0];
  await audit(client, {
    actorUserId: userId,
    action: "CREATE",
    entityTable: "common_interest_runs",
    entityId: runRow.id,
    afterData: runRow,
    reason: "Common interest calculated",
    req,
  });

  // A fractional allocation can settle to zero. Preserve its calculation
  // without asking the ledger for a zero-value debit and credit.
  const payable = preview.allocations.filter(item => item.charge !== 0);
  const ids = await postLedgerBatch(client, payable.map(item => ({
    cycleId,
    cycleMonthId,
    cycleMemberId: item.cycle_member_id,
    transactionType: "COMMON_INTEREST_ASSESSMENT",
    amount: item.charge,
    description: "Common interest assessment",
    sourceTable: "common_interest_runs",
    sourceId: runRow.id,
    postedBy: userId,
    entries: [
      { accountType: "COMMON_INTEREST", debit: item.charge },
      { accountType: "ADJUSTMENT", credit: item.charge },
    ],
  })));
  const postingByMember = new Map(payable.map((item, index) => [item.cycle_member_id, ids[index]]));
  const allocations = await insertRows(client,
      `INSERT INTO common_interest_allocations
        (common_interest_run_id, cycle_id, cycle_month_id, cycle_member_id, compliance_status,
         cumulative_borrowed_amount, borrowing_shortfall, allocation_weight, assigned_base,
         calculated_charge, final_charge, ledger_transaction_id, exact_assigned_base, exact_charge)`, preview.allocations.map(item => [
         runRow.id, cycleId, cycleMonthId, item.cycle_member_id, item.status, item.cumulativeBorrowed,
         item.shortfall, item.weight, item.assignedBase, item.charge, item.charge, postingByMember.get(item.cycle_member_id) ?? null,
         item.exactAssignedBase, item.exactCharge,
       ]), "RETURNING *");
  if (allocations.length) {
    await audit(client, {
      actorUserId: userId,
      action: "POST",
      entityTable: "common_interest_allocations",
      entityId: runRow.id,
      afterData: { commonInterestRunId: runRow.id, allocationsPosted: allocations.length },
      reason: "Common interest allocations posted",
      req,
    });
  }

  return { run: runRow, allocations, reused: false, ...closingPool(preview) };
}

// Carry the calculation already validated under the posting lock into the receipt.
function closingPool({ totalPoolContributions, netPostedExpenses, netPoolFunds }) {
  return { poolBreakdown: { totalPoolContributions, netPostedExpenses, netPoolFunds } };
}

// Aggregate the ledger once, then run windows over months only.
export async function monthlyPoolReport(query, cycleId) {
  const { rows } = await query(`
    WITH movement AS (
      SELECT lt.cycle_month_id, ${poolMovements}
      FROM ledger_transactions lt
      LEFT JOIN ledger_transactions rev ON rev.reversed_transaction_id=lt.id
      WHERE lt.cycle_id=$1 AND NOT lt.is_reversal
      GROUP BY lt.cycle_month_id
    ), periods AS (
      SELECT id, cycle_id, month_number, status,
        first_value(month_number) OVER (ORDER BY ${poolMonthOrder}) AS current_month
      FROM cycle_months WHERE cycle_id=$1
    )
    SELECT m.month_number, m.status, m.current_month, c.common_interest_rate,
      c.rounding_mode, c.rounding_scale, v.cycle_month_id AS activity, v.loans AS month_loans,
      coalesce(sum(v.contributions) OVER months,0) AS contributions,
      coalesce(sum(v.loans) OVER months,0) AS loans,
      coalesce(sum(v.expenses) OVER months,0) AS expenses,
      s.total_pool_contributions AS pool_contributions, r.total_loans_issued AS loans_issued,
      s.total_loans_issued, s.common_interest_pool, s.unborrowed_money,
      s.total_common_interest_charged, s.total_penalties_assessed
    FROM periods m JOIN cycles c ON c.id=m.cycle_id
    LEFT JOIN movement v ON v.cycle_month_id=m.id
    LEFT JOIN cycle_month_summaries s ON s.cycle_month_id=m.id AND s.cycle_id=m.cycle_id
    LEFT JOIN common_interest_runs r ON r.cycle_month_id=s.cycle_month_id AND r.cycle_id=s.cycle_id
    WINDOW months AS (ORDER BY m.month_number ROWS UNBOUNDED PRECEDING)
    ORDER BY m.month_number`, [cycleId]);
  return rows.map(row => {
    const future = row.status !== "LOCKED" && !row.activity && row.month_number > row.current_month;
    const position = future ? {} : financialPosition(row);
    return {
      month_number: row.month_number, status: row.status,
      source: future ? "UPCOMING" : position.net_pool_funds == null ? "INCOMPLETE" : position.source,
      total_pool_contributions: position.pool_contributions ?? null,
      net_posted_expenses: position.net_posted_expenses ?? null,
      net_pool_funds: position.net_pool_funds ?? null,
      cumulative_loans_issued: position.loans_issued ?? null,
      unborrowed_money: position.unborrowed_money ?? null,
      common_interest_pool: position.common_interest_pool ?? null,
      total_loans_issued: row.status === "LOCKED" ? row.total_loans_issued : future ? null : row.month_loans ?? "0.00",
      total_common_interest_charged: row.total_common_interest_charged,
      total_penalties_assessed: row.total_penalties_assessed,
    };
  });
}

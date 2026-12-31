// Net only within each membership. Keep credits separate from collectible debt.
// Only the admin/auditor review needs identifying details for exceptions.
export async function reviewLedger(query, cycleId, details = false) {
  const { rows } = await query(`SELECT
        COALESCE(SUM(due) FILTER (WHERE member_status='ACTIVE'),0) AS active_due,
        COALESCE(SUM(due) FILTER (WHERE member_status IN ('INACTIVE','REMOVED')),0) AS inactive_due,
        COALESCE(SUM(due) FILTER (WHERE member_status IS NULL),0) AS unassigned_due,
        COALESCE(SUM(due-credit),0) AS net_interest,
        ${details ? `COALESCE(json_agg(json_build_object(
          'cycle_member_id',balances.cycle_member_id,'member_code',m.member_code,
          'first_name',m.first_name,'last_name',m.last_name,'status',COALESCE(member_status,'UNASSIGNED'),
          'due',due::text,'credit',credit::text
        ) ORDER BY m.first_name,m.last_name,balances.cycle_member_id)
        FILTER (WHERE credit>0 OR (due>0 AND member_status IS DISTINCT FROM 'ACTIVE')), '[]') AS exceptions,` : ""}
        SUM(principal) AS principal,
        SUM(savings_interest) AS savings_interest,
        SUM(loan_interest) AS loan_interest,
        SUM(loan_interest_paid) AS loan_interest_paid,
        SUM(common_interest) AS common_interest,
        SUM(common_interest_paid) AS common_interest_paid,
        SUM(penalties_paid) AS penalties_paid,
        SUM(expenses) AS expenses,
        SUM(posted) AS posted,
        COALESCE(SUM(credit),0) AS excess_paid,
        COUNT(*) FILTER (WHERE credit>0) AS excess_members,
        COALESCE(SUM(due),0) AS still_due,
        SUM(penalties_assessed) AS penalties_assessed,
        (SELECT COUNT(*) FROM cycle_members roster JOIN members owner ON owner.id=roster.member_id
          WHERE roster.cycle_id=$1 AND roster.status='ACTIVE' AND owner.is_active) AS active_members,
        COUNT(*) FILTER (WHERE membership_paid>0 AND cycle_member_id IS NOT NULL) AS fee_payers
      FROM (
        SELECT grouped.*, CASE WHEN cm.status='ACTIVE' AND owner.is_active IS NOT TRUE THEN 'INACTIVE'
          ELSE cm.status::text END AS member_status, cm.member_id,
          GREATEST(0,COALESCE(common_interest,0)-COALESCE(common_interest_paid,0)) AS due,
          GREATEST(0,COALESCE(common_interest_paid,0)-COALESCE(common_interest,0)) AS credit
        FROM (
          SELECT lt.cycle_member_id,
          SUM(amount) FILTER (WHERE transaction_type='MEMBERSHIP_FEE_PAYMENT') AS membership_paid,
          SUM(amount) FILTER (WHERE transaction_type='PENALTY_ASSESSMENT') AS penalties_assessed,
          SUM(amount) FILTER (WHERE transaction_type='SAVINGS_DEPOSIT') AS principal,
          SUM(amount) FILTER (WHERE transaction_type='SAVINGS_INTEREST') AS savings_interest,
          SUM(amount) FILTER (WHERE transaction_type='LOAN_INTEREST_ASSESSMENT') AS loan_interest,
          SUM(amount) FILTER (WHERE transaction_type='LOAN_INTEREST_REPAYMENT') AS loan_interest_paid,
          SUM(amount) FILTER (WHERE transaction_type='COMMON_INTEREST_ASSESSMENT') AS common_interest,
          SUM(amount) FILTER (WHERE transaction_type='COMMON_INTEREST_PAYMENT') AS common_interest_paid,
          SUM(amount) FILTER (WHERE transaction_type='PENALTY_PAYMENT') AS penalties_paid,
          SUM(amount) FILTER (WHERE transaction_type='GROUP_EXPENSE') AS expenses,
          SUM(amount) FILTER (WHERE transaction_type='SHAREOUT_POSTING') AS posted
          FROM ledger_transactions lt
          WHERE lt.cycle_id=$1 AND NOT lt.is_reversal
            ${details ? "" : "AND lt.transaction_type IN ('COMMON_INTEREST_ASSESSMENT','COMMON_INTEREST_PAYMENT')"}
            AND NOT EXISTS (SELECT 1 FROM ledger_transactions rev WHERE rev.reversed_transaction_id=lt.id)
          GROUP BY lt.cycle_member_id, CASE WHEN lt.cycle_member_id IS NULL
            AND lt.transaction_type IN ('COMMON_INTEREST_ASSESSMENT','COMMON_INTEREST_PAYMENT') THEN lt.transaction_type END
        ) grouped
        LEFT JOIN cycle_members cm ON cm.id=grouped.cycle_member_id AND cm.cycle_id=$1
        LEFT JOIN members owner ON owner.id=cm.member_id
      ) balances
      ${details ? "LEFT JOIN members m ON m.id=balances.member_id" : ""}`, [cycleId]);
  return rows[0];
}

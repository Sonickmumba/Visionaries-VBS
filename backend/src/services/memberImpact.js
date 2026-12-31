import { createHash } from "node:crypto";
import { conflict, notFound } from "../utils/httpError.js";

// Posted balances only. This preview never accrues interest or estimates a payout.
export async function memberImpact(client, memberId, lock = false) {
  const { rows: [member] } = await client.query(
    `SELECT m.id,m.first_name,m.last_name,m.is_active,m.user_id,u.role,u.is_active AS login_active,
        m.updated_at::text AS member_version, u.updated_at::text AS login_version,
        u.membership_state, u.suspended_by_membership
     FROM members m LEFT JOIN users u ON u.id=m.user_id
     WHERE m.id=$1 ${lock ? "FOR UPDATE OF m" : ""}`, [memberId]);
  if (!member) throw notFound("Member not found");
  const { rows: cycles } = await client.query(
    `SELECT cm.id,cm.cycle_id,cm.status,cm.exit_pending_from,cm.updated_at::text AS participation_version,c.name,c.status AS cycle_status,
       (SELECT e.from_month FROM cycle_participation_events e
        WHERE e.cycle_member_id=cm.id ORDER BY e.from_month DESC,e.id DESC LIMIT 1) AS last_change_month,
       EXISTS(SELECT FROM cycle_shareouts cs WHERE cs.cycle_id=c.id AND cs.status='POSTED') AS posted_shareout,
       l.*,p.*,d.*,r.*,participation_months(cm.cycle_id,cm.id,cm.status) AS periods,
       EXISTS(SELECT FROM member_monthly_snapshots WHERE cycle_member_id=cm.id) AS has_history,
       EXISTS(SELECT FROM common_interest_allocations WHERE cycle_member_id=cm.id) AS has_allocation,
       EXISTS(SELECT FROM member_shareouts WHERE cycle_member_id=cm.id) AS has_shareout
     FROM cycle_members cm JOIN cycles c ON c.id=cm.cycle_id
     CROSS JOIN LATERAL (
       SELECT count(*)::int AS postings,
         coalesce(sum(amount) FILTER (WHERE transaction_type IN ('SAVINGS_DEPOSIT','SAVINGS_INTEREST')),0) AS savings,
         coalesce(sum(CASE WHEN transaction_type IN ('LOAN_DISBURSEMENT','LOAN_TOP_UP','CONVERTED_PENALTY_LOAN','LOAN_INTEREST_ASSESSMENT') THEN amount
           WHEN transaction_type IN ('PRINCIPAL_REPAYMENT','LOAN_INTEREST_REPAYMENT') THEN -amount ELSE 0 END),0) AS loan,
         coalesce(sum(CASE WHEN transaction_type='COMMON_INTEREST_ASSESSMENT' THEN amount
           WHEN transaction_type='COMMON_INTEREST_PAYMENT' THEN -amount ELSE 0 END),0) AS common_interest,
         coalesce(sum(amount) FILTER (WHERE transaction_type IN ('SOCIAL_FUND_PAYMENT','MEMBERSHIP_FEE_PAYMENT')),0) AS contributions
       FROM ledger_transactions t WHERE t.cycle_id=cm.cycle_id AND t.cycle_member_id=cm.id AND NOT t.is_reversal
         AND NOT EXISTS(SELECT FROM ledger_transactions rev WHERE rev.reversed_transaction_id=t.id)
     ) l
     CROSS JOIN LATERAL (
       SELECT coalesce(sum(amount_assessed-amount_paid),0) AS penalties FROM penalties
       WHERE cycle_member_id=cm.id AND status IN ('ASSESSED','PARTIALLY_PAID')
     ) p
     CROSS JOIN LATERAL (
       SELECT count(*)::int AS declarations,
         count(*) FILTER (WHERE status IN ('DRAFT','LATE','SUBMITTED'))::int AS pending_declarations
       FROM declarations WHERE cycle_member_id=cm.id AND status<>'CANCELLED'
     ) d
     CROSS JOIN LATERAL (
       SELECT count(*) FILTER (WHERE status='PENDING')::int AS pending_loans,
         count(*) FILTER (WHERE status='APPROVED' AND NOT EXISTS
           (SELECT FROM loan_disbursements ld WHERE ld.cycle_member_id=cm.id AND ld.loan_request_id=lr.id))::int AS awaiting_disbursement
       FROM loan_requests lr WHERE lr.cycle_member_id=cm.id
     ) r
     WHERE cm.member_id=$1 AND c.status IN ('DRAFT','ACTIVE')
     ORDER BY c.start_date,cm.id`, [memberId]);
  for (const row of cycles) {
    // A return appends to the original timeline, never overwrites an exit.
    row.rejoin_months = [];
    if (row.status === "INACTIVE" && member.is_active && !row.exit_pending_from && !row.posted_shareout) {
      row.rejoin_months = row.periods.filter(p => p.available && !p.participating &&
        p.month_number > (row.last_change_month ?? 0)).map(p => p.id);
    }
    row.has_participation = row.periods?.length ? row.periods.some(p => p.participating) : row.status === "ACTIVE";
    row.can_exit = !row.exit_pending_from && row.status === "ACTIVE" && !row.postings && !row.has_history && !row.has_allocation
      && !row.has_shareout && !row.declarations && !row.pending_loans && !row.awaiting_disbursement
      && Number(row.penalties) === 0;
    row.can_request_exit = row.status === "ACTIVE" && !row.exit_pending_from && !row.can_exit
      && !row.pending_declarations && !row.pending_loans && !row.awaiting_disbursement
      && row.periods?.some(period => period.available && period.participating);
  }
  const revision = createHash("sha256").update(JSON.stringify({ member, cycles })).digest("hex");
  return { member, cycles, revision };
}

export function requireCurrentImpact(impact, revision) {
  if (impact.revision !== revision) throw conflict("Member details or balances changed. Reopen the review before confirming.");
}

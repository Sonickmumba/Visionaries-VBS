// Read-only triage. Resolve through the normal impact/revision workflow so a
// stale list never authorizes a status change or a financial adjustment.
const pageSize = 25;

export async function membershipReconciliation(query, after = null) {
  const {rows} = await query(`
    SELECT m.id,m.first_name,m.last_name,m.member_code,
      (u.role='MEMBER' AND u.is_active AND NOT m.is_active) IS TRUE AS login_conflict,
      (u.role='MEMBER' AND u.suspended_by_membership AND (m.is_active OR u.is_active)) IS TRUE AS suspension_conflict,
      issues.cycles
    FROM members m
    LEFT JOIN users u ON u.id=m.user_id
    -- A repeated surname is a review hint only. Never merge identities by name.
    CROSS JOIN LATERAL (
      SELECT btrim(m.last_name) <> '' AND
        right(lower(btrim(m.first_name)),length(btrim(m.last_name))+1)
          = ' ' || lower(btrim(m.last_name)) AS repeated_surname
    ) profile
    CROSS JOIN LATERAL (
      SELECT json_agg(json_build_object('name',c.name,'status',cm.status,
        'repeated_surname',profile.repeated_surname AND cm.status='ACTIVE',
        'pending',cm.exit_pending_from,'timeline_conflict',latest.status IS DISTINCT FROM cm.status
          AND latest.status IS NOT NULL,
        'inactive_group',NOT m.is_active AND cm.status='ACTIVE',
        'excluded_activity',cm.status<>'ACTIVE' AND activity.recorded,
        'recorded',activity.recorded) ORDER BY c.start_date,cm.id) AS cycles
      FROM cycle_members cm JOIN cycles c ON c.id=cm.cycle_id
      LEFT JOIN LATERAL (
        SELECT status FROM cycle_participation_events e WHERE e.cycle_member_id=cm.id
        ORDER BY e.from_month DESC,e.id DESC LIMIT 1
      ) latest ON TRUE
      CROSS JOIN LATERAL (
        SELECT EXISTS(SELECT FROM ledger_transactions t
          WHERE t.cycle_id=cm.cycle_id AND t.cycle_member_id=cm.id AND NOT t.is_reversal
          AND NOT EXISTS(SELECT FROM ledger_transactions r WHERE r.reversed_transaction_id=t.id))
          OR EXISTS(SELECT FROM member_monthly_snapshots s WHERE s.cycle_member_id=cm.id)
          OR EXISTS(SELECT FROM declarations d WHERE d.cycle_member_id=cm.id AND d.status<>'CANCELLED')
          OR EXISTS(SELECT FROM penalties p WHERE p.cycle_member_id=cm.id AND p.status IN ('ASSESSED','PARTIALLY_PAID'))
          OR EXISTS(SELECT FROM loan_requests lr WHERE lr.cycle_member_id=cm.id AND lr.status IN ('PENDING','APPROVED'))
          OR EXISTS(SELECT FROM common_interest_allocations a WHERE a.cycle_member_id=cm.id)
          AS recorded
      ) activity
      WHERE cm.member_id=m.id AND c.status IN ('DRAFT','ACTIVE')
        AND NOT EXISTS(SELECT FROM cycle_shareouts cs WHERE cs.cycle_id=c.id AND cs.status='POSTED')
        AND (cm.exit_pending_from IS NOT NULL OR latest.status<>cm.status
          OR ((NOT m.is_active OR profile.repeated_surname) AND cm.status='ACTIVE')
          OR (cm.status<>'ACTIVE' AND activity.recorded))
    ) issues
    WHERE m.id > coalesce($1::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
      AND (issues.cycles IS NOT NULL OR (u.role='MEMBER' AND (
        (u.is_active AND NOT m.is_active) OR (u.suspended_by_membership AND (m.is_active OR u.is_active)))))
    ORDER BY m.id LIMIT $2`, [after,pageSize+1]);
  const data = rows.slice(0,pageSize);
  return {data,next:rows.length > pageSize ? data.at(-1).id : null};
}

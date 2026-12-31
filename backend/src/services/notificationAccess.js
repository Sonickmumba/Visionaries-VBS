// Only internal SQL expressions are interpolated. The viewer need not be the
// subject of a financial event. Compute eligible periods independently of n
// so PostgreSQL can hash them once for the entire inbox.
function access(user, role) {
  const periods = `FROM members viewer
    JOIN cycle_members enrollment ON enrollment.member_id=viewer.id
    JOIN cycle_months period ON period.cycle_id=enrollment.cycle_id
    WHERE viewer.user_id=${user} AND viewer.is_active
      AND participates_in_month(enrollment.id,enrollment.status,period.id)`;
  return `n.archived_at IS NULL AND (n.expires_at IS NULL OR n.expires_at > now()) AND (
    (n.recipient_mode='USERS' AND EXISTS (
      SELECT FROM notification_recipients nr WHERE nr.notification_id=n.id AND nr.user_id=${user}
    )) OR (n.recipient_mode='AUDIENCE' AND n.audience IN ('ALL',${role}) AND (
      ${role} IN ('ADMIN','AUDITOR') OR (${role}='MEMBER' AND CASE
        WHEN n.cycle_month_id IS NOT NULL THEN
          (n.cycle_id,n.cycle_month_id) IN (SELECT period.cycle_id,period.id ${periods})
        WHEN n.cycle_id IS NOT NULL THEN
          n.type IN ('SHAREOUT_POSTED','GROUP_ANNOUNCEMENT') AND
          n.cycle_id IN (SELECT period.cycle_id ${periods})
        ELSE n.type='GROUP_ANNOUNCEMENT' AND EXISTS (
          SELECT FROM members viewer WHERE viewer.user_id=${user} AND viewer.is_active
        )
      END)
    ))
  )`;
}

export const visibleNotification = access("$1", "$2");
export const deliverableNotification = access("u.id", "u.role::text");

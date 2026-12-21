-- Preserve linked active accounts and administrator invitations.
ALTER TABLE users
  ADD COLUMN membership_state text NOT NULL DEFAULT 'APPROVED'
    CHECK (membership_state IN ('PENDING','APPROVED','REJECTED')),
  ADD COLUMN application_profile jsonb,
  ADD COLUMN suspended_by_membership boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT membership_access_guard CHECK (
    NOT is_active OR (membership_state='APPROVED' AND NOT suspended_by_membership)
  );

UPDATE users u SET membership_state='PENDING',
  application_profile=jsonb_build_object('firstName',m.first_name,'lastName',m.last_name,'phone',m.phone)
FROM members m WHERE m.user_id=u.id AND u.role='MEMBER' AND u.invited_at IS NULL
  AND NOT u.is_active AND u.email_verified_at IS NULL;

UPDATE users u SET is_active=false, suspended_by_membership=true
FROM members m WHERE m.user_id=u.id AND NOT m.is_active AND u.is_active AND u.role='MEMBER';

-- A standalone, uninvited login has no membership record to establish entitlement.
-- Keep the original account and require an explicit link instead of guessing identity.
UPDATE users u SET is_active=false,membership_state='PENDING',
  application_profile='{"requiresLink":true}'::jsonb
WHERE u.role='MEMBER' AND u.is_active AND u.invited_at IS NULL
  AND u.email_verified_at IS NOT NULL AND NOT EXISTS (SELECT FROM members m WHERE m.user_id=u.id);

CREATE INDEX membership_review_queue ON users (id)
  WHERE membership_state='PENDING' AND email_verified_at IS NOT NULL;
CREATE INDEX unlinked_member_lookup ON members(last_name,first_name,id) WHERE is_active AND user_id IS NULL;

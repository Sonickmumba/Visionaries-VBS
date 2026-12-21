# Membership access

Apply migration 021, restart all API instances with A1 and deploy the matching frontend together.
Keep old API workers out of service during rollout because the previous signup code does not enforce membership approval.

## Review verified applications

Open Members → Member List → Membership applications. Confirm the person's identity and email with the group before granting access. For someone with an existing record, use Link existing member. Search by the start of the first name, last name or member code. Check the profile and phone before confirming. The original profile, phone, cycle enrolments and financial history remain in place.

Approve as new creates a member without enrolling them in a cycle. Reject leaves the email registered and blocked. The current interface has no undo for rejection. Leave an application pending if uncertain. The queue pages through 25 verified requests at a time. Refresh from start to see newly verified applications.

The migration puts previously active, verified MEMBER logins without a profile or recorded invitation into review. These require linking. If no profile exists, create one without an email first. Existing active linked accounts and administrator invitations keep their access path.

## Invitations and suspension

In Members → Details, use Invite to existing profile for active profiles without logins. If the person already applied, link the application instead. A pending invitation can be resent to its original address. Administrators may also create a member with an email to invite them directly. Approval and cycle enrolment remain separate.

Deactivation blocks member access, invalidates outstanding tokens and revokes sessions. Reactivation restores access suspended by membership deactivation only. Separate account suspensions require administrator review in Settings. A pending invitation revoked during deactivation requires a fresh invitation. Use Redis notification fanout across instances for immediate stream disconnection. In-flight deliveries may already have reached the provider.

## Verification

Run `node scripts/membershipRegression.js` from backend with TEST_DATABASE_URL pointing to local PostgreSQL with permission to create a disposable database. It migrates and seeds that database, disables external email, exercises the API and removes the test database. Tests use locally generated verification tokens. Actual email receipt requires a configured provider.

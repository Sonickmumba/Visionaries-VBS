# Authentication email delivery

Apply backend migration 022 before starting A3. Set AUTH_EMAIL_KEY to the same 32 random bytes encoded as 64 hexadecimal characters on all API and worker instances. Generate it once with `openssl rand -hex 32`. Keep the key in a secret store outside the repository. Back it up separately from PostgreSQL. Drain outstanding messages before replacing it. A wrong key prevents delivery of existing jobs.

Configure RESEND_API_KEY, EMAIL_FROM and FRONTEND_ORIGIN. Restart the API and deploy the matching frontend. At least one API instance must have AUTH_EMAIL_WORKER=true. Disable it on extra replicas if needed. AUTH_EMAIL_PER_SECOND sets an approximate per-worker budget from 1 to 16, default 2. Allow for all replicas and notification emails when sizing against provider quotas. The worker polls once a second when idle and sends up to four messages per batch.

Verification, invitation and reset links enter the queue in the same transaction as their token. Admin codes enter after the session challenge is saved. Codes take priority, followed by password resets. The worker checks current account and token or challenge eligibility before sending. Queued messages never expose a development fallback link in the browser. A queued message can still fail. Accepted means the provider returned a receipt. It does not confirm inbox delivery.

Provider calls time out after ten seconds. Workers recover abandoned leases after one minute. Transient failures get up to six attempts with increasing delays and jitter. Retries use the same job ID as the provider idempotency key. Terminal jobs discard encrypted contents and retain status for seven days.

Run `node scripts/monitor.js` from backend to detect failures in the last hour or jobs older than two minutes. Inspect counts without exposing message contents.

```sql
SELECT kind, coalesce(outcome,'pending') AS status, count(*), min(created_at) AS oldest
FROM auth_email_jobs GROUP BY 1,2 ORDER BY 1,2;
```

Check worker settings, sender verification and quota if jobs accumulate. After a terminal failure request a fresh code or link. No live delivery is required to run `node scripts/authEmailRegression.js` with TEST_DATABASE_URL pointing to local PostgreSQL and database creation privileges. It uses a disposable database and simulated provider responses.

# A4 authentication limits

Apply migration 023 before starting A4. Restart all API instances with the same SESSION_SECRET, database, Redis endpoint and limits. Deploy the updated login page. Production currently assumes one trusted reverse proxy. Ensure it sets the client address and the API is accessible only through that proxy.

## Defaults

Windows start on first use. Counts include successful submissions. The default window is 15 minutes (AUTH_RATE_LIMIT_WINDOW_MS). IPv4 addresses and IPv6 /64 prefixes are counted separately. A different purpose gets its own account and network allowance.

| Scope | Default | Configuration |
|---|---:|---|
| Login or signup per email, verification or reset per token, invitation per token, MFA checks per account | 20 per window | AUTH_RATE_LIMIT_MAX |
| Network per route including CSRF preparation | 300 per window | AUTH_IP_MAX |
| Signup per network | 60 per window | AUTH_SIGNUP_IP_MAX |
| Recovery or resend per network | 100 per window | AUTH_EMAIL_IP_MAX |
| All limited authentication submissions | 3,000 per minute | AUTH_GLOBAL_PER_MINUTE |
| CSRF preparation across networks | 3,000 per minute, separate budget | AUTH_GLOBAL_PER_MINUTE |
| Signup across networks | 300 per minute | AUTH_SIGNUP_PER_MINUTE |
| Recovery, resend and admin code issuance | 60 seconds between requests per account and purpose | AUTH_EMAIL_COOLDOWN_SECONDS |
| Recovery or resend | 6 per 24 hours per email and purpose | AUTH_EMAIL_DAILY_MAX |
| Admin verification | 5 attempts per challenge | Existing challenge policy |

Use positive integers. Logout and financial routes are outside these limits. After HTTP 429 wait for Retry-After before submitting again. Repeated cooldown checks do not consume the daily allowance. Restart sign-in to request a new admin challenge after the cooldown.

## Storage and operations

Redis applies network and aggregate limits before the request body and session are loaded. PostgreSQL applies account, token and challenge limits consistently across processes. When Redis is unavailable, PostgreSQL takes over network and aggregate limits. The two stores have separate network and aggregate counters, so switching can temporarily allow additional traffic. Account limits are unaffected. A PostgreSQL limiter error returns 503.

Counter keys use keyed hashes. The first rejection per window produces a security audit event. Run `node scripts/monitor.js` in backend to see throttled windows. Tune shared-network allowances for normal meeting traffic and size the aggregate budget using measured server capacity. Expired PostgreSQL counters are removed in batches of up to 1,000.

For isolated checks run `node scripts/authLimitsRegression.js` from backend with TEST_DATABASE_URL pointing to local PostgreSQL with database creation privileges. The test requires redis-server on PATH and uses a temporary Unix socket. It does not send email.

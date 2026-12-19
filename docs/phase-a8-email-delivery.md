# Authentication email delivery

Install the backend lockfile with npm ci on Node 20.18.1 or newer and restart API workers. No migration is needed. The local development watcher reloads source changes.

The Resend pool uses four connections per process. Concurrent connections share one DNS lookup. IPv4 and IPv6 results expire at the shortest returned TTL, capped at 60 seconds. If both queries fail, the system resolver handles the request. HTTPS still validates api.resend.com. Only the Resend client uses this pool.

Size AUTH_EMAIL_PER_SECOND across worker processes to fit the shared provider allowance. For example, two workers configured at two each can collectively issue four requests per second. Disable AUTH_EMAIL_WORKER on surplus API replicas. The existing queue leases and job idempotency keys protect retries.

Check auth_email_delivery_error logs for the attempt, retry decision and provider HTTP status. A null status means no usable HTTP status was returned. For 403 check sender verification and key permissions. For 429 check aggregate throughput. After permanent failure request a fresh link. The worker clears failed payloads.

The resend.dev test sender is restricted to the account owner's address. For other members verify a domain in Resend and set EMAIL_FROM to an address on that domain. Set FRONTEND_ORIGIN to the member-accessible site before deployment. An accepted job confirms provider acceptance only.

Run the isolated authEmailRegression.js script with TEST_DATABASE_URL on local PostgreSQL. It simulates the provider and never sends real mail.

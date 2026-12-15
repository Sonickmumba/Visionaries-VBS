# Production Security Runbook

## Required Environment

Set these before running with `NODE_ENV=production`:

- `DATABASE_URL`
- `SESSION_SECRET` with at least 32 random characters
- `FRONTEND_ORIGIN` using the deployed HTTPS app origin
- `RESEND_API_KEY`
- `EMAIL_FROM` using a verified sender domain
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `REDIS_URL` when Redis-backed notifications or fanout are enabled

Enable admin MFA with:

- `ADMIN_MFA_REQUIRED=true`
- `ADMIN_MFA_TTL_MINUTES=10`

## Authentication Controls

- Sessions are stored server-side and cookies are `HttpOnly`.
- Login regenerates the session before attaching the user.
- Unsafe requests require a session-bound CSRF token.
- Auth rate limits use Redis when `REDIS_URL` is available and fall back to local memory for development.
- Admin MFA uses a short-lived emailed code when `ADMIN_MFA_REQUIRED=true`.

## Upload Controls

- Payment proof uploads are signed and use authenticated Cloudinary assets.
- The backend verifies the uploaded asset with Cloudinary before saving the attachment record.
- Store Cloudinary credentials only in the backend environment.

## Monitoring

Review `audit_logs` for:

- `LOGIN`
- `SECURITY_CSRF_REJECTED`
- `SECURITY_RATE_LIMITED`
- admin override and reversal actions

Recommended production alerts:

- More than 10 failed logins for one account within 15 minutes.
- Any CSRF rejection from an authenticated session.
- Sudden rate-limit spikes by IP or email.
- Any admin override, reversal, or month unlock.

## Backups and Disaster Recovery

Minimum PostgreSQL policy:

- Daily encrypted full backup.
- Continuous WAL archiving where the host supports point-in-time recovery.
- Backup retention of at least 30 days.
- Monthly restore drill to a non-production database.
- Export and store schema migration files with every release.

Recovery objectives:

- RPO: 24 hours or better without WAL archiving, under 15 minutes with WAL archiving.
- RTO: 4 hours for database restore plus application redeploy.

## Pre-Production Security Test

Before launch:

- Run dependency audits for backend and frontend.
- Run the backend regression suite and financial accuracy suite.
- Run an authenticated OWASP ZAP baseline scan against staging.
- Manually test role boundaries for Admin, Auditor, and Member.
- Verify cookies are `Secure`, `HttpOnly`, and scoped to the production domain.
- Verify CORS rejects unknown origins.
- Verify Cloudinary direct upload cannot be confirmed with a forged `publicId`.
- Verify admin MFA blocks admin login until a valid code is submitted.

## Phase 2 release

Use a separate migration owner and a non-owner API role without DDL or trigger management privileges. The append-only trigger blocks audit updates, deletes and truncation by ordinary application sessions. A database owner can disable triggers. Keep independent encrypted backups.

1. Provision two individually controlled, verified administrator accounts with working email access. Require ADMIN_MFA_REQUIRED=true in production. The MFA lifetime must be positive and at most 15 minutes. SESSION_MAX_AGE_MS defaults to eight hours and must be at most 24 hours. Existing sessions without an authentication timestamp will require a new login.
2. Back up the database. Run the migrations during maintenance. The first tracked migration run reapplies the idempotent scripts and records their names. Subsequent runs skip completed files. Migration 010 skips its legacy verification backfill if the auth token table already exists.
3. Deploy the API and frontend together. Verify /health and /ready. The latter tests database access to the approval table. Configure HTTPS and one trusted reverse proxy that overwrites forwarding headers. Limit direct API access to the proxy.
4. For local acceptance testing set DUAL_APPROVAL=true. Production always requires dual approval. A single demo administrator cannot complete a protected operation. A 202 response means the request awaits review. Open Settings → Approvals with another administrator. Check the member, transaction, amount and reason, then approve or reject. Approving runs the original posting rules in the same transaction as the decision. Self-approval, a changed payload, an inactive maker and requests older than 24 hours are rejected. Expired requests are hidden. Submit a fresh request if still needed.
5. The protected routes cover loan disbursements, penalty waivers and reversals, ledger reversals and manual overrides. Closing, share-out, user administration, loan requests and ordinary deposits continue under their existing authorization rules.

## Operational checks

Run the following from the repository root with DATABASE_URL supplied through the deployment secret manager. Configure the monitoring service to collect stderr and alert on nonzero status. Do not run multiple copies per deployment.

```sh
node backend/scripts/monitor.js
```

Run every 15 minutes. Exit 1 indicates ledger differences, sensitive changes, throttling, CSRF rejections or repeated login failures. Exit 2 indicates a failed check. The financial check reads the entire ledger. Use a reporting replica with bounded lag for large datasets and measure query duration. Inspect ledger_discrepancies to investigate discrepancies between the transaction header and individual debit and credit totals. This does not compare external bank statements. Never repair balances automatically.

## Encrypted backups and isolated restore drills

Use PGHOST, PGPORT, PGUSER, PGDATABASE and a protected .pgpass file for PostgreSQL command-line tools. These scripts use libpq settings independently of the API's DATABASE_URL. Supply BACKUP_KEY_HEX as 32 random bytes encoded as 64 hexadecimal characters from a secret manager. Preserve the key separately from the backup. Keep the key version with each archive. The encrypted archive contains personal and financial data. Live session rows are excluded.

```sh
node backend/scripts/recovery.js backup "/secure/backups/visionaries-$(date -u +%Y%m%dT%H%M%SZ).enc"
node backend/scripts/recovery.js drill /path/to/trusted-backup.enc
```

Use a unique output filename on a filesystem supporting hard links. Run drills on a separate local test server with PGHOST set to its private Unix socket directory, PGDATABASE=postgres and a role with CREATEDB. The drill authenticates the encrypted file, restores into a randomly named database, checks the ledger, then drops only that database. Use encrypted scratch storage for the temporary plaintext dump. After a crash, inspect for leftover restore databases and scratch directories. Restore only trusted archives. The drill does not perform production failover or verify retention, offsite storage or point-in-time recovery.

The scripts are on demand. Configure the hosting scheduler, retention policy, monitoring destination and access to the backup key before launch. No production jobs or external alerts are enabled by running the test suite.

For an isolated regression and recovery exercise on a disposable local PostgreSQL cluster, set TEST_DATABASE_URL to a local PostgreSQL URL with a Unix socket host and run the following command. The test creates its own database, posts synthetic transactions, restores an encrypted copy, verifies reconciliation, checks detection of a deliberately unmatched header in a rolled-back transaction and removes its temporary databases.

```sh
TEST_RESTORE=true node backend/scripts/phase1Regression.js
```

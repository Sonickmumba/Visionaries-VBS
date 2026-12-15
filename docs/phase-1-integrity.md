# Phase 1 rollout and verification

The application still uses the existing interest, allocation, penalty, savings cap, loan-only declaration and share-out formulas. Repayments use the loan statement's combined non-reversed principal and assessed interest balance. The ledger validates each line in integer ngwee at the same precision as PostgreSQL NUMERIC(14,2). The declaration deadline includes the entire final day in Africa/Lusaka.

## Upgrade an existing installation through migration 010

Back up the database. During a maintenance window check both queries for duplicates. Resolve any results through financial review before migration. No migration automatically removes records.

```sql
SELECT loan_request_id, count(*) FROM loan_disbursements
WHERE loan_request_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
SELECT reversed_transaction_id, count(*) FROM ledger_transactions
WHERE reversed_transaction_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
```

Apply the two new migrations to the intended database before starting the updated API. The repository's general migration command reruns earlier migrations, including migration 010's account verification backfill. For an existing installation already at 010 use only the incremental files.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f backend/migrations/011_financial_integrity.sql -f backend/migrations/012_password_reset.sql
```

Deploy the frontend and API together. Financial clients must send a unique Idempotency-Key header (1–128 characters) per intended write and reuse it for retries with the same payload. The browser retains unresolved keys across reloads in the same secure tab. Separate tabs and devices do not share pending keys. When a month has locked, some routes can report a lock conflict before checking replay history. Reconcile uncertain postings against the ledger before creating another payment.

Configure FRONTEND_ORIGIN, RESEND_API_KEY and EMAIL_FROM. Verify delivery with a controlled inbox in staging. Reset links expire in 30 minutes. Successful resets invalidate remaining reset tokens and stored sessions, including pending administrator MFA challenges.

## Local regression checks

Run npm test and npm run build --prefix frontend. For real database tests provide a local PostgreSQL connection with CREATEDB permission. The script creates, migrates, seeds and drops its own randomly named database. It disables external email delivery.

```sh
TEST_DATABASE_URL=postgresql://localhost/postgres TEST_GROUP_SIZE=500 node backend/scripts/phase1Regression.js
```

The closing time includes two concurrent HTTP requests against a synthetic group with sparse financial history. Measure again on staging with representative ledger history, network latency and reporting traffic before sizing a production deployment.

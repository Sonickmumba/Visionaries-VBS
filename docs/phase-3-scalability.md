# Phase 3 deployment and performance

Run the backup and recovery checks in [the security runbook](production-security-runbook.md) before upgrading. Run `npm run migrate` with the migration owner during maintenance, then deploy the API and frontend together. Migration 014 builds indexes on existing ledger and queue tables and can block writes during index creation. Allow the API role to read and insert closing jobs and update their status. Check /ready after rollout.

## Pool and worker

Each API process defaults to 10 PostgreSQL connections, including the closing worker. Reserve capacity for session storage, monitoring, migrations and administration. Size DB_POOL_MAX across all replicas within that budget. The defaults are a 5 second checkout timeout, 30 second idle pool timeout and 60 second limits for individual statements and idle transactions. For large index builds or backup verification, adjust DB_STATEMENT_TIMEOUT_MS on the maintenance process independently. The API logs slow queries and transactions with pool counts and timings.

The browser submits the same closing form with Prefer set to respond-async. A 202 response acknowledges queueing. Only the submitting administrator can read the job at /api/monthly-closing/jobs/{id}. The browser polls for the final receipt and displays success only after commit. The existing synchronous endpoint remains available to API clients without that preference. Reuse the original Idempotency-Key for retries. A failed job rolls back all postings. Correct its cause before submitting a fresh request.

Each API process drains a PostgreSQL queue with one worker, triggered immediately on submission and every 15 seconds for recovery. Concurrent workers skip locked jobs. If an API process stops mid-close, PostgreSQL rolls back the transaction and the job can be picked up again. A job stays QUEUED until commit. Review older queued jobs and failures with the following query.

```sql
SELECT id, cycle_month_id, status, created_at, finished_at, error
FROM closing_jobs
WHERE (status='QUEUED' AND created_at < now()-interval '5 minutes')
   OR (status='FAILED' AND finished_at > now()-interval '1 day')
ORDER BY created_at DESC;
```

## API changes

Loan requests default to 50 rows, declarations to 100. Both accept page and limit, capped at 250 rows per page. Use pagination.totalPages to retrieve subsequent pages. Loan totals cover all requests. Reports and closing preview still return complete datasets for summaries, filtering and export. The frontend renders 50 rows at a time. Large exports and full report responses still require memory proportional to the number of rows.

## Reproduction

Set TEST_DATABASE_URL to a local PostgreSQL server with CREATEDB privileges. The scripts create and remove temporary databases. The larger test requires several GB of free disk space. Fixture creation and final reconciliation are outside the timed HTTP calls.

```sh
node backend/scripts/phase1Regression.js
TEST_CONCURRENCY=100 EXPECTED_HASH=26ba7f0db24aea70171344f53be9b6e67da62b12cccde9d428391777e2f88607 node backend/scripts/scalability.js
TEST_GROUP_SIZE=5000 TEST_TRANSACTIONS_PER_MONTH=20 DB_STATEMENT_TIMEOUT_MS=180000 node backend/scripts/scalability.js
```

The fixture uses ten months of synthetic deposits and loans. The checksum covers preview totals, closing summary and sorted snapshot values excluding generated identifiers and timestamps. The regression fixture separately tests reversed entries, mixed repayment types, missing activity, queued and synchronous closing, repeat submissions and concurrent workers. The measurements use local HTTP requests with a test session and a private PostgreSQL socket. Production latency, multi-replica throughput and sustained load require measurements in the deployment environment.

| 500 members and 25,000 transactions | Phase 2 | Phase 3 |
| --- | ---: | ---: |
| Preview SQL calls | 1,505 | 6 |
| Preview time | 290 ms | 27 ms |
| Closing SQL calls | 10,029 | 62 |
| Synchronous closing time | 974 ms | 223 ms |

All 100 simultaneous preview requests succeeded on the 500-member workload. The 95th percentile was 616 ms. These are individual local runs and should be used as regression references.

With 5,000 members and 1,000,000 initial transactions, preview took 461 ms, the group member-statement report took 342 ms and synchronous closing took 4,041 ms across 332 SQL calls. The individual report matched the selected member in the group report, and the ledger discrepancy count was zero.

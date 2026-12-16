# Phase 5 financial precision

## Calculation and settlement

The backend uses a private decimal.js context with 40 significant digits. Calculation records use PostgreSQL NUMERIC(38,18). The existing monetary ledger, payment columns and balance checks still use ngwee. Currency amounts use the configured rounding mode and at most two decimal places. Cycles configured for fewer places retain that restriction. The rates, borrowing classifications, penalty rules, allocation eligibility and last-member remainder rule are unchanged.

For each member, closing adds the sum of previous exact interest less booked interest to the ledger opening balance. That reconstructs the unrounded calculation balance. Interest accrues on this balance using the existing deposit and repayment formulas. The posting settles the new interest plus the previous unposted fraction. A zero settlement creates no ledger entry. Common interest retains the raw allocation and charge separately from the assigned currency base and final charge. Group surplus compounds from the precise previous close.

The view monthly_interest_residuals excludes reversed interest fractions using posting IDs. Reclosing updates the existing snapshot for the month. Historical snapshots without calculation fields contribute zero adjustment. A reversal does not retroactively rewrite later closed snapshots. Reconcile affected periods through the existing correction workflow before using their reports.

## Reading results

Closing previews expose decimal strings under member exact and response exactTotals. Persisted snapshots and closing summaries expose exact_savings_interest, exact_accumulated_savings, exact_loan_interest and exact_loan_balance. The member-statements report adds precise cumulative interest. Preserve decimal strings on export. Share-out preview exactTotals describes calculated balances before settlement. Existing currency totals add individual rounded member amounts. Rounding a group total once can produce a different figure. No automatic redistribution was introduced.

## Release and recovery

1. Back up the database, verify restoration on a separate instance, pause closing workers and drain writes. Record the current release and ledger discrepancy count.
2. In backend run npm ci and npm run migrate with the intended environment. Migration 015 adds nullable columns and a view. It leaves historic amounts intact. Deploy the API and workers together. Avoid mixed versions during closing.
3. Verify the migration entry, preview a known cycle and compare exact totals to individual calculations. Confirm SELECT * FROM ledger_discrepancies returns no new rows. Verify a closing on an isolated copy before enabling live closing.
4. If rollback is needed, pause writes and workers. Before the first new close the previous release can run against the additive schema. Keep the migration and data intact. After new closes, older code ignores fractions. Suspend further closes until reconciliation and forward repair. For full recovery restore a verified pre-release backup to an isolated database and reconcile all later transactions before cutover. Never drop calculation columns to undo financial activity.

## Verification

Run npm test and npm run test:regression in backend and frontend, plus npm run build in frontend. The backend database test applies migrations to ephemeral PGlite, checks repeated closing, reversal, fractional balances, zero postings and ledger balance. Rerun the native PostgreSQL benchmarks in phase-3-scalability.md before deployment. New summary and snapshot fields change benchmark hashes.

A local single-run comparison using the scalability fixture with in-process PGlite measured the following durations in milliseconds. This measures the test environment only. Native PostgreSQL shared memory was unavailable.

| Members | Transactions | Preview before / after | Statements before / after | Close before / after |
|---:|---:|---:|---:|---:|
| 500 | 25,000 | 50 / 59 | 29 / 30 | 296 / 324 |
| 5,000 | 1,000,000 | 1,705 / 1,764 | 942 / 946 | 6,577 / 6,764 |

The private four-month replay compared savings against each populated Excel row. September and October used savings inputs only. Their other financial schedules and final share-out remain outside this precision verification.

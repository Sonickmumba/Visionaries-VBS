# M8 regression results

**Hold final posting.** All changes to records, including month locks and migration 024, were confined to disposable databases. No live roster decisions were made.

## Restored database

The backup matched row counts across 47 tables, including 104 ledger transactions, 31 declarations and one expense. SHA-256 was e98054b5efb45ec8e435971c4a45fc81085d54da8a878fdf91fc5243ebe5f35a.

* Read-only share-out calculation succeeded. Saving a preview failed because group_surplus_months.net_posted_expenses was missing. I tested migration 024 inside a transaction on a restored copy. Saving then succeeded. Apply through the migration process after approval and verify the saved preview before posting.
* Current enrolments yielded 36 July snapshots, 32 eligible for share-out and three excluded participants with financial activity. The proposed roster yielded 31 July snapshots, 30 eligible and one unresolved exclusion. Both July trials gave K623,300 accumulated savings and K634,363 loans including interest. All six months remain open in the backup.
* K542,000 deposits + K2,480 membership + K7,440 social fund less K551,620 loans leaves K300. The K300 expense was reversed. At 15%, the app assesses K45. Confirm the actual fee against the statement before any reposting.

## Separate Excel replay

I used numeric inputs from the screenshots in a disposable database with ledger inputs supplied directly, expense approvals, monthly closing services and share-out preview. This bypasses declaration entry and does not verify each original source transaction. The assumptions were 31 participants through August, row 20 inactive from September, proportional allocation to non-borrowers and below-minimum borrowers through October, then equal allocation to all participants. Fees were K300 in July and September and K200 in each subsequent month.

| Month | Exact accumulated savings | Unborrowed | Common pool | App surplus rounded |
|---|---:|---:|---:|---:|
| July | 623300 | 0 | 0 | 11063.00 |
| August | 840995 | 91784.20 | 13767.63 | 14274.95 |
| September | 994169.25 | 166106.20 | 24915.93 | 17681.19 |
| October | 1168019.6375 | 79816.20 | 11972.43 | 21425.87 |
| November | 1378872.583125 | 217341.20 | 32601.18 | 26594.75 |
| December | 1590303.47059375 | 295276.25 | 44291.44 | 32653.96 |

Savings and available balances reconcile to the displayed precision. Each pool equals 15% of available funds rounded to cents and reconciles to allocations. Excel shows November and December per-person amounts. Payments can differ from assessments. October had K386.67 in member credits. The screenshots do not provide an independent surplus schedule.

## Share-out bridge in K

| Component | Excel named rows | App preview |
|---|---:|---:|
| Savings | 1590303.47059375 | 1590303.43 |
| Equal surplus | 0 | 32653.96 |
| Loans including final interest | −1292081.81357075 | −1275981.60 |
| Separate unpaid penalties | 0 | −5200.00 |
| Common interest | −44291.4375 | −43781.96 |
| Final payment | 10000 | 0 |
| Net | 263930.219523 | 297993.83 |

Excel's common-interest total includes a blank row. The net reconciles with 30 charges of K1476.38125. The app excluded K333.65 common interest for the inactive participant, who also had K80 membership and K240 social contributions. Posting is blocked. The app allocated K32,653.96 across 30 eligible participants at K1,088.46 or K1,088.47 each. Excel's proportion/loss column is empty. The final K10,000 payment is outside the December replay.

Before relying on payouts, resolve the inactive balance, reconcile member loan carry-forwards and penalty interest, verify credits and the final payment, and compare with a completed Excel surplus distribution. Excel rolls some penalties into subsequent interest-bearing balances. For example August's K34,500 plus K200 became September's K34,700 with K5,205 interest, K30 above interest on K34,500. The aggregate bridge alone cannot establish the cause of every member difference.

## Coverage and repeatability

* 241 backend and 425 frontend tests passed. Frontend production build passed. The membership and expense HTTP regressions passed after updating the membership test to submit a current review and reject missing or stale reviews.
* From backend with TEST_DATABASE_URL set to a local PostgreSQL maintenance database with database creation rights, run `node scripts/m8Regression.js`. Five consecutive runs passed using three synthetic savers. Each raced two requests per month and two final postings, injected a rollback before commit, and checked approvals, posting audit, member count and ledger discrepancies. No live accounts or email delivery required.
* Additional isolated probes covered both lock orders for participation changes and concurrent financial writes, competing administrator decisions and simultaneous re-enrolment.
* Local service timings with 10,000 members and 100,000 ledger transactions were 1.27 ms median and 2.25 ms p95 across 400 membership reviews at concurrency eight, 34.26 ms maximum. Readiness took 117–134 ms and preview 192 ms. Reconciliation returned 25 results with 500 flagged. These measurements exclude browser, network and sustained production load.

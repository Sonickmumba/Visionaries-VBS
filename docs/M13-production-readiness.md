# M13 release assessment

**Hold production release and final share-out.** The isolated replay reconciles internally. The Excel and app amounts still give opposite payment directions for row 3.

## July–December replay

The test used numbered rows from the supplied schedules and the application’s batch ledger, monthly closing, preview and posting services in a new PostgreSQL database. It bypassed declaration entry and approval. Row 20 participated through August and was excluded from September to reproduce the sheets. This is a simulation of eligibility, not an approved exit. The replay used the corrected August repayment split, K300 expenses in July and September, K200 each October–December, proportional common interest through October and equal allocation thereafter. The final K10,000 payment was outside the replay. Each month had two competing close requests, one success and one conflict.

| Month | Exact savings | Unborrowed | Common pool | Accumulated surplus |
|---|---:|---:|---:|---:|
| July | 623300 | 0 | 0 | 11063.00 |
| August | 840995 | 91784.20 | 13767.63 | 14274.95 |
| September | 994169.25 | 166106.20 | 24915.93 | 17681.19 |
| October | 1168019.6375 | 79816.20 | 11972.43 | 21425.87 |
| November | 1378872.583125 | 217341.20 | 32601.18 | 26594.75 |
| December | 1590303.47059375 | 295276.25 | 44291.44 | 32653.96 |

Monthly savings and unborrowed balances match Excel. Common pools match 15% of those balances rounded to cents. Individual assessments and payments require separate review. The initial test input omitted K200 where a K50 penalty was also paid. After correcting the input, the replay checked all six monthly assessed totals and reproduced the M12 net. The saved and reloaded draft agreed, with zero ledger discrepancies. Posting was rejected for the excluded member with unresolved balances and common interest. A separate clean-cycle regression verified successful posting, rollback and duplicate prevention.

## Settlement comparison

| Amount in K | App estimate | Excel |
|---|---:|---:|
| Positive balances | 750302.16 (17) | 729869.20 (16) |
| Owed by members | 452308.33 (13) | 465938.98 (14) |
| Net | 297993.83 | 263930.22 |

The K34,063.61 difference is broken down in [M12](M12-reconciliation.md). Excel row 3 owes K1,965.20 in the sheet and receives K4,046.29 in the app. October shows K57.50 remaining and K50,000 new borrowing plus K2,933.33 in an adjacent column, making K52,990.83. The replay has no corresponding transaction for K2,933.33. It applies 15% to K50,057.50 giving K57,566.125, versus K60,939.4545 after applying the same rate to Excel's October balance. Verify the adjustment and the K2,633.33 on row 27 against original records. The separate unpaid penalties, common interest, and surplus also affect final balances. No balancing transactions were invented.

## Local and release checks

* The verified backup restored 47 tables with 104 ledger transactions, one expense, 31 approved July declarations and one submitted December declaration. All six months remain open. Three excluded participants require review. The July fee is reversed. Resolve these items before using the local cycle to validate settlement.
* The production build and isolated membership, expense, session, simulated email and concurrent posting regressions passed. The local configuration fails production validation. Configure an HTTPS deployment origin, administrator MFA, a production session secret and disabled development email fallback. Verify actual delivery in staging with authorization.
* The reconciliation step alone measured 25.64 ms p95 across 20 local runs with 10,000 repeated rows. No sustained production load, live mail or deployed staging smoke test was performed.
* Recheck with confirmed participant dates, actual expenses, reconciled adjustments, final payment and approved surplus distribution. Compare each member's payable or receivable before release.

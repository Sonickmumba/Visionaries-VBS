# M12 share-out reconciliation

## Excel reconstruction

For each of the 30 named rows, I subtracted the loan, 15% final loan interest and K1,476.38125 common interest from accumulated savings. I added the K10,000 payment only to the last member. The 16 positive rows total K729,869.202013125 and the 14 negative rows total −K465,938.982490125. The resulting K263,930.219523 matches Excel.

The blank row also displays K1,476.38125. The common-interest column totals K45,767.81875, but the named rows deduct K44,291.4375. The final net uses the named rows. Confirm whether the blank row should be removed from the formula range.

The sheet shows K295,276.25 brought forward plus K10,000 received. Assuming full collection of the negative balances, K305,276.25 + K465,938.982490125 − K729,869.202013125 leaves K41,346.030477 before any other commitments. This is a cash cross-check only. The screenshot does not establish that this amount is distributable surplus.

## Comparison with the prior M8 six-month simulation

| Component | Excel | M8 simulation | Effect on app net relative to Excel |
|---|---:|---:|---:|
| Savings | 1590303.47059375 | 1590303.43 | −0.04059375 |
| Allocated surplus | 0 | 32653.96 | +32653.96 |
| Loan and final interest deduction | 1292081.81357075 | 1275981.60 | +16100.21357075 |
| Separate penalty deduction | 0 | 5200 | −5200 |
| Common-interest deduction | 44291.4375 | 43781.96 | +509.4775 |
| Final payment | 10000 | 0 | −10000 |
| Net | 263930.219523 | 297993.83 | +34063.610477 |

These are different settlement scenarios. Excel leaves the allocation column blank. The simulated surplus divides into 14 shares of K1,088.46 and 16 of K1,088.47. Confirm the actual surplus and allocation roster. Verify the K10,000 payment date and ledger treatment before crediting it, so it cannot be counted twice. Reconcile loan and converted penalty records member by member, then check common-interest credits and the excluded participant. The bridge explains the arithmetic difference without authorizing adjustments.

## Current backup and checks

The restored database is at July entry with six unlocked months and three excluded participants requiring review. Its provisional calculation has 24 positive entitlements of K378,929.17 in total and eight negative balances of K243,306.61 in total. Both preview and reloaded draft gave K135,622.56 net. The test transaction was rolled back. No M9 status changes, expense replacement, payment, month lock or share-out was applied locally.

The administrator and auditor final review checks each settled member amount against its components and compares seven totals and the member count with the summary. The check uses the existing member rows and no extra database queries. It does not establish ledger completeness, cash availability or payment status. A local 20-run test with 10,000 repeated rows and a deliberately mismatched summary measured 26.13 ms p95 for reconciliation alone. All 245 backend and 428 frontend tests, production build and three isolated PostgreSQL regression scripts passed.

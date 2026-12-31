# UI10 reporting checks

The savings and loan schedules read approved month-end snapshots for one month. An open month has no approved schedule. The first columns match the workbook. Additional export columns carry stored exact values and separately identify assessed charges and converted penalties. Import long decimals as text in Excel to preserve digits. A dash indicates unavailable data. Search filters both the schedule footer and report exports across all pages. Ledger and audit CSV files cover the displayed page.

Loan payments include paid interest, principal, common interest and penalties. Outstanding balance is the posted closing balance less new borrowing, including top-ups and penalty conversions. Posted group expenses appear separately. Compare those components before comparing an Excel footer containing fees.

## Reconciliation log

These are workbook checkpoints from the supplied screenshots. No live cycle was queried. Start with July and pause at any unexplained difference. Record the month, member code, field, workbook amount, saved amount, difference and supporting reference before advancing.

| Month in 2026 | Workbook evidence | Status |
|---|---|---|
| July | K542,000 deposits plus K81,300 interest equals K623,300. Loan footer K551,920 includes K300 provisionally classified as a transaction fee. August opens at K551,620. | Pending comparison with approved snapshots |
| August | K108,000 deposits, K109,695 interest and K840,995 closing savings. Loans close at K651,928.80. | Check corrected repayment split and K200 penalty treatment |
| September | K994,169.25 closing savings. K714,066.12 loan footer includes K300 fees. October opens at K713,766.12. | Verify fee independently |
| October | K1,168,019.6375 accumulated savings. K960,248.698 loan footer includes K200 fees. | Verify exact decimals and unexplained adjustments separately |

## Performance scope

Reports render at most 50 records per page. The centre still transfers the selected report in full for in-browser filtering and exports. For larger deployments, benchmark real payloads and concurrency before setting limits. Server-side filtering, aggregate totals and streaming exports should use the same authorised selection and snapshot. Simulated render timings exclude network, browser layout and printing.

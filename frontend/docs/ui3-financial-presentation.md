# UI3 financial presentation and safe actions

## Amounts

Use money for summary text, exactMoney for reconciliation and unformatted API fields for requests. K1,168,019.6375 displays as K1,168,019.64 in a summary. A confirmed zero displays as K0.00. Missing and invalid amounts display as —. MoneyDisplay supports loading, pending and failed states. A positive outstanding amount means the member owes the group. Negative amounts retain a minus sign. Group ledger debit and credit columns remain independent account entries.

The dashboard display adapter checks source fields before displaying derived balances. It does not replace the financial model. Combined report amounts align decimal places for the existing repayment sum and penalty difference. These presentation helpers must never supply posting amounts. The UI cannot recover digits already rounded upstream.

## Reports

The shared report centre searches the returned schedule before pagination. Sorting uses raw column values. Each page mounts up to 50 rows in one layout. On phones, use Compare in table to switch from expandable cards. Details use the selected response row. Summary cards, print and CSV cover the full returned report, including rows outside local search. CSV uses raw values and existing formula escaping. Spreadsheet importers can auto-format numeric strings, so import reconciliation columns as text when trailing zeros matter.

## Safe actions and follow-up

FinancialReview takes an action, subject, workspace period, amounts and consequence. Only show before and after balances supplied by a verified preview. It blocks repeat confirmations while the original request runs. A cancelled review calls no write handler. Use the existing API client for retry keys. An ambiguous acknowledgement is not evidence of a posting. Monthly closing requires an approved run before showing success.

| Workflow | UI3 coverage or owning phase |
|---|---|
| Savings deposits | Review, validation, unchanged submission payload, receipt |
| Monthly closing | Review, allocation method, lock choice, preview amounts and approval handling. UI9 owns the full closing workflow |
| Account linking | UI6 will review both identities and membership consequences |
| Declarations | UI7 will review payment splits and evidence |
| Loan disbursement and repayment | Shared feedback now. UI8 will review the borrower, principal, interest and disbursement impact |
| Contributions, penalty conversion and expense approval | UI8 will review the member, obligation or expense and ledger effect |
| Reversal | UI10 will review the original reference and compensating entry |
| Shareout | UI11 will review final deductions, payout totals and posting impact |

TransactionFeedback displays only available metadata. View transaction opens details from the returned record unless a caller supplies a transaction link. A review reference is distinct from a posting reference. The message catalogue includes recovery copy for UI4. Authentication and email delivery were not changed.

## Verification

Run npm test and npm run build in frontend. Tests use synthetic records and simulated responses. Coverage includes delayed or missing acknowledgements, repeat clicks, cancellation, approval states, retry key reuse, export precision, responsive switching and full-result searching and sorting. These checks do not establish live reconciliation, physical device behaviour or throughput under production load.

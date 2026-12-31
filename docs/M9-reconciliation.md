# M9 membership reconciliation

The administrator review list now identifies active enrolments when the first-name field ends in the full surname as a separate word. This is a data-quality hint. A legitimate name can match. Check the member code, original declarations and transaction history before changing a record. The list remains read-only, restricted to administrators, and paginated at 25 results.

## Restored-copy tests

| Case | Expected and verified result |
|---|---|
| Four repeated-surname profiles without activity | Each passed the unused enrolment check and had no ledger transactions or declarations. Tested exit from month one and preserved the original profiles. |
| One inactive group member with unused enrolment | Tested exit from month one without deleting the profile. |
| Two inactive original profiles with continued participation in Excel | Tested group reactivation with logins still disabled. Loan principal remained K50,096 and K59,628. |
| Inactive original profile absent from September onward | Kept enrolled for July. K12,573 loan and K320 contributions remain under review and block final posting. Check the August repayment and treatment of contributions before any exit. |
| Repeated surname with actual activity | Preserved the enrolment and declaration. Verify spelling separately. |

The trial reduced July participation from 36 to 31 and reduced unresolved exclusions from three to one. Thirty members qualified for provisional share-out. The trial verified five participation events, nine audit records, unchanged login access and unchanged content across the other 42 tables. A separate rollback trial restored the original review queue. An isolated July close yielded K623,300 savings and K634,363 loans including interest. The reversed fee still leaves K300 unborrowed and K45 common interest.

## Regression and scale

241 backend and 425 frontend tests passed, along with the frontend build and the membership, expense and six-month PostgreSQL regression scripts. The review query used one database request. Local measurements with 10,000 participants and 100,000 ledger transactions were about 29 ms for zero or four flagged profiles and 1.55 ms for the first page of 500 flagged profiles. These are single-run measurements, not production latency guarantees.

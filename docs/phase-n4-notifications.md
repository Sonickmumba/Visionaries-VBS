# N4 in-app notices

Apply migration 019 before deploying the backend. The migration creates the daily reminder register and supplies the original notification preferences if absent. Existing preferences are preserved. Restart the API processes and refresh the frontend to load N4.

## Settings

Use Settings → App → Notification Preferences. Enter comma-separated calendar days from 1 to 31. A blank list disables that reminder category. The same preferences apply to all active cycles. The displayed cycle defaults help spot mismatches. The scheduler uses each month's actual window dates, including windows that span a month boundary. A calendar day outside a window never triggers an alert.

The first scheduler run at or after 08:00 Africa/Lusaka on a matching date queues the reminder. Workers check about once per minute. The unique month, reminder type and date entry prevents duplicates across restarts and concurrent servers. Missed days are not backfilled. Closed, processing and review months are skipped.

Declaration days also prompt linked, active borrowers with a positive posted loan balance and no posted repayment or submitted repayment declaration for the month. This is a personal reminder to review a statement. It makes no delinquency determination and adds no charges. Posted activity stays visible to the group. Payout reminders use their separate list. Email and SMS are outside N4.

Administrators can use Notifications → New announcement. Pending and rejected expense notices are administrative. Approved expenses and reversals are shared without bank references or review notes. A share-out notice appears on posting. Previews do not trigger it. Individual statements retain the existing permissions.

## Separate financial regression

On both N3 and N4, inserting a K80 membership payment and K240 social fund payment for the synthetic member before the declaration in the 500-member phase1Regression scenario caused closing to reject a negative ledger entry. The original fixture passed. Contribution posting and visibility are checked independently in expenseRegression.

The allocation function rounds each charge and assigns the entire remaining difference to the last member. A separate equal-weight reproduction with 500 members, K320 unborrowed and 15% interest yields a K48 pool. The first 499 charges at K0.10 consume K49.90, leaving negative K1.90. This needs a dedicated financial review. No allocation or closing rules changed in N4.

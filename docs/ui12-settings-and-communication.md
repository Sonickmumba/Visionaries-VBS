# UI12 settings and communication

| Area | Source | Scope and effect |
| --- | --- | --- |
| General | App shell, frontend money formatter, reminder scheduler | The group name, currency (ZMW) and Lusaka reminder time are displayed for reference. |
| Access management | Settings context and paged user search | Roles, invitations and sign-in access apply to accounts. Suspending sign-in leaves membership and financial history intact. Manage membership separately in Members. |
| Financial configuration | Selected cycle, penalty types, active cycle defaults in app settings, review policy | Check the selected cycle before editing. Rate and rounding controls apply to drafts. Defaults and deployment approval policy have separate scopes. |
| Communications | Group notification preferences in app settings and individual notification channels | Group settings control event preferences and reminders. Individual enrollment and provider availability affect delivery. Provider acceptance does not confirm receipt. Security emails operate independently. |
| Security | Administrator MFA policy and session controls | Administrator sign-in follows the deployment policy. Use password recovery for resets and sign out to end the current session. |

## Validation

Use disposable fixtures for API tests. Check own activity, shared financial events and announcements separately. A member's own group-visible event can appear in both activity filters. Opening one of several repeated events should mark only that receipt. Return to the same filter and page. Where a detail view is unavailable, verify the destination report and period.

Check paged account search and unsaved changes before navigating. Verify channel status with simulated delivery results and denied browser permissions. Browser layout, device performance and real delivery require separate checks.

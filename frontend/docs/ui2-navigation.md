# UI2 navigation and period context

## Current behaviour

The app uses React state. The first history entry receives a workspace identifier and a page name. A change of destination pushes those two fields without changing the URL. Back and Forward restore allowed destinations for the same workspace. Switching accounts remounts the portal. An old entry from another session is ignored. Queue filters, drafts, selected records and scroll position are not restored by history. A refresh selects the role dashboard. The notification Back button goes to that dashboard. A notification can request a report, but following a notification does not preserve the previous filters. No bookmark or new URL handling was added.

Dashboard badges use the current response only, so navigation makes no extra polling requests. Declaration review is scoped to the dashboard cycle and month. Pending loans are scoped to its cycle. A missing count is omitted. Navigating away clears the snapshot. Unread counts come from the existing notification provider.

Declarations, expenses, common interest, closing, reports and shareout share a session-local selection. A change remounts the selected workspace. Changing the period after input asks for confirmation, including some filter changes. This does not save drafts or guard every route transition. Common interest and closing require an active cycle. Current-only pages use their own response. Reports follow their month support. Shareout is cycle-wide. Captions describe the workspace, not a transaction date. The client does not grant permissions or decide financial eligibility.

## Destination matrix and proposed future URLs

Paths below are proposals only. Admin paths also apply to auditors for permitted reads, except monthly closing and settings. Member paths preserve the existing group transparency policy.

| Group | Current ID | Proposed path | Scope or entry point |
|---|---|---|---|
| Overview | dashboard | /admin/dashboard | Current summary |
| Management | members | /admin/members | Directory |
| Management | cycles | /admin/cycles | Cycle register |
| Transactions | declarations | /admin/declarations | Selected month or dashboard review |
| Transactions | savings | /admin/savings | Current posting context |
| Transactions | loans | /admin/loans | Current context and optional pending cycle |
| Transactions | penalties | /admin/penalties | Current assessment context |
| Transactions | expenses | /admin/expenses | Selected month |
| Financial management | common-interest | /admin/common-interest | Active cycle and month |
| Financial management | closing | /admin/monthly-closing | Active cycle and month, admin only |
| Financial management | shareout | /admin/shareout | Full cycle |
| Reporting | reports | /admin/reports | Report scope |
| Reporting | ledger | /admin/ledger | Register filters |
| Reporting | audit | /admin/audit | Audit filters |
| System | notifications | /admin/notifications | Personal inbox |
| System | settings | /admin/settings | Admin only |
| Home | member-dashboard | /member/dashboard | Includes direct Reports access |
| Savings | my-savings | /member/savings | Member |
| Declare | my-declaration | /member/declaration | Current declaration |
| Loans | my-loans | /member/loans | Member |
| More | member-more | /member/more | Delivery preferences, help and logout |
| More | my-statement | /member/statement | Statement |
| More | my-penalties | /member/penalties | Penalties |
| More | my-reports | /member/reports | Transparent group reports |
| More | my-shareout | /member/shareout | Member shareout |
| More | my-notifications | /member/notifications | Personal inbox |

## Separate routing approval

Resolve the authenticated role before rendering a route. Check allowed destinations, membership and period access on each request. Fall back to the role dashboard for unknown or forbidden paths. Show an explicit period picker for unavailable periods. Keep credentials, member details, balances, proof files and notification payloads out of URLs. Store a validated internal return destination and filter context in session memory. On notification return, restore that view only if it remains permitted. Drop return state on sign-out. Test hard reload, new tab, session expiry, account switch and Back/Forward before enabling deep links.

## Verification

Frontend tests use synthetic fixtures and mocked requests, including delayed previews, stale targets, locked months, missing cycles, queue links, sidebar preferences, mobile navigation, focus restoration, history and role controls. The production build checks bundling. Physical keyboard and safe-area behaviour on phones and live account flows still need device testing.

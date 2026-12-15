# Frontend Redesign Completion Matrix

This matrix is the presentation-only contract for the `new-frontend-design` branch. Existing request builders, validation helpers, financial totals, approval handlers, exports, and monthly-closing functions remain unchanged.

## Global Surfaces

| Surface | Desktop | Mobile | Required states |
| --- | --- | --- | --- |
| Splash | Centered branded welcome experience | Full-bleed welcome experience | Ready |
| Login | Two-panel branded/auth layout | Full-height hero and form sheet | Default, validation, MFA, error, loading |
| Signup | Two-panel branded/auth layout | Full-height hero and form sheet | Default, validation, email verification, error, loading |
| Recovery | Focused auth panel | Full-width form sheet | Request, sent, reset, success, error |
| Invitation | Focused auth panel | Full-width form sheet | Invalid, loading, accepted, error |
| Portal shell | Fixed navigation, compact topbar, constrained workspace | Context header, full-width content, fixed bottom navigation | Navigation, cycle/month context, unread badge, logout |

## Admin Portal

| Route | Primary layout | Preserved actions and states |
| --- | --- | --- |
| Dashboard | Four KPI summary, quick actions, financial strip, priority and closing panels | Refresh, review declarations, approve loans, run closing, reports; loading/error/empty |
| Cycles | Cycle list and selected-cycle workspace | New cycle, refresh, generate months, edit, enroll, activate/deactivate; modals and empty state |
| Members | Searchable member register and detail drawer/page | New member, enroll, edit, activate/deactivate, refresh; loading/error/empty |
| Declarations | Filters, four summary metrics, status tabs, queue | Refresh, new declaration, approve inputs, cancel, details; proof and missed states |
| Savings | Filters, contribution summary, posting workspace, ledger | Refresh, view ledger, post savings/social/membership; cap and reversal-aware states |
| Loans | Queue, request review modal, repayment workspace, member ledger | Refresh, new request, approve, reject, disburse, record repayment; all statuses |
| Common Interest | Pool flow summary, allocation tabs, detail modal | Calculate preview, post allocations, inspect compliance and posted run |
| Penalties | Summary, register, detail modal | Refresh, assess, collect, waive, convert, reverse; configured types and empty state |
| Monthly Closing | Horizontal process stepper, exceptions, preview/results | Refresh preview, run closing, lock month; loading/error/locked/empty |
| Ledger | Summary, filters, transaction register, detail modal | Refresh, export CSV, reverse; audit reason and immutable history |
| Reports | Desktop report navigator, filters, summary, preview/table | Run, open details, download PDF, export CSV; every report definition |
| Shareout | Readiness, surplus schedule, member allocation | Preview, post, lock, export, inspect member; draft/posted/locked |
| Audit | Summary, event tabs, filters, detail modal | Refresh, event/override/reversal inspection; before/after data |
| Notifications | Filtered real-time activity feed | Refresh, mark read, open destination; unread/read/error/empty |
| Settings | Settings navigator and focused forms | Refresh, invite, save, activate/deactivate, logout; all settings tabs |

## Member Portal

| Route | Primary layout | Preserved actions and states |
| --- | --- | --- |
| Home | Cycle context, four priority metrics, actions, recent activity | Declare, request loan, statement, reports, notifications; loading/error/no membership |
| Declaration | Month/status context, activity form, proof uploads, sticky submit | Save/replace declaration and always-open loan requests; validation/window states |
| Savings | Accumulated-savings hero, cap progress, breakdown, recent deposits | Make declaration, view statement; contribution statuses and empty state |
| Loans | Outstanding balance hero, compliance, balance breakdown, recent activity | Request, top-up, repayment; no invented loan products |
| Statement | Period context, totals, transaction list, detail modal, snapshots | Refresh, PDF, CSV, transaction details; all empty/error states |
| Reports | Transparency summary, report carousel, selected preview | Select report, PDF, CSV; all report categories and filters |
| Notifications | Real-time activity feed | Filter, mark read, open relevant report; unread/read/error/empty |
| Penalties | Outstanding summary, breakdown, register | Declare payment, statement; assessed/paid/waived/converted states |
| Shareout | Member estimate and transparent group schedule | Refresh/export/detail according to read-only permissions |
| More | Profile, cycle position, complete member menu | Notifications, declarations, statements, proofs, reports, settings, logout |

## Visual And Responsive Contract

- Poppins is used consistently with restrained sizes and zero negative letter spacing.
- Palette: Deep Forest `#0D3B2E`, Emerald `#127A5A`, Gold `#D9A227`, Cream `#F7F4EE`, Light Gray `#E6E8EB`, Charcoal `#1F2933`, Soft Red `#E25D5D`.
- Desktop operational screens use dense white surfaces, 8px corners, a fixed sidebar, a compact topbar, and no oversized marketing hero.
- Mobile member screens are full-width, use 44px minimum targets, preserve safe areas, and reserve space for the fixed bottom navigation.
- Tables remain tables on desktop and become labelled record cards on narrow screens.
- Dialogs are centered on desktop and bottom sheets on mobile, with focus trapping and body-scroll locking.
- No visible duplicate page actions are introduced.


# UI1 design foundations

Baseline 21156ee. The Tailwind config owns the palette and font stacks. styles/tailwind.css exposes the shared CSS variables. styles/redesign.css owns final shell styles including metric typography and status colours. Avoid duplicating those rules in visual-polish.css. Keep page-specific layout in its route stylesheet. Use the existing currency formatter and retain exact source values.

## Screen index

Numbers refer to the four design references. Entries with * have paired synthetic screenshots. Other entries are source inventory only. Names omit Page.jsx and .css. Shared shell and mobile navigation use AppLayouts and layouts.

| Reference | Destination and component | Page styles |
|---|---|---|
|01|Welcome SplashScreen, Login* LoginPage|auth, sign-in|
|01|Signup SignupPage, verification EmailVerificationPage, invitation AcceptInvitationPage, forgot and reset PasswordRecoveryPage|auth|
|02|Dashboard* AdminDashboard|dashboard|
|02|Cycles CycleScreens, members MemberManagement|cycles, members|
|04|Declarations DeclarationScreens, Approvals|declarations|
|02|Savings SavingsContribution, loans LoanScreens|savings, loans|
|02|Common interest CommonInterest, penalties PenaltyScreens|common-interest, penalties|
|02|Expenses Expenses, closing MonthlyClosing|app, monthly-closing|
|02|Ledger Ledger, audit AuditTrail|ledger-audit|
|02|Reports Reports, share-out Shareout|reports, shareout|
|02|Settings Settings, notifications Notifications|settings, notifications|
|03|Dashboard* MemberDashboard, more MemberMore|member-dashboard, member-more|
|04|Declaration and payment review* MemberDeclaration|member-declaration|
|03|Savings MemberSavings, loans MemberLoans, penalties MemberPenalties|member-savings, member-loans, member-penalties|
|03|Reports MemberReports, statement MemberStatement|member-reports, member-statement|
|03|Share-out MemberShareout, notifications Notifications|shareout, notifications|

## Component ownership

Reuse components/ui/index.jsx where available. These mappings do not introduce new APIs.

| Responsibility | Current owner or reuse path |
|---|---|
|PageHeader|page-head and MobileHeader|
|FinancialCard|Card, MobileHeroCard and MobileMetricCard|
|MoneyDisplay|Existing amount formatting at call sites and tabular figures in shared CSS|
|FinancialTable|DataTable with keyboard-scrollable region|
|StatusBadge|Badge maps ten labels and retains custom tones for other values|
|PeriodSelector|AppLayouts and route period controls|
|MemberSelector|Route selection controls and Select for short lists|
|FinancialBreakdown|Route-specific line items and Card|
|TransactionReceipt|TransactionFeedback and route confirmation details|
|ConfirmationDialog|ConfirmDialog and Modal for detailed reviews|
|FormField|Input, CurrencyInput, Select, DateInput and Textarea|
|PaymentProofViewer|Declaration evidence UI, separate from MobileUploadCard|
|FilterBar|Route filters using Input and Select|
|EmptyState|EmptyState|
|LoadingState|Skeleton|
|ErrorState|Alert with route retry handler|
|MobileNavigation|AppLayouts and MobileBottomNav|
|FinancialChart|Dashboard and report views retain chart data and accessible summaries where available|

## Verification boundary

Exercise 320/360/768/1366 widths with a long name, K1,168,019.64, a negative adjustment, invalid input, disabled button, all ten statuses, empty and loading examples. Check tab focus, single-line balances, local scrolling on wide schedules and no page overflow. Double CSS scale at 1366 is a reflow check. Native zoom, assistive technology, all role combinations and live network performance remain separate checks. The isolated preview uses synthetic data and makes no banking requests.

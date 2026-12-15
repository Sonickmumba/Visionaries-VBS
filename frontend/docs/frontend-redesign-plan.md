# Frontend Redesign Implementation Plan

This register controls the `new-frontend-design` branch. A stage is complete only when its source review, responsive visual check, interaction check, and frontend tests pass. Financial calculations, database records, API request/response behavior, approvals, and monthly-closing rules are outside this branch's scope.

| ID | Scope | Acceptance check | Status |
| --- | --- | --- | --- |
| FND-001 | Design foundations | Exact palette, Poppins typography, spacing scale, operational radii, shadows, controls, semantic states, focus treatment, numeric alignment, and 44px mobile targets are shared consistently. | Complete |
| FND-002 | Portal shells | Admin and member desktop headers, side navigation, mobile headers, drawers, and bottom navigation match the approved hierarchy without duplicate controls. | Complete |
| FND-003 | Account access | Splash, login, signup, recovery, verification, and invitation screens match the approved responsive compositions and preserve all auth states. | Complete |
| FND-004 | Admin overview and registers | Dashboard, cycles, and members match their desktop/mobile mockups with complete actions, tables/cards, details, modals, and empty/error/loading states. | Pending |
| FND-005 | Core admin operations | Declarations, savings, and loans match the approved hierarchy and retain every existing action and state. | Pending |
| FND-006 | Financial processing presentation | Common interest, penalties, monthly closing, and shareout match the approved workflow visuals without changing calculations or posting behavior. | Pending |
| FND-007 | Governance and transparency | Ledger, audit, reports, notifications, and settings match their approved dense desktop and mobile layouts. | Pending |
| FND-008 | Member portal | Home, declaration, savings, loans, statement, reports, notifications, penalties, shareout, and More match the final mobile-first mockups and desktop adaptations. | Pending |
| FND-009 | Final QA | Supported breakpoints have no overlap or overflow; keyboard, focus, dialog, loading, empty, error, and reduced-motion states pass; full frontend regression and production build pass. | Pending |

## FND-001 Foundation Contract

- Palette: Deep Forest `#0D3B2E`, Emerald `#127A5A`, Gold `#D9A227`, Cream `#F7F4EE`, Light Gray `#E6E8EB`, Charcoal `#1F2933`, Soft Red `#E25D5D`.
- Typography: Poppins 400/500/600/700/800, zero negative letter spacing, restrained fixed sizes, and tabular financial figures.
- Spacing: 4, 8, 12, 16, 24, and 32px shared steps.
- Shape: 8px operational cards and controls, 10px mobile content surfaces, 12px dialogs, and pills only for statuses.
- Interaction: 44px default targets, 52px prominent mobile actions, visible keyboard focus, disabled/loading/error states, and reduced-motion support.
- Surfaces: white content on cream or light-gray workspaces with restrained shadows; forest and emerald carry brand emphasis; gold is an accent, not a dominant background.

## FND-002 Shell Contract

- Desktop: fixed 252px forest sidebar, grouped navigation, compact white topbar, admin cycle/month context, notification count, account identity, and one logout control.
- Tablet: single-column workspace with an accessible slide-in navigation drawer; no compressed permanent sidebar.
- Admin mobile: compact forest header with menu, current page, and notification access; page headers are not repeated below it.
- Member mobile: page-owned mockup headers remain the only visible header; the desktop topbar is hidden.
- Mobile navigation: one shell-owned, five-destination, full-width bottom navigation for each role; member pages do not render local duplicates.
- Navigation state: active destinations retain `aria-current`, the drawer closes after navigation, overlays close the drawer, and notification badges remain visible.

## FND-003 Account Access Contract

- Splash: full-bleed branded mobile welcome and a responsive desktop welcome composition retain the explicit Get Started action and secure-session loading state.
- Login: the approved mobile hero and form sheet remain intact; desktop uses the branded two-panel composition with password visibility, recovery, signup, validation, loading, errors, and MFA states.
- Signup: first name, last name, phone, email, password, confirmation, terms acceptance, loading, validation, provider errors, and email-verification success remain available on mobile and desktop.
- Recovery, verification, and invitation: all three use the shared `AuthAccessShell` and `AuthAccessField` composition, with a branded artwork panel on desktop and compact hero plus form sheet on mobile.
- Accessibility: controls retain explicit labels, errors are programmatically associated with inputs, password visibility buttons are named, focus treatments are visible, and primary targets are at least 44px.
- Behavioral boundary: authentication endpoints, request payloads, token handling, MFA behavior, redirects, and provider responses are unchanged by FND-003.

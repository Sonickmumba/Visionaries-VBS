# UI13 quality review

**Release pending.** All tests used synthetic fixtures, mocks or disposable databases. No production records or rules were edited. The sole runtime change gives the labeled brand graphic an image role after axe flagged a prohibited label on a generic span.

## Initial screen register

Every listed role and screen combination passed the structural scan. Visual and device results are pending for every entry. The test derives protected pages from navigationFor and reports each case separately.

| Role | Routes | Initial markup |
| --- | --- | --- |
| Public | opening, welcome, login, signup, forgot, reset, verification, invitation | 8 passed |
| Administrator and auditor | dashboard, cycles, members, declarations, savings, loans, common-interest, penalties, expenses, ledger, reports, shareout, audit, notifications | 14 passed per role |
| Administrator only | closing, settings | 2 passed |
| Member | member-dashboard, member-more, my-declaration, my-savings, my-loans, my-penalties, my-statement, my-reports, my-shareout, my-notifications | 10 passed |

Run npm test in frontend and backend separately and npm run build in frontend. The frontend scan runs axe 4.11.1 on initial React markup in jsdom, before effects and data loading. It checks reported WCAG A and AA violations through 2.2 where supported. Contrast is disabled. Incomplete checks require human review. No conformance claim.

From frontend run `node qa/matrix.mjs` and open the printed review.html path. The offline file contains inert snapshots and combined CSS. Use **Check all widths** for 672 body overflow checks. The results include browser, route, role, width, height and overflow. Expect zero horizontal body overflow. Inspect local table scrolling separately. Combined styles may differ from lazy loading order. Chrome exited 134 on a blank page here. The HTML was generated and syntax checked only.

## Synthetic performance

Run `sh frontend/qa/render.sh` with installed development dependencies. Node 22.12 production React static rendering, same host, 20 warmups then 201 samples per scenario. UI12 used an exported fa5c3f9 tree with the same harness and dependencies. Values in milliseconds.

| Scenario | UI12 p50 / p95 | UI13 p50 / p95 | UI13 HTML bytes / gzip |
| --- | --- | --- | --- |
| Login | 0.043 / 0.127 | 0.044 / 0.131 | 3826 / 1224 |
| Filter 10,000 synthetic rows and render first or last 50 in shared table | 0.092 / 0.148 | 0.091 / 0.146 | 7759 / 418 |
| Inbox first or last 50 of 10,000 | 0.458 / 0.628 | 0.476 / 0.630 | 78746 / 2273 |

Peak process RSS was 115056 KiB then 115200 KiB. Differences are small in this run. The benchmark asserts 50 rendered records and excludes hydration, network and layout. HTML sizes describe harness output. The production main JS chunk was 66.78 kB gzip versus 66.77 kB previously. In an isolated integration test with 10,000 seeded peer events the group inbox response was 16,906 bytes in 11.013 ms (one sample). The suite also covers reconnect coalescing, role restrictions, shared financial activity, confirmations, retries, proof handling and closing preview.

## Outstanding approval gates

- Design review needs live comparisons with the four references, loaded states, long identifiers, negative and large amounts, keyboard and back navigation, focus return, visible actions, contrast, touch targets, safe areas, landscape, split screens, open keyboards, reduced motion, 200% zoom and screen reader announcements. Verify real phones and browsers.
- Operations needs realistic concurrent load, device memory, network bytes and SQL counts for schedules, proof retrieval, preview, reports and reconnects. Agree performance budgets after measuring those journeys. Check offline recovery and real delivery separately.
- Financial sign-off remains separate. Resolve the allocation questions in UI9 and complete UI10 reconciliation through share-out on isolated data. This QA pass does not approve the cycle or close a month.

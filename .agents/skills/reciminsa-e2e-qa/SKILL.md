---
name: reciminsa-e2e-qa
description: >-
  Run end-to-end desktop and mobile browser verification, API Field/Ops isolation checks,
  and 30–60 item multi-page PDF/Excel export validation across Reciminsaapp (:3000) and v.js (:3040).
  Use when verifying UI changes, PDF pagination, roles/company lifecycle, or running test-automation.
---

# Reciminsa E2E & Multi-Page PDF QA Skill

## Prerequisites
1. Start local servers if not running:
   - App Central: `node dev-server.js` (`http://localhost:3000`)
   - v.js Ops/Field/API: `node v.js/server.js` (`http://localhost:3040` and `/field/`)
2. Ensure Supabase host `wkqgsprgztqxmovojewu.supabase.co` responds `HTTP 200` (if `ENOTFOUND` or `521`, project is paused/restoring).

## Verification Steps
1. Synchronize central web assets before testing:
   `node build.js`
2. Run the full Playwright E2E suite (desktop `1366x900` + mobile `390x844`, PDFs 35–60 items, Excel & DGII TXT):
   `cd test-automation; npm test`
3. Inspect `test-automation/e2e-summary.json` and visually review generated PDFs in `test-automation/downloads/*.pdf` page by page using `read_file` to verify:
   - Repeated table headers on page 2+.
   - Zero clipped rows, zero overlapping totals (`Total a Pagar`), proportional logos, and `Página X de Y` footers.

## Playwright & Test Authoring Rules (Learned Traps)
- **Never** rely on `locator.isVisible({ timeout })` to wait (Playwright ignores `timeout`); use `locator.waitFor({ state: 'visible', timeout })`.
- **Always** pass a positive `accuracy` (e.g. `accuracy: 10`) in `newContext({ geolocation })` and `setGeolocation(...)` because Reciminsa Field discards `accuracy <= 0`.
- **Track `2xx/3xx` responses in a `WeakSet`** before flagging `net::ERR_ABORTED` on page reloads, while keeping strict failure checks on `status 0` / pre-response aborts.
- **Use per-run UUIDs (`crypto.randomUUID()`)** for Field idempotency tests against persistent `vjs_gateway_store.json`, and seed **35–60 rows/items** to exercise real multi-page PDF breaks.

# Learnings — Reciminsaapp & v.js E2E Verification

Reusable lessons captured during Playwright E2E and Gate 1 validation across `Reciminsaapp` (`:3000`) and `v.js` Ops/Field (`:3040`):

## 1. Playwright `locator.isVisible({ timeout })` Does Not Wait
- **Trap**: In Playwright, `locator.isVisible({ timeout: 2500 })` ignores `timeout` and returns the immediate synchronous visibility state at `t = 0`. When called right after clicking a trigger (`AppDialog.prompt` or modal open), `isVisible()` returns `false` before the DOM updates.
- **Fix**: Always await `locator.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false)` before branching on conditional modals/prompts.

## 2. Playwright Geolocation Defaults `coords.accuracy` to `0`
- **Trap**: `browser.newContext({ geolocation: { latitude, longitude } })` and `context.setGeolocation(...)` default `coords.accuracy` to `0`. Apps that guard against invalid fixes (`acc <= 0` in `v.js/reciminsa-field/js/field-app.js`) silently discard `(0m)` coordinates.
- **Fix**: Always specify a positive `accuracy` (e.g. `accuracy: 10`) in both `newContext` and `setGeolocation` calls.

## 3. Chromium `net::ERR_ABORTED` on Unread `fetch()` Streams During Page Reload
- **Trap**: If app code calls `await fetch(url)` without reading or canceling `res.body`, Chromium holds the response stream until navigation/reload and then fires `Network.loadingFailed (net::ERR_ABORTED)` — even though the server already returned `200 OK`.
- **Fix**: Track `res.request()` in a `WeakSet` on `page.on('response')` when `200 <= status < 400`, and only ignore `net::ERR_ABORTED` in `requestfailed` if the request is already in that `WeakSet` (preserving strict failure checks for `status 0` / aborted pre-response requests such as `/api/v1/auth/sync`).

## 4. Modal Z-Index Stacking vs Global Confirmation Overlay
- **Trap**: Custom feature modals (such as `#colab-pairing-modal-root` at `z-index: 10050`) can sit above global confirmation dialogs (`.native-dialog-overlay` originally at `z-index: 10000`), trapping real users unable to click `AppDialog.confirm` buttons.
- **Fix**: Test real UI interactions inside nested modals (like `revokeColabFieldDevice`) rather than calling backend helpers directly; keep global dialog overlays at `z-index: 99999`.

## 5. Idempotency & Multi-Page PDF Stress Testing Against Persistent Stores
- **Trap**: Hardcoding a static UUID (e.g. `11111111-...`) in API idempotency tests passes only on the first run against persistent JSON/DB stores (`vjs_gateway_store.json`), then fails on subsequent runs because the UUID is already recorded as a duplicate. Similarly, short inline strings fit on 1 page and never exercise multi-page PDF pagination.
- **Fix**: Generate per-run UUIDs (`crypto.randomUUID()`), clean/tag run-scoped inbox records (`Date.now()`), and seed 35+ table rows or 60-line concepts (`minPages: 2`) to verify real multi-page pagination, repeated table headers, and footer clearances visually.

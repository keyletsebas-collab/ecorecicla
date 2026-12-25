---
name: reciminsa-e2e-qa
description: >-
  Run end-to-end desktop and mobile browser verification, API Field/Ops isolation checks,
  and 30–60 item multi-page PDF/Excel export validation across Reciminsaapp (:3000) and v.js (:3040).
  Use when verifying UI changes, PDF pagination, roles/company lifecycle, or running test-automation.
---

# Reciminsa Master QA & Multi-Page PDF Verification Skill

## Single-Command Master Automation (Recommended)
Run everything in one command — auto-starts local `:3000` (Central) and isolated `:3040` (`DISABLE_CLOUD_STORE=1`, protecting Render production `vjs_gateway_store_v2`), syncs `www/`, runs all 4 verification stages, prints a consolidated scorecard (`test-automation/qa-full-report.json`), cleans temporary downloads/screenshots on pass, and shuts down only the servers it spawned:

```powershell
# Full automated suite (headless, recommended before any build/release)
.\run_qa_all.ps1

# Optional flags:
.\run_qa_all.ps1 -Headed          # Watch Playwright in visible Chromium
.\run_qa_all.ps1 -KeepArtifacts   # Keep PDFs, Excel, TXT & screenshots for manual inspection
.\run_qa_all.ps1 -SkipRender      # Offline mode (skip Render production health/chat check)
.\run_qa_all.ps1 -SkipBuild       # Skip node build.js
```

Equivalent npm commands inside `test-automation/`:
- `npm run qa:all` — Full 4-stage Master QA Suite (`run-full-qa.js`)
- `npm run qa:all:headed` — Visible browser Master QA Suite
- `npm test` — Stage 1 only (`run-e2e.js`)
- `npm run qa:excel` — Stage 2 only (`audit-excel-dgii.js`: Excel formulas/profits/styles, DGII 606/607/608 TXT, PDF structure)
- `npm run qa:ws` — Stage 3 only (`audit-ws-whatsapp.js`: WhatsApp payloads, `getUsuarioNombre()`, Supabase Realtime WS, Field 0-WS isolation)
- `npm run qa:field` — Stage 4 only (`audit-field-scenarios.js`: 28 Field API/GPS/Mock/Idempotency/Suspension/Render scenarios)

## What the Master QA Suite Verifies
1. **Stage 1 (`run-e2e.js`)**:
   - Central (`:3000`) & Ops (`:3040`) Desktop (`1366x900`) + Mobile (`390x844`, `hasTouch: true`).
   - **Mobile `<select>` Touch & Z-Index Guard (`assertMobileSelectSheetWorks`)**: verifies `pointerdown` (vertical scroll) never freezes the screen, real tap opens `.mobile-select-sheet.visible` ABOVE `.mobile-select-backdrop` (`sheetZ > backdropZ`), `document.elementFromPoint()` hits the sheet option (not the blur backdrop), selecting an option updates `<select>.value`, and both selecting & `✕` close remove all overlays with zero orphans.
   - **Field Pairing UI Guard (`assertFieldApiUrlHiddenByDefault`)**: verifies `"URL Pública de API Reciminsa Ops"` (`#field-api-url-group`) is hidden for regular drivers and only toggles via the 5-tap IT gesture on `.field-brand-badge`.
   - 35–60 item multi-page PDFs (Factura B01, Ticket 80mm, Cotización, Despacho, NC B04/Interna/>30d, ND B03/Mora, Ecología, Bitácoras), Excel & DGII 606/607/608 exports, Roles/Permissions, XSS escaping, ReciBot `/api/chat`, `/soporte-it/`, GPS propagation & `403 DEVICE_REVOKED`.
   - Guaranteed `finally` cleanup preserving live company `EcoReciclaje Caribe SRL` (`family_9156873510`).
2. **Stage 2 (`audit-excel-dgii.js`)**: Zero `NaN`/`undefined`/`| SUB:`, zero literal `'Usuario'` fallback in data cells, positive sale profit on `Facturas`, DGII `!cols` formatting, zero `|None|` in 606 TXT, populated payment columns in 607 TXT, 8-digit dates in 608 TXT, and valid `%PDF-`/`%%EOF`/multi-page PDF counts.
3. **Stage 3 (`audit-ws-whatsapp.js`)**: Live WhatsApp Factura & Bitácora messages (`api.whatsapp.com`), active Supabase Realtime WebSocket channels on Central & Ops, and `0` Supabase WebSockets in Field.
4. **Stage 4 (`audit-field-scenarios.js`)**: 28 extended scenarios covering OTP replay & replacement revocation, zero confidential price leakage, cross-company isolation, Null Island/accuracy/Haversine GPS filters, Mock GPS `403`, shift-end/resume, offline batch & UUID idempotency, Ops `AJUSTADO`/`ANULADO`, company suspension, Render `/api/v1/health?keepalive=1` + `/api/chat`, and clean `vjs_gateway_store.json` restore.

## Visual PDF Review (When Changing PDF Layouts)
Run `.\run_qa_all.ps1 -KeepArtifacts` and visually review generated PDFs in `test-automation/downloads/*.pdf` page by page using `read_file` to verify repeated table headers on page 2+, zero clipped rows, zero overlapping totals, proportional logos, and `Página X de Y` footers.

## Playwright & Test Authoring Rules (Learned Traps)
- **Never** rely on `locator.isVisible({ timeout })` to wait (Playwright ignores `timeout`); use `locator.waitFor({ state: 'visible', timeout })`.
- **Always** pass a positive `accuracy` (e.g. `accuracy: 10`) in `newContext({ geolocation })` and `setGeolocation(...)` because Reciminsa Field discards `accuracy <= 0`.
- **Always** launch local QA `v.js/server.js` with `DISABLE_CLOUD_STORE=1` so Render's production `vjs_gateway_store_v2` is never polluted.
- **Never** rely solely on `page.selectOption()` for mobile `<select>` testing — always exercise real clicks + `elementFromPoint()` hit-testing via `assertMobileSelectSheetWorks`.

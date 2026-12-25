const fs = require('fs');
const assert = require('assert');
const crypto = require('crypto');
const {
  VJS_URL,
  VJS_STORE_PATH,
  makeQaTag,
  attachPageMonitors,
  assertMonitorsClean,
  assertNoHorizontalOverflow,
  captureScreenshot,
  loginAccount,
  acceptAppDialogIfVisible,
  dismissAppDialogIfVisible,
  runWithPrompts,
  navigateModule,
  captureAndValidateDownload,
  isQaCompanySession,
  cleanupLeftoverCompanyIfNeeded,
  snapshotUserSettings,
  restoreUserSettings,
  cleanupQaRecordsInBrowser,
  cleanupQaGatewayStoreEntries,
  assertNoFabOverlap,
  assertToastBelowTopbarNoDupIcon,
  assertHistorialKpiGridAndCurrency,
  assertSidebarScrollAndResizeGuard,
  assertNoEmptySrcImages,
  assertSoporteItClean,
  assertChatNullSafe,
  assertBitacorasXssEscaped,
  assertProxyAndServiceWorker,
  assertMobileSelectSheetWorks,
  assertFieldApiUrlHiddenByDefault
} = require('./e2e-helpers');

async function runVjsSuite(browser, report) {
  console.log('\n============================================================');
  console.log('🧪 SUITE 2: V.JS (OPS / FIELD / API v1) — http://localhost:3040');
  console.log('============================================================');

  const runId = Date.now();
  const qaTag = makeQaTag(runId);

  // ------------------------------------------------------------
  // 0. /field PRELOAD SCANNER & SUPABASE ISOLATION CHECK (390x844)
  // ------------------------------------------------------------
  console.log('▶ [v.js Field] Preload 404 check, Supabase isolation & mobile badge wrap...');
  let allowField403Revoke = false;
  const fieldCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    permissions: ['geolocation'],
    geolocation: { latitude: 18.471234, longitude: -69.892345, accuracy: 10 }
  });
  const fieldPage = await fieldCtx.newPage();
  const fieldMon = attachPageMonitors(fieldPage, 'vjs-field-mobile', {
    forbidSupabase: true,
    strictFavicon: true,
    ignoreHttpCheck: (url, status) => allowField403Revoke && status === 403 && url.includes('/api/v1/'),
    allowConsoleMatch: (msg) => allowField403Revoke && msg.includes('403')
  });

  const syncResponses = [];
  fieldPage.on('response', async (res) => {
    if (res.url().includes('/api/v1/auth/sync') && res.status() === 200) {
      try {
        syncResponses.push(await res.json());
      } catch (_) {}
    }
  });

  // Navigate to /field WITHOUT trailing slash to verify zero preload 404s
  await fieldPage.goto(`${VJS_URL}/field`, { waitUntil: 'networkidle', timeout: 30000 });
  await fieldPage.waitForSelector('#screen-pairing', { state: 'visible', timeout: 10000 });
  await assertNoHorizontalOverflow(fieldPage, 'vjs-field-pairing-mobile');

  // Verify zero Supabase SDK/URLs/keys inside Field DOM or scripts
  const fieldDomCheck = await fieldPage.evaluate(() => {
    const html = document.documentElement.outerHTML;
    const hasSupabaseGlobal = typeof window.supabase !== 'undefined' || typeof window.supabaseClient !== 'undefined';
    const hasSupabaseUrl = /supabase\.co/i.test(html);
    const badge = document.getElementById('field-net-badge');
    const badgeRect = badge ? badge.getBoundingClientRect() : null;
    const badgeStyle = badge ? getComputedStyle(badge) : null;
    return {
      hasSupabaseGlobal,
      hasSupabaseUrl,
      badgeHeight: badgeRect ? badgeRect.height : 0,
      badgeWhiteSpace: badgeStyle ? badgeStyle.whiteSpace : '',
      badgeText: badge ? badge.textContent.trim() : ''
    };
  });
  assert.strictEqual(fieldDomCheck.hasSupabaseGlobal, false, 'Field must NOT load Supabase SDK globals');
  assert.strictEqual(fieldDomCheck.hasSupabaseUrl, false, 'Field HTML must NOT reference supabase.co');
  assert.ok(
    fieldDomCheck.badgeHeight > 0 && fieldDomCheck.badgeHeight <= 34,
    `Field #field-net-badge ("${fieldDomCheck.badgeText}") wrapped onto 2 lines: height=${fieldDomCheck.badgeHeight}px, white-space=${fieldDomCheck.badgeWhiteSpace}`
  );
  assertMonitorsClean(fieldMon, 'initial-field-load');
  await assertFieldApiUrlHiddenByDefault(fieldPage, 'vjs-field-api-url-hidden');
  report.vjs.fieldApiUrlHiddenPassed = true;
  await captureScreenshot(fieldPage, 'field-mobile-pairing.png');
  report.vjs.fieldPreloadAndIsolationPassed = true;

  // ------------------------------------------------------------
  // 1. OPS DESKTOP CONTEXT (1366x900)
  // ------------------------------------------------------------
  const opsCtx = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    acceptDownloads: true
  });
  const opsPage = await opsCtx.newPage();
  const opsMon = attachPageMonitors(opsPage, 'vjs-ops-desktop');

  let opsPromptQueue = [];
  opsPage.on('dialog', async (dialog) => {
    if (dialog.type() === 'prompt' && opsPromptQueue.length > 0) {
      await dialog.accept(opsPromptQueue.shift());
    } else {
      await dialog.accept();
    }
  });

  let createdQaCompanyCode = null;
  let initialSettingsSnap = null;
  let preservedCompanyId = null;
  let opsCleanedUp = false;

  try {
    await loginAccount(opsPage, VJS_URL, 'vjs-ops-desktop');
    await assertNoHorizontalOverflow(opsPage, 'ops-desktop-dashboard');
    await assertNoEmptySrcImages(opsPage, 'ops-desktop-boot');
    await assertToastBelowTopbarNoDupIcon(opsPage, 'ops-desktop-boot', `${qaTag} Toast Ops Desktop`);
    await assertHistorialKpiGridAndCurrency(opsPage, 'ops-desktop-historial', false);
    await assertSidebarScrollAndResizeGuard(opsPage, 'ops-desktop-sidebar');
    await assertProxyAndServiceWorker(opsPage, VJS_URL, 'ops-desktop-proxy-sw');
    await captureScreenshot(opsPage, 'ops-desktop-dashboard.png');

    initialSettingsSnap = await snapshotUserSettings(opsPage);

    // Clean leftover [QA-E2E] company ONLY; preserve live EcoReciclaje Caribe SRL (9156873510)
    await cleanupLeftoverCompanyIfNeeded(opsPage, 'ops-pre-clean');

    const companyState = await isQaCompanySession(opsPage);
    let familyCode = null;

    if (!companyState.hasCompany) {
      console.log('▶ [v.js Ops] Flow 1A: Creación de Empresa [QA-E2E]...');
      await navigateModule(opsPage, 'ajustes');
      await opsPage.locator('button:has-text("Crear Empresa")').click();
      await acceptAppDialogIfVisible(opsPage);
      await opsPage.waitForSelector('#family-code-text', { state: 'visible', timeout: 15000 });
      familyCode = (await opsPage.locator('#family-code-text').textContent()).trim();
      assert.match(familyCode, /^\d{10}$/, `Ops expected 10-digit family code, got "${familyCode}"`);
      createdQaCompanyCode = familyCode;
      await opsPage.evaluate((tag) => {
        if (typeof saveSetting === 'function') saveSetting('companyName', `${tag} Ops Test`);
      }, qaTag);
      await opsPage.waitForTimeout(2000);
      await opsPage.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      report.vjs.companyCreated = familyCode;
    } else {
      preservedCompanyId = companyState.familyId;
      familyCode = String(preservedCompanyId);
      console.log(`🛡️ [v.js Ops] Flow 1A: Preserving live company ${preservedCompanyId} (${companyState.companyName || 'active'}).`);
      await navigateModule(opsPage, 'ajustes');
      await opsPage.waitForSelector('#family-code-text', { state: 'visible', timeout: 15000 });
      await opsPage.waitForFunction(() => {
        const el = document.getElementById('family-members-list');
        return el && !/Cargando|Loading|Carregando/i.test(el.innerText || '');
      }, null, { timeout: 10000 }).catch(() => {});
      const destroyVisible = await opsPage.locator('#btn-destroy-family').isVisible().catch(() => false);
      assert.strictEqual(destroyVisible, true, 'Ops Founder/CEO should see #btn-destroy-family on live company');
      await opsPage.waitForTimeout(400);
      await opsPage.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      report.vjs.companyPreserved = preservedCompanyId;
    }

    // BUG-006 Regression Check: Reloading :3040 after login produces zero aborted PATCH or unread GET requests
    console.log('▶ [v.js Ops] BUG-006: Reloading :3040 & checking zero aborted PATCH/GET requests...');
    const reloadAborted = [];
    const onReloadFailed = (req) => {
      const url = req.url();
      const errText = req.failure() ? req.failure().errorText : 'failed';
      if (/tile\.openstreetmap\.org|fonts\.(googleapis|gstatic)\.com/i.test(url)) return;
      if (req.method() === 'PATCH' || req.method() === 'GET') {
        reloadAborted.push(`${req.method()} ${url} (${errText})`);
      }
    };
    opsPage.on('requestfailed', onReloadFailed);
    await opsPage.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await opsPage.waitForSelector('#app-screen:not(.hidden)', { state: 'visible', timeout: 20000 });
    await opsPage.waitForTimeout(1500);
    opsPage.off('requestfailed', onReloadFailed);
    assert.strictEqual(
      reloadAborted.length,
      0,
      `BUG-006 regression: Reloading :3040 produced aborted PATCH/GET requests:\n${reloadAborted.join('\n')}`
    );

    const reloadedSess = await opsPage.evaluate(() => ({
      sess: JSON.parse(localStorage.getItem('recim_session') || '{}'),
      isAdminOrFounder: typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : null
    }));
    assert.strictEqual(String(reloadedSess.sess.familyId), familyCode, 'Ops familyId did not persist across reload');
    assert.strictEqual(reloadedSess.isAdminOrFounder, true, 'Ops founder/admin status did not persist across reload');
    if (createdQaCompanyCode) {
      assert.strictEqual(reloadedSess.sess.role, 'ceo', 'Ops CEO role did not persist across reload');
    }

    // Verify navigate('facturas') -> bitacoras redirect in Ops
    console.log('▶ [v.js Ops] Verifying navigate("facturas") -> bitacoras redirect...');
    await opsPage.evaluate(() => {
      if (typeof window.navigate === 'function') window.navigate('facturas');
    });
    await opsPage.waitForTimeout(300);
    const redirectCheck = await opsPage.evaluate(() => ({
      bitVisible: !document.getElementById('page-bitacoras')?.classList.contains('hidden'),
      facHidden: document.getElementById('page-facturas')?.classList.contains('hidden'),
      curPage: typeof window.getCurrentPage === 'function' ? window.getCurrentPage() : null
    }));
    assert.strictEqual(redirectCheck.bitVisible, true, 'Ops navigate("facturas") did not show #page-bitacoras');
    assert.strictEqual(redirectCheck.facHidden, true, 'Ops navigate("facturas") did not keep #page-facturas hidden');
    assert.strictEqual(redirectCheck.curPage, 'bitacoras', `Expected getCurrentPage() === "bitacoras", got "${redirectCheck.curPage}"`);

    // Language switch (es -> en -> pt -> es)
    console.log('▶ [v.js Ops] Flow 2: Cambio de Idioma...');
    await navigateModule(opsPage, 'ajustes');
    await assertNoFabOverlap(opsPage, 'ops-desktop-ajustes');
    await opsPage.locator('.lang-btn', { hasText: 'English' }).click();
    await opsPage.waitForTimeout(350);
    const enTitle = (await opsPage.locator('#topbar-title').textContent()).trim();
    const enTeleNav = (await opsPage.locator('.sidebar-link[data-page="telemetria"] .sidebar-label').textContent()).trim();
    assert.notStrictEqual(enTitle, 'Ajustes', 'Ops topbar did not switch to EN');

    await opsPage.locator('.lang-btn', { hasText: 'Português' }).click();
    await opsPage.waitForTimeout(350);
    const ptTitle = (await opsPage.locator('#topbar-title').textContent()).trim();
    const ptTeleNav = (await opsPage.locator('.sidebar-link[data-page="telemetria"] .sidebar-label').textContent()).trim();
    assert.ok(ptTitle !== enTitle && ptTitle !== 'Ajustes', `Ops PT title did not translate: "${ptTitle}"`);
    assert.ok(ptTeleNav !== enTeleNav, `Ops PT telemetry nav did not translate: "${enTeleNav}" -> "${ptTeleNav}"`);

    await opsPage.locator('.lang-btn', { hasText: 'Español' }).click();
    await opsPage.waitForTimeout(350);

    // Color Theme switch
    console.log('▶ [v.js Ops] Flow 3: Cambio de Color...');
    for (const th of [
      { id: 'teal', hex: '#14b8a6' },
      { id: 'purple', hex: '#a855f7' },
      { id: 'green', hex: '#22c55e' }
    ]) {
      await opsPage.locator(`.color-swatch[onclick*="'${th.id}'"]`).click();
      await opsPage.waitForTimeout(200);
      const cssVar = await opsPage.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--clr-primary').trim().toLowerCase()
      );
      assert.strictEqual(cssVar, th.hex, `Ops theme "${th.id}" CSS var mismatch: "${cssVar}"`);
    }

    // Seed [QA-E2E] Material, Client, check Prices & Empresas
    console.log('▶ [v.js Ops] Materiales, Precios, Clientes & Empresas...');
    const opsMatName = `${qaTag} Cartón Corrugado Ops`;
    const opsMatCode = `QAE2EO${String(runId).slice(-4)}`;
    const opsClientName = `${qaTag} Punto Verde Ops SRL`;

    await navigateModule(opsPage, 'codigos');
    await assertNoFabOverlap(opsPage, 'ops-desktop-codigos');
    await opsPage.fill('#mat-name', opsMatName);
    await opsPage.fill('#mat-code', opsMatCode);
    await opsPage.click('#page-codigos button[onclick*="handleAddCode"]');
    if (await opsPage.locator('#family-assign-modal #btn-modal-skip-fam').waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false)) {
      await opsPage.click('#family-assign-modal #btn-modal-skip-fam');
    }
    await opsPage.waitForTimeout(350);

    await navigateModule(opsPage, 'precios');
    await opsPage.waitForSelector('#trend-line-canvas', { state: 'visible', timeout: 5000 });
    await assertNoHorizontalOverflow(opsPage, 'ops-desktop-precios');
    await assertNoFabOverlap(opsPage, 'ops-desktop-precios');

    await navigateModule(opsPage, 'clientes');
    await assertNoFabOverlap(opsPage, 'ops-desktop-clientes');
    await opsPage.selectOption('#cli-type', 'empresa');
    await opsPage.fill('#cli-name', opsClientName);
    await opsPage.fill('#cli-nit', '131000002');
    await opsPage.fill('#cli-address', `${qaTag} Av. Winston Churchill #100`);
    await opsPage.fill('#cli-contact', '809-555-0202');
    await opsPage.click('#page-clientes button[onclick*="handleAddClient"]');
    await opsPage.waitForTimeout(400);

    await navigateModule(opsPage, 'empresas');
    await assertNoFabOverlap(opsPage, 'ops-desktop-empresas');

    // Create [QA-E2E] Collaborator & Generate OTP Pairing Code
    console.log('▶ [v.js Ops] Colaboradores, UI-010 Acciones, Roles & OTP Pairing...');
    await navigateModule(opsPage, 'colaboradores');
    await assertNoFabOverlap(opsPage, 'ops-desktop-colaboradores');
    const opsColabEmail = `carlos.rutaops.${runId}.qa-e2e@reciminsa.local`;
    const opsAdminColabEmail = `admin.ops.${runId}.qa-e2e@reciminsa.local`;

    await opsPage.click('button:has-text("Nuevo Colaborador")');
    await opsPage.waitForSelector('#colab-first-name', { state: 'visible', timeout: 5000 });
    await opsPage.fill('#colab-first-name', `${qaTag} Carlos`);
    await opsPage.fill('#colab-last-name', 'RutaOps');
    await opsPage.fill('#colab-cedula', '00199887766');
    await opsPage.click('#tab-btn-contacto');
    await opsPage.fill('#colab-email', opsColabEmail);
    await opsPage.click('#tab-btn-laboral');
    await opsPage.fill('#colab-role', 'Chofer Ruta');
    await opsPage.click('#tab-btn-logistica');
    const opsEgresosCb = opsPage.locator('#colab-modules-container input[data-module-id="egresos"]');
    await opsEgresosCb.waitFor({ state: 'visible', timeout: 5000 });
    await opsEgresosCb.uncheck();
    await opsPage.click('#page-colaboradores button[onclick*="saveCollaborator"]');
    await opsPage.waitForTimeout(450);

    // UI-010 Regression Check: Colaboradores Acciones buttons stay on 1 row (distinctButtonRows === 1)
    const accionesWrapCheck = await opsPage.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#colab-list-table-body tr'));
      return rows.map((tr) => {
        const btns = Array.from(tr.querySelectorAll('td[data-label*="Accion"] button, td:last-child button'));
        const rects = btns.map((b) => {
          const r = b.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), centerY: Math.round(r.top + r.height / 2) };
        });
        const rowBuckets = [];
        for (const r of rects) {
          if (!rowBuckets.some((y) => Math.abs(y - r.centerY) <= 6)) rowBuckets.push(r.centerY);
        }
        return { btnCount: btns.length, distinctButtonRows: rowBuckets.length, rects };
      });
    });
    assert.ok(accionesWrapCheck.length >= 1, 'Expected at least 1 collaborator row in Ops table');
    for (const r of accionesWrapCheck) {
      if (r.btnCount > 0) {
        assert.strictEqual(r.distinctButtonRows, 1, `UI-010 regression: Colaboradores Acciones wrapped onto ${r.distinctButtonRows} rows: ${JSON.stringify(r)}`);
      }
    }

    // Real UI lockout & isAdminColab: true role enforcement check on v.js Ops
    const opsOrigSess = await opsPage.evaluate(() => localStorage.getItem('recim_session'));
    try {
      const opsRoleCheck = await opsPage.evaluate(({ restrictedEmail, admEmail, tag }) => {
        const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);
        const colabsKey = uk('recim_collaborators');
        const colabs = JSON.parse(localStorage.getItem(colabsKey) || '[]');
        colabs.push({
          id: `COLAB-OPS-ADM-${Date.now()}`,
          code: 'EMPL-ADM',
          name: `${tag} Admin Ops`,
          email: admEmail,
          linkedAccountId: 'ACC-OPS-ADM-SIM',
          isAdminColab: true,
          status: 'ACTIVO',
          permissions: { historial: true, bitacoras: true, telemetria: true, egresos: true }
        });
        localStorage.setItem(colabsKey, JSON.stringify(colabs));

        const parsed = JSON.parse(localStorage.getItem('recim_session') || '{}');

        // 1) Restricted collaborator
        const restricted = {
          ...parsed,
          accountId: 'ACC-OPS-COLAB-SIM',
          email: restrictedEmail,
          role: 'colaborador',
          isMaster: false
        };
        if (typeof calculateSecureChecksum === 'function') {
          restricted.signature = calculateSecureChecksum(restricted.accountId, restricted.email, restricted.familyId);
        }
        localStorage.setItem('recim_session', JSON.stringify(restricted));
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();

        const isAdmin = typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : null;
        const cfg = typeof getModuleConfig === 'function' ? getModuleConfig() : null;
        const egresosNav = document.querySelector('.sidebar-link[data-page="egresos"]');
        const colabNav = document.querySelector('.sidebar-link[data-page="colaboradores"]');
        const egresosNavDisplay = egresosNav ? getComputedStyle(egresosNav).display : '';
        const colabNavDisplay = colabNav ? getComputedStyle(colabNav).display : '';

        if (typeof navigate === 'function') navigate('egresos');
        const egresosPageHidden = document.getElementById('page-egresos')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('colaboradores');
        const colabPageHidden = document.getElementById('page-colaboradores')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('ajustes');
        const destroyBtnCount = Array.from(document.querySelectorAll('#page-ajustes button')).filter(b => /Destruir Empresa/i.test(b.textContent || '')).length;

        // 2) isAdminColab: true -> colaboradores allowed, Destruir Empresa hidden
        const admSess = {
          ...parsed,
          accountId: 'ACC-OPS-ADM-SIM',
          email: admEmail,
          role: 'colaborador',
          isMaster: false
        };
        if (typeof calculateSecureChecksum === 'function') {
          admSess.signature = calculateSecureChecksum(admSess.accountId, admSess.email, admSess.familyId);
        }
        localStorage.setItem('recim_session', JSON.stringify(admSess));
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();

        const isAdminColabFlag = typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : null;
        if (typeof navigate === 'function') navigate('colaboradores');
        const colabPageHiddenAdminColab = document.getElementById('page-colaboradores')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('ajustes');
        const destroyBtnCountAdminColab = Array.from(document.querySelectorAll('#page-ajustes button')).filter(b => /Destruir Empresa/i.test(b.textContent || '')).length;

        return {
          isAdmin,
          cfg,
          egresosNavDisplay,
          colabNavDisplay,
          egresosPageHidden,
          colabPageHidden,
          destroyBtnCount,
          isAdminColabFlag,
          colabPageHiddenAdminColab,
          destroyBtnCountAdminColab
        };
      }, { restrictedEmail: opsColabEmail, admEmail: opsAdminColabEmail, tag: qaTag });
      assert.strictEqual(opsRoleCheck.isAdmin, false, 'Ops restricted collaborator should NOT be admin/founder');
      assert.strictEqual(opsRoleCheck.cfg?.egresos, false, 'Ops collaborator disabled egresos not enforced');
      assert.strictEqual(opsRoleCheck.egresosNavDisplay, 'none', 'Ops restricted collaborator egresos sidebar link must be hidden');
      assert.strictEqual(opsRoleCheck.colabNavDisplay, 'none', 'Ops restricted collaborator colaboradores sidebar link must be hidden');
      assert.strictEqual(opsRoleCheck.egresosPageHidden, true, 'Ops navigate("egresos") must reject restricted collaborator');
      assert.strictEqual(opsRoleCheck.colabPageHidden, true, 'Ops navigate("colaboradores") must reject restricted collaborator');
      assert.strictEqual(opsRoleCheck.destroyBtnCount, 0, 'Ops Destruir Empresa must NOT render for non-founder collaborator');

      assert.strictEqual(opsRoleCheck.isAdminColabFlag, true, 'Ops isAdminColab: true should pass isCurrentUserAdminOrFounder()');
      assert.strictEqual(opsRoleCheck.colabPageHiddenAdminColab, false, 'Ops isAdminColab: true must access colaboradores');
      assert.strictEqual(opsRoleCheck.destroyBtnCountAdminColab, 0, 'Ops Destruir Empresa MUST remain hidden for non-founder isAdminColab: true');
    } finally {
      await opsPage.evaluate((orig) => {
        localStorage.setItem('recim_session', orig);
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();
        if (typeof navigate === 'function') navigate('colaboradores');
      }, opsOrigSess);
      await opsPage.waitForTimeout(300);
    }

    // Open pairing modal specifically on our [QA-E2E] collaborator row
    const qaColabRow = opsPage.locator('#colab-list-table-body tr', { hasText: `${qaTag} Carlos` }).first();
    await qaColabRow.locator('button[onclick*="openPairingCodeModal"]').click();
    await opsPage.waitForSelector('button[onclick*="generateColabPairingCode"]', { state: 'visible', timeout: 5000 });
    await opsPage.click('button[onclick*="generateColabPairingCode"]');
    await opsPage.waitForTimeout(800);

    const pairingCode = (await opsPage.locator('#pairing-code-value').textContent()).trim();
    assert.match(pairingCode, /^REC-\d{6}$/, `Invalid OTP pairing code: "${pairingCode}"`);
    await captureScreenshot(opsPage, 'ops-desktop-pairing-modal.png');
    await opsPage.click('button[onclick*="closePairingCodeModal"]');

    // ------------------------------------------------------------
    // 2. FIELD MOBILE PAIRING, BUG-005 SYNC, OFFLINE QUEUE, SHIFT-END & GPS
    // ------------------------------------------------------------
    console.log('▶ [v.js Field] Pairing via OTP, BUG-005 Catalog Sync, Offline Queue, Shift-End & Geolocation...');
    await fieldPage.fill('#input-pairing-code', pairingCode);
    await fieldPage.click('#btn-pair-submit');
    await fieldPage.waitForSelector('#screen-operation:not(.hidden)', { state: 'visible', timeout: 15000 });
    await fieldPage.waitForTimeout(1000);
    await assertNoHorizontalOverflow(fieldPage, 'vjs-field-operation-mobile');
    await captureScreenshot(fieldPage, 'field-mobile-operation.png');

    // BUG-005 Regression Check 1: /api/v1/auth/sync returns non-empty company catalogs immediately after pairing
    const fieldState = await fieldPage.evaluate(() => JSON.parse(localStorage.getItem('recim_field_vjs_device_state') || '{}'));
    const headers = {
      'Content-Type': 'application/json',
      'X-Api-Key': fieldState.api_key,
      'X-Android-Id': fieldState.android_id
    };
    const immediateSyncRes = await fieldPage.request.post(`${VJS_URL}/api/v1/auth/sync`, {
      headers,
      data: { last_sync_at: null }
    });
    assert.strictEqual(immediateSyncRes.status(), 200, `BUG-005: /api/v1/auth/sync returned ${immediateSyncRes.status()}`);
    const immediateSyncJson = await immediateSyncRes.json();
    assert.ok(
      Array.isArray(immediateSyncJson.materiales) && immediateSyncJson.materiales.length > 0 &&
      Array.isArray(immediateSyncJson.clientes) && immediateSyncJson.clientes.length > 0,
      `BUG-005 regression: /api/v1/auth/sync returned empty catalogs after pairing: mats=${immediateSyncJson.materiales?.length}, clis=${immediateSyncJson.clientes?.length}`
    );

    // Verify /api/v1/auth/sync stripped all pricing fields
    for (const m of immediateSyncJson.materiales) {
      assert.strictEqual(m.precio_compra, undefined, 'Field /auth/sync leaked precio_compra');
      assert.strictEqual(m.precio_venta, undefined, 'Field /auth/sync leaked precio_venta');
      assert.strictEqual(m.priceBuy, undefined, 'Field /auth/sync leaked priceBuy');
      assert.strictEqual(m.priceSell, undefined, 'Field /auth/sync leaked priceSell');
    }

    // BUG-005 Regression Check 2: Store mtime changes on disk are picked up live by :3040
    if (fs.existsSync(VJS_STORE_PATH)) {
      const storeSnapshot = JSON.parse(fs.readFileSync(VJS_STORE_PATH, 'utf8'));
      const mtimeProbeName = `${qaTag} Mtime Probe Material`;
      const probeId = (storeSnapshot.counters?.material || 9000) + 500;
      const nowIso = new Date().toISOString();
      storeSnapshot.materiales.push({
        id: probeId,
        empresa_id: fieldState.empresa_id,
        db_id: `family_${fieldState.empresa_id}`,
        external_id: `mat-mtime-${runId}`,
        code: `QAMT${String(runId).slice(-3)}`,
        nombre: mtimeProbeName,
        categoria: 'QA',
        unidad_medida: 'kg',
        precio_referencia_oficina: 1,
        precio_referencia: 1,
        activo: true,
        created_at: nowIso,
        updated_at: nowIso
      });
      fs.writeFileSync(VJS_STORE_PATH, JSON.stringify(storeSnapshot, null, 2), 'utf8');
      await fieldPage.waitForTimeout(80);

      const mtimeSyncRes = await fieldPage.request.post(`${VJS_URL}/api/v1/auth/sync`, {
        headers,
        data: { last_sync_at: null }
      });
      const mtimeSyncJson = await mtimeSyncRes.json();
      const foundProbe = (mtimeSyncJson.materiales || []).some((m) => m.nombre === mtimeProbeName);

      // Immediately remove probe entry from disk
      const storeClean = JSON.parse(fs.readFileSync(VJS_STORE_PATH, 'utf8'));
      storeClean.materiales = (storeClean.materiales || []).filter((m) => m.id !== probeId);
      fs.writeFileSync(VJS_STORE_PATH, JSON.stringify(storeClean, null, 2), 'utf8');

      assert.strictEqual(foundProbe, true, 'BUG-005 regression: :3040 did not pick up vjs_gateway_store.json mtime change on disk');
    }

    // Submit online Field Bitácora via UI
    const cliVal = await fieldPage.locator('#field-cliente-select option').nth(1).getAttribute('value');
    const matVal = await fieldPage.locator('#field-material-select option').nth(1).getAttribute('value');
    assert.ok(cliVal && matVal, 'Field selects missing synced client/material options');
    await fieldPage.selectOption('#field-cliente-select', cliVal);
    await fieldPage.selectOption('#field-material-select', matVal);
    await fieldPage.fill('#field-peso-input', '125.5');
    await fieldPage.fill('#field-notas-input', `${qaTag} Pesaje Campo`);
    await fieldPage.click('#form-field-bitacora button[type="submit"]');
    await fieldPage.waitForTimeout(1200);

    const queueText = await fieldPage.locator('#field-local-queue-list').innerText();
    assert.ok(queueText.includes('is_synced: 1'), `Field bitacora did not sync (queue text: ${queueText})`);

    // True Offline Queue + Reconnect Flush + SEC-001 XSS Escaping check in Field
    console.log('▶ [v.js Field] True Offline Queue (is_synced: 0 + SEC-001 XSS) & Reconnect Flush (is_synced: 1)...');
    await fieldCtx.setOffline(true);
    await fieldPage.evaluate(() => {
      window.__xssFired = false;
      window.dispatchEvent(new Event('offline'));
    });
    await fieldPage.waitForTimeout(300);
    const offlineBadgeText = (await fieldPage.locator('#field-net-badge').textContent()).trim();
    assert.ok(/Offline/i.test(offlineBadgeText), `Expected Offline badge when network offline, got "${offlineBadgeText}"`);

    const fieldOfflineXssNote = `${qaTag} Offline Queue <img src=x onerror="window.__xssFired=true">`;
    await fieldPage.selectOption('#field-cliente-select', cliVal);
    await fieldPage.selectOption('#field-material-select', matVal);
    await fieldPage.fill('#field-peso-input', '42.0');
    await fieldPage.fill('#field-notas-input', fieldOfflineXssNote);
    await fieldPage.click('#form-field-bitacora button[type="submit"]');
    await fieldPage.waitForTimeout(500);
    const offlineQueueCheck = await fieldPage.evaluate(() => ({
      text: document.getElementById('field-local-queue-list')?.innerText || '',
      xssFired: window.__xssFired === true,
      injectedImgs: document.querySelectorAll('#field-local-queue-list img[src="x"]').length
    }));
    assert.ok(offlineQueueCheck.text.includes('is_synced: 0'), `Expected offline bitacora queued with is_synced: 0, got:\n${offlineQueueCheck.text}`);
    assert.strictEqual(offlineQueueCheck.xssFired, false, 'Field SEC-001 XSS executed in renderOfflineQueueList()');
    assert.strictEqual(offlineQueueCheck.injectedImgs, 0, 'Field SEC-001 injected <img src="x"> rendered in #field-local-queue-list');

    await fieldCtx.setOffline(false);
    await fieldPage.evaluate(() => window.dispatchEvent(new Event('online')));
    await fieldPage.waitForFunction(() => {
      const txt = document.getElementById('field-local-queue-list')?.innerText || '';
      return txt.includes('Offline Queue') && !txt.includes('is_synced: 0');
    }, null, { timeout: 12000 });
    const postReconnectXss = await fieldPage.evaluate(() => ({
      xssFired: window.__xssFired === true,
      injectedImgs: document.querySelectorAll('#field-local-queue-list img[src="x"]').length
    }));
    assert.strictEqual(postReconnectXss.xssFired, false, 'Field SEC-001 XSS executed after reconnect flush');
    assert.strictEqual(postReconnectXss.injectedImgs, 0, 'Field SEC-001 injected <img src="x"> after reconnect flush');

    // Move geolocation & trigger telemetry ping
    await fieldCtx.setGeolocation({ latitude: 18.489012, longitude: -69.915678, accuracy: 8 });
    await fieldPage.waitForFunction(() => {
      const el = document.getElementById('op-gps-coords');
      return el && el.textContent && el.textContent.includes('18.48901');
    }, null, { timeout: 10000 });
    const [teleRes] = await Promise.all([
      fieldPage.waitForResponse(r => r.url().includes('/api/v1/telemetry/location') && r.request().method() === 'POST', { timeout: 10000 }),
      fieldPage.click('button[onclick*="forceTelemetryPing"]')
    ]);
    assert.strictEqual(teleRes.status(), 200, `Expected 200 on telemetry ping, got ${teleRes.status()}`);

    // Idempotent bitácora duplicate check + second record for Annulment test
    const dupUuid = crypto.randomUUID();
    const entryPayload = {
      entries: [{
        client_record_uuid: dupUuid,
        cliente_origen_id: Number(cliVal),
        material_id: Number(matVal),
        peso_kg: 55.25,
        latitud_captura: 18.489012,
        longitud_captura: -69.915678,
        precision_gps: 5.0,
        notas: `${qaTag} Registro para anular en Ops`,
        timestamp_captura: new Date().toISOString()
      }]
    };
    const r1 = await fieldPage.request.post(`${VJS_URL}/api/v1/bitacora/entry`, { headers, data: entryPayload });
    assert.strictEqual(r1.status(), 200);
    const j1 = await r1.json();
    assert.ok(j1.synced_uuids.includes(dupUuid), 'First bitacora upload should sync UUID');

    const r2 = await fieldPage.request.post(`${VJS_URL}/api/v1/bitacora/entry`, { headers, data: entryPayload });
    assert.strictEqual(r2.status(), 200);
    const j2 = await r2.json();
    assert.ok(j2.duplicates_ignored.includes(dupUuid), 'Duplicate bitacora upload must be deduplicated cleanly');

    // Null Island rejection
    const rNull = await fieldPage.request.post(`${VJS_URL}/api/v1/telemetry/location`, {
      headers,
      data: { latitude: 0, longitude: 0, accuracy: 5, gps_enabled: true, is_mock: false }
    });
    assert.ok(rNull.status() >= 400, 'Telemetry must reject Null Island (0,0)');

    // ------------------------------------------------------------
    // 3. OPS LIVE TELEMETRY, UI-009, UI-011, SHIFT-END -> FUERA_DE_TURNO & FIELD INBOX
    // ------------------------------------------------------------
    console.log('▶ [v.js Ops] Telemetría GPS, UI-009, UI-011, Shift-End -> FUERA_DE_TURNO & Bandeja Field...');
    await navigateModule(opsPage, 'telemetria');
    await assertNoFabOverlap(opsPage, 'ops-desktop-telemetria');
    await opsPage.waitForFunction((tag) => {
      const el = document.getElementById('ops-telemetry-units-list');
      return el && el.innerText.includes(`${tag} Carlos RutaOps`) && el.innerText.includes('18.48901');
    }, qaTag, { timeout: 15000 });
    const unitsText = await opsPage.locator('#ops-telemetry-units-list').innerText();
    assert.ok(unitsText.includes('Conectado'), `Expected unit CONECTADO in Ops telemetry, got:\n${unitsText}`);
    const markerCount = await opsPage.locator('#ops-leaflet-map .recim-ops-gps-marker').count();
    assert.ok(markerCount >= 1, 'Expected at least 1 Leaflet GPS marker rendered on Ops map');

    // UI-009 & UI-011 checks on Telemetría
    const teleUiCheck = await opsPage.evaluate(() => {
      const pageTxt = document.getElementById('page-telemetria')?.innerText || '';
      const hasVjsBrand = /Reciminsa Ops v\.js/i.test(pageTxt);
      const batSpans = Array.from(document.querySelectorAll('#ops-telemetry-units-list span'))
        .filter((s) => /🔋/.test(s.textContent || ''));
      const badBat = batSpans.filter((s) => {
        const cs = getComputedStyle(s);
        const r = s.getBoundingClientRect();
        const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3 || 16;
        return cs.whiteSpace !== 'nowrap' || r.height > lineH * 1.5;
      }).map((s) => s.textContent);
      const overflowCodes = Array.from(document.querySelectorAll('#ops-telemetry-units-list code'))
        .filter((c) => c.scrollWidth > c.clientWidth + 2 && getComputedStyle(c).overflowX === 'visible')
        .map((c) => c.textContent);
      return { hasVjsBrand, batCount: batSpans.length, badBat, overflowCodes };
    });
    assert.strictEqual(teleUiCheck.hasVjsBrand, false, 'UI-009 regression: Found literal "Reciminsa Ops v.js" in Telemetría');
    assert.ok(teleUiCheck.batCount >= 1, 'Expected at least 1 battery indicator span in Telemetría');
    assert.strictEqual(teleUiCheck.badBat.length, 0, `UI-011 regression: Battery indicator wrapped or lacked nowrap: ${JSON.stringify(teleUiCheck.badBat)}`);
    assert.strictEqual(teleUiCheck.overflowCodes.length, 0, `UI-011 regression: ANDROID_ID caused overflow: ${JSON.stringify(teleUiCheck.overflowCodes)}`);
    await captureScreenshot(opsPage, 'ops-desktop-telemetria.png');
    report.vjs.liveTelemetryPropagated = true;

    // toggleWorkShift() -> FUERA_DE_TURNO check
    const [shiftEndRes] = await Promise.all([
      fieldPage.waitForResponse((r) => r.url().includes('/api/v1/telemetry/shift-end') && r.request().method() === 'POST', { timeout: 10000 }),
      fieldPage.click('#btn-toggle-shift')
    ]);
    assert.strictEqual(shiftEndRes.status(), 200, `Expected 200 on shift-end, got ${shiftEndRes.status()}`);
    const fieldShiftStatus = (await fieldPage.locator('#op-gps-status').textContent()).trim();
    assert.ok(/Fuera de Turno/i.test(fieldShiftStatus), `Expected Field status "Fuera de Turno", got "${fieldShiftStatus}"`);

    await opsPage.waitForFunction((tag) => {
      const listTxt = document.getElementById('ops-telemetry-units-list')?.innerText || '';
      const statOff = Number((document.getElementById('tele-stat-offshift')?.textContent || '0').trim());
      return listTxt.includes(`${tag} Carlos RutaOps`) && listTxt.includes('Fuera de turno') && statOff >= 1;
    }, qaTag, { timeout: 12000 });

    // Resume active shift in Field
    await fieldPage.click('#btn-toggle-shift');
    await fieldPage.waitForTimeout(600);
    await opsPage.waitForFunction((tag) => {
      const listTxt = document.getElementById('ops-telemetry-units-list')?.innerText || '';
      return listTxt.includes(`${tag} Carlos RutaOps`) && listTxt.includes('Conectado');
    }, qaTag, { timeout: 12000 });

    // Bitácoras Inbox: UI-009 check, SEC-001 XSS check, Edit + Accept, Annul
    await opsPage.evaluate(() => { window.__xssFired = false; });
    await navigateModule(opsPage, 'bitacoras');
    await assertNoFabOverlap(opsPage, 'ops-desktop-bitacoras');
    const bitText = await opsPage.locator('#page-bitacoras').innerText();
    assert.ok(!/Regla de seguridad v\.js:/i.test(bitText), 'UI-009 regression: Found literal "Regla de seguridad v.js:" in Ops Bitácoras');

    await opsPage.waitForFunction((tag) => {
      const el = document.getElementById('ops-field-bitacoras-table-wrap');
      return el && el.innerText.includes(`${tag} Pesaje Campo`) && el.innerText.includes(`${tag} Offline Queue`) && el.innerText.includes(`${tag} Registro para anular en Ops`);
    }, qaTag, { timeout: 10000 });

    const opsInboxXss = await opsPage.evaluate(() => ({
      xssFired: window.__xssFired === true,
      injectedImgs: document.querySelectorAll('#ops-field-bitacoras-table-wrap img[src="x"]').length
    }));
    assert.strictEqual(opsInboxXss.xssFired, false, 'Ops Field Inbox SEC-001 XSS executed');
    assert.strictEqual(opsInboxXss.injectedImgs, 0, 'Ops Field Inbox SEC-001 injected <img src="x"> rendered');

    // Edit & Accept first [QA-E2E] Field Bitácora
    const rowFirst = opsPage.locator('#ops-field-bitacoras-table-wrap tr', { hasText: `${qaTag} Pesaje Campo` }).first();
    await rowFirst.locator('button[onclick*="openEditFieldBitacoraModal"]').click();
    await opsPage.waitForSelector('#edit-fb-peso', { state: 'visible', timeout: 5000 });
    await opsPage.fill('#edit-fb-peso', '130');
    await opsPage.fill('#edit-fb-motivo', `${qaTag} Ajuste báscula`);
    await opsPage.click('button[onclick*="saveAndAcceptFieldBitacora"]');
    await opsPage.waitForFunction((tag) => {
      const el = document.getElementById('ops-field-bitacoras-table-wrap');
      return el && !el.innerText.includes(`${tag} Pesaje Campo`);
    }, qaTag, { timeout: 10000 });

    // Annul offline & duplicate [QA-E2E] Field Bitácoras
    for (const targetNote of [`${qaTag} Offline Queue`, `${qaTag} Registro para anular en Ops`]) {
      const rowTarget = opsPage.locator('#ops-field-bitacoras-table-wrap tr', { hasText: targetNote }).first();
      await runWithPrompts(
        opsPage,
        opsPromptQueue,
        () => rowTarget.locator('button[onclick*="deleteFieldBitacora"]').click(),
        [`${qaTag} Limpieza de prueba`]
      );
      await opsPage.waitForFunction((note) => {
        const el = document.getElementById('ops-field-bitacoras-table-wrap');
        return el && !el.innerText.includes(note);
      }, targetNote, { timeout: 10000 });
    }

    // SEC-001 XSS escaping check in Ops renderBasicForm() / renderCountTab()
    await assertBitacorasXssEscaped(opsPage, qaTag, 'ops-sec-001');

    // Manual Bitácora in Ops + Excel downloads
    const opsMatSel = opsPage.locator('.bitacora-row .row-mat').first();
    const opsMatVal = await opsMatSel.locator('option', { hasText: opsMatName }).first().getAttribute('value');
    if (opsMatVal) {
      await opsMatSel.selectOption(opsMatVal);
    } else {
      await opsMatSel.selectOption({ index: 1 });
    }
    await opsPage.locator('.bitacora-row .row-qty').first().fill('80');
    await opsPage.locator('.bitacora-row .row-unit').first().selectOption('kg');
    await opsPage.locator('.bitacora-row .row-pbuy').first().fill('4.5');
    await opsPage.locator('.bitacora-row .row-psell').first().fill('7.5');
    await opsPage.fill('#basic-client', opsClientName);
    await opsPage.fill('#basic-notes', `${qaTag} Manual Bitacora Ops`);
    await opsPage.click('#page-bitacoras button[onclick*="saveBasicInvoiceBatch"]');

    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => acceptAppDialogIfVisible(opsPage, 6000),
        { ext: '.xlsx', tag: 'vjs-bitacora-single-xlsx', prefix: 'vjs' }
      ))
    });

    await opsPage.click('#bit-tab-btn-conteo');
    await opsPage.waitForTimeout(300);
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button:has-text("Exportar Bitácora a Excel")'),
        { ext: '.xlsx', tag: 'vjs-bitacora-list-xlsx', prefix: 'vjs' }
      ))
    });

    // ------------------------------------------------------------
    // 4. OPS INGRESOS, EGRESOS, HISTORIAL, ECOLOGIA, NC, ND, DGII, AJUSTES
    // ------------------------------------------------------------
    console.log('▶ [v.js Ops] Ingresos, Egresos (35 registros c/u -> PDF/Excel), Historial & Exportaciones...');
    await navigateModule(opsPage, 'ingresos');
    await assertNoFabOverlap(opsPage, 'ops-desktop-ingresos');
    await opsPage.fill('#inc-concept', `${qaTag} Ingreso Ops`);
    await opsPage.fill('#inc-amount', '3200');
    await opsPage.click('#page-ingresos button[type="submit"]');
    await opsPage.waitForTimeout(350);

    // Add 34 more [QA-E2E] income entries (total 35+) for multi-page PDF stress test
    await opsPage.evaluate((tag) => {
      const today = new Date().toISOString().split('T')[0];
      const cats = ['Materiales', 'Empresarial', 'Otros'];
      for (let i = 1; i <= 34; i++) {
        addFinanceEntry('ingreso', {
          concept: `${tag} Ingreso Ops Stress #${i} - Venta Reciclaje`,
          amount: 450 + i * 20,
          date: today,
          category: cats[i % cats.length],
          notes: `${tag} Ops Stress ${i}`
        });
      }
      navigate('ingresos');
    }, qaTag);
    await opsPage.waitForTimeout(350);

    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('#page-ingresos button:has-text("PDF"), #page-ingresos button[onclick*="PDF"]').first().click(),
        { ext: '.pdf', tag: 'vjs-ingresos-pdf', prefix: 'vjs', minPages: 2 }
      ))
    });
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('#page-ingresos button:has-text("Excel"), #page-ingresos button[onclick*="Excel"]').first().click(),
        { ext: '.xlsx', tag: 'vjs-ingresos-xlsx', prefix: 'vjs' }
      ))
    });

    await navigateModule(opsPage, 'egresos');
    await assertNoFabOverlap(opsPage, 'ops-desktop-egresos');
    await opsPage.fill('#exp-concept', `${qaTag} Peaje Ops`);
    await opsPage.fill('#exp-amount', '450');
    await opsPage.click('#page-egresos button[type="submit"]');
    await opsPage.waitForTimeout(350);

    // Add 34 more [QA-E2E] expense entries (total 35+) for multi-page PDF stress test
    await opsPage.evaluate((tag) => {
      const today = new Date().toISOString().split('T')[0];
      const cats = ['Operación', 'Transporte', 'Salarios', 'Mantenimiento', 'Servicios', 'Otros'];
      for (let i = 1; i <= 34; i++) {
        addFinanceEntry('egreso', {
          concept: `${tag} Egreso Ops Stress #${i} - Logística Flota`,
          amount: 180 + i * 12,
          date: today,
          category: cats[i % cats.length],
          notes: `${tag} Ops Egreso ${i}`
        });
      }
      navigate('egresos');
    }, qaTag);
    await opsPage.waitForTimeout(350);

    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('#page-egresos button:has-text("PDF"), #page-egresos button[onclick*="PDF"]').first().click(),
        { ext: '.pdf', tag: 'vjs-egresos-pdf', prefix: 'vjs', minPages: 2 }
      ))
    });
    await opsPage.waitForTimeout(400);
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('#page-egresos button:has-text("Excel"), #page-egresos button[onclick*="Excel"]').first().click(),
        { ext: '.xlsx', tag: 'vjs-egresos-xlsx', prefix: 'vjs' }
      ))
    });

    await navigateModule(opsPage, 'historial');
    await assertNoFabOverlap(opsPage, 'ops-desktop-historial');
    await assertHistorialKpiGridAndCurrency(opsPage, 'ops-desktop-historial-after-seed', false);
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('#page-historial button[onclick*="exportFilteredHistoryToExcel"]'),
        { ext: '.xlsx', tag: 'vjs-historial-xlsx', prefix: 'vjs' }
      ))
    });

    // Seed 35+ accumulated [QA-E2E] bitácoras for Ecology stress test
    await opsPage.evaluate(({ tag, cli, mc }) => {
      if (typeof saveInvoice === 'function') {
        const mats = [
          { id: mc, name: `${tag} Cartón Corrugado Ops`, icon: '📦' },
          { id: 'PLAS', name: `${tag} Plástico PET`, icon: '🥤' },
          { id: 'ALUM', name: `${tag} Aluminio Limpio`, icon: '🥫' }
        ];
        for (let i = 1; i <= 35; i++) {
          const m = mats[i % mats.length];
          saveInvoice({
            id: `BIT-OPS-${tag}-${i}`,
            type: 'basica',
            typeName: 'Bitácora',
            client: cli,
            date: new Date().toISOString().split('T')[0],
            items: [{
              id: Date.now() + i,
              matId: m.id,
              name: m.name,
              desc: m.name,
              icon: m.icon,
              qty: 30 + i,
              peso: 30 + i,
              unit: 'kg',
              priceBuy: 4.5,
              priceSell: 8.5,
              totalCompra: (30 + i) * 4.5,
              totalVenta: (30 + i) * 8.5,
              balance: (30 + i) * 4
            }],
            totalCompra: (30 + i) * 4.5,
            totalVenta: (30 + i) * 8.5,
            balance: (30 + i) * 4,
            createdAt: new Date().toISOString()
          });
        }
      }
    }, { tag: qaTag, cli: opsClientName, mc: opsMatCode });

    await navigateModule(opsPage, 'ecologia');
    await assertNoFabOverlap(opsPage, 'ops-desktop-ecologia');
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('#page-ecologia button[onclick*="generateEcoCertificatePDF"]').first().click(),
        { ext: '.pdf', tag: 'vjs-ecology-pdf', prefix: 'vjs' }
      ))
    });

    await navigateModule(opsPage, 'nota_credito');
    await assertNoFabOverlap(opsPage, 'ops-desktop-nota-credito');
    const vjsCnOpts = await opsPage.locator('#cn-invoice-ref option').allTextContents();
    assert.ok(!vjsCnOpts.some(t => /\bundefined\b/i.test(t)), `v.js NC invoice select contains "undefined": ${vjsCnOpts.join(' | ')}`);
    const vjsRecentIso = new Date(Date.now() - 4 * 86400000).toISOString().split('T')[0];
    await opsPage.fill('#cn-ncf-modified', 'B0100000210');
    await opsPage.fill('#cn-invoice-date', vjsRecentIso);
    await opsPage.fill('#cn-client', opsClientName);
    await opsPage.fill('#cn-nit', '131000002');
    await opsPage.fill('#cn-ncf', 'B0400000021');
    await opsPage.selectOption('#cn-reason', '02: Devolución parcial de bienes');
    await opsPage.evaluate((tag) => {
      for (let i = 0; i < 40; i++) {
        addCreditNoteItemRow({
          code: `Lote-${300 + i}`,
          description: i % 2 === 0 ? `${tag} Ajuste Cartón Corrugado Ops` : `${tag} Ajuste Aluminio Compactado Ops`,
          qty: 10 + i,
          unitPrice: 120,
          exempt: false
        });
      }
      calcCreditNoteTotals();
    }, qaTag);
    await opsPage.click('button:has-text("Emitir Nota de Crédito")');
    await opsPage.waitForTimeout(350);
    const vjsCnSaved = await opsPage.evaluate(() => getAllCreditNotes()[0] || null);
    assert.ok(vjsCnSaved && vjsCnSaved.isFiscal && vjsCnSaved.items?.length === 40 && vjsCnSaved.ncfModified === 'B0100000210', 'Expected v.js fiscal B04 with 40 items');
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('button[onclick*="printCreditNotePDF"]').first().click(),
        { ext: '.pdf', tag: 'vjs-credit-note-b04-pdf', prefix: 'vjs', minPages: 2 }
      ))
    });

    await navigateModule(opsPage, 'nota_debito');
    await assertNoFabOverlap(opsPage, 'ops-desktop-nota-debito');
    const vjsDnOpts = await opsPage.locator('#dn-invoice-ref option').allTextContents();
    assert.ok(!vjsDnOpts.some(t => /\bundefined\b/i.test(t)), `v.js ND invoice select contains "undefined": ${vjsDnOpts.join(' | ')}`);
    await opsPage.fill('#dn-ncf-modified', 'B0100000210');
    await opsPage.fill('#dn-invoice-date', vjsRecentIso);
    await opsPage.fill('#dn-client', opsClientName);
    await opsPage.fill('#dn-nit', '131000002');
    await opsPage.fill('#dn-ncf', 'B0300000014');
    await opsPage.fill('#dn-ncf-expiry', '2026-12-31');
    await opsPage.selectOption('#dn-reason', '03: Aumento en precio o recargo por pesaje');
    await opsPage.evaluate((tag) => {
      for (let i = 0; i < 40; i++) {
        addDebitNoteItemRow({
          code: `Lote-${400 + i}`,
          description: i % 2 === 0 ? `${tag} Flete ruta industrial norte` : `${tag} Recargo pesaje báscula certificada`,
          qty: 8 + i,
          unitPrice: 30,
          exempt: false
        });
      }
      calcDebitNoteTotals();
    }, qaTag);
    await opsPage.click('button:has-text("Emitir Nota de Débito")');
    await opsPage.waitForTimeout(350);
    const vjsDnSaved = await opsPage.evaluate(() => getAllDebitNotes()[0] || null);
    assert.ok(vjsDnSaved && vjsDnSaved.isFiscal && vjsDnSaved.items?.length === 40 && vjsDnSaved.ncfExpiry === '2026-12-31', 'Expected v.js fiscal B03 with 40 items');
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.locator('button[onclick*="printDebitNotePDF"]').first().click(),
        { ext: '.pdf', tag: 'vjs-debit-note-b03-pdf', prefix: 'vjs', minPages: 2 }
      ))
    });

    await navigateModule(opsPage, 'manejo_dgii');
    await opsPage.click('.dgii-tab-btn[data-tab="606"]');
    await opsPage.waitForTimeout(250);
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgii606Excel"]'),
        { ext: '.xlsx', tag: 'vjs-dgii-606-xlsx', prefix: 'vjs' }
      ))
    });
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgiiTxt(\'606\')"]'),
        { ext: '.txt', tag: 'vjs-dgii-606-txt', prefix: 'vjs' }
      ))
    });

    await opsPage.click('.dgii-tab-btn[data-tab="607"]');
    await opsPage.waitForTimeout(250);
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgii607Excel"]'),
        { ext: '.xlsx', tag: 'vjs-dgii-607-xlsx', prefix: 'vjs' }
      ))
    });
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgiiTxt(\'607\')"]'),
        { ext: '.txt', tag: 'vjs-dgii-607-txt', prefix: 'vjs' }
      ))
    });

    await opsPage.click('.dgii-tab-btn[data-tab="608"]');
    await opsPage.waitForTimeout(250);
    await runWithPrompts(
      opsPage,
      opsPromptQueue,
      () => opsPage.click('button[onclick*="openAddCancelledNcfModal"]'),
      ['B0100000108', `${qaTag} 02: Errores de impresión`]
    );
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgii608Excel"]'),
        { ext: '.xlsx', tag: 'vjs-dgii-608-xlsx', prefix: 'vjs' }
      ))
    });
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportDgiiTxt(\'608\')"]'),
        { ext: '.txt', tag: 'vjs-dgii-608-txt', prefix: 'vjs' }
      ))
    });

    await navigateModule(opsPage, 'ajustes');
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('button[onclick*="exportAllDataToExcel"]'),
        { ext: '.xlsx', tag: 'vjs-settings-all-xlsx', prefix: 'vjs' }
      ))
    });
    await opsPage.click('button[onclick*="showExcelExportModal"]');
    await opsPage.waitForSelector('#xls-export-modal', { state: 'visible', timeout: 5000 });
    report.downloads.push({
      app: 'vjs',
      ...(await captureAndValidateDownload(
        opsPage,
        async () => opsPage.click('#xls-export-modal button[onclick*="handleExcelExport"]'),
        { ext: '.xlsx', tag: 'vjs-settings-custom-xlsx', prefix: 'vjs' }
      ))
    });
    await opsPage.locator('#xls-export-modal button[onclick*="close"], #xls-export-modal .modal-close').first().click().catch(() => {});

    // ------------------------------------------------------------
    // BUG-003: ReciBot /api/chat on :3040 + BUG-004/UI-006 Soporte IT
    // ------------------------------------------------------------
    console.log('▶ [v.js Ops] Chatbot (/api/chat HTTP 200) & /soporte-it/...');
    await opsPage.click('#chatbot-fab');
    await opsPage.waitForSelector('#chatbot-window.open', { state: 'visible', timeout: 5000 });
    await opsPage.fill('#chatbot-input', 'Ayuda');
    const [opsChatRes] = await Promise.all([
      opsPage.waitForResponse((r) => r.url().includes('/api/chat') && r.request().method() === 'POST', { timeout: 10000 }),
      opsPage.click('#chatbot-form button[type="submit"]')
    ]);
    assert.strictEqual(opsChatRes.status(), 200, `Ops ReciBot /api/chat expected HTTP 200, got ${opsChatRes.status()}`);
    const opsChatJson = await opsChatRes.json();
    assert.strictEqual(opsChatJson.ok, true, `Ops ReciBot /api/chat unexpected body: ${JSON.stringify(opsChatJson)}`);
    await opsPage.waitForTimeout(350);
    const opsBotMsgs = await opsPage.locator('#chatbot-messages .chatbot-msg--bot').count();
    assert.ok(opsBotMsgs >= 2, 'Ops Chatbot did not respond to query');
    await opsPage.click('#chatbot-close');

    await assertSoporteItClean(opsCtx, VJS_URL, 'vjs-ops-soporte-it');
    await assertChatNullSafe(opsPage, VJS_URL, 'vjs-ops-chat-null');

    // ------------------------------------------------------------
    // 5. DEVICE REVOCATION -> 403 DEVICE_REVOKED LOCKOUT IN FIELD
    // ------------------------------------------------------------
    console.log('▶ [v.js Ops -> Field] Revocación de Dispositivo & 403 DEVICE_REVOKED...');
    await navigateModule(opsPage, 'colaboradores');
    const qaColabRowRev = opsPage.locator('#colab-list-table-body tr', { hasText: `${qaTag} Carlos` }).first();
    await qaColabRowRev.locator('button[onclick*="openPairingCodeModal"]').click();
    await opsPage.waitForSelector('button[onclick*="revokeColabFieldDevice"]', { state: 'visible', timeout: 5000 });
    await opsPage.click('button[onclick*="revokeColabFieldDevice"]');
    await acceptAppDialogIfVisible(opsPage, 6000);
    await opsPage.waitForTimeout(600);
    await opsPage.click('button[onclick*="closePairingCodeModal"]');

    allowField403Revoke = true;
    const [revokedRes] = await Promise.all([
      fieldPage.waitForResponse(r => r.url().includes('/api/v1/') && r.status() === 403, { timeout: 10000 }),
      fieldPage.click('button[onclick*="forceTelemetryPing"]')
    ]);
    const revJson = await revokedRes.json();
    assert.strictEqual(revJson.code, 'DEVICE_REVOKED', `Expected DEVICE_REVOKED code, got ${JSON.stringify(revJson)}`);
    await fieldPage.waitForSelector('#screen-pairing:not(.hidden)', { state: 'visible', timeout: 8000 });
    await captureScreenshot(fieldPage, 'field-mobile-revoked.png');
    report.vjs.deviceRevokedLockoutPassed = true;

    assertMonitorsClean(fieldMon, 'field-end');

    // ------------------------------------------------------------
    // 6. DESTROY [QA-E2E] COMPANY OR CLEANUP [QA-E2E] RECORDS
    // ------------------------------------------------------------
    if (createdQaCompanyCode) {
      console.log('▶ [v.js Ops] Flow 1B: Destrucción de Empresa [QA-E2E]...');
      await navigateModule(opsPage, 'ajustes');
      await opsPage.locator('button:has-text("Destruir Empresa")').click();
      await acceptAppDialogIfVisible(opsPage, 6000);
      await opsPage.waitForFunction(
        () => !JSON.parse(localStorage.getItem('recim_session') || '{}').familyId,
        null,
        { timeout: 20000 }
      );
      await opsPage.waitForTimeout(500);
      const postDestroySess = await opsPage.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(postDestroySess.familyId, null, 'Ops familyId should be null after Destruir Empresa');
      await dismissAppDialogIfVisible(opsPage, 300);
    } else {
      console.log(`🧹 [v.js Ops] Cleaning [QA-E2E] records while preserving live company ${preservedCompanyId}...`);
      await restoreUserSettings(opsPage, initialSettingsSnap);
      await cleanupQaRecordsInBrowser(opsPage, 'ops-desktop-cleanup');
      const postCleanupSess = await opsPage.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(String(postCleanupSess.familyId), String(preservedCompanyId), 'Ops live company familyId must remain intact after QA cleanup!');
    }

    const storeCleanup = cleanupQaGatewayStoreEntries(VJS_STORE_PATH);
    console.log('🧹 [v.js Gateway Store] Cleanup summary:', JSON.stringify(storeCleanup));
    assert.strictEqual(storeCleanup.remainingQaMatches, 0, 'Leftover [QA-E2E] matches remain in vjs_gateway_store.json');
    assert.strictEqual(storeCleanup.protectedCompanyIntact, true, 'Protected company EcoReciclaje Caribe SRL (9156873510) missing or inactive in vjs_gateway_store.json');
    report.vjs.storeCleanup = storeCleanup;
    opsCleanedUp = true;

    assertMonitorsClean(opsMon, 'ops-desktop-end');
    report.vjs.opsDesktopPassed = true;
  } finally {
    if (!opsCleanedUp) {
      try {
        if (initialSettingsSnap) await restoreUserSettings(opsPage, initialSettingsSnap);
        await cleanupQaRecordsInBrowser(opsPage, 'ops-desktop-finally-cleanup');
      } catch (_) {}
      try {
        cleanupQaGatewayStoreEntries(VJS_STORE_PATH);
      } catch (_) {}
    }
    await fieldCtx.close();
    await opsCtx.close();
  }

  // ------------------------------------------------------------
  // 7. OPS MOBILE VIEWPORT (390x844, hasTouch: true)
  // ------------------------------------------------------------
  console.log('▶ [v.js Ops] Mobile 390x844 Responsiveness, #bottom-nav & Smoke...');
  const opsMobCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true
  });
  const omPage = await opsMobCtx.newPage();
  const omMon = attachPageMonitors(omPage, 'vjs-ops-mobile');

  try {
    await loginAccount(omPage, VJS_URL, 'vjs-ops-mobile');
    await assertNoHorizontalOverflow(omPage, 'ops-mobile-dashboard');
    await assertNoEmptySrcImages(omPage, 'ops-mobile-boot');
    await assertToastBelowTopbarNoDupIcon(omPage, 'ops-mobile-boot', `${qaTag} Toast Ops Mobile`);
    await assertHistorialKpiGridAndCurrency(omPage, 'ops-mobile-historial', true);
    await assertMobileSelectSheetWorks(omPage, '#history-filter-type', 'ops-mobile-select-sheet');
    report.vjs.opsMobileSelectSheetPassed = true;
    await captureScreenshot(omPage, 'ops-mobile-dashboard.png');

    // Verify all 5 #bottom-nav buttons work cleanly on Ops mobile
    for (const bnPage of ['historial', 'bitacoras', 'telemetria', 'ingresos']) {
      await omPage.click(`#bottom-nav .bottom-nav-item[data-page="${bnPage}"]`);
      await omPage.waitForTimeout(300);
      const hidden = await omPage.locator(`#page-${bnPage}`).evaluate((el) => el.classList.contains('hidden'));
      assert.strictEqual(hidden, false, `Ops mobile #bottom-nav button "${bnPage}" did not activate #page-${bnPage}`);
      await assertNoFabOverlap(omPage, `ops-mobile-bottomnav:${bnPage}`);
    }
    // 5th #bottom-nav button ("Más") opens drawer
    await omPage.locator('#bottom-nav .bottom-nav-item').last().click();
    await omPage.waitForSelector('.sidebar.open', { state: 'visible', timeout: 5000 });
    await omPage.waitForTimeout(250);
    const opsDrawerBox = await omPage.locator('.sidebar.open .sidebar-header').boundingBox();
    assert.ok(opsDrawerBox && opsDrawerBox.y >= 0 && opsDrawerBox.height > 0, `Ops mobile drawer header clipped or hidden: ${JSON.stringify(opsDrawerBox)}`);
    await captureScreenshot(omPage, 'ops-mobile-drawer.png');
    await omPage.click('#sidebar-close');
    await omPage.waitForTimeout(250);

    for (const mod of ['historial', 'bitacoras', 'telemetria', 'nota_credito', 'nota_debito', 'manejo_dgii', 'ingresos', 'egresos', 'codigos', 'clientes', 'ecologia', 'colaboradores', 'ajustes']) {
      await navigateModule(omPage, mod);
      await assertNoFabOverlap(omPage, `ops-mobile:${mod}`);
      if (mod === 'telemetria') await captureScreenshot(omPage, 'ops-mobile-telemetria.png');
      if (mod === 'bitacoras') await captureScreenshot(omPage, 'ops-mobile-bitacoras.png');
    }

    assertMonitorsClean(omMon);
    report.vjs.opsMobilePassed = true;
  } finally {
    await opsMobCtx.close();
  }
}

module.exports = { runVjsSuite };

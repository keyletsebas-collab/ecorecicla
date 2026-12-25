const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  CENTRAL_URL,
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
  assertNoFabOverlap,
  assertToastBelowTopbarNoDupIcon,
  assertHistorialKpiGridAndCurrency,
  assertSidebarScrollAndResizeGuard,
  assertNoEmptySrcImages,
  assertSoporteItClean,
  assertChatNullSafe,
  assertBitacorasXssEscaped,
  assertProxyAndServiceWorker,
  assertMobileSelectSheetWorks
} = require('./e2e-helpers');

async function runCentralSuite(browser, report) {
  console.log('\n============================================================');
  console.log('🧪 SUITE 1: RECIMINSAAPP (CENTRAL) — http://localhost:3000');
  console.log('============================================================');

  const runId = Date.now();
  const qaTag = makeQaTag(runId);

  const desktopCtx = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    acceptDownloads: true
  });
  const page = await desktopCtx.newPage();
  const monitors = attachPageMonitors(page, 'central-desktop');

  // Native prompt handler for DGII 608 Anular NCF (if window.prompt is used)
  let promptQueue = [];
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'prompt' && promptQueue.length > 0) {
      const val = promptQueue.shift();
      await dialog.accept(val);
    } else {
      await dialog.accept();
    }
  });

  let createdQaCompanyCode = null;
  let initialSettingsSnap = null;
  let preservedCompanyId = null;
  let desktopCleanedUp = false;

  try {
    // 1. Login screen screenshot & login
    await page.goto(CENTRAL_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#login-email', { state: 'visible', timeout: 15000 });
    await assertNoHorizontalOverflow(page, 'central-desktop-login');
    await captureScreenshot(page, 'central-desktop-login.png');

    await loginAccount(page, CENTRAL_URL, 'central-desktop');
    await assertNoHorizontalOverflow(page, 'central-desktop-dashboard');
    await assertNoEmptySrcImages(page, 'central-desktop-boot');
    await assertToastBelowTopbarNoDupIcon(page, 'central-desktop-boot', `${qaTag} Toast Central Desktop`);
    await assertHistorialKpiGridAndCurrency(page, 'central-desktop-historial', false);
    await assertSidebarScrollAndResizeGuard(page, 'central-desktop-sidebar');
    await assertProxyAndServiceWorker(page, CENTRAL_URL, 'central-desktop-proxy-sw');
    await captureScreenshot(page, 'central-desktop-dashboard.png');

    initialSettingsSnap = await snapshotUserSettings(page);

    // Clean leftover [QA-E2E] company ONLY; preserve live pre-existing company (e.g. EcoReciclaje Caribe SRL 9156873510)
    const hadLeftover = await cleanupLeftoverCompanyIfNeeded(page, 'central-pre-clean');
    if (hadLeftover) {
      console.log('🧹 Cleaned up leftover [QA-E2E] company before starting Priority Flow 1.');
    }

    const companyState = await isQaCompanySession(page);

    // ------------------------------------------------------------
    // PRIORITY FLOW 1A: Company Creation & CEO Role + Reload Persist (or Live Preservation)
    // ------------------------------------------------------------
    if (!companyState.hasCompany) {
      console.log('▶ [Central] Flow 1A: Creación de Empresa [QA-E2E]...');
      await navigateModule(page, 'ajustes');
      const createBtn = page.locator('button:has-text("Crear Empresa")');
      await createBtn.waitFor({ state: 'visible', timeout: 10000 });
      await createBtn.click();
      await acceptAppDialogIfVisible(page);

      await page.waitForSelector('#family-code-text', { state: 'visible', timeout: 15000 });
      const familyCode = (await page.locator('#family-code-text').textContent()).trim();
      assert.match(familyCode, /^\d{10}$/, `Expected 10-digit family code, got "${familyCode}"`);
      createdQaCompanyCode = familyCode;

      let session = await page.evaluate((tag) => {
        const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
        if (typeof saveSetting === 'function') saveSetting('companyName', `${tag} Empresa Test`);
        return s;
      }, qaTag);
      assert.strictEqual(session.familyId, familyCode, 'session.familyId mismatch after creation');
      assert.strictEqual(session.role, 'ceo', `Expected creator role === 'ceo', got "${session.role}"`);
      await captureScreenshot(page, 'central-desktop-company-created.png');

      // Reload persistence check (let debounced syncPushData complete before unloading)
      await page.waitForTimeout(2000);
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('#app-screen:not(.hidden)', { state: 'visible', timeout: 20000 });
      await page.waitForTimeout(1000);
      session = await page.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(session.familyId, familyCode, 'familyId did not persist across reload');
      assert.strictEqual(session.role, 'ceo', 'CEO role did not persist across reload');
      report.central.companyCreated = familyCode;
    } else {
      preservedCompanyId = companyState.familyId;
      console.log(`🛡️ [Central] Flow 1A: Preserving live company ${preservedCompanyId} (${companyState.companyName || 'active'}) — verifying reload persistence & Founder controls.`);
      await navigateModule(page, 'ajustes');
      await page.waitForSelector('#family-code-text', { state: 'visible', timeout: 15000 });
      const displayedCode = (await page.locator('#family-code-text').textContent()).trim();
      assert.strictEqual(displayedCode, String(preservedCompanyId), 'Displayed company code mismatch');
      const destroyVisible = await page.locator('#btn-destroy-family').isVisible().catch(() => false);
      assert.strictEqual(destroyVisible, true, 'Founder/CEO should see #btn-destroy-family on live company');
      await captureScreenshot(page, 'central-desktop-company-created.png');

      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('#app-screen:not(.hidden)', { state: 'visible', timeout: 20000 });
      await page.waitForTimeout(1000);
      const reloadedSession = await page.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(String(reloadedSession.familyId), String(preservedCompanyId), 'Live familyId did not persist across reload');
      report.central.companyPreserved = preservedCompanyId;
    }

    // ------------------------------------------------------------
    // PRIORITY FLOW 2: Language Switching (es -> en -> pt -> es)
    // ------------------------------------------------------------
    console.log('▶ [Central] Flow 2: Cambio de Idioma (es -> en -> pt -> es)...');
    await navigateModule(page, 'ajustes');
    await assertNoFabOverlap(page, 'central-desktop-ajustes');

    // Switch to EN
    await page.locator('.lang-btn', { hasText: 'English' }).click();
    await page.waitForTimeout(400);
    const enTitle = (await page.locator('#topbar-title').textContent()).trim();
    const enHistNav = (await page.locator('.sidebar-link[data-page="historial"] .sidebar-label').textContent()).trim();
    const enBitNav = (await page.locator('.sidebar-link[data-page="bitacoras"] .sidebar-label').textContent()).trim();
    const enBottomHist = (await page.locator('#bottom-nav .bottom-nav-item[data-page="historial"] .bottom-nav-label').textContent()).trim();
    assert.notStrictEqual(enTitle, 'Ajustes', `Topbar title did not change to EN (still "${enTitle}")`);
    assert.notStrictEqual(enHistNav, 'Historial', `Sidebar historial did not change to EN (still "${enHistNav}")`);
    assert.notStrictEqual(enBitNav, 'Bitácoras de Recogida', `Sidebar bitacoras did not change to EN (still "${enBitNav}")`);
    assert.notStrictEqual(enBottomHist, 'Historial', `Bottom nav did not change to EN (still "${enBottomHist}")`);
    await captureScreenshot(page, 'central-desktop-lang-en.png');

    // Switch to PT
    await page.locator('.lang-btn', { hasText: 'Português' }).click();
    await page.waitForTimeout(400);
    const ptTitle = (await page.locator('#topbar-title').textContent()).trim();
    const ptHistNav = (await page.locator('.sidebar-link[data-page="historial"] .sidebar-label').textContent()).trim();
    const ptBitNav = (await page.locator('.sidebar-link[data-page="bitacoras"] .sidebar-label').textContent()).trim();
    assert.ok(
      ptTitle !== enTitle && ptTitle !== 'Ajustes',
      `Portuguese topbar title did not translate distinctly: "${ptTitle}"`
    );
    assert.ok(
      ptHistNav !== enHistNav,
      `Portuguese sidebar label did not change from EN "${enHistNav}" -> "${ptHistNav}"`
    );
    assert.ok(
      ptBitNav !== enBitNav,
      `Portuguese bitacoras sidebar label did not change from EN "${enBitNav}" -> "${ptBitNav}"`
    );
    await captureScreenshot(page, 'central-desktop-lang-pt.png');

    // Switch back to ES
    await page.locator('.lang-btn', { hasText: 'Español' }).click();
    await page.waitForTimeout(400);
    const esTitle = (await page.locator('#topbar-title').textContent()).trim();
    assert.strictEqual(esTitle, 'Ajustes', `Expected ES topbar title "Ajustes", got "${esTitle}"`);
    report.central.languagesVerified = ['es', 'en', 'pt', 'es'];

    // ------------------------------------------------------------
    // PRIORITY FLOW 3: Color Theme Switching
    // ------------------------------------------------------------
    console.log('▶ [Central] Flow 3: Cambio de Color / Tema...');
    const themesToCheck = [
      { id: 'blue', expectedHex: '#3b82f6', expectedRgb: 'rgb(59, 130, 246)' },
      { id: 'purple', expectedHex: '#a855f7', expectedRgb: 'rgb(168, 85, 247)' },
      { id: 'orange', expectedHex: '#f97316', expectedRgb: 'rgb(249, 115, 22)' },
      { id: 'green', expectedHex: '#22c55e', expectedRgb: 'rgb(34, 197, 94)' }
    ];

    for (const th of themesToCheck) {
      await page.locator(`.color-swatch[onclick*="'${th.id}'"]`).click();
      await page.waitForTimeout(250);
      const cssVar = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--clr-primary').trim().toLowerCase()
      );
      assert.strictEqual(cssVar, th.expectedHex, `CSS --clr-primary mismatch for theme "${th.id}": "${cssVar}"`);

      const btnBg = await page.evaluate(() => {
        const btn = document.querySelector('#page-ajustes .btn-primary');
        return btn ? getComputedStyle(btn).backgroundImage + ' ' + getComputedStyle(btn).backgroundColor : '';
      });
      if (th.id === 'blue') {
        await captureScreenshot(page, 'central-desktop-theme-blue.png');
        assert.ok(!btnBg.includes('34, 197, 94') && !btnBg.includes('16, 185, 129'),
          `Primary button still uses hardcoded green under blue theme: ${btnBg}`);
      }
    }
    report.central.themesVerified = themesToCheck.map(t => t.id);

    // ------------------------------------------------------------
    // SEED [QA-E2E] MATERIALS, PRICES & CLIENTS (+ Empresas directory check)
    // ------------------------------------------------------------
    console.log('▶ [Central] Códigos de Materiales, Precios & Clientes...');
    const matCode1 = `QAE2EC${String(runId).slice(-4)}`;
    const matCode2 = `QAE2EP${String(runId).slice(-4)}`;
    const matName1 = `${qaTag} Cartón Corrugado`;
    const matName2 = `${qaTag} Plástico PET`;
    const clientName = `${qaTag} Industria Verde SRL`;

    await navigateModule(page, 'codigos');
    await assertNoFabOverlap(page, 'central-desktop-codigos');
    await page.fill('#mat-name', matName1);
    await page.fill('#mat-code', matCode1);
    await page.click('#page-codigos button[onclick*="handleAddCode"]');
    if (await page.locator('#family-assign-modal #btn-modal-skip-fam').waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false)) {
      await page.click('#family-assign-modal #btn-modal-skip-fam');
    }
    await page.waitForTimeout(350);

    await page.fill('#mat-name', matName2);
    await page.fill('#mat-code', matCode2);
    await page.click('#page-codigos button[onclick*="handleAddCode"]');
    if (await page.locator('#family-assign-modal #btn-modal-skip-fam').waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false)) {
      await page.click('#family-assign-modal #btn-modal-skip-fam');
    }
    await page.waitForTimeout(350);

    await navigateModule(page, 'precios');
    await page.waitForSelector('#trend-line-canvas', { state: 'visible', timeout: 5000 });
    await assertNoFabOverlap(page, 'central-desktop-precios');

    await navigateModule(page, 'clientes');
    await assertNoFabOverlap(page, 'central-desktop-clientes');
    await page.selectOption('#cli-type', 'empresa');
    await page.fill('#cli-name', clientName);
    await page.fill('#cli-nit', '131000001');
    await page.fill('#cli-address', `${qaTag} Av. John F. Kennedy #45, Santo Domingo`);
    await page.fill('#cli-contact', '809-555-0101');
    await page.click('#page-clientes button[onclick*="handleAddClient"]');
    await page.waitForTimeout(400);

    // Also visit empresas directory view
    await navigateModule(page, 'empresas');
    await assertNoFabOverlap(page, 'central-desktop-empresas');

    // ------------------------------------------------------------
    // PRIORITY FLOW 4: Bitácoras + SEC-001 XSS Escaping + Excel Exports + Ecology PDF
    // ------------------------------------------------------------
    console.log('▶ [Central] Flow 4: Bitácoras (SEC-001 XSS Check) & Impacto Medioambiental...');
    await assertBitacorasXssEscaped(page, qaTag, 'central-sec-001');
    await navigateModule(page, 'bitacoras');
    await assertNoFabOverlap(page, 'central-desktop-bitacoras');
    await page.fill('#basic-client', clientName);
    const rowMatSelect = page.locator('.bitacora-row .row-mat').first();
    const cartOptionVal = await rowMatSelect.locator('option', { hasText: matName1 }).first().getAttribute('value');
    if (cartOptionVal) {
      await rowMatSelect.selectOption(cartOptionVal);
    } else {
      await rowMatSelect.selectOption({ index: 1 });
    }
    await page.locator('.bitacora-row .row-qty').first().fill('120');
    await page.locator('.bitacora-row .row-unit').first().selectOption('kilos');
    await page.locator('.bitacora-row .row-pbuy').first().fill('5');
    await page.locator('.bitacora-row .row-psell').first().fill('9');
    await page.fill('#basic-notes', `${qaTag} Recogida Central`);

    await page.click('#page-bitacoras button[onclick*="saveBasicInvoiceBatch"]');
    // Post-save Excel prompt (via AppDialog or confirm)
    const dlBitSingle = await captureAndValidateDownload(
      page,
      async () => {
        await acceptAppDialogIfVisible(page, 6000);
      },
      { ext: '.xlsx', tag: 'central-bitacora-single-xlsx', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlBitSingle });

    // Conteo tab & List Excel export
    await page.click('#bit-tab-btn-conteo');
    await page.waitForTimeout(350);
    const dlBitList = await captureAndValidateDownload(
      page,
      async () => page.click('button:has-text("Exportar Bitácora a Excel")'),
      { ext: '.xlsx', tag: 'central-bitacora-list-xlsx', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlBitList });

    // Seed 35+ accumulated [QA-E2E] bitácora/material records for Ecology stress test before PDF
    await page.evaluate(({ tag, cli, mc1, mc2 }) => {
      if (typeof saveInvoice === 'function') {
        const mats = [
          { id: mc1, name: `${tag} Cartón Corrugado`, icon: '📦' },
          { id: mc2, name: `${tag} Plástico PET`, icon: '🥤' },
          { id: 'ALUM', name: `${tag} Aluminio Limpio`, icon: '🥫' },
          { id: 'VIDRIO', name: `${tag} Vidrio Clasificado`, icon: '🍾' }
        ];
        for (let i = 1; i <= 35; i++) {
          const m = mats[i % mats.length];
          saveInvoice({
            id: `BIT-${tag}-${i}`,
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
              qty: 25 + i,
              peso: 25 + i,
              unit: 'kg',
              priceBuy: 5,
              priceSell: 9,
              totalCompra: (25 + i) * 5,
              totalVenta: (25 + i) * 9,
              balance: (25 + i) * 4
            }],
            totalCompra: (25 + i) * 5,
            totalVenta: (25 + i) * 9,
            balance: (25 + i) * 4,
            createdAt: new Date().toISOString()
          });
        }
      }
    }, { tag: qaTag, cli: clientName, mc1: matCode1, mc2: matCode2 });

    // Ecology module + PDF
    await navigateModule(page, 'ecologia');
    await assertNoFabOverlap(page, 'central-desktop-ecologia');
    const ecoText = await page.locator('#page-ecologia').innerText();
    assert.ok(ecoText.includes('kg') || ecoText.includes('Árboles'), 'Ecology dashboard did not render metrics');
    await captureScreenshot(page, 'central-desktop-ecology.png');

    const ecoBtn = page.locator('#page-ecologia button[onclick*="generateEcoCertificatePDF"]').first();
    const dlEcoPdf = await captureAndValidateDownload(
      page,
      async () => ecoBtn.click(),
      { ext: '.pdf', tag: 'central-ecology-pdf', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlEcoPdf });

    // ------------------------------------------------------------
    // PRIORITY FLOW 5: Ingresos & Egresos (35+ records stress) + Historial
    // ------------------------------------------------------------
    console.log('▶ [Central] Flow 5: Ingresos & Egresos (35 registros c/u -> PDF/Excel) + Historial...');
    await navigateModule(page, 'ingresos');
    await assertNoFabOverlap(page, 'central-desktop-ingresos');
    await page.fill('#inc-concept', `${qaTag} Venta Material`);
    await page.fill('#inc-amount', '2500');
    await page.fill('#inc-notes', `${qaTag} Ingreso`);
    await page.click('#page-ingresos button[type="submit"]');
    await page.waitForTimeout(350);
    assert.ok((await page.locator('#page-ingresos').innerText()).includes(`${qaTag} Venta Material`), 'Ingreso not listed');

    // Add 34 more [QA-E2E] income entries (total 35) for multi-page PDF stress test
    await page.evaluate((tag) => {
      const today = new Date().toISOString().split('T')[0];
      const cats = ['Materiales', 'Empresarial', 'Otros'];
      for (let i = 1; i <= 34; i++) {
        addFinanceEntry('ingreso', {
          concept: `${tag} Ingreso Lote Stress #${i} - Cartón y PET`,
          amount: 500 + i * 25,
          date: today,
          category: cats[i % cats.length],
          notes: `${tag} Lote ${i}`
        });
      }
      navigate('ingresos');
    }, qaTag);
    await page.waitForTimeout(350);

    // Ingresos PDF (multi-page) & Excel exports
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.locator('#page-ingresos button:has-text("PDF"), #page-ingresos button[onclick*="PDF"]').first().click(),
        { ext: '.pdf', tag: 'central-ingresos-pdf', prefix: 'central', minPages: 2 }
      ))
    });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.locator('#page-ingresos button:has-text("Excel"), #page-ingresos button[onclick*="Excel"]').first().click(),
        { ext: '.xlsx', tag: 'central-ingresos-xlsx', prefix: 'central' }
      ))
    });

    // Add a temporary [QA-E2E] ingreso and delete ONLY that specific [QA-E2E] row
    await page.fill('#inc-concept', `${qaTag} Ingreso Temporal Borrar`);
    await page.fill('#inc-amount', '100');
    await page.click('#page-ingresos button[type="submit"]');
    await page.waitForTimeout(350);
    const tempIncRow = page.locator('#page-ingresos div', { hasText: `${qaTag} Ingreso Temporal Borrar` })
      .filter({ has: page.locator('button[onclick*="deleteFinanceEntry"]') })
      .last();
    await tempIncRow.locator('button.btn-danger').click();
    await acceptAppDialogIfVisible(page);
    await page.waitForTimeout(350);

    await navigateModule(page, 'egresos');
    await assertNoFabOverlap(page, 'central-desktop-egresos');
    await page.fill('#exp-concept', `${qaTag} Combustible Ruta`);
    await page.fill('#exp-amount', '750');
    await page.fill('#exp-notes', `${qaTag} Egreso`);
    await page.click('#page-egresos button[type="submit"]');
    await page.waitForTimeout(350);
    assert.ok((await page.locator('#page-egresos').innerText()).includes(`${qaTag} Combustible Ruta`), 'Egreso not listed');

    // Add 34 more [QA-E2E] expense entries (total 35) for multi-page PDF stress test
    await page.evaluate((tag) => {
      const today = new Date().toISOString().split('T')[0];
      const cats = ['Operación', 'Transporte', 'Salarios', 'Mantenimiento', 'Servicios', 'Otros'];
      for (let i = 1; i <= 34; i++) {
        addFinanceEntry('egreso', {
          concept: `${tag} Egreso Operativo Stress #${i} - Ruta & Combustible`,
          amount: 200 + i * 15,
          date: today,
          category: cats[i % cats.length],
          notes: `${tag} Gasto ${i}`
        });
      }
      navigate('egresos');
    }, qaTag);
    await page.waitForTimeout(350);

    // Egresos PDF (multi-page) & Excel exports
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.locator('#page-egresos button:has-text("PDF"), #page-egresos button[onclick*="PDF"]').first().click(),
        { ext: '.pdf', tag: 'central-egresos-pdf', prefix: 'central', minPages: 2 }
      ))
    });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.locator('#page-egresos button:has-text("Excel"), #page-egresos button[onclick*="Excel"]').first().click(),
        { ext: '.xlsx', tag: 'central-egresos-xlsx', prefix: 'central' }
      ))
    });

    await navigateModule(page, 'historial');
    await assertNoFabOverlap(page, 'central-desktop-historial');
    await assertHistorialKpiGridAndCurrency(page, 'central-desktop-historial-after-seed', false);
    const histText = await page.locator('#page-historial').innerText();
    assert.ok(histText.includes(`${qaTag} Venta Material`), 'Ingreso missing from Historial');
    assert.ok(histText.includes(`${qaTag} Combustible Ruta`), 'Egreso missing from Historial');

    // Historial filtered Excel export
    const dlHistExcel = await captureAndValidateDownload(
      page,
      async () => page.click('#page-historial button[onclick*="exportFilteredHistoryToExcel"]'),
      { ext: '.xlsx', tag: 'central-historial-xlsx', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlHistExcel });

    // Per-card Excel on the Bitácora in Historial (fail loudly if missing)
    const cardExcelBtn = page.locator('#history-list button[onclick*="exportarExcelResiduos"]').first();
    await cardExcelBtn.waitFor({ state: 'visible', timeout: 5000 });
    const dlCardXlsx = await captureAndValidateDownload(
      page,
      async () => cardExcelBtn.click(),
      { ext: '.xlsx', tag: 'central-history-card-xlsx', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlCardXlsx });

    // ------------------------------------------------------------
    // FACTURAS, COTIZACIONES, DESPACHOS, DEVOLUCIONES, NC, ND, DGII
    // ------------------------------------------------------------
    console.log('▶ [Central] Facturación, Cotizaciones, Despachos, NC, ND, DGII...');
    await navigateModule(page, 'facturas');
    await assertNoFabOverlap(page, 'central-desktop-facturas');

    // Cotización (35 items multi-page stress) + PDF
    await page.click('#fac-tab-btn-cotizaciones');
    await page.waitForTimeout(250);
    await page.fill('#quote-client', clientName);
    await page.fill('#quote-nit', '131000001');
    await page.evaluate((tag) => {
      for (let i = 1; i < 35; i++) addQuoteItemRow();
      const rows = document.querySelectorAll('.quote-item-row');
      rows.forEach((r, idx) => {
        const desc = r.querySelector('.q-desc');
        const qty = r.querySelector('.q-qty');
        const price = r.querySelector('.q-uprice');
        if (desc) desc.value = `${tag} Material Cotizado #${idx + 1} - Paca Industrial`;
        if (qty) qty.value = String(10 + idx);
        if (price) price.value = String(12 + (idx % 5));
      });
    }, qaTag);
    await page.click('button:has-text("Generar Cotización")');
    await page.waitForTimeout(350);

    const dlQuotePdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printQuotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-quote-pdf', prefix: 'central', minPages: 2 }
    );
    report.downloads.push({ app: 'central', ...dlQuotePdf });

    // Factura de venta + PDF (Carta B01 - 35 items multi-page stress)
    await page.click('#fac-tab-btn-facturas');
    await page.waitForTimeout(300);
    const facCliVal = await page.locator('#fac-client-select-unified option', { hasText: clientName }).first().getAttribute('value');
    if (facCliVal) {
      await page.selectOption('#fac-client-select-unified', facCliVal);
    } else {
      await page.fill('#fac-name-unified', clientName);
      await page.fill('#fac-nit-unified', '131000001');
    }
    await page.waitForTimeout(200);
    await page.evaluate((tag) => {
      for (let i = 1; i < 35; i++) addFacEntryRowUnified();
      const rows = document.querySelectorAll('#fac-items-unified .invoice-item-row');
      rows.forEach((r, idx) => {
        const desc = r.querySelector('.row-desc');
        const qty = r.querySelector('.row-qty');
        const price = r.querySelector('.row-uprice');
        if (desc) desc.value = `${tag} Residuo Facturado #${idx + 1} - Cartón/Plástico`;
        if (qty) qty.value = String(15 + idx);
        if (price) price.value = String(20 + (idx % 7));
      });
      if (typeof calcFacTotalsUnified === 'function') calcFacTotalsUnified();
    }, qaTag);
    await page.click('button[onclick*="saveFacturaUnified"]');
    await page.waitForTimeout(450);

    // Post-save modal PDF download (fail loudly if modal or button is missing)
    const postSavePdfBtn = page.locator('#invoice-post-save-modal button:has-text("Descargar Factura en PDF")');
    await postSavePdfBtn.waitFor({ state: 'visible', timeout: 5000 });
    const dlInvPdf = await captureAndValidateDownload(
      page,
      async () => postSavePdfBtn.click(),
      { ext: '.pdf', tag: 'central-invoice-pdf', prefix: 'central', minPages: 2 }
    );
    report.downloads.push({ app: 'central', ...dlInvPdf });

    // UI-003: 80mm Ticket PDF stress test (Sin NCF, 40+ char descriptions & high total > RD$ 25,000)
    await page.selectOption('#fac-ncf-type-unified', 'none').catch(async () => {
      await page.selectOption('#fac-ncf-type-unified', '');
    });
    await page.evaluate(() => {
      if (typeof handleUnifiedNcfChange === 'function') handleUnifiedNcfChange();
      const sel = document.getElementById('fac-client-select-unified');
      if (sel) sel.value = '';
    });
    await page.fill('#fac-name-unified', `${qaTag} Cliente Ticket`);
    await page.evaluate((tag) => {
      const container = document.getElementById('fac-items-unified');
      if (container) container.innerHTML = '';
      for (let i = 0; i < 15; i++) addFacEntryRowUnified();
      const rows = document.querySelectorAll('#fac-items-unified .invoice-item-row');
      rows.forEach((r, idx) => {
        const desc = r.querySelector('.row-desc');
        const qty = r.querySelector('.row-qty');
        const price = r.querySelector('.row-uprice');
        if (desc) desc.value = `${tag} Residuo Industrial Compactado Largo Para Ticket 80mm #${idx + 1}`;
        if (qty) qty.value = '10';
        if (price) price.value = '200';
      });
      if (typeof calcFacTotalsUnified === 'function') calcFacTotalsUnified();
    }, qaTag);
    await page.click('button[onclick*="saveFacturaUnified"]');
    await postSavePdfBtn.waitFor({ state: 'visible', timeout: 5000 });
    const dlTicketPdf = await captureAndValidateDownload(
      page,
      async () => postSavePdfBtn.click(),
      { ext: '.pdf', tag: 'central-ticket-pdf', prefix: 'central' }
    );
    report.downloads.push({ app: 'central', ...dlTicketPdf });

    // Despacho (35 items multi-page stress) + PDF
    await page.click('#fac-tab-btn-despachos');
    await page.waitForTimeout(250);
    await page.fill('#disp-dest', clientName);
    await page.fill('#disp-address', `${qaTag} Parque Industrial Duarte`);
    await page.fill('#disp-driver', `${qaTag} Pedro Chofer`);
    await page.fill('#disp-plate', 'L-998877');
    await page.evaluate((tag) => {
      for (let i = 1; i < 35; i++) addDispatchItemRow();
      const rows = document.querySelectorAll('.disp-item-row');
      rows.forEach((r, idx) => {
        const desc = r.querySelector('.d-desc');
        const qty = r.querySelector('.d-qty');
        const pkg = r.querySelector('.d-packages');
        if (desc) desc.value = `${tag} Paca Despachada #${idx + 1} - Material Clasificado`;
        if (qty) qty.value = String(20 + idx);
        if (pkg) pkg.value = `${1 + (idx % 4)} sacos`;
      });
    }, qaTag);
    await page.click('button:has-text("Generar Conduce de Despacho")');
    await page.waitForTimeout(350);

    const dlDispPdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printDispatchPDF"]').first().click(),
      { ext: '.pdf', tag: 'central-dispatch-pdf', prefix: 'central', minPages: 2 }
    );
    report.downloads.push({ app: 'central', ...dlDispPdf });

    // Devoluciones tab smoke check
    await page.click('#fac-tab-btn-devoluciones');
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'central-desktop-devoluciones');

    // Nota de Crédito Fiscal B04 (40 lotes estructurados ERP) + Interna + >30 días DGII
    await navigateModule(page, 'nota_credito');
    await assertNoFabOverlap(page, 'central-desktop-nota-credito');
    const cnRefOpts = await page.locator('#cn-invoice-ref option').allTextContents();
    assert.ok(!cnRefOpts.some(t => /\bundefined\b/i.test(t)), `NC invoice select contains "undefined": ${cnRefOpts.join(' | ')}`);
    const recentIso = new Date(Date.now() - 5 * 86400000).toISOString().split('T')[0];
    const old45Iso = new Date(Date.now() - 45 * 86400000).toISOString().split('T')[0];

    await page.fill('#cn-ncf-modified', 'B0100000145');
    await page.fill('#cn-invoice-date', recentIso);
    await page.fill('#cn-client', clientName);
    await page.fill('#cn-nit', '131000001');
    await page.fill('#cn-ncf', 'B0400000012');
    await page.selectOption('#cn-reason', '02: Devolución parcial de bienes');
    await page.evaluate((tag) => {
      for (let i = 0; i < 40; i++) {
        addCreditNoteItemRow({
          code: `Lote-${100 + i}`,
          description: i % 2 === 0 ? `${tag} Ajuste Cartón Corrugado OCC` : `${tag} Ajuste Plástico PET Cristal`,
          qty: 10 + i,
          unitPrice: 150,
          exempt: false
        });
      }
      calcCreditNoteTotals();
    }, qaTag);
    const cnFiscalBadge = await page.locator('#cn-fiscal-mode-badge').textContent();
    assert.ok(cnFiscalBadge && cnFiscalBadge.includes('B04'), `Expected B04 fiscal badge, got: ${cnFiscalBadge}`);
    await page.click('button:has-text("Emitir Nota de Crédito")');
    await page.waitForTimeout(350);

    const cnB04Check = await page.evaluate(() => {
      const notes = getAllCreditNotes();
      return notes[0] || null;
    });
    assert.ok(cnB04Check && cnB04Check.isFiscal === true && cnB04Check.ncf === 'B0400000012', 'Expected fiscal B04 credit note saved');
    assert.ok(cnB04Check.ncfModified === 'B0100000145' && cnB04Check.nit === '131000001', 'Expected NCF Modificado & RNC on B04');
    assert.ok(Array.isArray(cnB04Check.items) && cnB04Check.items.length === 40, `Expected 40 structured items on B04, got ${cnB04Check.items?.length}`);
    assert.ok(cnB04Check.itbis > 0 && cnB04Check.subtotalGravado > 0, 'Expected taxable ITBIS > 0 within 30 days');

    const dlNcPdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printCreditNotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-credit-note-b04-pdf', prefix: 'central', minPages: 2 }
    );
    report.downloads.push({ app: 'central', ...dlNcPdf });

    // Caso 2: Nota de Crédito INTERNA (sin NCF -> sin etiqueta B04 ni Decreto 254-06)
    await page.fill('#cn-ncf', '');
    await page.fill('#cn-ncf-modified', 'FAC-INT-01');
    await page.fill('#cn-invoice-date', recentIso);
    await page.fill('#cn-client', clientName);
    await page.fill('#cn-nit', '131000001');
    await page.evaluate((tag) => {
      addCreditNoteItemRow({ code: 'Lote-INT1', description: `${tag} Ajuste interno merma humedad cartón`, qty: 25, unitPrice: 80, exempt: false });
      addCreditNoteItemRow({ code: 'Lote-INT2', description: `${tag} Descuento comercial por volumen`, qty: 10, unitPrice: 120, exempt: false });
      calcCreditNoteTotals();
    }, qaTag);
    const cnIntBadge = await page.locator('#cn-fiscal-mode-badge').textContent();
    assert.ok(cnIntBadge && cnIntBadge.includes('Interna'), `Expected Interna badge, got: ${cnIntBadge}`);
    await page.click('button:has-text("Emitir Nota de Crédito")');
    await page.waitForTimeout(350);
    const dlNcIntPdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printCreditNotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-credit-note-interna-pdf', prefix: 'central', minPages: 1 }
    );
    report.downloads.push({ app: 'central', ...dlNcIntPdf });

    // Caso 3: Nota de Crédito > 30 días (DGII Norma 06-2018 -> ITBIS forzado a 0)
    await page.fill('#cn-ncf', 'B0400000013');
    await page.fill('#cn-ncf-modified', 'B0100000099');
    await page.fill('#cn-invoice-date', old45Iso);
    await page.fill('#cn-client', clientName);
    await page.fill('#cn-nit', '131000001');
    await page.evaluate((tag) => {
      addCreditNoteItemRow({ code: 'Lote-OLD1', description: `${tag} Devolución tardía Cartón (>30 días)`, qty: 30, unitPrice: 100, exempt: false });
      calcCreditNoteTotals();
    }, qaTag);
    const alert30Visible = await page.locator('#cn-30day-alert').isVisible();
    assert.ok(alert30Visible, 'Expected DGII >30 days alert banner to be visible');
    await page.click('button:has-text("Emitir Nota de Crédito")');
    await page.waitForTimeout(350);
    const cnOver30 = await page.evaluate(() => getAllCreditNotes()[0] || null);
    assert.ok(cnOver30 && cnOver30.over30Days === true && cnOver30.itbis === 0 && cnOver30.subtotalExento === 3000 && cnOver30.subtotalGravado === 0, 'Expected >30-day B04 to zero ITBIS');
    const dlNcOver30Pdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printCreditNotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-credit-note-over30-pdf', prefix: 'central', minPages: 1 }
    );
    report.downloads.push({ app: 'central', ...dlNcOver30Pdf });

    // Nota de Débito Fiscal B03 (40 lotes estructurados ERP + Válida hasta + 18% ITBIS) + Mora Exenta
    await navigateModule(page, 'nota_debito');
    await assertNoFabOverlap(page, 'central-desktop-nota-debito');
    const dnRefOpts = await page.locator('#dn-invoice-ref option').allTextContents();
    assert.ok(!dnRefOpts.some(t => /\bundefined\b/i.test(t)), `ND invoice select contains "undefined": ${dnRefOpts.join(' | ')}`);
    await page.fill('#dn-ncf-modified', 'B0100000145');
    await page.fill('#dn-invoice-date', recentIso);
    await page.fill('#dn-client', clientName);
    await page.fill('#dn-nit', '131000001');
    await page.fill('#dn-ncf', 'B0300000005');
    await page.fill('#dn-ncf-expiry', '2026-12-31');
    await page.selectOption('#dn-reason', '02: Gastos por flete / transporte');
    await page.evaluate((tag) => {
      for (let i = 0; i < 40; i++) {
        addDebitNoteItemRow({
          code: `Lote-${200 + i}`,
          description: i % 2 === 0 ? `${tag} Flete ruta adicional planta norte` : `${tag} Recargo pesaje certificado báscula`,
          qty: 5 + i,
          unitPrice: 25,
          exempt: false
        });
      }
      calcDebitNoteTotals();
    }, qaTag);
    await page.click('button:has-text("Emitir Nota de Débito")');
    await page.waitForTimeout(350);

    const dnB03Check = await page.evaluate(() => getAllDebitNotes()[0] || null);
    assert.ok(dnB03Check && dnB03Check.isFiscal === true && dnB03Check.ncf === 'B0300000005' && dnB03Check.ncfExpiry === '2026-12-31', 'Expected fiscal B03 with expiry date');
    assert.ok(Array.isArray(dnB03Check.items) && dnB03Check.items.length === 40 && dnB03Check.itbis > 0, 'Expected 40 taxable items on B03');

    const dlNdPdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printDebitNotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-debit-note-b03-pdf', prefix: 'central', minPages: 2 }
    );
    report.downloads.push({ app: 'central', ...dlNdPdf });

    // Caso 2 ND: Intereses por Mora (01: Exento de ITBIS según DGII)
    await page.fill('#dn-ncf-modified', 'B0100000145');
    await page.fill('#dn-invoice-date', recentIso);
    await page.fill('#dn-client', clientName);
    await page.fill('#dn-nit', '131000001');
    await page.fill('#dn-ncf', 'B0300000006');
    await page.fill('#dn-ncf-expiry', '2026-12-31');
    await page.selectOption('#dn-reason', '01: Intereses por mora (Exento de ITBIS)');
    await page.evaluate((tag) => {
      addDebitNoteItemRow({ code: 'MORA-01', description: `${tag} Intereses financieros por mora (30 días)`, qty: 1, unitPrice: 4500, exempt: false });
      calcDebitNoteTotals();
    }, qaTag);
    const exemptAlertVisible = await page.locator('#dn-exempt-alert').isVisible();
    assert.ok(exemptAlertVisible, 'Expected DGII exempt mora alert banner to be visible');
    await page.click('button:has-text("Emitir Nota de Débito")');
    await page.waitForTimeout(350);
    const dnMora = await page.evaluate(() => getAllDebitNotes()[0] || null);
    assert.ok(dnMora && dnMora.isExemptReason === true && dnMora.itbis === 0 && dnMora.subtotalExento === 4500 && dnMora.subtotalGravado === 0, 'Expected mora debit note to have 0 ITBIS');
    const dlNdMoraPdf = await captureAndValidateDownload(
      page,
      async () => page.locator('button[onclick*="printDebitNotePDF"]').first().click(),
      { ext: '.pdf', tag: 'central-debit-note-mora-exento-pdf', prefix: 'central', minPages: 1 }
    );
    report.downloads.push({ app: 'central', ...dlNdMoraPdf });

    // Manejo DGII: 606, 607, 608 Excel + TXT
    await navigateModule(page, 'manejo_dgii');
    await page.click('.dgii-tab-btn[data-tab="606"]');
    await page.waitForTimeout(250);
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgii606Excel"]'),
        { ext: '.xlsx', tag: 'central-dgii-606-xlsx', prefix: 'central' }
      ))
    });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgiiTxt(\'606\')"]'),
        { ext: '.txt', tag: 'central-dgii-606-txt', prefix: 'central' }
      ))
    });

    await page.click('.dgii-tab-btn[data-tab="607"]');
    await page.waitForTimeout(250);
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgii607Excel"]'),
        { ext: '.xlsx', tag: 'central-dgii-607-xlsx', prefix: 'central' }
      ))
    });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgiiTxt(\'607\')"]'),
        { ext: '.txt', tag: 'central-dgii-607-txt', prefix: 'central' }
      ))
    });

    await page.click('.dgii-tab-btn[data-tab="608"]');
    await page.waitForTimeout(250);
    await runWithPrompts(
      page,
      promptQueue,
      () => page.click('button[onclick*="openAddCancelledNcfModal"]'),
      ['B0100000099', `${qaTag} 02: Errores de impresión`]
    );
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgii608Excel"]'),
        { ext: '.xlsx', tag: 'central-dgii-608-xlsx', prefix: 'central' }
      ))
    });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportDgiiTxt(\'608\')"]'),
        { ext: '.txt', tag: 'central-dgii-608-txt', prefix: 'central' }
      ))
    });

    // Ajustes full + selective Excel exports
    await navigateModule(page, 'ajustes');
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('button[onclick*="exportAllDataToExcel"]'),
        { ext: '.xlsx', tag: 'central-settings-all-xlsx', prefix: 'central' }
      ))
    });

    await page.click('button[onclick*="showExcelExportModal"]');
    await page.waitForSelector('#xls-export-modal', { state: 'visible', timeout: 5000 });
    report.downloads.push({
      app: 'central',
      ...(await captureAndValidateDownload(
        page,
        async () => page.click('#xls-export-modal button[onclick*="handleExcelExport"]'),
        { ext: '.xlsx', tag: 'central-settings-custom-xlsx', prefix: 'central' }
      ))
    });
    await page.locator('#xls-export-modal button[onclick*="close"], #xls-export-modal .modal-close').first().click().catch(() => {});

    // ------------------------------------------------------------
    // PRIORITY FLOW 6: Collaborators & Roles (Founder, isAdminColab: true, Restricted)
    // ------------------------------------------------------------
    console.log('▶ [Central] Flow 6: Colaboradores & Roles (Founder / isAdminColab / Restricted)...');
    await navigateModule(page, 'colaboradores');
    await assertNoFabOverlap(page, 'central-desktop-colaboradores');
    const colabEmail = `juan.campo.${runId}.qa-e2e@reciminsa.local`;
    const adminColabEmail = `admin.colab.${runId}.qa-e2e@reciminsa.local`;

    await page.click('button:has-text("Nuevo Colaborador")');
    await page.waitForSelector('#colab-first-name', { state: 'visible', timeout: 5000 });
    await page.fill('#colab-first-name', `${qaTag} Juan`);
    await page.fill('#colab-last-name', 'Campo');
    await page.fill('#colab-cedula', '00112345678');

    // Fill email & laboral role
    await page.click('#tab-btn-contacto');
    await page.fill('#colab-email', colabEmail);
    await page.click('#tab-btn-laboral');
    await page.fill('#colab-role', 'Chofer Recolector');
    await page.click('#tab-btn-logistica');
    // Uncheck egresos permission for this collaborator (fail loudly if checkbox missing)
    const egresosCb = page.locator('#colab-modules-container input[data-module-id="egresos"]');
    await egresosCb.waitFor({ state: 'visible', timeout: 5000 });
    await egresosCb.uncheck();
    await page.click('#page-colaboradores button[onclick*="saveCollaborator"]');
    await page.waitForTimeout(450);
    assert.ok((await page.locator('#colab-list-table-body').innerText()).includes(`${qaTag} Juan Campo`), 'Collaborator not created');

    // Seed an isAdminColab: true collaborator record in localStorage to verify Admin Collaborator role vs Destruir Empresa hidden
    const origSessJson = await page.evaluate(() => localStorage.getItem('recim_session'));
    try {
      const roleCheck = await page.evaluate(({ restrictedEmail, admEmail, tag }) => {
        const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);
        const colabsKey = uk('recim_collaborators');
        const colabs = JSON.parse(localStorage.getItem(colabsKey) || '[]');
        colabs.push({
          id: `COLAB-ADM-${Date.now()}`,
          code: 'EMPL-ADM',
          name: `${tag} Admin Colab`,
          email: admEmail,
          linkedAccountId: 'ACC-COLAB-ADM-SIM',
          isAdminColab: true,
          status: 'ACTIVO',
          permissions: { historial: true, bitacoras: true, egresos: true }
        });
        localStorage.setItem(colabsKey, JSON.stringify(colabs));

        const parsed = JSON.parse(localStorage.getItem('recim_session') || '{}');

        // 1) Restricted collaborator check
        const restrictedSession = {
          ...parsed,
          accountId: 'ACC-COLAB-SIM',
          email: restrictedEmail,
          role: 'colaborador',
          isMaster: false
        };
        if (typeof calculateSecureChecksum === 'function') {
          restrictedSession.signature = calculateSecureChecksum(restrictedSession.accountId, restrictedSession.email, restrictedSession.familyId);
        }
        localStorage.setItem('recim_session', JSON.stringify(restrictedSession));
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();

        const isAdminRestricted = typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : null;
        const cfg = typeof getModuleConfig === 'function' ? getModuleConfig() : null;
        const egresosNav = document.querySelector('.sidebar-link[data-page="egresos"]');
        const colabNav = document.querySelector('.sidebar-link[data-page="colaboradores"]');
        const egresosNavDisplay = egresosNav ? getComputedStyle(egresosNav).display : '';
        const colabNavDisplay = colabNav ? getComputedStyle(colabNav).display : '';

        if (typeof navigate === 'function') navigate('egresos');
        const egresosPageHiddenAfterNav = document.getElementById('page-egresos')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('colaboradores');
        const colabPageHiddenAfterNav = document.getElementById('page-colaboradores')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('ajustes');
        const destroyBtnCountRestricted = Array.from(document.querySelectorAll('#page-ajustes button')).filter(b => /Destruir Empresa/i.test(b.textContent || '')).length;

        // 2) isAdminColab: true check -> isCurrentUserAdminOrFounder() === true, colaboradores accessible, Destruir Empresa HIDDEN
        const adminColabSession = {
          ...parsed,
          accountId: 'ACC-COLAB-ADM-SIM',
          email: admEmail,
          role: 'colaborador',
          isMaster: false
        };
        if (typeof calculateSecureChecksum === 'function') {
          adminColabSession.signature = calculateSecureChecksum(adminColabSession.accountId, adminColabSession.email, adminColabSession.familyId);
        }
        localStorage.setItem('recim_session', JSON.stringify(adminColabSession));
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();

        const isAdminColabFlag = typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : null;
        if (typeof navigate === 'function') navigate('colaboradores');
        const colabPageHiddenForAdminColab = document.getElementById('page-colaboradores')?.classList.contains('hidden');
        if (typeof navigate === 'function') navigate('ajustes');
        const destroyBtnCountAdminColab = Array.from(document.querySelectorAll('#page-ajustes button')).filter(b => /Destruir Empresa/i.test(b.textContent || '')).length;

        return {
          isAdminRestricted,
          cfg,
          egresosNavDisplay,
          colabNavDisplay,
          egresosPageHiddenAfterNav,
          colabPageHiddenAfterNav,
          destroyBtnCountRestricted,
          isAdminColabFlag,
          colabPageHiddenForAdminColab,
          destroyBtnCountAdminColab
        };
      }, { restrictedEmail: colabEmail, admEmail: adminColabEmail, tag: qaTag });

      assert.strictEqual(roleCheck.isAdminRestricted, false, 'Non-admin collaborator should NOT pass isCurrentUserAdminOrFounder()');
      assert.strictEqual(roleCheck.cfg?.egresos, false, 'Collaborator disabled module (egresos) was not enforced in getModuleConfig()');
      assert.strictEqual(roleCheck.egresosNavDisplay, 'none', 'Restricted collaborator sidebar link for egresos must be hidden');
      assert.strictEqual(roleCheck.colabNavDisplay, 'none', 'Restricted collaborator sidebar link for colaboradores must be hidden');
      assert.strictEqual(roleCheck.egresosPageHiddenAfterNav, true, 'navigate("egresos") must reject restricted collaborator');
      assert.strictEqual(roleCheck.colabPageHiddenAfterNav, true, 'navigate("colaboradores") must reject restricted collaborator');
      assert.strictEqual(roleCheck.destroyBtnCountRestricted, 0, 'Destruir Empresa button must NOT render for non-founder collaborator');

      assert.strictEqual(roleCheck.isAdminColabFlag, true, 'isAdminColab: true should pass isCurrentUserAdminOrFounder()');
      assert.strictEqual(roleCheck.colabPageHiddenForAdminColab, false, 'isAdminColab: true must be allowed to open colaboradores');
      assert.strictEqual(roleCheck.destroyBtnCountAdminColab, 0, 'Destruir Empresa MUST remain hidden for non-founder isAdminColab: true');
    } finally {
      await page.evaluate((orig) => {
        localStorage.setItem('recim_session', orig);
        if (typeof applyModuleVisibility === 'function') applyModuleVisibility();
        if (typeof navigate === 'function') navigate('colaboradores');
      }, origSessJson);
      await page.waitForTimeout(300);
    }

    // ------------------------------------------------------------
    // CHATBOT (BUG-001) + SOPORTE IT (BUG-002, UI-006)
    // ------------------------------------------------------------
    console.log('▶ [Central] Chatbot (/api/chat HTTP 200) & /soporte-it/...');
    await page.click('#chatbot-fab');
    await page.waitForSelector('#chatbot-window.open', { state: 'visible', timeout: 5000 });
    await page.fill('#chatbot-input', 'Ayuda');
    const [chatRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/chat') && r.request().method() === 'POST', { timeout: 10000 }),
      page.click('#chatbot-form button[type="submit"]')
    ]);
    assert.strictEqual(chatRes.status(), 200, `Central ReciBot /api/chat expected HTTP 200, got ${chatRes.status()}`);
    const chatJson = await chatRes.json();
    assert.strictEqual(chatJson.ok, true, `Central ReciBot /api/chat unexpected body: ${JSON.stringify(chatJson)}`);
    await page.waitForTimeout(350);
    const botMsgs = await page.locator('#chatbot-messages .chatbot-msg--bot').count();
    assert.ok(botMsgs >= 2, 'Chatbot did not respond to query');
    await page.click('#chatbot-close');

    // Check /soporte-it/index.html (BUG-002 zero /favicon.ico 404, UI-006 zero <img src="">, hidden preview imgs)
    await assertSoporteItClean(desktopCtx, CENTRAL_URL, 'central-soporte-it');

    // Check POST /api/chat with raw JSON "null" and www/favicon.png existence
    await assertChatNullSafe(page, CENTRAL_URL, 'central-chat-null');
    const wwwFaviconPath = path.resolve(__dirname, '..', 'www', 'favicon.png');
    assert.strictEqual(fs.existsSync(wwwFaviconPath), true, `Expected www/favicon.png to exist at ${wwwFaviconPath}`);

    // ------------------------------------------------------------
    // PRIORITY FLOW 1B: Destroy [QA-E2E] Company OR Clean [QA-E2E] Records
    // ------------------------------------------------------------
    if (createdQaCompanyCode) {
      console.log('▶ [Central] Flow 1B: Destrucción de Empresa [QA-E2E]...');
      await navigateModule(page, 'ajustes');
      await page.waitForTimeout(400);
      const destroyBtn = page.locator('button:has-text("Destruir Empresa")');
      await destroyBtn.waitFor({ state: 'visible', timeout: 10000 });
      await destroyBtn.click();
      await acceptAppDialogIfVisible(page, 6000);
      await page.waitForFunction(
        () => !JSON.parse(localStorage.getItem('recim_session') || '{}').familyId,
        null,
        { timeout: 20000 }
      );
      await page.waitForTimeout(500);

      const postDestroySession = await page.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(postDestroySession.familyId, null, 'familyId should be null after Destruir Empresa');
      const leftoverFamKeys = await page.evaluate((code) => {
        return Object.keys(localStorage).filter(k => k.includes(`_family_${code}`));
      }, createdQaCompanyCode);
      assert.strictEqual(leftoverFamKeys.length, 0, `Leftover family keys found after destroy: ${leftoverFamKeys.join(', ')}`);
      await captureScreenshot(page, 'central-desktop-company-destroyed.png');
    } else {
      console.log(`🧹 [Central] Cleaning [QA-E2E] records while preserving live company ${preservedCompanyId}...`);
      await restoreUserSettings(page, initialSettingsSnap);
      await cleanupQaRecordsInBrowser(page, 'central-desktop-cleanup');
      const postCleanupSess = await page.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
      assert.strictEqual(String(postCleanupSess.familyId), String(preservedCompanyId), 'Live company familyId must remain intact after QA cleanup!');
    }
    desktopCleanedUp = true;

    // Dismiss any stray dialog
    await dismissAppDialogIfVisible(page, 300);
    assertMonitorsClean(monitors);
    report.central.desktopPassed = true;
  } finally {
    if (!desktopCleanedUp) {
      try {
        if (initialSettingsSnap) await restoreUserSettings(page, initialSettingsSnap);
        await cleanupQaRecordsInBrowser(page, 'central-desktop-finally-cleanup');
      } catch (_) {}
    }
    await desktopCtx.close();
  }

  // ------------------------------------------------------------
  // MOBILE VIEWPORT (390x844, hasTouch: true)
  // ------------------------------------------------------------
  console.log('▶ [Central] Mobile 390x844 Responsiveness, #bottom-nav & Smoke...');
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true
  });
  const mPage = await mobileCtx.newPage();
  const mMonitors = attachPageMonitors(mPage, 'central-mobile');

  try {
    await loginAccount(mPage, CENTRAL_URL, 'central-mobile');
    await assertNoHorizontalOverflow(mPage, 'central-mobile-dashboard');
    await assertNoEmptySrcImages(mPage, 'central-mobile-boot');
    await assertToastBelowTopbarNoDupIcon(mPage, 'central-mobile-boot', `${qaTag} Toast Mobile`);
    await assertHistorialKpiGridAndCurrency(mPage, 'central-mobile-historial', true);
    await assertMobileSelectSheetWorks(mPage, '#history-filter-type', 'central-mobile-select-sheet');
    report.central.mobileSelectSheetPassed = true;
    await captureScreenshot(mPage, 'central-mobile-dashboard.png');

    // Verify all 5 #bottom-nav buttons work cleanly on mobile
    for (const bnPage of ['historial', 'bitacoras', 'facturas', 'ingresos']) {
      await mPage.click(`#bottom-nav .bottom-nav-item[data-page="${bnPage}"]`);
      await mPage.waitForTimeout(300);
      const hidden = await mPage.locator(`#page-${bnPage}`).evaluate((el) => el.classList.contains('hidden'));
      assert.strictEqual(hidden, false, `Central mobile #bottom-nav button "${bnPage}" did not activate #page-${bnPage}`);
      await assertNoFabOverlap(mPage, `central-mobile-bottomnav:${bnPage}`);
    }
    // 5th #bottom-nav button ("Más") opens drawer
    await mPage.locator('#bottom-nav .bottom-nav-item').last().click();
    await mPage.waitForSelector('.sidebar.open', { state: 'visible', timeout: 5000 });
    await mPage.waitForTimeout(250);
    const centralDrawerBox = await mPage.locator('.sidebar.open .sidebar-header').boundingBox();
    assert.ok(centralDrawerBox && centralDrawerBox.y >= 0 && centralDrawerBox.height > 0, `Central mobile drawer header clipped or hidden: ${JSON.stringify(centralDrawerBox)}`);
    await captureScreenshot(mPage, 'central-mobile-drawer.png');
    await mPage.click('#sidebar-close');
    await mPage.waitForTimeout(250);

    for (const mod of ['historial', 'bitacoras', 'facturas', 'nota_credito', 'nota_debito', 'manejo_dgii', 'ingresos', 'egresos', 'codigos', 'clientes', 'ecologia', 'colaboradores', 'ajustes']) {
      await navigateModule(mPage, mod);
      await assertNoFabOverlap(mPage, `central-mobile:${mod}`);
      if (mod === 'bitacoras') await captureScreenshot(mPage, 'central-mobile-bitacoras.png');
      if (mod === 'ajustes') await captureScreenshot(mPage, 'central-mobile-ajustes.png');
    }

    assertMonitorsClean(mMonitors);
    report.central.mobilePassed = true;
  } finally {
    await mobileCtx.close();
  }
}

module.exports = { runCentralSuite };

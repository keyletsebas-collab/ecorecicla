const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');
const XLSX = require('xlsx-js-style');

const CENTRAL_URL = process.env.CENTRAL_URL || 'http://localhost:3000';
const VJS_URL = process.env.VJS_URL || 'http://localhost:3040';
const TEST_EMAIL = process.env.TEST_EMAIL || 'keylet38@gmail.com';
const TEST_PASS = process.env.TEST_PASS || 'keybas121213';
const TEST_ACC_ID = process.env.TEST_ACC_ID || 'ACC-1785013772819';

const ROOT_DIR = __dirname;
const SCREENSHOTS_DIR = path.join(ROOT_DIR, 'screenshots');
const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
const VJS_STORE_PATH = path.resolve(ROOT_DIR, '..', 'v.js', 'data', 'vjs_gateway_store.json');
const PROTECTED_FAMILY_ID = '9156873510';
const QA_PATTERN = /\[QA-E2E[^\]]*\]/i;

function makeQaTag(runId = Date.now()) {
  return `[QA-E2E-${runId}]`;
}

function ensureCleanArtifactsDirs() {
  for (const dir of [SCREENSHOTS_DIR, DOWNLOADS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function resolveBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function launchBrowser() {
  const headless = process.env.HEADLESS === '1';
  const executablePath = resolveBrowserExecutable();
  const launchOpts = {
    headless,
    slowMo: headless ? 0 : 40,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  };
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  }
  return chromium.launch(launchOpts);
}

function attachPageMonitors(page, label, opts = {}) {
  const state = {
    label,
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    httpErrors: [],
    failedRequests: [],
    supabaseHits: [],
    ignoreHttpCheck: opts.ignoreHttpCheck || null,
    strictFavicon: Boolean(opts.strictFavicon),
    strictNoAbortedRequests: Boolean(opts.strictNoAbortedRequests)
  };
  const completedRequests = new WeakSet();

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    const locUrl = msg.location() && msg.location().url ? msg.location().url : '';
    if (type === 'warning') {
      state.consoleWarnings.push(locUrl ? `${text} [${locUrl}]` : text);
      return;
    }
    if (type === 'error') {
      // Ignore browser auto-requested /favicon.ico 404 ONLY when strictFavicon is not enabled
      if (!state.strictFavicon && locUrl.endsWith('/favicon.ico') && text.includes('404')) return;
      // Ignore intentional 403 revocation log when testing revocation
      if (opts.allowConsoleMatch && opts.allowConsoleMatch(text)) return;
      state.consoleErrors.push(locUrl ? `${text} [${locUrl}]` : text);
    }
  });

  page.on('pageerror', (err) => {
    state.pageErrors.push(err && err.stack ? err.stack : String(err));
  });

  page.on('request', (req) => {
    const url = req.url();
    if (opts.forbidSupabase && /supabase\.co/i.test(url)) {
      state.supabaseHits.push(url);
    }
  });

  page.on('requestfailed', (req) => {
    const url = req.url();
    const errText = req.failure() ? req.failure().errorText : 'failed';
    if (/tile\.openstreetmap\.org/i.test(url)) return;
    if (/fonts\.(googleapis|gstatic)\.com/i.test(url)) return;
    // Chromium fires net::ERR_ABORTED on unload when an unread fetch() body stream is torn down AFTER already receiving HTTP 2xx/3xx
    if (!state.strictNoAbortedRequests && errText === 'net::ERR_ABORTED' && completedRequests.has(req)) return;
    if (opts.ignoreFailedRequest && opts.ignoreFailedRequest(url, errText)) return;
    state.failedRequests.push(`${req.method()} ${url} (${errText})`);
  });

  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 200 && status < 400) {
      completedRequests.add(res.request());
    }
    if (status >= 400 || status === 0) {
      if (state.ignoreHttpCheck && state.ignoreHttpCheck(url, status)) return;
      if (!state.strictFavicon && url.endsWith('/favicon.ico') && status === 404) return;
      // Ignore third-party map tiles; keep app, API & Supabase strict
      if (/tile\.openstreetmap\.org/i.test(url)) return;
      state.httpErrors.push(`${status} ${url}`);
    }
  });

  return state;
}

function assertMonitorsClean(state, extraMsg = '') {
  const tag = `[${state.label}${extraMsg ? ' / ' + extraMsg : ''}]`;
  assert.strictEqual(
    state.pageErrors.length,
    0,
    `${tag} Uncaught page errors:\n${state.pageErrors.join('\n')}`
  );
  assert.strictEqual(
    state.consoleErrors.length,
    0,
    `${tag} Console errors:\n${state.consoleErrors.join('\n')}\nHTTP errors seen:\n${state.httpErrors.join('\n')}`
  );
  const vibrateWarnings = (state.consoleWarnings || []).filter(w => /vibrate/i.test(w));
  assert.strictEqual(
    vibrateWarnings.length,
    0,
    `${tag} Console vibrate intervention warnings (CODE-001):\n${vibrateWarnings.join('\n')}`
  );
  assert.strictEqual(
    state.httpErrors.length,
    0,
    `${tag} HTTP >= 400 / status 0 errors:\n${state.httpErrors.join('\n')}`
  );
  assert.strictEqual(
    state.failedRequests.length,
    0,
    `${tag} Failed network requests:\n${state.failedRequests.join('\n')}`
  );
  assert.strictEqual(
    state.supabaseHits.length,
    0,
    `${tag} Forbidden Supabase requests:\n${state.supabaseHits.join('\n')}`
  );
}

async function assertNoRawI18nOrMetadataLeaks(page, label) {
  const leaks = await page.evaluate(() => {
    const visiblePage = document.querySelector('.page:not(.hidden)');
    const text = visiblePage ? visiblePage.innerText : '';
    const rawKeyMatches = text.match(/\b(?:fin|cat|lbl|inc|exp|hist|set|eco|inv|nav|prc|mat|cli|auth)\.[a-z0-9_]+\b/gi) || [];
    const hasSubLeakInUi = /\|\s*SUB:/i.test(text);
    const toastTexts = Array.from(document.querySelectorAll('#toast-container .toast')).map(el => el.textContent || '');
    const toastSubLeak = toastTexts.some(t => /\|\s*SUB:/i.test(t));
    const selectLeak = Array.from(document.querySelectorAll('#basic-colab option, #fac-colab-unified option, #colab-linked-account option'))
      .some(o => /\|\s*SUB:/i.test(o.textContent || ''));
    return { rawKeyMatches, hasSubLeakInUi, toastSubLeak, selectLeak };
  });
  assert.strictEqual(
    leaks.rawKeyMatches.length,
    0,
    `[${label}] Raw i18n keys rendered in UI: ${leaks.rawKeyMatches.join(', ')}`
  );
  assert.strictEqual(leaks.hasSubLeakInUi, false, `[${label}] "| SUB:" metadata leaked into visible page text`);
  assert.strictEqual(leaks.toastSubLeak, false, `[${label}] "| SUB:" metadata leaked into toast message`);
  assert.strictEqual(leaks.selectLeak, false, `[${label}] "| SUB:" metadata leaked into collaborator select options`);
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `[${label}] Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth} (body=${metrics.bodyScrollWidth})`
  );
}

async function captureScreenshot(page, filename) {
  const fullPath = path.join(SCREENSHOTS_DIR, filename);
  await page.screenshot({ path: fullPath, fullPage: false });
  return fullPath;
}

async function dismissSavedAccountModalIfAny(page) {
  try {
    const modal = page.locator('#saved-account-modal:not(.hidden)');
    const shown = await modal.waitFor({ state: 'visible', timeout: 800 }).then(() => true).catch(() => false);
    if (shown) {
      const cancelBtn = modal.locator('.btn-saved-acc-cancel');
      if (await cancelBtn.isVisible().catch(() => false)) {
        await cancelBtn.click();
      }
    }
  } catch (_) {}
}

async function loginAccount(page, baseUrl, label = 'app') {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#login-email', { state: 'visible', timeout: 15000 });
  await dismissSavedAccountModalIfAny(page);

  await page.fill('#login-email', TEST_EMAIL);
  await page.fill('#login-password', TEST_PASS);

  await Promise.all([
    page.waitForSelector('#app-screen:not(.hidden)', { state: 'visible', timeout: 30000 }),
    page.click('#login-btn')
  ]);

  // Allow initial sync/render to settle
  await page.waitForTimeout(1200);
  const session = await page.evaluate(() => JSON.parse(localStorage.getItem('recim_session') || '{}'));
  assert.strictEqual(session.accountId, TEST_ACC_ID, `[${label}] Unexpected accountId after login`);
  return session;
}

async function acceptAppDialogIfVisible(page, timeout = 6000) {
  const confirmBtn = page.locator('#native-dialog-overlay:not(.hidden) #native-dialog-confirm-btn');
  await confirmBtn.waitFor({ state: 'visible', timeout });
  await confirmBtn.click();
  await page.locator('#native-dialog-overlay.hidden').waitFor({ state: 'attached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(250);
}

async function dismissAppDialogIfVisible(page, timeout = 1200) {
  const cancelBtn = page.locator('#native-dialog-overlay:not(.hidden) #native-dialog-cancel-btn');
  const shown = await cancelBtn.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);
  if (shown) {
    await cancelBtn.click();
    await page.waitForTimeout(200);
    return true;
  }
  return false;
}

async function submitAppDialogPrompt(page, value, timeout = 5000) {
  const overlay = page.locator('#native-dialog-overlay:not(.hidden)');
  await overlay.waitFor({ state: 'visible', timeout });
  const input = overlay.locator('#native-dialog-input');
  await input.waitFor({ state: 'visible', timeout: 2000 });
  await input.fill(String(value));
  await overlay.locator('#native-dialog-confirm-btn').click();
  await page.waitForTimeout(250);
}

/**
 * Handles flows that call either native window.prompt (1..N times) OR AppDialog.prompt modals.
 */
async function runWithPrompts(page, promptQueueRef, triggerFn, values = []) {
  promptQueueRef.length = 0;
  promptQueueRef.push(...values);
  const triggerPromise = Promise.resolve().then(() => triggerFn());

  // Also watch if AppDialog prompt overlay opens instead of native dialog
  for (let i = 0; i < values.length; i++) {
    const overlay = page.locator('#native-dialog-overlay:not(.hidden)');
    const isVisible = await overlay.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
    if (isVisible) {
      const input = overlay.locator('#native-dialog-input');
      const hasInput = await input.waitFor({ state: 'visible', timeout: 600 }).then(() => true).catch(() => false);
      if (hasInput) {
        await input.fill(String(values[i]));
      }
      await overlay.locator('#native-dialog-confirm-btn').click();
      await page.locator('#native-dialog-overlay.hidden').waitFor({ state: 'attached', timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(250);
    } else {
      await page.waitForTimeout(200);
    }
  }
  await triggerPromise;
  await page.waitForTimeout(300);
}

async function navigateModule(page, pageName, opts = {}) {
  const isMobile = await page.evaluate(() => window.innerWidth <= 768);
  const finanzasPages = ['facturas', 'nota_credito', 'nota_debito', 'ingresos', 'egresos', 'manejo_dgii'];

  if (isMobile) {
    const menuBtn = page.locator('#menu-btn');
    if (await menuBtn.isVisible().catch(() => false)) {
      await menuBtn.click();
      await page.waitForTimeout(250);
    }
  }

  if (finanzasPages.includes(pageName)) {
    const dropdown = page.locator('#sidebar-dropdown-finanzas');
    if (await dropdown.count() > 0) {
      const isOpen = await dropdown.evaluate(el => el.classList.contains('open'));
      if (!isOpen) {
        await page.click('#sidebar-dropdown-toggle-finanzas');
        await page.waitForTimeout(150);
      }
    }
  }

  const link = page.locator(`.sidebar-link[data-page="${pageName}"]`).first();
  if (await link.count() > 0 && await link.isVisible().catch(() => false)) {
    await link.click();
  } else {
    // Fallback for pages not mounted in sidebar (e.g., 'precios' in v.js or 'empresas' if hidden in dropdown)
    await page.evaluate((p) => {
      if (typeof window.navigate === 'function') window.navigate(p);
    }, pageName);
  }

  await page.waitForTimeout(opts.waitMs || 450);

  const realContainerId = pageName === 'empresas'
    ? (await page.evaluate(() => (document.getElementById('page-empresas') ? 'page-empresas' : 'page-facturas')))
    : `page-${pageName}`;
  const isHidden = await page.locator(`#${realContainerId}`).evaluate(el => el.classList.contains('hidden')).catch(() => true);
  assert.strictEqual(isHidden, false, `Module container #${realContainerId} remained hidden after navigating to ${pageName}`);

  await assertNoHorizontalOverflow(page, `navigate:${pageName}:${isMobile ? 'mobile' : 'desktop'}`);
  await assertNoRawI18nOrMetadataLeaks(page, `navigate:${pageName}`);
}

async function captureAndValidateDownload(page, triggerFn, options = {}) {
  const {
    ext,
    tag = 'download',
    prefix = '',
    minBytes = ext === '.txt' ? 10 : 1024,
    timeout = 25000
  } = options;

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout }),
    triggerFn()
  ]);

  const suggested = download.suggestedFilename();
  if (ext) {
    assert.ok(suggested.toLowerCase().endsWith(ext.toLowerCase()), `[${tag}] Expected extension ${ext}, got "${suggested}"`);
  }
  const savedName = prefix ? `${prefix}_${suggested}` : suggested;
  const destPath = path.join(DOWNLOADS_DIR, savedName);
  await download.saveAs(destPath);

  const buf = fs.readFileSync(destPath);
  assert.ok(buf.length >= minBytes, `[${tag}] Downloaded file "${savedName}" too small: ${buf.length} bytes (expected >= ${minBytes})`);

  if (ext === '.pdf') {
    const header = buf.subarray(0, 5).toString('ascii');
    assert.strictEqual(header, '%PDF-', `[${tag}] Invalid PDF header in "${savedName}": "${header}"`);
    const ascii = buf.toString('latin1');
    const pageMatches = ascii.match(/\/Type\s*\/Page\b(?!s)/g) || [];
    assert.ok(pageMatches.length >= 1, `[${tag}] PDF "${savedName}" has 0 /Type /Page entries`);
    assert.ok(ascii.includes('%%EOF'), `[${tag}] PDF "${savedName}" missing %%EOF trailer`);
    if (options.minPages) {
      assert.ok(
        pageMatches.length >= options.minPages,
        `[${tag}] PDF "${savedName}" expected >= ${options.minPages} pages for multi-page stress test, got ${pageMatches.length}`
      );
    }
    return { ext: '.pdf', path: destPath, filename: suggested, bytes: buf.length, estimatedPages: pageMatches.length };
  } else if (ext === '.xlsx') {
    const pk = buf.subarray(0, 4);
    assert.ok(pk[0] === 0x50 && pk[1] === 0x4b && pk[2] === 0x03 && pk[3] === 0x04, `[${tag}] Invalid ZIP/XLSX signature in "${savedName}"`);
    const wb = XLSX.readFile(destPath);
    assert.ok(Array.isArray(wb.SheetNames) && wb.SheetNames.length >= 1, `[${tag}] XLSX "${savedName}" has no sheets`);
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
    assert.ok(rows.length >= 1, `[${tag}] XLSX "${savedName}" sheet "${wb.SheetNames[0]}" has 0 rows`);
    return { ext: '.xlsx', path: destPath, filename: suggested, bytes: buf.length, sheets: wb.SheetNames, rowsCount: rows.length };
  } else if (ext === '.txt') {
    const txt = buf.toString('utf8');
    assert.ok(/^(606|607|608)\|/.test(txt), `[${tag}] DGII TXT "${savedName}" unexpected content start: "${txt.slice(0, 60)}"`);
    return { ext: '.txt', path: destPath, filename: suggested, bytes: buf.length, contentPreview: txt.split('\n')[0] };
  }

  return { ext: path.extname(suggested), path: destPath, filename: suggested, bytes: buf.length };
}

async function isQaCompanySession(page) {
  return page.evaluate((protectedId) => {
    const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
    if (!session.familyId) return { hasCompany: false, isQaCompany: false, familyId: null, companyName: '' };
    const scope = `family_${session.familyId}`;
    let companyName = '';
    try {
      const s = JSON.parse(localStorage.getItem(`recim_settings_${scope}`) || '{}');
      companyName = s.companyName || '';
    } catch (_) {}
    if (!companyName) {
      try {
        const shared = JSON.parse(localStorage.getItem(`recim_company_shared_settings_${scope}`) || '{}');
        companyName = shared.companyName || '';
      } catch (_) {}
    }
    const isProtected = String(session.familyId) === String(protectedId);
    const isQa = !isProtected && /^\[QA-E2E/i.test(String(companyName).trim());
    return { hasCompany: true, isQaCompany: isQa, isProtected, familyId: session.familyId, companyName };
  }, PROTECTED_FAMILY_ID);
}

async function cleanupLeftoverCompanyIfNeeded(page, label = 'cleanup') {
  const info = await isQaCompanySession(page);
  if (!info.hasCompany) return false;

  if (!info.isQaCompany) {
    console.log(`🛡️ [${label}] Preserving pre-existing live company (${info.familyId}${info.companyName ? ' / ' + info.companyName : ''}) — skipping destructive Destruir/Salir Empresa.`);
    return false;
  }

  await navigateModule(page, 'ajustes');
  await page.waitForTimeout(600);

  // Only destroy/leave explicitly tagged [QA-E2E] test companies
  const destroyBtn = page.locator('button:has-text("Destruir Empresa")');
  const leaveBtn = page.locator('button:has-text("Salir de la Empresa")');

  if (await destroyBtn.isVisible().catch(() => false)) {
    await destroyBtn.click();
    await acceptAppDialogIfVisible(page);
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('recim_session') || '{}').familyId, null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(500);
    return true;
  }
  if (await leaveBtn.isVisible().catch(() => false)) {
    await leaveBtn.click();
    await acceptAppDialogIfVisible(page);
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('recim_session') || '{}').familyId, null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(500);
    return true;
  }
  console.warn(`[${label}] Session had [QA-E2E] familyId ${info.familyId} but no destroy/leave button was visible.`);
  return false;
}

async function snapshotUserSettings(page) {
  return page.evaluate(() => {
    const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);
    return {
      settingsKey: uk('recim_settings'),
      settingsVal: localStorage.getItem(uk('recim_settings')),
      ncfKey: uk('recim_ncf_sequences'),
      ncfVal: localStorage.getItem(uk('recim_ncf_sequences')),
      sharedKey: uk('recim_company_shared_settings'),
      sharedVal: localStorage.getItem(uk('recim_company_shared_settings'))
    };
  });
}

async function restoreUserSettings(page, snapshot) {
  if (!snapshot) return;
  await page.evaluate((snap) => {
    if (snap.settingsKey) {
      if (snap.settingsVal !== null) localStorage.setItem(snap.settingsKey, snap.settingsVal);
      else localStorage.removeItem(snap.settingsKey);
    }
    if (snap.ncfKey) {
      if (snap.ncfVal !== null) localStorage.setItem(snap.ncfKey, snap.ncfVal);
      else localStorage.removeItem(snap.ncfKey);
    }
    if (snap.sharedKey) {
      if (snap.sharedVal !== null) localStorage.setItem(snap.sharedKey, snap.sharedVal);
      else localStorage.removeItem(snap.sharedKey);
    }
    if (typeof applySettings === 'function') applySettings();
    if (typeof updateSidebarLabels === 'function') updateSidebarLabels();
  }, snapshot);
}

async function cleanupQaRecordsInBrowser(page, label = 'qa-cleanup') {
  const result = await page.evaluate(() => {
    const isQaStr = (v) => /\[QA-E2E[^\]]*\]/i.test(String(v || '')) || /qa-e2e/i.test(String(v || ''));
    const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);
    const removed = {};

    const filterKey = (baseKey, pred) => {
      const fullKey = uk(baseKey);
      const raw = localStorage.getItem(fullKey);
      if (!raw) return;
      try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return;
        const kept = arr.filter((item) => !pred(item));
        removed[baseKey] = arr.length - kept.length;
        localStorage.setItem(fullKey, JSON.stringify(kept));
      } catch (_) {}
    };

    filterKey('recim_invoices', (inv) =>
      isQaStr(inv.id) ||
      isQaStr(inv.client) ||
      isQaStr(inv.notes) ||
      (Array.isArray(inv.items) && inv.items.some((it) => isQaStr(it.name) || isQaStr(it.desc)))
    );
    filterKey('recim_quotes', (q) =>
      isQaStr(q.client) || isQaStr(q.notes) ||
      (Array.isArray(q.items) && q.items.some((it) => isQaStr(it.desc) || isQaStr(it.description)))
    );
    filterKey('recim_dispatches', (d) =>
      isQaStr(d.dest) || isQaStr(d.client) || isQaStr(d.driver) || isQaStr(d.notes) ||
      (Array.isArray(d.items) && d.items.some((it) => isQaStr(it.desc)))
    );
    filterKey('recim_returns', (r) => isQaStr(r.client) || isQaStr(r.notes));
    filterKey('recim_credit_notes', (n) =>
      isQaStr(n.client) || isQaStr(n.notes) ||
      (Array.isArray(n.items) && n.items.some((it) => isQaStr(it.description)))
    );
    filterKey('recim_debit_notes', (n) =>
      isQaStr(n.client) || isQaStr(n.notes) ||
      (Array.isArray(n.items) && n.items.some((it) => isQaStr(it.description)))
    );
    filterKey('recim_ingresos', (e) => isQaStr(e.concept) || isQaStr(e.notes));
    filterKey('recim_egresos', (e) => isQaStr(e.concept) || isQaStr(e.notes));
    filterKey('recim_material_codes', (m) => isQaStr(m.name) || isQaStr(m.code) || /^QAE2E/i.test(String(m.code || '')));
    filterKey('recim_material_families', (f) => isQaStr(f.name));
    filterKey('recim_clients', (c) => isQaStr(c.name) || isQaStr(c.address));
    filterKey('recim_collaborators', (c) => isQaStr(c.name) || isQaStr(c.email));
    filterKey('recim_dgii_608_cancelled', (x) => isQaStr(x.reason) || isQaStr(x.motivo) || isQaStr(x.ncf));

    return removed;
  });

  // Push cleaned state to Supabase if connected
  await page.evaluate(async () => {
    if (typeof window.syncPushData === 'function') {
      try { await window.syncPushData(); } catch (_) {}
    }
  });
  await page.waitForTimeout(1500);
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  console.log(`🧹 [${label}] Cleaned [QA-E2E] browser records:`, JSON.stringify(result));
  return result;
}

function cleanupQaGatewayStoreEntries(storePath = VJS_STORE_PATH) {
  if (!fs.existsSync(storePath)) return { existed: false };
  const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const isQaStr = (v) => /\[QA-E2E[^\]]*\]/i.test(String(v || ''));

  const qaEmpresaIds = new Set(
    (store.empresas || [])
      .filter((e) => e.db_id === 'family_9999999999_qa' || isQaStr(e.nombre_comercial))
      .map((e) => e.id)
  );
  const qaColabIds = new Set(
    (store.colaboradores || [])
      .filter((c) => isQaStr(c.nombre) || qaEmpresaIds.has(c.empresa_id))
      .map((c) => c.id)
  );
  const qaDeviceIds = new Set(
    (store.dispositivos_campo || [])
      .filter((d) => qaColabIds.has(d.colaborador_id) || qaEmpresaIds.has(d.empresa_id))
      .map((d) => d.id)
  );

  const before = {
    empresas: (store.empresas || []).length,
    colaboradores: (store.colaboradores || []).length,
    materiales: (store.materiales || []).length,
    clientes: (store.clientes || []).length,
    dispositivos_campo: (store.dispositivos_campo || []).length,
    tracking_ubicaciones: (store.tracking_ubicaciones || []).length,
    bitacoras: (store.bitacoras || []).length
  };

  store.empresas = (store.empresas || []).filter((e) => !qaEmpresaIds.has(e.id));
  store.colaboradores = (store.colaboradores || []).filter((c) => !qaColabIds.has(c.id));
  store.dispositivos_campo = (store.dispositivos_campo || []).filter((d) => !qaDeviceIds.has(d.id));
  store.tracking_ubicaciones = (store.tracking_ubicaciones || []).filter((t) => !qaDeviceIds.has(t.dispositivo_id));
  store.bitacoras = (store.bitacoras || []).filter(
    (b) => !qaColabIds.has(b.colaborador_id) && !isQaStr(b.notas) && !isQaStr(b.motivo_ajuste) && !isQaStr(b.colaborador_nombre)
  );
  store.materiales = (store.materiales || []).filter((m) => !isQaStr(m.nombre) && !qaEmpresaIds.has(m.empresa_id));
  store.clientes = (store.clientes || []).filter((c) => !isQaStr(c.nombre_comercial) && !qaEmpresaIds.has(c.empresa_id));

  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), 'utf8');

  const rawAfter = fs.readFileSync(storePath, 'utf8');
  const remainingQaMatches = (rawAfter.match(/\[QA-E2E/gi) || []).length;
  const protectedCompany = (store.empresas || []).find((e) => String(e.id) === PROTECTED_FAMILY_ID);

  return {
    existed: true,
    before,
    after: {
      empresas: store.empresas.length,
      colaboradores: store.colaboradores.length,
      materiales: store.materiales.length,
      clientes: store.clientes.length,
      dispositivos_campo: store.dispositivos_campo.length,
      tracking_ubicaciones: store.tracking_ubicaciones.length,
      bitacoras: store.bitacoras.length
    },
    remainingQaMatches,
    protectedCompanyIntact: Boolean(protectedCompany && protectedCompany.activo === true)
  };
}

async function assertNoFabOverlap(page, label) {
  const overlaps = await page.evaluate(() => {
    const fab = document.getElementById('chatbot-fab');
    if (!fab) return [];
    const fabCs = getComputedStyle(fab);
    if (fabCs.display === 'none' || fabCs.visibility === 'hidden' || parseFloat(fabCs.opacity || '1') === 0) {
      return [];
    }
    const fRect = fab.getBoundingClientRect();
    if (fRect.width <= 0 || fRect.height <= 0) return [];

    const activePage = document.querySelector('.page:not(.hidden)');
    const scopeEls = [];
    if (activePage) {
      scopeEls.push(...activePage.querySelectorAll('button, a.btn-primary, a.btn-secondary, input:not([type="hidden"]), select, textarea'));
    }
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) {
      scopeEls.push(...bottomNav.querySelectorAll('button'));
    }

    const hits = [];
    for (const el of scopeEls) {
      if (el.closest('#chatbot-fab') || el.closest('#chatbot-window')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      // Only check elements visible in the current viewport
      if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) continue;

      const xOverlap = Math.min(fRect.right, r.right) - Math.max(fRect.left, r.left);
      const yOverlap = Math.min(fRect.bottom, r.bottom) - Math.max(fRect.top, r.top);
      if (xOverlap > 2 && yOverlap > 2) {
        hits.push({
          tag: el.tagName.toLowerCase(),
          id: el.id || '',
          text: (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 40),
          fabRect: { left: Math.round(fRect.left), top: Math.round(fRect.top), right: Math.round(fRect.right), bottom: Math.round(fRect.bottom) },
          elRect: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }
        });
      }
    }
    return hits;
  });
  assert.strictEqual(
    overlaps.length,
    0,
    `[${label}] #chatbot-fab overlaps interactive controls: ${JSON.stringify(overlaps)}`
  );
}

async function assertToastBelowTopbarNoDupIcon(page, label, testMsg = 'Verificación Toast QA') {
  const result = await page.evaluate((msg) => {
    if (typeof showToast === 'function') {
      showToast('✅ ' + msg, 'success');
    }
    const container = document.getElementById('toast-container');
    const toasts = container ? Array.from(container.querySelectorAll('.toast')) : [];
    const lastToast = toasts[toasts.length - 1];
    const topbar = document.querySelector('.topbar');
    const topbarDate = document.getElementById('topbar-date');
    const tRect = lastToast ? lastToast.getBoundingClientRect() : null;
    const tbRect = topbar ? topbar.getBoundingClientRect() : null;
    const dRect = topbarDate ? topbarDate.getBoundingClientRect() : null;
    const text = lastToast ? (lastToast.textContent || '').trim() : '';
    const overlapsTopbar = Boolean(
      tRect && tbRect &&
      tRect.top < tbRect.bottom - 1 &&
      tRect.bottom > tbRect.top &&
      tRect.left < tbRect.right &&
      tRect.right > tbRect.left
    );
    const overlapsDate = Boolean(
      tRect && dRect && dRect.width > 0 &&
      tRect.top < dRect.bottom &&
      tRect.bottom > dRect.top &&
      tRect.left < dRect.right &&
      tRect.right > dRect.left
    );
    return {
      found: Boolean(lastToast),
      text,
      hasDoubleCheck: /✅\s*✅/.test(text),
      overlapsTopbar,
      overlapsDate,
      tTop: tRect ? Math.round(tRect.top) : null,
      tbBottom: tbRect ? Math.round(tbRect.bottom) : null
    };
  }, testMsg);

  assert.strictEqual(result.found, true, `[${label}] Toast element did not render`);
  assert.strictEqual(result.hasDoubleCheck, false, `[${label}] Toast rendered duplicate ✅ ✅ icon: "${result.text}"`);
  assert.strictEqual(result.overlapsTopbar, false, `[${label}] Toast (top=${result.tTop}) overlaps .topbar (bottom=${result.tbBottom})`);
  assert.strictEqual(result.overlapsDate, false, `[${label}] Toast overlaps #topbar-date`);
}

async function assertHistorialKpiGridAndCurrency(page, label, isMobile) {
  const check = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('#page-historial .stats-grid .stat-card'));
    const cardYs = cards.map((c) => Math.round(c.getBoundingClientRect().top));
    const distinctRows = new Set(cardYs).size;
    const values = Array.from(document.querySelectorAll('#page-historial .stats-grid .stat-value')).map((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25 || 20;
      const wrapped = rect.height > lineH * 1.55;
      return {
        text: (el.textContent || '').trim(),
        whiteSpace: cs.whiteSpace,
        height: Math.round(rect.height),
        lineH: Math.round(lineH),
        wrapped
      };
    });
    return { cardCount: cards.length, distinctRows, values };
  });

  assert.ok(check.cardCount >= 5, `[${label}] Expected >= 5 KPI cards in Historial, got ${check.cardCount}`);
  if (!isMobile) {
    assert.strictEqual(check.distinctRows, 1, `[${label}] Desktop Historial 5-card KPI grid wrapped onto ${check.distinctRows} rows`);
  } else {
    const wrappedVals = check.values.filter((v) => v.wrapped || v.whiteSpace !== 'nowrap');
    assert.strictEqual(
      wrappedVals.length,
      0,
      `[${label}] Mobile Historial KPI values wrapped or lacked white-space:nowrap: ${JSON.stringify(wrappedVals)}`
    );
  }
}

async function assertSidebarScrollAndResizeGuard(page, label) {
  // 1. Desktop lower sidebar accessibility
  const desktopCheck = await page.evaluate(() => {
    const nav = document.querySelector('#sidebar .sidebar-nav');
    const footer = document.querySelector('#sidebar .sidebar-footer');
    const ajustes = document.querySelector('#sidebar .sidebar-link[data-page="ajustes"]');
    if (!nav || !footer || !ajustes) return { ok: false, reason: 'missing elements' };
    ajustes.scrollIntoView({ block: 'nearest' });
    const navR = nav.getBoundingClientRect();
    const footR = footer.getBoundingClientRect();
    const adjR = ajustes.getBoundingClientRect();
    return {
      ok: true,
      overflowY: getComputedStyle(nav).overflowY,
      adjTop: Math.round(adjR.top),
      adjBottom: Math.round(adjR.bottom),
      navTop: Math.round(navR.top),
      navBottom: Math.round(navR.bottom),
      footTop: Math.round(footR.top)
    };
  });
  assert.strictEqual(desktopCheck.ok, true, `[${label}] Sidebar DOM missing: ${JSON.stringify(desktopCheck)}`);
  assert.ok(
    desktopCheck.adjBottom <= desktopCheck.footTop + 2 && desktopCheck.adjTop >= desktopCheck.navTop - 2,
    `[${label}] Lower sidebar item Ajustes not cleanly accessible inside .sidebar-nav: ${JSON.stringify(desktopCheck)}`
  );

  // 2. Resize desktop -> mobile closes open sidebar & <main> stays at x=0
  const origViewport = page.viewportSize() || { width: 1366, height: 900 };
  await page.evaluate(() => {
    const sb = document.getElementById('sidebar');
    if (sb) sb.classList.add('open');
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const sb = document.getElementById('sidebar');
    return sb && !sb.classList.contains('open') && sb.getBoundingClientRect().right <= 2;
  }, null, { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(100);

  const mobileCheck = await page.evaluate(() => {
    const sb = document.getElementById('sidebar');
    const main = document.querySelector('.main-content');
    return {
      hasOpenClass: sb ? sb.classList.contains('open') : null,
      sbRight: sb ? Math.round(sb.getBoundingClientRect().right) : null,
      mainLeft: main ? Math.round(main.getBoundingClientRect().left) : null,
      mainWidth: main ? Math.round(main.getBoundingClientRect().width) : null
    };
  });
  await page.setViewportSize(origViewport);
  await page.waitForTimeout(250);

  assert.strictEqual(mobileCheck.hasOpenClass, false, `[${label}] Resize to mobile left .sidebar.open active`);
  assert.ok(mobileCheck.sbRight <= 2, `[${label}] Mobile sidebar remained onscreen (right=${mobileCheck.sbRight})`);
  assert.ok(mobileCheck.mainLeft <= 1 && mobileCheck.mainWidth >= 385, `[${label}] Mobile <main> shifted or clipped: ${JSON.stringify(mobileCheck)}`);
}

async function assertNoEmptySrcImages(page, label) {
  const emptyImgs = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('img'))
      .filter((img) => {
        const attr = img.getAttribute('src');
        return attr === '';
      })
      .map((img) => ({ id: img.id || '', className: img.className || '' }));
  });
  assert.strictEqual(emptyImgs.length, 0, `[${label}] Found <img src=""> elements: ${JSON.stringify(emptyImgs)}`);
}

async function assertSoporteItClean(context, baseUrl, label) {
  const soportePage = await context.newPage();
  const soporteMon = attachPageMonitors(soportePage, label, { strictFavicon: true });
  try {
    await soportePage.goto(`${baseUrl}/soporte-it/index.html`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await soportePage.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await soportePage.waitForTimeout(400);
    await assertNoEmptySrcImages(soportePage, label);
    const hiddenPreviewImgs = await soportePage.evaluate(() => {
      const preview = document.getElementById('image-preview-img');
      const viewer = document.getElementById('image-viewer-img');
      return {
        previewExists: Boolean(preview),
        previewHidden: Boolean(preview && preview.classList.contains('hidden')),
        viewerExists: Boolean(viewer),
        viewerHidden: Boolean(viewer && viewer.classList.contains('hidden'))
      };
    });
    assert.strictEqual(hiddenPreviewImgs.previewExists && hiddenPreviewImgs.previewHidden, true, `[${label}] #image-preview-img must exist and have .hidden: ${JSON.stringify(hiddenPreviewImgs)}`);
    assert.strictEqual(hiddenPreviewImgs.viewerExists && hiddenPreviewImgs.viewerHidden, true, `[${label}] #image-viewer-img must exist and have .hidden: ${JSON.stringify(hiddenPreviewImgs)}`);
    await assertNoHorizontalOverflow(soportePage, label);
    assertMonitorsClean(soporteMon);
  } finally {
    await soportePage.close();
  }
}

async function assertChatNullSafe(page, baseUrl, label) {
  const nullRes = await page.request.post(`${baseUrl}/api/chat`, {
    headers: { 'Content-Type': 'application/json' },
    data: 'null',
    timeout: 10000
  });
  assert.strictEqual(nullRes.status(), 200, `[${label}] POST /api/chat with raw JSON "null" expected HTTP 200, got ${nullRes.status()}`);
  const nullJson = await nullRes.json();
  assert.strictEqual(nullJson && nullJson.ok, true, `[${label}] POST /api/chat with raw JSON "null" unexpected body: ${JSON.stringify(nullJson)}`);

  const aliveRes = await page.request.get(`${baseUrl}/`, { timeout: 10000 });
  assert.strictEqual(aliveRes.status(), 200, `[${label}] Server did not stay alive after /api/chat "null" payload`);
}

async function assertBitacorasXssEscaped(page, qaTag, label) {
  const payload = `${qaTag}"><img src=x onerror="window.__xssFired=true">`;
  await page.evaluate(({ xssPayload, tag }) => {
    window.__xssFired = false;
    const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);

    const colabs = JSON.parse(localStorage.getItem(uk('recim_collaborators')) || '[]');
    colabs.push({ id: `XSS-COLAB-${tag}`, name: xssPayload, role: 'Chofer', status: 'ACTIVO' });
    localStorage.setItem(uk('recim_collaborators'), JSON.stringify(colabs));

    const clients = JSON.parse(localStorage.getItem(uk('recim_clients')) || '[]');
    clients.push({ id: `XSS-CLI-${tag}`, name: xssPayload, nit: '131000099', type: 'empresa' });
    localStorage.setItem(uk('recim_clients'), JSON.stringify(clients));

    const mats = JSON.parse(localStorage.getItem(uk('recim_material_codes')) || '[]');
    mats.push({ id: `XSS-MAT-${tag}`, code: `XSS${tag.replace(/\D/g, '').slice(-4)}`, name: xssPayload, icon: '📦', priceBuy: 5, priceSell: 9 });
    localStorage.setItem(uk('recim_material_codes'), JSON.stringify(mats));

    const invs = JSON.parse(localStorage.getItem(uk('recim_invoices')) || '[]');
    invs.unshift({
      id: `BIT-XSS-${tag}`,
      type: 'basica',
      typeName: 'Bitácora',
      client: xssPayload,
      colab: xssPayload,
      date: new Date().toISOString().split('T')[0],
      items: [{
        id: Date.now(),
        matId: `XSS-MAT-${tag}`,
        name: xssPayload,
        desc: xssPayload,
        icon: '📦',
        qty: 10,
        peso: 10,
        unit: 'kg',
        priceBuy: 5,
        priceSell: 9,
        totalCompra: 50,
        totalVenta: 90,
        balance: 40
      }],
      totalCompra: 50,
      totalVenta: 90,
      balance: 40,
      createdAt: new Date().toISOString()
    });
    localStorage.setItem(uk('recim_invoices'), JSON.stringify(invs));

    if (typeof navigate === 'function') navigate('bitacoras');
  }, { xssPayload: payload, tag: qaTag });

  await page.waitForTimeout(350);
  await page.click('#bit-tab-btn-conteo');
  await page.waitForTimeout(350);

  const check = await page.evaluate(() => ({
    xssFired: window.__xssFired === true,
    injectedImgs: document.querySelectorAll('#page-bitacoras img[src="x"]').length
  }));
  assert.strictEqual(check.xssFired, false, `[${label}] SEC-001 XSS executed in bitacoras (window.__xssFired === true)`);
  assert.strictEqual(check.injectedImgs, 0, `[${label}] SEC-001 injected <img src="x"> rendered in #page-bitacoras DOM`);

  // Clean up injected XSS test records and switch back to crear tab
  await page.evaluate((tag) => {
    const uk = (k) => (typeof userKey === 'function' ? userKey(k) : k);
    const filterOut = (key, pred) => {
      const fk = uk(key);
      const arr = JSON.parse(localStorage.getItem(fk) || '[]');
      localStorage.setItem(fk, JSON.stringify(arr.filter((x) => !pred(x))));
    };
    filterOut('recim_collaborators', (c) => c.id === `XSS-COLAB-${tag}`);
    filterOut('recim_clients', (c) => c.id === `XSS-CLI-${tag}`);
    filterOut('recim_material_codes', (m) => m.id === `XSS-MAT-${tag}`);
    filterOut('recim_invoices', (i) => i.id === `BIT-XSS-${tag}`);
    if (typeof switchBitacoraTab === 'function') switchBitacoraTab('crear');
    if (typeof navigate === 'function') navigate('bitacoras');
  }, qaTag);
  await page.waitForTimeout(250);
}

async function assertProxyAndServiceWorker(page, baseUrl, label) {
  const badParamRes = await page.request.get(`${baseUrl}/api/dgii-megaplus`, { timeout: 10000 });
  assert.strictEqual(badParamRes.status(), 400, `[${label}] /api/dgii-megaplus missing-param expected 400 JSON, got ${badParamRes.status()}`);
  const badParamJson = await badParamRes.json();
  assert.strictEqual(badParamJson && badParamJson.error, true, `[${label}] /api/dgii-megaplus missing-param unexpected body: ${JSON.stringify(badParamJson)}`);

  let dgiiRes = await page.request.get(`${baseUrl}/api/dgii-megaplus?rnc=133250233`, { timeout: 15000 });
  if (dgiiRes.status() !== 200) {
    await page.waitForTimeout(1200);
    dgiiRes = await page.request.get(`${baseUrl}/api/dgii-megaplus?rnc=133250233`, { timeout: 15000 });
  }
  assert.strictEqual(dgiiRes.status(), 200, `[${label}] /api/dgii-megaplus proxy expected 200, got ${dgiiRes.status()}`);
  const dgiiJson = await dgiiRes.json();
  assert.ok(dgiiJson && typeof dgiiJson === 'object' && !dgiiJson.error, `[${label}] /api/dgii-megaplus returned error JSON: ${JSON.stringify(dgiiJson)}`);

  const swRes = await page.request.get(`${baseUrl}/service-worker.js`, { timeout: 10000 });
  assert.strictEqual(swRes.status(), 200, `[${label}] /service-worker.js expected 200, got ${swRes.status()}`);
  const swText = await swRes.text();
  assert.ok(swText.includes('CACHE_NAME') && swText.includes('addEventListener'), `[${label}] /service-worker.js missing expected SW handlers`);
}

/**
 * Verifies the custom mobile bottom-sheet <select> picker on mobile viewports (390x844):
 * 1. Touch pointerdown alone (e.g. vertical scroll) MUST NOT trigger a stuck blur overlay.
 * 2. Real tap/click opens .mobile-select-sheet.visible ABOVE .mobile-select-backdrop (zIndex sheet > backdrop).
 * 3. document.elementFromPoint() on the first option hits the sheet itself, NOT the backdrop.
 * 4. Tapping an option updates <select>.value and cleanly removes both backdrop & sheet.
 * 5. Re-opening and tapping #mobile-sheet-close-btn removes both backdrop & sheet with zero orphans.
 */
async function assertMobileSelectSheetWorks(page, selectSelector, label) {
  const selectLoc = page.locator(selectSelector).first();
  await selectLoc.scrollIntoViewIfNeeded();
  await selectLoc.waitFor({ state: 'visible', timeout: 8000 });

  const initial = await selectLoc.evaluate((el) => ({
    value: el.value,
    optionValues: Array.from(el.options).filter((o) => !o.disabled).map((o) => o.value)
  }));
  assert.ok(
    initial.optionValues.length >= 2,
    `[${label}] Expected >= 2 enabled options in ${selectSelector}, got ${initial.optionValues.length}`
  );

  // 1. Scroll safety: pointerdown without click must NEVER open the sheet/backdrop
  await selectLoc.evaluate((el) => {
    el.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch'
    }));
  });
  await page.waitForTimeout(220);
  const strayAfterPointerDown = await page.evaluate(() =>
    document.querySelectorAll('.mobile-select-backdrop, .mobile-select-sheet').length
  );
  assert.strictEqual(
    strayAfterPointerDown,
    0,
    `[${label}] pointerdown alone opened mobile-select overlay (causes scroll-freeze blur bug on Android)`
  );

  // 2. Real tap/click opens sheet cleanly ABOVE backdrop & interactive via elementFromPoint
  await selectLoc.click();
  const sheetLoc = page.locator('.mobile-select-sheet.visible').first();
  await sheetLoc.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(380);

  const stacking = await page.evaluate(() => {
    const backdrop = document.querySelector('.mobile-select-backdrop');
    const sheet = document.querySelector('.mobile-select-sheet');
    if (!backdrop || !sheet) return { ok: false, reason: 'missing backdrop or sheet' };

    const backdropZ = parseInt(getComputedStyle(backdrop).zIndex, 10) || 0;
    const sheetZ = parseInt(getComputedStyle(sheet).zIndex, 10) || 0;
    const sRect = sheet.getBoundingClientRect();
    const firstItem = sheet.querySelector('.mobile-select-item');
    const iRect = firstItem ? firstItem.getBoundingClientRect() : null;
    const hitEl = iRect ? document.elementFromPoint(iRect.left + iRect.width / 2, iRect.top + iRect.height / 2) : null;

    return {
      ok: true,
      backdropZ,
      sheetZ,
      sheetVisibleInViewport: sRect.height > 60 && sRect.top >= 0 && sRect.bottom <= window.innerHeight + 2,
      hitInsideSheet: Boolean(hitEl && sheet.contains(hitEl)),
      hitClass: hitEl ? (hitEl.className || hitEl.tagName) : 'null',
      itemCount: sheet.querySelectorAll('.mobile-select-item').length
    };
  });

  assert.strictEqual(stacking.ok, true, `[${label}] Mobile select DOM incomplete: ${JSON.stringify(stacking)}`);
  assert.ok(
    stacking.sheetZ > stacking.backdropZ,
    `[${label}] Z-index inversion! sheet (${stacking.sheetZ}) must be ABOVE backdrop (${stacking.backdropZ})`
  );
  assert.strictEqual(
    stacking.sheetVisibleInViewport,
    true,
    `[${label}] Mobile select sheet is clipped or outside viewport: ${JSON.stringify(stacking)}`
  );
  assert.strictEqual(
    stacking.hitInsideSheet,
    true,
    `[${label}] Backdrop/overlay intercepted tap at option center (hit="${stacking.hitClass}")`
  );
  assert.ok(stacking.itemCount >= 2, `[${label}] Expected >= 2 rendered sheet items, got ${stacking.itemCount}`);

  // 3. Tapping a different option updates <select> value and cleanly removes overlay
  const targetItem = sheetLoc.locator('.mobile-select-item:not(.selected)').first();
  const hasUnselected = (await targetItem.count()) > 0;
  await (hasUnselected ? targetItem : sheetLoc.locator('.mobile-select-item').first()).click();
  await page.waitForFunction(
    () => document.querySelectorAll('.mobile-select-backdrop, .mobile-select-sheet').length === 0,
    null,
    { timeout: 3000 }
  );

  const afterSelectVal = await selectLoc.evaluate((el) => el.value);
  if (hasUnselected) {
    assert.notStrictEqual(
      afterSelectVal,
      initial.value,
      `[${label}] Tapping unselected sheet item did not change ${selectSelector} value (still "${afterSelectVal}")`
    );
  }

  // 4. Re-open and close via ✕ button (#mobile-sheet-close-btn) -> zero orphans
  await selectLoc.click();
  await sheetLoc.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(250);
  await page.locator('#mobile-sheet-close-btn').click();
  await page.waitForFunction(
    () => document.querySelectorAll('.mobile-select-backdrop, .mobile-select-sheet').length === 0,
    null,
    { timeout: 3000 }
  );

  // Restore original select value cleanly
  await selectLoc.evaluate((el, origVal) => {
    el.value = origVal;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, initial.value);
  await page.waitForTimeout(150);
}

/**
 * Verifies Reciminsa Field hides the technical API URL input from regular drivers by default
 * and only reveals it via the 5-tap secret IT toggle on .field-brand-badge.
 */
async function assertFieldApiUrlHiddenByDefault(fieldPage, label) {
  const initialState = await fieldPage.evaluate(() => {
    const grp = document.getElementById('field-api-url-group');
    const pairing = document.getElementById('screen-pairing');
    const input = document.getElementById('input-api-base');
    return {
      groupExists: Boolean(grp),
      hasHiddenClass: Boolean(grp && grp.classList.contains('hidden')),
      display: grp ? getComputedStyle(grp).display : null,
      visibleTextHasUrlLabel: Boolean(pairing && /URL\s+P[úu]blica\s+de\s+API/i.test(pairing.innerText || '')),
      inputPlaceholder: input ? input.getAttribute('placeholder') : '',
      hasResolver: typeof window.resolveFieldApiBase === 'function'
    };
  });

  assert.strictEqual(initialState.groupExists, true, `[${label}] #field-api-url-group missing in Field DOM`);
  assert.strictEqual(
    initialState.hasHiddenClass && initialState.display === 'none',
    true,
    `[${label}] #field-api-url-group must be hidden for regular users (state=${JSON.stringify(initialState)})`
  );
  assert.strictEqual(
    initialState.visibleTextHasUrlLabel,
    false,
    `[${label}] "URL Pública de API" leaked into visible pairing screen text`
  );
  assert.ok(
    /reciminsa-ops-api\.onrender\.com/i.test(initialState.inputPlaceholder || ''),
    `[${label}] #input-api-base placeholder missing cloud default: "${initialState.inputPlaceholder}"`
  );

  // Verify 5-tap secret IT toggle reveals and hides the field cleanly
  const badge = fieldPage.locator('.field-brand-badge').first();
  for (let i = 0; i < 5; i++) {
    await badge.click();
    await fieldPage.waitForTimeout(45);
  }
  const afterRevealDisplay = await fieldPage.evaluate(() => {
    const grp = document.getElementById('field-api-url-group');
    return grp ? { hidden: grp.classList.contains('hidden'), display: getComputedStyle(grp).display } : null;
  });
  assert.strictEqual(
    Boolean(afterRevealDisplay && !afterRevealDisplay.hidden && afterRevealDisplay.display !== 'none'),
    true,
    `[${label}] 5-tap IT secret toggle did not reveal #field-api-url-group: ${JSON.stringify(afterRevealDisplay)}`
  );

  for (let i = 0; i < 5; i++) {
    await badge.click();
    await fieldPage.waitForTimeout(45);
  }
  const afterHideDisplay = await fieldPage.evaluate(() => {
    const grp = document.getElementById('field-api-url-group');
    return grp ? { hidden: grp.classList.contains('hidden'), display: getComputedStyle(grp).display } : null;
  });
  assert.strictEqual(
    Boolean(afterHideDisplay && afterHideDisplay.hidden && afterHideDisplay.display === 'none'),
    true,
    `[${label}] Second 5-tap IT secret toggle did not re-hide #field-api-url-group: ${JSON.stringify(afterHideDisplay)}`
  );
}

module.exports = {
  CENTRAL_URL,
  VJS_URL,
  TEST_EMAIL,
  TEST_PASS,
  TEST_ACC_ID,
  PROTECTED_FAMILY_ID,
  VJS_STORE_PATH,
  SCREENSHOTS_DIR,
  DOWNLOADS_DIR,
  makeQaTag,
  ensureCleanArtifactsDirs,
  launchBrowser,
  attachPageMonitors,
  assertMonitorsClean,
  assertNoHorizontalOverflow,
  assertNoRawI18nOrMetadataLeaks,
  captureScreenshot,
  dismissSavedAccountModalIfAny,
  loginAccount,
  acceptAppDialogIfVisible,
  dismissAppDialogIfVisible,
  submitAppDialogPrompt,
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
};

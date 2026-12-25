const fs = require('fs');
const path = require('path');
const http = require('http');
const {
  CENTRAL_URL,
  VJS_URL,
  SCREENSHOTS_DIR,
  DOWNLOADS_DIR,
  ensureCleanArtifactsDirs,
  launchBrowser
} = require('./e2e-helpers');
const { runCentralSuite } = require('./e2e-central');
const { runVjsSuite } = require('./e2e-vjs');

function checkHttpReady(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 5000 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  ensureCleanArtifactsDirs();

  // Clear previous downloads/screenshots so artifacts reflect current run cleanly
  for (const dir of [DOWNLOADS_DIR, SCREENSHOTS_DIR]) {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isFile()) fs.unlinkSync(p);
    }
  }

  const centralOk = await checkHttpReady(`${CENTRAL_URL}/`);
  const vjsOk = await checkHttpReady(`${VJS_URL}/api/v1/health`);
  if (!centralOk || !vjsOk) {
    console.error(`❌ Server preflight failed: central(${CENTRAL_URL})=${centralOk}, v.js(${VJS_URL}/api/v1/health)=${vjsOk}`);
    process.exit(1);
  }
  console.log(`✅ Preflight passed: ${CENTRAL_URL} and ${VJS_URL} are online.`);

  const report = {
    startedAt: new Date().toISOString(),
    headless: process.env.HEADLESS === '1',
    central: { desktopPassed: false, mobilePassed: false, mobileSelectSheetPassed: false },
    vjs: {
      fieldPreloadAndIsolationPassed: false,
      fieldApiUrlHiddenPassed: false,
      liveTelemetryPropagated: false,
      deviceRevokedLockoutPassed: false,
      opsDesktopPassed: false,
      opsMobilePassed: false,
      opsMobileSelectSheetPassed: false
    },
    downloads: [],
    screenshots: [],
    errors: []
  };

  const browser = await launchBrowser();
  try {
    await runCentralSuite(browser, report);
    await runVjsSuite(browser, report);
  } catch (err) {
    report.errors.push(err && err.stack ? err.stack : String(err));
    console.error('\n❌ E2E SUITE FAILED:\n', err);
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
  }

  report.finishedAt = new Date().toISOString();
  report.screenshots = fs.readdirSync(SCREENSHOTS_DIR).filter(f => f.endsWith('.png'));
  report.pdfDetails = report.downloads
    .filter(d => d.ext === '.pdf')
    .map(d => ({ path: d.path, bytes: d.bytes, estimatedPages: d.estimatedPages || 1 }));
  report.pdfPaths = report.pdfDetails.map(d => d.path);
  report.xlsxPaths = report.downloads.filter(d => d.ext === '.xlsx').map(d => d.path);
  report.txtPaths = report.downloads.filter(d => d.ext === '.txt').map(d => d.path);

  const summaryPath = path.join(__dirname, 'e2e-summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n============================================================');
  console.log('📊 E2E VERIFICATION SUMMARY');
  console.log('============================================================');
  console.log(`Central Desktop : ${report.central.desktopPassed ? 'PASS' : 'FAIL'}`);
  console.log(`Central Mobile  : ${report.central.mobilePassed ? 'PASS' : 'FAIL'}`);
  console.log(`Central Select  : ${report.central.mobileSelectSheetPassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Field Isol : ${report.vjs.fieldPreloadAndIsolationPassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Field URL  : ${report.vjs.fieldApiUrlHiddenPassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Live GPS   : ${report.vjs.liveTelemetryPropagated ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Revocation : ${report.vjs.deviceRevokedLockoutPassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Ops Desktop: ${report.vjs.opsDesktopPassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Ops Mobile : ${report.vjs.opsMobilePassed ? 'PASS' : 'FAIL'}`);
  console.log(`v.js Ops Select : ${report.vjs.opsMobileSelectSheetPassed ? 'PASS' : 'FAIL'}`);
  console.log(`Downloads valid : ${report.downloads.length}`);
  console.log(`Screenshots     : ${report.screenshots.length}`);
  console.log(`Summary JSON    : ${summaryPath}`);

  if (
    !report.central.desktopPassed ||
    !report.central.mobilePassed ||
    !report.central.mobileSelectSheetPassed ||
    !report.vjs.fieldPreloadAndIsolationPassed ||
    !report.vjs.fieldApiUrlHiddenPassed ||
    !report.vjs.liveTelemetryPropagated ||
    !report.vjs.deviceRevokedLockoutPassed ||
    !report.vjs.opsDesktopPassed ||
    !report.vjs.opsMobilePassed ||
    !report.vjs.opsMobileSelectSheetPassed ||
    report.errors.length > 0
  ) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = { main };

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execSync } = require('child_process');
const {
  CENTRAL_URL,
  VJS_URL,
  DOWNLOADS_DIR,
  SCREENSHOTS_DIR
} = require('./e2e-helpers');

const REPO_ROOT = path.resolve(__dirname, '..');
const REPORT_PATH = path.join(__dirname, 'qa-full-report.json');

const args = new Set(process.argv.slice(2));
const HEADED = args.has('--headed') || process.env.HEADLESS === '0';
const SKIP_BUILD = args.has('--skip-build');
const SKIP_RENDER = args.has('--skip-render') || process.env.SKIP_RENDER === '1';
const KEEP_ARTIFACTS = args.has('--keep-artifacts');

function fetchHttp(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, body }));
    });
    req.on('error', () => resolve({ ok: false, status: 0, body: '' }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, body: '' }); });
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await fetchHttp(url);
    if (r.ok) return true;
    await new Promise((res) => setTimeout(res, 400));
  }
  return false;
}

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      proc.kill('SIGTERM');
    }
  } catch (_) {}
}

function runNodeStage(name, scriptPath, cwd, extraArgs = [], extraEnv = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    console.log(`\n▶▶▶ STARTING: ${name}`);
    const child = spawn(process.execPath, [scriptPath, ...extraArgs], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv }
    });
    child.on('close', (code) => {
      const durationMs = Date.now() - start;
      const ok = code === 0;
      console.log(`${ok ? '✅' : '❌'} FINISHED: ${name} (${(durationMs / 1000).toFixed(1)}s, exit=${code})`);
      resolve({ name, ok, exitCode: code, durationMs });
    });
    child.on('error', (err) => {
      const durationMs = Date.now() - start;
      console.error(`❌ ERROR spawning ${name}:`, err.message);
      resolve({ name, ok: false, exitCode: -1, durationMs, error: err.message });
    });
  });
}

function cleanDirFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try {
      if (fs.statSync(p).isFile()) {
        fs.unlinkSync(p);
        removed++;
      }
    } catch (_) {}
  }
  return removed;
}

async function main() {
  const startedAt = new Date().toISOString();
  const spawnedServers = [];
  const stages = [];

  console.log('============================================================');
  console.log('🛡️  RECIMINSA MASTER QA AUTOMATION SUITE');
  console.log('============================================================');
  console.log(`Mode         : ${HEADED ? 'HEADED (visible browser)' : 'HEADLESS (automated)'}`);
  console.log(`Skip Build   : ${SKIP_BUILD}`);
  console.log(`Skip Render  : ${SKIP_RENDER}`);
  console.log(`Keep Files   : ${KEEP_ARTIFACTS}`);
  console.log('');

  try {
    // Stage 0: Sync web assets (www/) before starting/testing
    if (!SKIP_BUILD) {
      const buildStage = await runNodeStage('Stage 0: Sync Web Assets (build.js)', path.join(REPO_ROOT, 'build.js'), REPO_ROOT);
      stages.push(buildStage);
      if (!buildStage.ok) {
        throw new Error('Asset sync (build.js) failed — aborting QA run.');
      }
    }

    // Ensure :3000 Central server is online
    const centralCheck = await fetchHttp(`${CENTRAL_URL}/`);
    if (!centralCheck.ok) {
      console.log(`🚀 Starting local Central server (${CENTRAL_URL})...`);
      const centralProc = spawn(process.execPath, [path.join(REPO_ROOT, 'dev-server.js')], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
        env: { ...process.env }
      });
      spawnedServers.push({ label: 'Central :3000', proc: centralProc });
      const ready = await waitForHttp(`${CENTRAL_URL}/`, 15000);
      if (!ready) throw new Error(`Local Central server failed to start at ${CENTRAL_URL}`);
      console.log(`✅ Local Central server online at ${CENTRAL_URL}`);
    } else {
      console.log(`ℹ️  Using existing Central server at ${CENTRAL_URL}`);
    }

    // Ensure :3040 Ops/Field server is online (ALWAYS isolated with DISABLE_CLOUD_STORE=1 when spawned by QA)
    const vjsCheck = await fetchHttp(`${VJS_URL}/api/v1/health`);
    if (!vjsCheck.ok) {
      console.log(`🚀 Starting isolated local v.js Ops/Field server (${VJS_URL}, DISABLE_CLOUD_STORE=1)...`);
      const vjsProc = spawn(process.execPath, [path.join(REPO_ROOT, 'v.js', 'server.js')], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
        env: { ...process.env, DISABLE_CLOUD_STORE: '1' }
      });
      spawnedServers.push({ label: 'v.js Ops/Field :3040', proc: vjsProc });
      const ready = await waitForHttp(`${VJS_URL}/api/v1/health`, 15000);
      if (!ready) throw new Error(`Local v.js server failed to start at ${VJS_URL}`);
      console.log(`✅ Isolated local v.js server online at ${VJS_URL}`);
    } else {
      try {
        const parsed = JSON.parse(vjsCheck.body || '{}');
        if (parsed.cloud_persistence && parsed.cloud_persistence.enabled) {
          console.warn('⚠️  WARNING: Pre-existing :3040 server has cloud_persistence ENABLED. For full isolation, stop it and let qa:all spawn it with DISABLE_CLOUD_STORE=1.');
        } else {
          console.log(`ℹ️  Using existing isolated v.js server at ${VJS_URL}`);
        }
      } catch (_) {
        console.log(`ℹ️  Using existing v.js server at ${VJS_URL}`);
      }
    }

    const browserEnv = { HEADLESS: HEADED ? '0' : '1' };

    // Stage 1: Full Playwright E2E (Desktop + Mobile + Mobile Select Sheet + Field Hidden API URL + 44 Exports)
    stages.push(
      await runNodeStage(
        'Stage 1: Playwright Full E2E (Central + Ops + Field + Mobile Select + Exports)',
        path.join(__dirname, 'run-e2e.js'),
        __dirname,
        [],
        browserEnv
      )
    );

    // Stage 2: Excel Formulas/Profits, DGII 606/607/608 TXT & PDF Integrity Audit
    const hasDownloads = fs.existsSync(DOWNLOADS_DIR) && fs.readdirSync(DOWNLOADS_DIR).length > 0;
    if (hasDownloads) {
      stages.push(
        await runNodeStage(
          'Stage 2: Excel, DGII 606/607/608 TXT & PDF Structural Audit',
          path.join(__dirname, 'audit-excel-dgii.js'),
          __dirname,
          ['--strict-counts']
        )
      );
    } else {
      stages.push({ name: 'Stage 2: Excel, DGII TXT & PDF Audit', ok: false, exitCode: 1, durationMs: 0, error: 'Skipped: no downloads produced by Stage 1' });
    }

    // Stage 3: WhatsApp Payloads & Supabase Realtime WebSocket Audit
    stages.push(
      await runNodeStage(
        'Stage 3: WhatsApp Payloads & Supabase Realtime WS Audit',
        path.join(__dirname, 'audit-ws-whatsapp.js'),
        __dirname,
        [],
        browserEnv
      )
    );

    // Stage 4: 28 Extended Field API, GPS Edge Cases, Mock GPS, Idempotency & Render Cloud Audit
    const fieldArgs = SKIP_RENDER ? ['--skip-render'] : [];
    stages.push(
      await runNodeStage(
        'Stage 4: Extended Field API, GPS Edge Cases & Render Cloud Audit',
        path.join(__dirname, 'audit-field-scenarios.js'),
        __dirname,
        fieldArgs
      )
    );
  } catch (err) {
    console.error('\n❌ FATAL QA ORCHESTRATOR ERROR:', err.message || err);
    stages.push({ name: 'Orchestrator Error', ok: false, exitCode: 1, durationMs: 0, error: err.message || String(err) });
  } finally {
    for (const s of spawnedServers) {
      console.log(`🛑 Stopping QA-spawned server: ${s.label}`);
      killProcessTree(s.proc);
    }
  }

  const allPassed = stages.length > 0 && stages.every((s) => s.ok);
  const finishedAt = new Date().toISOString();

  let cleanedDownloads = 0;
  let cleanedScreenshots = 0;
  if (allPassed && !KEEP_ARTIFACTS) {
    cleanedDownloads = cleanDirFiles(DOWNLOADS_DIR);
    cleanedScreenshots = cleanDirFiles(SCREENSHOTS_DIR);
  }

  const report = {
    startedAt,
    finishedAt,
    allPassed,
    options: { headed: HEADED, skipBuild: SKIP_BUILD, skipRender: SKIP_RENDER, keepArtifacts: KEEP_ARTIFACTS },
    stages,
    artifactsCleaned: allPassed && !KEEP_ARTIFACTS ? { downloads: cleanedDownloads, screenshots: cleanedScreenshots } : false
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n============================================================');
  console.log('🏁 RECIMINSA MASTER QA FINAL SCORECARD');
  console.log('============================================================');
  for (const s of stages) {
    console.log(`${s.ok ? '✅ PASS' : '❌ FAIL'} | ${(s.durationMs / 1000).toFixed(1).padStart(6)}s | ${s.name}`);
  }
  console.log('------------------------------------------------------------');
  console.log(`Overall Result : ${allPassed ? 'ALL CHECKS PASSED 🎉' : 'FAILED ❌ (artifacts preserved for inspection)'}`);
  console.log(`Full Report    : ${REPORT_PATH}`);
  if (allPassed && !KEEP_ARTIFACTS) {
    console.log(`Temp Cleanup   : removed ${cleanedDownloads} downloads & ${cleanedScreenshots} screenshots (pass --keep-artifacts to retain)`);
  }

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main();

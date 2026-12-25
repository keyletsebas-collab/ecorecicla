#!/usr/bin/env node
/**
 * Compilador multiplataforma de paquetes .deb (amd64) para Linux Pop!_OS / Ubuntu / Debian.
 * Funciona tanto en Pop!_OS (nativo) como en Windows (cross-build) usando @electron/packager
 * + ensamblador Debian `ar` + `tar.gz` con permisos POSIX exactos (0755/0644 + symlinks).
 *
 * Uso:
 *   node scripts/build-linux-deb.js          # Compila Central + Ops
 *   node scripts/build-linux-deb.js central  # Solo ReciminsaApp Central
 *   node scripts/build-linux-deb.js ops      # Solo Reciminsa Ops
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST_LINUX = path.join(ROOT, 'dist-linux');
const STAGE_ROOT = path.join(ROOT, 'out', 'linux-stage');

const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const APP_VERSION = rootPkg.version || '1.18.0';

function copyRecursive(src, dst, filterFn = null) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (filterFn && !filterFn(s, entry)) continue;
    if (entry.isDirectory()) {
      copyRecursive(s, d, filterFn);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

// =========================================================================
// Pure-Node POSIX USTAR TAR + Debian AR Builder (100% compatible with dpkg)
// =========================================================================
function writeOctal(buf, offset, length, val) {
  const str = val.toString(8).padStart(length - 1, '0');
  buf.write(str.slice(-(length - 1)), offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function makeTarHeader(name, size, mode, typeflag = '0', linkname = '', mtime = Math.floor(Date.now() / 1000)) {
  const header = Buffer.alloc(512, 0);
  let pathName = name;
  let prefix = '';

  if (Buffer.byteLength(pathName, 'utf8') > 100) {
    // Split into USTAR prefix (max 155) and name (max 100)
    const parts = pathName.split('/');
    let curName = parts.pop();
    while (parts.length > 0) {
      const candidate = parts[parts.length - 1] + '/' + curName;
      if (Buffer.byteLength(candidate, 'utf8') <= 100) {
        curName = candidate;
        parts.pop();
      } else {
        break;
      }
    }
    prefix = parts.join('/');
    pathName = curName;
  }

  if (Buffer.byteLength(pathName, 'utf8') > 100 || Buffer.byteLength(prefix, 'utf8') > 155) {
    throw new Error(`TAR path too long: ${name}`);
  }

  header.write(pathName, 0, 100, 'utf8');
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid root
  writeOctal(header, 116, 8, 0); // gid root
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, mtime);
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeflag, 156, 1, 'ascii');
  if (linkname) {
    header.write(linkname, 157, 100, 'utf8');
  }
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  header.write('root', 265, 32, 'ascii');
  header.write('root', 297, 32, 'ascii');
  writeOctal(header, 329, 8, 0);
  writeOctal(header, 337, 8, 0);
  if (prefix) {
    header.write(prefix, 345, 155, 'utf8');
  }

  let chksum = 0;
  for (let i = 0; i < 512; i++) chksum += header[i];
  const chkStr = chksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function createTarGz(entries) {
  const chunks = [];
  const addedDirs = new Set();

  function ensureParentDirs(tarPath) {
    const clean = tarPath.replace(/\/+$/, '');
    const parts = clean.split('/');
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      if (cur === '.' || addedDirs.has(cur)) continue;
      addedDirs.add(cur);
      chunks.push(makeTarHeader(cur + '/', 0, 0o755, '5'));
    }
  }

  for (const e of entries) {
    ensureParentDirs(e.tarPath);
    if (e.type === 'dir') {
      const dirPath = e.tarPath.replace(/\/+$/, '');
      if (!addedDirs.has(dirPath)) {
        addedDirs.add(dirPath);
        chunks.push(makeTarHeader(dirPath + '/', 0, e.mode || 0o755, '5'));
      }
    } else if (e.type === 'symlink') {
      chunks.push(makeTarHeader(e.tarPath, 0, 0o777, '2', e.target));
    } else {
      const data = e.content !== undefined ? Buffer.from(e.content) : fs.readFileSync(e.srcPath);
      chunks.push(makeTarHeader(e.tarPath, data.length, e.mode || 0o644, '0'));
      chunks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }

  chunks.push(Buffer.alloc(1024, 0)); // EOF 2x512 zero blocks
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

function makeArMember(name, dataBuf) {
  const mtime = Math.floor(Date.now() / 1000).toString();
  const header = Buffer.alloc(60, 0x20);
  header.write(name.padEnd(16, ' ').slice(0, 16), 0, 16, 'ascii');
  header.write(mtime.padEnd(12, ' ').slice(0, 12), 16, 12, 'ascii');
  header.write('0'.padEnd(6, ' '), 28, 6, 'ascii');
  header.write('0'.padEnd(6, ' '), 34, 6, 'ascii');
  header.write('100644'.padEnd(8, ' '), 40, 8, 'ascii');
  header.write(String(dataBuf.length).padEnd(10, ' ').slice(0, 10), 48, 10, 'ascii');
  header.write('`\n', 58, 2, 'ascii');
  const pad = dataBuf.length % 2 === 1 ? Buffer.from('\n', 'ascii') : Buffer.alloc(0);
  return Buffer.concat([header, dataBuf, pad]);
}

function buildDebArchive(debPath, controlTarGz, dataTarGz) {
  const magic = Buffer.from('!<arch>\n', 'ascii');
  const debianBinary = Buffer.from('2.0\n', 'ascii');
  const out = Buffer.concat([
    magic,
    makeArMember('debian-binary', debianBinary),
    makeArMember('control.tar.gz', controlTarGz),
    makeArMember('data.tar.gz', dataTarGz)
  ]);
  fs.mkdirSync(path.dirname(debPath), { recursive: true });
  fs.writeFileSync(debPath, out);
  return out.length;
}

function verifyDebArchive(debPath) {
  const buf = fs.readFileSync(debPath);
  if (buf.subarray(0, 8).toString('ascii') !== '!<arch>\n') {
    throw new Error(`Invalid .deb ar magic in ${debPath}`);
  }
  let pos = 8;
  const members = {};
  while (pos < buf.length) {
    const hdr = buf.subarray(pos, pos + 60);
    const name = hdr.subarray(0, 16).toString('ascii').trim();
    const size = parseInt(hdr.subarray(48, 58).toString('ascii').trim(), 10);
    pos += 60;
    members[name] = buf.subarray(pos, pos + size);
    pos += size + (size % 2);
  }
  if (!members['debian-binary'] || members['debian-binary'].toString('ascii').trim() !== '2.0') {
    throw new Error(`Missing/invalid debian-binary in ${debPath}`);
  }
  if (!members['control.tar.gz'] || !members['data.tar.gz']) {
    throw new Error(`Missing control.tar.gz or data.tar.gz in ${debPath}`);
  }
  const controlTar = zlib.gunzipSync(members['control.tar.gz']);
  if (!controlTar.toString('utf8').includes('Package:')) {
    throw new Error(`control.tar.gz missing Package header in ${debPath}`);
  }
  const dataTar = zlib.gunzipSync(members['data.tar.gz']);
  if (!dataTar.includes(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    throw new Error(`data.tar.gz missing Linux ELF executable binary in ${debPath}`);
  }
  return {
    bytes: buf.length,
    members: Object.keys(members),
    dataUncompressedMb: (dataTar.length / (1024 * 1024)).toFixed(1)
  };
}

function detectPosixMode(relPath, execName) {
  const base = path.basename(relPath);
  if (
    base === execName ||
    base === 'chrome-sandbox' ||
    base === 'chrome_crashpad_handler' ||
    base.endsWith('.so') ||
    /\.so\.\d+/.test(base)
  ) {
    return 0o755;
  }
  return 0o644;
}

function collectPackagedEntries(packagedDir, installLibDir, execName) {
  const entries = [];
  let totalBytes = 0;

  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(packagedDir, full).split(path.sep).join('/');
      const tarPath = `./${installLibDir}/${rel}`;
      if (ent.isSymbolicLink()) {
        entries.push({ type: 'symlink', tarPath, target: fs.readlinkSync(full) });
      } else if (ent.isDirectory()) {
        entries.push({ type: 'dir', tarPath, mode: 0o755 });
        walk(full);
      } else {
        const st = fs.statSync(full);
        totalBytes += st.size;
        entries.push({
          type: 'file',
          tarPath,
          srcPath: full,
          mode: detectPosixMode(rel, execName)
        });
      }
    }
  }

  walk(packagedDir);
  return { entries, totalBytes };
}

async function buildLinuxApp(appSpec) {
  const { packager } = require('@electron/packager');
  console.log(`\n==========================================================`);
  console.log(`🐧 Compilando ${appSpec.productName} para Linux Pop!_OS (amd64 .deb)`);
  console.log(`==========================================================`);

  const stageDir = path.join(STAGE_ROOT, appSpec.pkgName);
  const pkgOutDir = path.join(STAGE_ROOT, 'packaged');
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  // 1. Preparar carpeta staging mínima y limpia para Electron
  const stagePkg = {
    name: appSpec.pkgName,
    productName: appSpec.productName,
    version: APP_VERSION,
    description: appSpec.description,
    author: 'Reciminsa SRL',
    main: 'main.js',
    license: 'ISC'
  };
  fs.writeFileSync(path.join(stageDir, 'package.json'), JSON.stringify(stagePkg, null, 2));
  fs.copyFileSync(path.join(ROOT, 'main.js'), path.join(stageDir, 'main.js'));
  copyRecursive(appSpec.webSrcDir, path.join(stageDir, appSpec.webSubdir));

  // 2. Empaquetar binario Electron Linux x64
  const electronPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8'));
  const appPaths = await packager({
    dir: stageDir,
    name: appSpec.pkgName,
    executableName: appSpec.pkgName,
    platform: 'linux',
    arch: 'x64',
    electronVersion: electronPkg.version,
    asar: true,
    overwrite: true,
    out: pkgOutDir,
    quiet: false
  });

  const packagedDir = appPaths[0];
  if (!packagedDir || !fs.existsSync(packagedDir)) {
    throw new Error(`@electron/packager no genero salida para ${appSpec.pkgName}`);
  }
  console.log(`✅ Electron linux-x64 empaquetado en: ${packagedDir}`);

  // 3. Construir estructura Debian (/usr/lib/<pkg>, /usr/bin/<pkg>, .desktop, icono 512x512)
  const installLibDir = `usr/lib/${appSpec.pkgName}`;
  const { entries: dataEntries, totalBytes } = collectPackagedEntries(packagedDir, installLibDir, appSpec.pkgName);

  // Script lanzador en /usr/bin/<pkg> compatible con Pop!_OS 22.04 y 24.04 (COSMIC / AppArmor)
  const launcherScript = [
    '#!/usr/bin/env bash',
    `APP_BIN="/${installLibDir}/${appSpec.pkgName}"`,
    'if [ -n "${WAYLAND_DISPLAY:-}" ]; then',
    '  exec "$APP_BIN" --ozone-platform-hint=auto --no-sandbox "$@"',
    'else',
    '  exec "$APP_BIN" --no-sandbox "$@"',
    'fi',
    ''
  ].join('\n');

  dataEntries.push({
    type: 'file',
    tarPath: `./usr/bin/${appSpec.pkgName}`,
    content: launcherScript,
    mode: 0o755
  });

  const desktopEntry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${appSpec.productName}`,
    `Comment=${appSpec.description}`,
    `Exec=/usr/bin/${appSpec.pkgName} %U`,
    `Icon=${appSpec.pkgName}`,
    'Terminal=false',
    'Categories=Office;Utility;Finance;',
    `StartupWMClass=${appSpec.pkgName}`,
    ''
  ].join('\n');

  dataEntries.push({
    type: 'file',
    tarPath: `./usr/share/applications/${appSpec.pkgName}.desktop`,
    content: desktopEntry,
    mode: 0o644
  });

  if (fs.existsSync(appSpec.iconPng)) {
    dataEntries.push({
      type: 'file',
      tarPath: `./usr/share/icons/hicolor/512x512/apps/${appSpec.pkgName}.png`,
      srcPath: appSpec.iconPng,
      mode: 0o644
    });
  }

  const installedSizeKb = Math.ceil(totalBytes / 1024);
  const controlFile = [
    `Package: ${appSpec.pkgName}`,
    `Version: ${APP_VERSION}`,
    'Section: utils',
    'Priority: optional',
    'Architecture: amd64',
    `Installed-Size: ${installedSizeKb}`,
    'Depends: libgtk-3-0 | libgtk-3-0t64, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0 | libatspi2.0-0t64, libuuid1, libsecret-1-0',
    'Maintainer: Reciminsa SRL <gerencia@reciminsa.do>',
    'Homepage: https://github.com/keyletsebas-collab/ecorecicla',
    `Description: ${appSpec.productName} - ${appSpec.description}`,
    ' Aplicacion de escritorio oficial de Reciminsa optimizada para Pop!_OS y Ubuntu.',
    ''
  ].join('\n');

  const postinst = [
    '#!/bin/sh',
    'set -e',
    `if [ -f "/${installLibDir}/chrome-sandbox" ]; then`,
    `  chown root:root "/${installLibDir}/chrome-sandbox" || true`,
    `  chmod 4755 "/${installLibDir}/chrome-sandbox" || true`,
    'fi',
    'if command -v update-desktop-database >/dev/null 2>&1; then',
    '  update-desktop-database -q /usr/share/applications || true',
    'fi',
    'if command -v gtk-update-icon-cache >/dev/null 2>&1; then',
    '  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true',
    'fi',
    'exit 0',
    ''
  ].join('\n');

  const postrm = [
    '#!/bin/sh',
    'set -e',
    'if command -v update-desktop-database >/dev/null 2>&1; then',
    '  update-desktop-database -q /usr/share/applications || true',
    'fi',
    'exit 0',
    ''
  ].join('\n');

  const controlTarGz = createTarGz([
    { type: 'file', tarPath: './control', content: controlFile, mode: 0o644 },
    { type: 'file', tarPath: './postinst', content: postinst, mode: 0o755 },
    { type: 'file', tarPath: './postrm', content: postrm, mode: 0o755 }
  ]);

  const dataTarGz = createTarGz(dataEntries);
  const debFileName = `${appSpec.pkgName}_${APP_VERSION}_amd64.deb`;
  const debPath = path.join(DIST_LINUX, debFileName);
  buildDebArchive(debPath, controlTarGz, dataTarGz);

  const check = verifyDebArchive(debPath);
  console.log(`✅ .deb generado y verificado: ${debPath}`);
  console.log(`   Tamaño: ${(check.bytes / (1024 * 1024)).toFixed(2)} MB | Descomprimido: ${check.dataUncompressedMb} MB | Miembros: ${check.members.join(', ')}`);
  return debPath;
}

async function main() {
  const arg = (process.argv[2] || 'all').toLowerCase();

  // 1. Sincronizar web de Central
  console.log('🔄 Sincronizando recursos web (node build.js)...');
  execSync('node build.js', { cwd: ROOT, stdio: 'inherit' });

  // 2. Preparar web de Ops limpia para Linux
  const opsWebTemp = path.join(STAGE_ROOT, '_ops_web_src');
  fs.rmSync(opsWebTemp, { recursive: true, force: true });
  fs.mkdirSync(opsWebTemp, { recursive: true });
  for (const f of ['index.html', 'service-worker.js', 'manifest.json', 'favicon.png', 'icon-192.png', 'icon-512.png', 'logo-white-lines.png', 'logo-no-white-lines.png']) {
    const src = path.join(ROOT, 'v.js', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(opsWebTemp, f));
  }
  for (const d of ['js', 'css', 'soporte-it']) {
    const srcDir = path.join(ROOT, 'v.js', d);
    if (fs.existsSync(srcDir)) copyRecursive(srcDir, path.join(opsWebTemp, d));
  }

  const targets = [];
  if (arg === 'all' || arg === 'central') {
    targets.push({
      pkgName: 'reciminsaapp',
      productName: 'ReciminsaApp',
      description: 'Gestion integral de reciclaje, facturacion DGII y contabilidad',
      webSrcDir: path.join(ROOT, 'www'),
      webSubdir: 'www',
      iconPng: path.join(ROOT, 'icon-512.png')
    });
  }
  if (arg === 'all' || arg === 'ops') {
    targets.push({
      pkgName: 'reciminsa-ops',
      productName: 'Reciminsa Ops',
      description: 'Centro de operaciones, monitoreo GPS de flota y auditoria de campo',
      webSrcDir: opsWebTemp,
      webSubdir: 'ops-www',
      iconPng: path.join(ROOT, 'v.js', 'icon-512.png')
    });
  }

  const built = [];
  for (const t of targets) {
    built.push(await buildLinuxApp(t));
  }

  // Limpiar carpeta temporal staging
  fs.rmSync(STAGE_ROOT, { recursive: true, force: true });
  console.log('\n🎉 Compilacion Linux Pop!_OS completada:');
  built.forEach(b => console.log(`   -> ${b}`));
}

main().catch(err => {
  console.error('❌ Error compilando para Linux Pop!_OS:', err);
  process.exit(1);
});

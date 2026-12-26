const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { VJS_URL, VJS_STORE_PATH, PROTECTED_FAMILY_ID } = require('./e2e-helpers');

const RENDER_BASE = process.env.RENDER_API_URL || 'https://reciminsa-ops-api.onrender.com';

function reqJson(urlStr, method = 'GET', body = null, headers = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === 'https:' ? https : http;
    const payload = body !== null ? JSON.stringify(body) : null;
    const opts = {
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    };
    if (payload) opts.headers['Content-Length'] = Buffer.byteLength(payload);
    const req = mod.request(opts, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let parsed = raw;
        try { parsed = raw ? JSON.parse(raw) : null; } catch (_) {}
        resolve({ status: res.statusCode, data: parsed });
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout (${timeoutMs}ms): ${urlStr}`)); });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function reqRenderWithColdStartRetry(urlStr, method = 'GET', body = null) {
  let res = await reqJson(urlStr, method, body, {}, 45000);
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    await new Promise((r) => setTimeout(r, 3000));
    res = await reqJson(urlStr, method, body, {}, 45000);
  }
  return res;
}

async function runFieldScenariosAudit(opts = {}) {
  const skipRender = Boolean(opts.skipRender || process.argv.includes('--skip-render') || process.env.SKIP_RENDER === '1');

  console.log(`\n============================================================`);
  console.log(`🚛 STAGE 4: EXTENDED FIELD API, GPS, IDEMPOTENCY & RENDER AUDIT`);
  console.log(`============================================================`);

  const backup = fs.existsSync(VJS_STORE_PATH) ? fs.readFileSync(VJS_STORE_PATH, 'utf8') : null;
  const results = [];
  const assertCheck = (name, ok, detail = '') => {
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? '✅' : '❌'} [${name}] ${detail}`);
  };

  try {
    const runId = 'QA-FIELD-' + Date.now();
    const dbA = `family_99001${String(Date.now()).slice(-4)}`;
    const dbB = `family_99002${String(Date.now()).slice(-4)}`;

    // --- F1: OTP Edge Cases & Device Replacement ---
    const badPair = await reqJson(`${VJS_URL}/api/v1/device/pair`, 'POST', {
      pairing_code: 'REC-000000',
      android_id: `dev-bad-${runId}`,
      device_model: 'Test Phone'
    });
    assertCheck('F1.1 Invalid OTP rejected 401', badPair.status === 401, `HTTP ${badPair.status}`);

    const otpRes = await reqJson(`${VJS_URL}/api/v1/ops/pairing-code`, 'POST', {
      db_id: dbA,
      empresa_nombre: `[QA-AUTO] Empresa A ${runId}`,
      empresa_rnc: '131000111',
      colaborador: { id: `col-a-${runId}`, nombre: `[QA-AUTO] Chofer Alfa`, telefono: '8095551111' }
    });
    assertCheck('F1.2 Issue valid OTP', otpRes.status === 200 && /^REC-\d{6}$/.test(otpRes.data.pairing_code), `code=${otpRes.data?.pairing_code}`);

    const android1 = `hw-alpha-1-${runId}`.slice(0, 32);
    const pair1 = await reqJson(`${VJS_URL}/api/v1/device/pair`, 'POST', {
      pairing_code: otpRes.data.pairing_code,
      android_id: android1,
      device_model: 'Samsung Galaxy A54 Field'
    });
    assertCheck('F1.3 Pair Device 1 with valid OTP', pair1.status === 200 && Boolean(pair1.data.api_key), `device_id=${pair1.data?.device_id}`);
    const key1 = pair1.data.api_key;

    const replayOtp = await reqJson(`${VJS_URL}/api/v1/device/pair`, 'POST', {
      pairing_code: otpRes.data.pairing_code,
      android_id: `hw-replay-${runId}`.slice(0, 32),
      device_model: 'Replay Phone'
    });
    assertCheck('F1.4 Single-use OTP replay rejected 401', replayOtp.status === 401, `HTTP ${replayOtp.status}`);

    // Issue 2nd OTP for same colaborador -> Device 1 must auto-revoke
    const otpRes2 = await reqJson(`${VJS_URL}/api/v1/ops/pairing-code`, 'POST', {
      db_id: dbA,
      empresa_nombre: `[QA-AUTO] Empresa A ${runId}`,
      colaborador: { id: `col-a-${runId}`, nombre: `[QA-AUTO] Chofer Alfa` }
    });
    const android2 = `hw-alpha-2-${runId}`.slice(0, 32);
    const pair2 = await reqJson(`${VJS_URL}/api/v1/device/pair`, 'POST', {
      pairing_code: otpRes2.data.pairing_code,
      android_id: android2,
      device_model: 'Xiaomi Redmi Note 13 Field'
    });
    assertCheck('F1.5 Replacement Device 2 paired', pair2.status === 200 && Boolean(pair2.data.api_key), `device_id=${pair2.data?.device_id}`);
    const key2 = pair2.data.api_key;

    const dev1AfterReplace = await reqJson(`${VJS_URL}/api/v1/auth/sync`, 'POST', {}, {
      'X-Api-Key': key1,
      'X-Android-Id': android1
    });
    assertCheck(
      'F1.6 Old Device 1 auto-revoked with 403 DEVICE_REVOKED',
      dev1AfterReplace.status === 403 && dev1AfterReplace.data?.code === 'DEVICE_REVOKED',
      `HTTP ${dev1AfterReplace.status} code=${dev1AfterReplace.data?.code}`
    );

    // --- F2: Catalog Sync, Zero Price Leakage & Multi-Company Isolation ---
    await reqJson(`${VJS_URL}/api/v1/ops/catalogs/sync`, 'POST', {
      db_id: dbA,
      empresa_nombre: `[QA-AUTO] Empresa A ${runId}`,
      materiales: [
        { id: 'm-cu', code: 'CU01', name: '[QA-AUTO] Cobre Brillante', unit: 'kg', precio_referencia_oficina: 310.50, activo: true },
        { id: 'm-old', code: 'OLD1', name: '[QA-AUTO] Material Inactivo', unit: 'kg', precio_referencia_oficina: 99.99, activo: false }
      ],
      clientes: [
        { id: 'c-1', nombre_comercial: '[QA-AUTO] Cliente Norte SRL', rnc_cedula: '131999888', activo: true }
      ]
    });
    await reqJson(`${VJS_URL}/api/v1/ops/catalogs/sync`, 'POST', {
      db_id: dbB,
      empresa_nombre: `[QA-AUTO] Empresa B Secreta`,
      materiales: [{ id: 'm-b', code: 'SECB', name: 'MATERIAL_SECRETO_EMPRESA_B', unit: 'kg', precio_referencia_oficina: 999, activo: true }],
      clientes: [{ id: 'c-b', nombre_comercial: 'CLIENTE_SECRETO_EMPRESA_B', activo: true }]
    });

    const syncRes = await reqJson(`${VJS_URL}/api/v1/auth/sync`, 'POST', {}, {
      'X-Api-Key': key2,
      'X-Android-Id': android2
    });
    const syncStr = JSON.stringify(syncRes.data || {});
    const noPriceLeak = !syncStr.includes('precio_referencia') && !syncStr.includes('310.5') && !syncStr.includes('priceBuy') && !syncStr.includes('priceSell');
    const noCrossTenant = !syncStr.includes('EMPRESA_B');
    const mats = syncRes.data?.catalogos?.materiales || syncRes.data?.materiales || [];
    const clients = syncRes.data?.catalogos?.clientes || syncRes.data?.clientes || [];
    const activeMat = mats.find((m) => m.nombre.includes('Cobre Brillante'));
    const inactiveMat = mats.find((m) => m.nombre.includes('Material Inactivo'));
    const activeClient = clients.find((c) => c.nombre_comercial.includes('Cliente Norte'));

    assertCheck('F2.1 Catalog sync zero confidential price leak', syncRes.status === 200 && noPriceLeak, `mats=${mats.length}, clients=${clients.length}`);
    assertCheck('F2.2 Multi-company strict isolation', noCrossTenant, 'zero Empresa B data leaked');
    assertCheck('F2.3 Inactive material flag propagated', Boolean(inactiveMat && inactiveMat.activo === false), `inactiveMat=${inactiveMat?.id}`);

    // --- F3: GPS Field Telemetry Edge Cases ---
    const hdr2 = { 'X-Api-Key': key2, 'X-Android-Id': android2 };
    const nullIsland = await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 0, longitude: 0, accuracy: 5, speed: 0, battery_level: 90, gps_enabled: true, is_mock: false
    }, hdr2);
    assertCheck('F3.1 Null Island (0,0) filtered/rejected', nullIsland.status === 400 || nullIsland.data?.ignored === true || nullIsland.data?.accepted === false, `HTTP ${nullIsland.status}`);

    const badAcc = await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.486, longitude: -69.931, accuracy: 250, speed: 5, battery_level: 88, gps_enabled: true, is_mock: false
    }, hdr2);
    assertCheck('F3.2 Low accuracy (>150m) flagged/filtered from route history', badAcc.status === 400 || badAcc.data?.history_recorded === false, `HTTP ${badAcc.status}`);

    const zeroAcc = await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.486, longitude: -69.931, accuracy: 0, speed: 0, battery_level: 88, gps_enabled: true, is_mock: false
    }, hdr2);
    assertCheck('F3.3 Zero accuracy (<=0) filtered/rejected', zeroAcc.status === 400 || zeroAcc.data?.ignored === true || zeroAcc.data?.accepted === false, `HTTP ${zeroAcc.status}`);

    await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.486100, longitude: -69.931200, accuracy: 8.5, speed: 0, battery_level: 85, gps_enabled: true, is_mock: false
    }, hdr2);
    const countAfterFix1 = JSON.parse(fs.readFileSync(VJS_STORE_PATH, 'utf8')).tracking_ubicaciones.filter((t) => t.dispositivo_id === pair2.data.device_id).length;

    await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.486120, longitude: -69.931210, accuracy: 7.2, speed: 0, battery_level: 84, gps_enabled: true, is_mock: false
    }, hdr2);
    const countAfterStatic = JSON.parse(fs.readFileSync(VJS_STORE_PATH, 'utf8')).tracking_ubicaciones.filter((t) => t.dispositivo_id === pair2.data.device_id).length;

    const fixMoved = await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.487200, longitude: -69.931200, accuracy: 6.0, speed: 12.4, battery_level: 12, gps_enabled: true, is_mock: true
    }, hdr2);
    const countAfterMoved = JSON.parse(fs.readFileSync(VJS_STORE_PATH, 'utf8')).tracking_ubicaciones.filter((t) => t.dispositivo_id === pair2.data.device_id).length;

    assertCheck('F3.4 Haversine <15m skips history bloat', countAfterFix1 === 1 && countAfterStatic === 1, `counts: fix1=${countAfterFix1}, static=${countAfterStatic}`);
    assertCheck('F3.5 Haversine >=15m logs history + Mock GPS & low battery', fixMoved.status === 200 && countAfterMoved === 2, `movedCount=${countAfterMoved}`);

    const fleetLive = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const devRow = (fleetLive.data?.devices || []).find((d) => d.android_id === android2);
    assertCheck(
      'F3.6 Ops fleet reflects CONECTADO, is_mock=true, battery=12',
      Boolean(devRow && devRow.estado_conexion === 'CONECTADO' && devRow.is_mock_location === true && devRow.battery_level === 12),
      `estado=${devRow?.estado_conexion}, mock=${devRow?.is_mock_location}, bat=${devRow?.battery_level}`
    );

    const shiftEnd = await reqJson(`${VJS_URL}/api/v1/telemetry/shift-end`, 'POST', {
      latitude: 18.487200, longitude: -69.931200, accuracy: 6, battery_level: 11
    }, hdr2);
    const fleetOff = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const devOff = (fleetOff.data?.devices || []).find((d) => d.android_id === android2);
    assertCheck('F3.7 Shift-end transitions to FUERA_DE_TURNO', shiftEnd.status === 200 && devOff?.estado_conexion === 'FUERA_DE_TURNO', `estado=${devOff?.estado_conexion}`);

    // --- F4: Field Bitácoras Mock Block + Batch, Idempotency, Inactive Alert, Ops Audit Trail ---
    const mockBlockRes = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [{ client_record_uuid: crypto.randomUUID(), material_id: activeMat.id, cliente_origen_id: activeClient.id, peso_kg: 10 }]
    }, hdr2);
    assertCheck(
      'F4.0 Mock GPS blocks bitacora upload with 403 MOCK_GPS_DETECTED',
      mockBlockRes.status === 403 && mockBlockRes.data?.code === 'MOCK_GPS_DETECTED',
      `HTTP ${mockBlockRes.status} code=${mockBlockRes.data?.code}`
    );

    const resumeFix = await reqJson(`${VJS_URL}/api/v1/telemetry/location`, 'POST', {
      latitude: 18.487200, longitude: -69.931200, accuracy: 6.0, speed: 4.0, battery_level: 75, gps_enabled: true, is_mock: false
    }, hdr2);
    assertCheck('F4.0b Valid non-mock GPS fix resumes route (en_turno=true)', resumeFix.status === 200 && resumeFix.data?.en_turno === true, `HTTP ${resumeFix.status}`);

    const u1 = crypto.randomUUID();
    const u2 = crypto.randomUUID();
    const uBad = crypto.randomUUID();
    const batchRes = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [
        { client_record_uuid: u1, material_id: activeMat.id, cliente_origen_id: activeClient.id, peso_kg: 145.75, latitud_captura: 18.4872, longitud_captura: -69.9312, precision_gps: 6, notas: '[QA-AUTO] Carga cobre ruta norte' },
        { client_record_uuid: u2, material_id: inactiveMat.id, cliente_origen_id: activeClient.id, peso_kg: 32.5, latitud_captura: 18.4872, longitud_captura: -69.9312, precision_gps: 8, notas: '[QA-AUTO] Material dado de baja offline' },
        { client_record_uuid: uBad, material_id: activeMat.id, cliente_origen_id: activeClient.id, peso_kg: -5, latitud_captura: 18.4872, longitud_captura: -69.9312, precision_gps: 8, notas: 'Peso invalido' }
      ]
    }, hdr2);
    assertCheck(
      'F4.1 Batch accepts valid & inactive-alert entries, rejects peso<=0',
      batchRes.status === 200 &&
      (batchRes.data?.synced_uuids || []).includes(u1) &&
      (batchRes.data?.synced_uuids || []).includes(u2) &&
      !(batchRes.data?.synced_uuids || []).includes(uBad),
      `synced=${(batchRes.data?.synced_uuids || []).length}, rejected=${(batchRes.data?.rejected || []).length}`
    );

    const replayBatch = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [{ client_record_uuid: u1, material_id: activeMat.id, cliente_origen_id: activeClient.id, peso_kg: 145.75 }]
    }, hdr2);
    assertCheck('F4.2 UUID idempotency ignores duplicate replay', replayBatch.status === 200 && (replayBatch.data?.duplicates_ignored || []).includes(u1), `dups=${(replayBatch.data?.duplicates_ignored || []).length}`);

    const fleetBits = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const b1 = (fleetBits.data?.bitacoras || []).find((b) => b.client_record_uuid === u1);
    const b2 = (fleetBits.data?.bitacoras || []).find((b) => b.client_record_uuid === u2);
    assertCheck('F4.3 Inactive catalog entry flagged alerta_catalogo_inactivo=true', Boolean(b1 && !b1.alerta_catalogo_inactivo && b2 && b2.alerta_catalogo_inactivo === true), `b1=${b1?.alerta_catalogo_inactivo}, b2=${b2?.alerta_catalogo_inactivo}`);

    const badUpdate = await reqJson(`${VJS_URL}/api/v1/ops/bitacora/update`, 'POST', { id: b1.id, peso_kg: 150 });
    assertCheck('F4.4 Ops update without motivo_ajuste rejected 400', badUpdate.status === 400, `HTTP ${badUpdate.status}`);

    const goodUpdate = await reqJson(`${VJS_URL}/api/v1/ops/bitacora/update`, 'POST', { id: b1.id, peso_kg: 150.25, motivo_ajuste: 'Ajuste balanza certificada' });
    assertCheck('F4.5 Ops update with motivo_ajuste marks AJUSTADO', goodUpdate.status === 200 && goodUpdate.data?.entry?.estado_registro === 'AJUSTADO', `estado=${goodUpdate.data?.entry?.estado_registro}`);

    const annulRes = await reqJson(`${VJS_URL}/api/v1/ops/bitacora/annul`, 'POST', { id: b2.id, motivo_ajuste: 'Material descontinuado' });
    assertCheck('F4.6 Ops annul marks ANULADO', annulRes.status === 200 && annulRes.data?.entry?.estado_registro === 'ANULADO', `estado=${annulRes.data?.entry?.estado_registro}`);

    const replayAnnulled = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [{ client_record_uuid: u2, material_id: inactiveMat.id, cliente_origen_id: activeClient.id, peso_kg: 32.5 }]
    }, hdr2);
    assertCheck('F4.7 Replay of annulled UUID blocked via duplicates_ignored', replayAnnulled.status === 200 && (replayAnnulled.data?.duplicates_ignored || []).includes(u2), `dups=${(replayAnnulled.data?.duplicates_ignored || []).length}`);

    // --- F4.8..F4.11: New Field Features (Multi-Unit, Custom Material, Route Expenses, Collection Points & Company Lookup) ---
    const uUnit = crypto.randomUUID();
    const uCustom = crypto.randomUUID();
    const multiUnitRes = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [
        { client_record_uuid: uUnit, material_id: activeMat.id, cliente_origen_id: activeClient.id, cantidad: 100, unidad: 'lb', notas: '[QA-AUTO] Pesaje en libras' },
        { client_record_uuid: uCustom, material_id: '__CUSTOM__', material_nombre_custom: '[QA-AUTO] Bronce Industrial Nuevo', cliente_origen_id: activeClient.id, cantidad: 12, unidad: 'pacas', notas: '[QA-AUTO] Material no existente en catalogo' }
      ]
    }, hdr2);
    const fleetAfterNew = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const bUnit = (fleetAfterNew.data?.bitacoras || []).find((b) => b.client_record_uuid === uUnit);
    const bCustom = (fleetAfterNew.data?.bitacoras || []).find((b) => b.client_record_uuid === uCustom);
    assertCheck('F4.8 Multi-unit (lb -> kg conversion) accepted', multiUnitRes.status === 200 && bUnit && bUnit.unidad_medida === 'lb' && bUnit.cantidad === 100 && Math.abs(bUnit.peso_kg - 45.36) < 0.05, `unit=${bUnit?.unidad_medida}, qty=${bUnit?.cantidad}, kg=${bUnit?.peso_kg}`);
    assertCheck('F4.9 Custom material not in catalog accepted with es_material_nuevo=true', Boolean(bCustom && bCustom.es_material_nuevo === true && bCustom.unidad_medida === 'pacas' && bCustom.material_nombre.includes('Bronce Industrial')), `mat=${bCustom?.material_nombre}, unit=${bCustom?.unidad_medida}`);

    // Field Route Expenses (INSERT-only + UUID idempotency + Ops Accept)
    const expUuid = crypto.randomUUID();
    const expRes = await reqJson(`${VJS_URL}/api/v1/egreso/entry`, 'POST', {
      entries: [{ client_record_uuid: expUuid, categoria: 'Combustible', concepto: '[QA-AUTO] Gasoil Ruta Norte', monto: 1850.5, metodo_pago: 'Efectivo', notas: 'Recibo QA' }]
    }, hdr2);
    const expReplay = await reqJson(`${VJS_URL}/api/v1/egreso/entry`, 'POST', {
      entries: [{ client_record_uuid: expUuid, categoria: 'Combustible', concepto: '[QA-AUTO] Gasoil Ruta Norte', monto: 1850.5 }]
    }, hdr2);
    const fleetExp = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const expRow = (fleetExp.data?.egresos_campo || []).find((e) => e.client_record_uuid === expUuid);
    const expAcc = expRow ? await reqJson(`${VJS_URL}/api/v1/ops/egreso/accept`, 'POST', { id: expRow.id }) : { status: 0 };
    assertCheck('F4.10 Field route expenses INSERT-only + idempotency + Ops accept',
      expRes.status === 200 && (expRes.data?.synced_uuids || []).includes(expUuid) &&
      (expReplay.data?.duplicates_ignored || []).includes(expUuid) &&
      expAcc.status === 200 && expAcc.data?.entry?.estado_aprobacion === 'ACEPTADA',
      `expId=${expRow?.id}, estado=${expAcc.data?.entry?.estado_aprobacion}`);

    // Collection Points: Ops Create -> Field Sync -> Ops Notify -> Field Complete
    const cpCreate = await reqJson(`${VJS_URL}/api/v1/ops/collection-points`, 'POST', {
      db_id: dbA,
      nombre: '[QA-AUTO] Centro Acopio Zona Oriental',
      direccion: 'Av. Charles de Gaulle #45, Santo Domingo Este',
      telefono: '8095559999',
      correo: 'acopio@qa.do',
      latitud: 18.512345,
      longitud: -69.823456,
      fecha_programada: new Date().toISOString().slice(0, 10),
      hora_programada: '10:30',
      frecuencia: 'DIARIA',
      notas: 'Portón azul'
    });
    const syncPts = await reqJson(`${VJS_URL}/api/v1/auth/sync`, 'POST', {}, hdr2);
    const syncedPt = (syncPts.data?.puntos_recoleccion || []).find((p) => p.id === cpCreate.data?.punto?.id);
    const cpNotify = syncedPt ? await reqJson(`${VJS_URL}/api/v1/ops/collection-points/notify`, 'POST', { id: syncedPt.id, message: 'Pasar ahora' }) : { status: 0 };
    const cpDone = syncedPt ? await reqJson(`${VJS_URL}/api/v1/collection-points/complete`, 'POST', { id: syncedPt.id }, hdr2) : { status: 0 };
    assertCheck('F4.11 Collection Points Ops -> Field Sync -> Notify -> Complete',
      cpCreate.status === 200 && Boolean(syncedPt) && cpNotify.status === 200 && cpDone.status === 200 && cpDone.data?.punto?.estado === 'COMPLETADO',
      `ptId=${syncedPt?.id}, estado=${cpDone.data?.punto?.estado}`);

    // Company Full Lookup (DGII + OSM RD)
    const compLookup = await reqJson(`${VJS_URL}/api/v1/company/lookup?rnc=101010632`, 'GET');
    assertCheck('F4.12 /api/v1/company/lookup enriches name, address, phone & email',
      compLookup.status === 200 && compLookup.data?.found === true && Boolean(compLookup.data?.name) && Boolean(compLookup.data?.address),
      `name=${compLookup.data?.name}, phone=${compLookup.data?.phone}, email=${compLookup.data?.email}`);

    // Remembered Pairing Code Check (/api/v1/device/check-code)
    const chkPaired = await reqJson(`${VJS_URL}/api/v1/device/check-code`, 'POST', {
      pairing_code: otpRes2.data.pairing_code,
      android_id: android2
    });
    const chkInvalid = await reqJson(`${VJS_URL}/api/v1/device/check-code`, 'POST', {
      pairing_code: 'REC-000000',
      android_id: android2
    });
    assertCheck('F4.13 /api/v1/device/check-code remembers active device code & rejects invalid',
      chkPaired.status === 200 && chkPaired.data?.valid === true && chkPaired.data?.status === 'ALREADY_PAIRED' &&
      chkInvalid.status === 200 && chkInvalid.data?.valid === false,
      `paired=${chkPaired.data?.status}, invalid=${chkInvalid.data?.valid}`);

    // Ops Settings Toggle: require_field_confirmation = false -> Field auto-saves directly to DB (no Ops confirm needed)
    const setAutoOff = await reqJson(`${VJS_URL}/api/v1/ops/company-settings`, 'POST', {
      db_id: dbA,
      require_field_confirmation: false
    });
    const autoBitUuid = `qa-auto-bit-${Date.now()}`;
    const autoBitRes = await reqJson(`${VJS_URL}/api/v1/bitacora/entry`, 'POST', {
      entries: [{ client_record_uuid: autoBitUuid, material_id: activeMat.id, cliente_origen_id: activeClient.id, cantidad: 20, unidad: 'kg', peso_kg: 20, notas: 'Envío directo sin confirmación' }]
    }, hdr2);
    const autoExpUuid = `qa-auto-exp-${Date.now()}`;
    const autoExpRes = await reqJson(`${VJS_URL}/api/v1/egreso/entry`, 'POST', {
      entries: [{ client_record_uuid: autoExpUuid, categoria: 'Peaje', concepto: '[QA-AUTO] Peaje Directo BD', monto: 200 }]
    }, hdr2);
    const fleetAfterAuto = await reqJson(`${VJS_URL}/api/v1/ops/fleet?db_id=${encodeURIComponent(dbA)}`, 'GET');
    const autoBitRow = (fleetAfterAuto.data?.bitacoras || []).find((b) => b.client_record_uuid === autoBitUuid);
    const autoExpRow = (fleetAfterAuto.data?.egresos_campo || []).find((e) => e.client_record_uuid === autoExpUuid);
    // Restore default require_field_confirmation = true
    await reqJson(`${VJS_URL}/api/v1/ops/company-settings`, 'POST', { db_id: dbA, require_field_confirmation: true });
    assertCheck('F4.14 Ops require_field_confirmation=false auto-accepts Field bitácoras & egresos directly to DB',
      setAutoOff.status === 200 && setAutoOff.data?.require_field_confirmation === false &&
      autoBitRes.status === 200 && autoBitRes.data?.auto_saved_to_db === true && autoBitRow?.estado_aprobacion === 'ACEPTADA' && autoBitRow?.auto_aprobada === true &&
      autoExpRes.status === 200 && autoExpRes.data?.auto_saved_to_db === true && autoExpRow?.estado_aprobacion === 'ACEPTADA' && autoExpRow?.auto_aprobada === true &&
      fleetAfterAuto.data?.empresa_settings?.require_field_confirmation === false,
      `bitEstado=${autoBitRow?.estado_aprobacion}, expEstado=${autoExpRow?.estado_aprobacion}`);

    // --- F5: Company Suspension -> 403 DEVICE_REVOKED ---
    const susp = await reqJson(`${VJS_URL}/api/v1/ops/company-status`, 'POST', { db_id: dbA, activo: false });
    const afterSusp = await reqJson(`${VJS_URL}/api/v1/auth/sync`, 'POST', {}, hdr2);
    assertCheck('F5.1 Suspended company triggers 403 DEVICE_REVOKED on Field', susp.status === 200 && afterSusp.status === 403 && afterSusp.data?.code === 'DEVICE_REVOKED', `HTTP ${afterSusp.status} code=${afterSusp.data?.code}`);

    // --- F6: Render Cloud Production Non-Destructive Verification ---
    if (!skipRender) {
      const renderHealth = await reqRenderWithColdStartRetry(`${RENDER_BASE}/api/v1/health?keepalive=1`, 'GET');
      const renderChat = await reqRenderWithColdStartRetry(`${RENDER_BASE}/api/chat`, 'POST', { message: 'hola' });
      assertCheck(
        'F6.1 Render production /api/v1/health?keepalive=1 OK',
        renderHealth.status === 200 &&
        renderHealth.data?.status === 'ok' &&
        renderHealth.data?.cloud_persistence?.hydrated === true &&
        renderHealth.data?.cloud_persistence?.supabase_keepalive_ok === true,
        JSON.stringify(renderHealth.data?.cloud_persistence || renderHealth.status)
      );
      assertCheck(
        'F6.2 Render production /api/chat OK',
        renderChat.status === 200 && Boolean(renderChat.data?.ok),
        `HTTP ${renderChat.status}`
      );
    } else {
      console.log('⏭️  [F6] Skipped Render cloud check (--skip-render).');
    }

    const failed = results.filter((r) => !r.ok);
    console.log(`\nFIELD SCENARIOS SUMMARY: ${results.length - failed.length}/${results.length} PASSED`);
    return { ok: failed.length === 0, passed: results.length - failed.length, total: results.length, failed };
  } finally {
    if (backup !== null) {
      fs.writeFileSync(VJS_STORE_PATH, backup, 'utf8');
      try {
        const restored = JSON.parse(backup);
        const protectedOk = (restored.empresas || []).some((e) => String(e.id) === String(PROTECTED_FAMILY_ID) && e.activo === true);
        console.log(`🧹 Restored vjs_gateway_store.json cleanly (protected company ${PROTECTED_FAMILY_ID} intact=${protectedOk}).`);
      } catch (_) {
        console.log('🧹 Restored vjs_gateway_store.json cleanly.');
      }
    }
  }
}

if (require.main === module) {
  runFieldScenariosAudit()
    .then((res) => { if (!res.ok) process.exitCode = 1; })
    .catch((err) => {
      console.error('❌ Field Scenarios Audit failed:', err);
      process.exitCode = 1;
    });
}

module.exports = { runFieldScenariosAudit };

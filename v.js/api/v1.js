/* ============================================================================
   API RESTful v1 – SUBSISTEMA RECIMINSA OPS & RECIMINSA FIELD (Versión 2.0)
   Implementa al 100% la Especificación Consolidada y Blindada para Producción:
   - Sección 2.1: Pairing OTP con vigencia estricta de 15 min, SHA-256 (64 hex),
     revocación automática de equipos previos y UPSERT por android_id.
   - Sección 2.2: Cabeceras exclusivas X-Api-Key + X-Android-Id, retorno reactivo
     de nombre_empleado y sincronización diferencial (last_sync_at) sin precios.
   - Sección 3: Telemetría 10s (0.1 Hz), filtro Null Island (0,0), accuracy > 0,
     optimización histórica Haversine >= 15m o >= 5 min, y cierre de jornada (/shift-end).
   - Sección 4: Detección de desconexión inmune a Clock Drift (60s en reloj servidor)
     y 3 estados (CONECTADO, DESCONECTADO, FUERA_DE_TURNO).
   - Sección 5: Bitácora INSERT-only por lotes (hasta 50), aislamiento multi-empresa
     compuesto (id, empresa_id), tolerancia alerta_catalogo_inactivo y auditoría AJUSTADO/ANULADO.
   - Sección 6: Middleware de Seguridad Tripartita (403 { code: "DEVICE_REVOKED" }).
   ============================================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'vjs_gateway_store.json');

// Credenciales Supabase exclusivas del Backend Ops (CERO exposición a Reciminsa Field)
const DEFAULT_SUPABASE_URL = Buffer.from('aHR0cHM6Ly93a3Fnc3ByZ3p0cXhtb3ZvamV3dS5zdXBhYmFzZS5jbw==', 'base64').toString('utf8');
const DEFAULT_SUPABASE_KEY = Buffer.from('c2JfcHVibGlzaGFibGVfTXE2bUV4NXFTSXh2Nm12dF9ETmFFd19OVGVVSUZQdg==', 'base64').toString('utf8');

const SUPABASE_URL = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || DEFAULT_SUPABASE_KEY;

// Catálogo base de respaldo cuando una empresa aún no ha creado códigos propios
const DEFAULT_RECYCLING_MATERIALS = [
  { code: 'CART', nombre: 'Cartón Corrugado', categoria: 'Fibras', unidad_medida: 'kg', precio_referencia_oficina: 4.50 },
  { code: 'PLAS', nombre: 'Plástico PET Cristal', categoria: 'Plásticos', unidad_medida: 'kg', precio_referencia_oficina: 12.00 },
  { code: 'VIDRIO', nombre: 'Vidrio Clasificado', categoria: 'Vidrio', unidad_medida: 'kg', precio_referencia_oficina: 2.00 },
  { code: 'ALUM', nombre: 'Aluminio Limpio', categoria: 'Metales No Ferrosos', unidad_medida: 'kg', precio_referencia_oficina: 45.00 },
  { code: 'COBR', nombre: 'Cobre de Primera', categoria: 'Metales No Ferrosos', unidad_medida: 'kg', precio_referencia_oficina: 220.00 },
  { code: 'HIER', nombre: 'Chatarra de Hierro', categoria: 'Metales', unidad_medida: 'kg', precio_referencia_oficina: 8.00 },
  { code: 'PAPE', nombre: 'Papel Blanco Archivo', categoria: 'Fibras', unidad_medida: 'kg', precio_referencia_oficina: 5.50 },
  { code: 'ELEC', nombre: 'Residuos Electrónicos (RAEE)', categoria: 'Electrónicos', unidad_medida: 'kg', precio_referencia_oficina: 35.00 }
];

const _lastSupabaseCatalogSyncByDb = new Map();

// ============================================================================
// UTILIDADES CRIPTOGRÁFICAS, GEOESPACIALES Y PERSISTENCIA ATÓMICA
// ============================================================================

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function deriveEmpresaId(dbId, familyId = null) {
  if (familyId && /^\d+$/.test(String(familyId))) {
    return Number(familyId);
  }
  const str = String(dbId || 'default');
  if (str === 'default') return 1;
  const digits = str.replace(/\D+/g, '');
  if (digits.length > 0 && digits.length <= 15) {
    return Number(digits);
  }
  const hash = crypto.createHash('md5').update(str).digest();
  return (hash.readUInt32BE(0) % 900000000) + 100000000;
}

function parseAdminNumericId(rawAdminId) {
  if (rawAdminId === undefined || rawAdminId === null || rawAdminId === '') return null;
  if (typeof rawAdminId === 'number' && Number.isFinite(rawAdminId)) return Math.trunc(rawAdminId);
  const str = String(rawAdminId).trim();
  if (/^\d+$/.test(str)) return Number(str);
  const hash = crypto.createHash('md5').update(str).digest();
  return (hash.readUInt32BE(0) % 900000000) + 100000000;
}

// Fórmula Haversine en metros (Sección 3.3: Desplazamiento >= 15 metros)
function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function createEmptyStore() {
  return {
    version: '2.0.0-v.js',
    counters: {
      colaborador: 1,
      material: 1,
      cliente: 101,
      dispositivo: 1,
      tracking: 1,
      bitacora: 1
    },
    empresas: [],
    colaboradores: [],
    materiales: [],
    clientes: [],
    dispositivos_campo: [],
    tracking_ubicaciones: [],
    bitacoras: []
  };
}

const CLOUD_STORE_ID = (process.env.GATEWAY_STORE_CLOUD_ID || 'vjs_gateway_store_v2').trim();
const CLOUD_STORE_ENABLED =
  process.env.DISABLE_CLOUD_STORE !== '1' &&
  process.env.DISABLE_SUPABASE_SYNC !== '1' &&
  Boolean(SUPABASE_URL && SUPABASE_KEY);
const MAX_TRACKING_POINTS = Math.max(500, Number(process.env.MAX_TRACKING_POINTS || 5000));

let _storeCache = null;
let _storeCacheMtimeMs = 0;
let _cloudHydrated = false;
let _cloudHydrationPromise = null;
let _cloudSaveTimer = null;
let _cloudSaveInFlight = null;
let _cloudSavePending = false;
let _cloudLastSyncAt = null;
let _cloudLastError = null;
let _cloudLastKeepaliveMs = 0;

function normalizeLoadedStore(parsed) {
  const base = createEmptyStore();
  return {
    ...base,
    ...(parsed && typeof parsed === 'object' ? parsed : {}),
    empresas: Array.isArray(parsed && parsed.empresas) ? parsed.empresas : [],
    colaboradores: Array.isArray(parsed && parsed.colaboradores) ? parsed.colaboradores : [],
    materiales: Array.isArray(parsed && parsed.materiales) ? parsed.materiales : [],
    clientes: Array.isArray(parsed && parsed.clientes) ? parsed.clientes : [],
    dispositivos_campo: Array.isArray(parsed && parsed.dispositivos_campo) ? parsed.dispositivos_campo : [],
    tracking_ubicaciones: Array.isArray(parsed && parsed.tracking_ubicaciones) ? parsed.tracking_ubicaciones : [],
    bitacoras: Array.isArray(parsed && parsed.bitacoras) ? parsed.bitacoras : [],
    counters: { ...base.counters, ...((parsed && parsed.counters) || {}) }
  };
}

function isStoreEffectivelyEmpty(store) {
  if (!store) return true;
  return (
    (!store.empresas || store.empresas.length === 0) &&
    (!store.colaboradores || store.colaboradores.length === 0) &&
    (!store.dispositivos_campo || store.dispositivos_campo.length === 0) &&
    (!store.bitacoras || store.bitacoras.length === 0)
  );
}

function writeStoreToLocalDisk(store) {
  if (!store) return;
  if (Array.isArray(store.tracking_ubicaciones) && store.tracking_ubicaciones.length > MAX_TRACKING_POINTS) {
    store.tracking_ubicaciones = store.tracking_ubicaciones.slice(-MAX_TRACKING_POINTS);
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const serialized = JSON.stringify(store, null, 2);
  const tmpFile = `${STORE_FILE}.tmp`;
  try {
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch (_) {
    fs.writeFileSync(STORE_FILE, serialized, 'utf8');
  }
  _storeCache = store;
  try {
    _storeCacheMtimeMs = fs.statSync(STORE_FILE).mtimeMs;
  } catch (_) {}
}

function loadStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      const stat = fs.statSync(STORE_FILE);
      if (_storeCache && stat.mtimeMs === _storeCacheMtimeMs) {
        return _storeCache;
      }
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      _storeCache = normalizeLoadedStore(parsed);
      _storeCacheMtimeMs = stat.mtimeMs;
      return _storeCache;
    }
  } catch (err) {
    console.warn('[API v1] Advertencia cargando store local, inicializando limpio:', err.message);
    if (_storeCache) return _storeCache;
  }
  _storeCache = createEmptyStore();
  writeStoreToLocalDisk(_storeCache);
  return _storeCache;
}

async function pushStoreSnapshotToCloud(store) {
  if (!CLOUD_STORE_ENABLED || !store) return false;
  const nowIso = new Date().toISOString();
  store._cloud_updated_at = store._cloud_updated_at || nowIso;
  const resp = await supabaseRestRequest(
    'POST',
    'user_data?on_conflict=id',
    {
      id: CLOUD_STORE_ID,
      data: store,
      updated_at: nowIso
    },
    { Prefer: 'resolution=merge-duplicates,return=minimal' }
  );
  if (resp.ok) {
    _cloudLastSyncAt = nowIso;
    _cloudLastError = null;
    return true;
  }
  _cloudLastError = `HTTP ${resp.status}`;
  console.warn(`[API v1] Advertencia sincronizando store a Supabase (${CLOUD_STORE_ID}): HTTP ${resp.status}`);
  return false;
}

async function runCloudSaveLoop() {
  if (_cloudSaveInFlight) {
    _cloudSavePending = true;
    return _cloudSaveInFlight;
  }
  _cloudSaveInFlight = (async () => {
    try {
      do {
        _cloudSavePending = false;
        if (_storeCache) {
          await pushStoreSnapshotToCloud(_storeCache);
        }
      } while (_cloudSavePending);
    } finally {
      _cloudSaveInFlight = null;
    }
  })();
  return _cloudSaveInFlight;
}

function scheduleCloudSave(delayMs = 500) {
  if (!CLOUD_STORE_ENABLED) return;
  if (_cloudSaveTimer) {
    clearTimeout(_cloudSaveTimer);
    _cloudSaveTimer = null;
  }
  _cloudSaveTimer = setTimeout(() => {
    _cloudSaveTimer = null;
    runCloudSaveLoop().catch(() => {});
  }, delayMs);
  if (typeof _cloudSaveTimer.unref === 'function') {
    _cloudSaveTimer.unref();
  }
}

async function flushCloudStore() {
  if (!CLOUD_STORE_ENABLED) return true;
  if (_cloudSaveTimer) {
    clearTimeout(_cloudSaveTimer);
    _cloudSaveTimer = null;
  }
  if (_storeCache) {
    await runCloudSaveLoop();
  }
  return _cloudLastError === null;
}

async function initCloudStore() {
  if (_cloudHydrated) return loadStore();
  if (_cloudHydrationPromise) return _cloudHydrationPromise;

  _cloudHydrationPromise = (async () => {
    const hadLocalFile = fs.existsSync(STORE_FILE);
    const localStore = loadStore();
    if (!CLOUD_STORE_ENABLED) {
      _cloudHydrated = true;
      return localStore;
    }

    try {
      const resp = await supabaseRestRequest(
        'GET',
        `user_data?id=eq.${encodeURIComponent(CLOUD_STORE_ID)}&select=data,updated_at&limit=1`
      );
      if (resp.ok && Array.isArray(resp.data) && resp.data.length > 0 && resp.data[0] && resp.data[0].data) {
        const cloudRow = resp.data[0];
        const cloudStore = normalizeLoadedStore(cloudRow.data);
        const cloudTs = new Date(cloudStore._cloud_updated_at || cloudRow.updated_at || 0).getTime();
        const localTs = new Date(localStore._cloud_updated_at || (hadLocalFile ? _storeCacheMtimeMs : 0)).getTime();

        const shouldUseCloud =
          !hadLocalFile ||
          isStoreEffectivelyEmpty(localStore) ||
          (!isStoreEffectivelyEmpty(cloudStore) && cloudTs > localTs);

        if (shouldUseCloud) {
          cloudStore._cloud_updated_at = cloudStore._cloud_updated_at || cloudRow.updated_at || new Date().toISOString();
          writeStoreToLocalDisk(cloudStore);
          _cloudLastSyncAt = cloudRow.updated_at || new Date().toISOString();
          _cloudLastError = null;
          console.log(`[API v1] Store hidratado desde Supabase (${CLOUD_STORE_ID}): ${cloudStore.dispositivos_campo.length} dispositivos, ${cloudStore.bitacoras.length} bitacoras.`);
        } else if (!isStoreEffectivelyEmpty(localStore)) {
          localStore._cloud_updated_at = new Date().toISOString();
          writeStoreToLocalDisk(localStore);
          await pushStoreSnapshotToCloud(localStore);
          console.log(`[API v1] Store local más reciente sincronizado hacia Supabase (${CLOUD_STORE_ID}).`);
        }
      } else if (resp.ok && !isStoreEffectivelyEmpty(localStore)) {
        localStore._cloud_updated_at = new Date().toISOString();
        writeStoreToLocalDisk(localStore);
        await pushStoreSnapshotToCloud(localStore);
        console.log(`[API v1] Store inicial respaldado en Supabase (${CLOUD_STORE_ID}).`);
      } else if (!resp.ok) {
        _cloudLastError = `HTTP ${resp.status}`;
      }
    } catch (err) {
      _cloudLastError = err.message || 'cloud_init_error';
      console.warn('[API v1] Error hidratando store desde Supabase (usando disco local):', _cloudLastError);
    } finally {
      _cloudHydrated = true;
      _cloudHydrationPromise = null;
    }

    return loadStore();
  })();

  return _cloudHydrationPromise;
}

function saveStore(store = _storeCache, options = {}) {
  if (!store) return;
  try {
    store._cloud_updated_at = new Date().toISOString();
    writeStoreToLocalDisk(store);
    if (options.skipCloud !== true) {
      const delayMs = typeof options.cloudDelayMs === 'number' ? options.cloudDelayMs : 450;
      scheduleCloudSave(delayMs);
    }
  } catch (err) {
    console.error('[API v1] Error guardando store local:', err.message);
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key, X-Android-Id'
  });
  res.end(JSON.stringify(payload));
}

// ============================================================================
// GESTIÓN MULTI-EMPRESA Y CATÁLOGOS EN EL GATEWAY (Sección 2.2 y Sección 7)
// ============================================================================

function ensureEmpresaRecord(store, dbId, empresaId, companyInfo = {}) {
  const nowIso = new Date().toISOString();
  let empresa = store.empresas.find((e) => e.id === empresaId || e.db_id === dbId);

  const nombreComercial = String(
    companyInfo.empresa_nombre ||
    companyInfo.nombre_comercial ||
    companyInfo.companyName ||
    (empresa && empresa.nombre_comercial) ||
    'RECIMINSA S.R.L.'
  ).trim();

  const defaultRnc = `RNC-${empresaId}`;
  const rnc = String(
    companyInfo.empresa_rnc ||
    companyInfo.rnc ||
    (empresa && empresa.rnc) ||
    defaultRnc
  ).trim();

  if (empresa) {
    empresa.db_id = dbId || empresa.db_id;
    if (companyInfo.empresa_nombre || companyInfo.nombre_comercial || companyInfo.companyName) {
      empresa.nombre_comercial = nombreComercial;
    }
    if (companyInfo.empresa_rnc || companyInfo.rnc) {
      empresa.rnc = rnc;
    }
    if (companyInfo.activo !== undefined) {
      empresa.activo = Boolean(companyInfo.activo);
    }
    return empresa;
  }

  empresa = {
    id: empresaId,
    db_id: dbId || 'default',
    nombre_comercial: nombreComercial,
    rnc,
    activo: companyInfo.activo !== false,
    created_at: nowIso
  };
  store.empresas.push(empresa);
  return empresa;
}

function ensureDefaultCatalogsForCompany(store, dbId, empresaId) {
  ensureEmpresaRecord(store, dbId, empresaId);
  const nowIso = new Date().toISOString();
  let changed = false;

  const companyMats = store.materiales.filter((m) => m.empresa_id === empresaId);
  if (companyMats.length === 0) {
    DEFAULT_RECYCLING_MATERIALS.forEach((dm) => {
      store.materiales.push({
        id: store.counters.material++,
        empresa_id: empresaId,
        db_id: dbId,
        external_id: `mat-default-${dm.code.toLowerCase()}`,
        code: dm.code,
        nombre: dm.nombre,
        categoria: dm.categoria,
        unidad_medida: dm.unidad_medida,
        precio_referencia_oficina: dm.precio_referencia_oficina,
        precio_referencia: dm.precio_referencia_oficina,
        activo: true,
        created_at: nowIso,
        updated_at: nowIso
      });
    });
    changed = true;
  }

  // Garantizar al menos un punto/cliente general por empresa para cumplir FK compuesta NOT NULL (cliente_origen_id, empresa_id)
  const companyClients = store.clientes.filter((c) => c.empresa_id === empresaId);
  if (companyClients.length === 0) {
    store.clientes.push({
      id: store.counters.cliente++,
      empresa_id: empresaId,
      db_id: dbId,
      external_id: `cli-general-${empresaId}`,
      nombre_comercial: 'Punto de Recolección General',
      rnc_cedula: '',
      direccion: 'Ruta Operativa General',
      contacto_nombre: 'Recepción Almacén',
      telefono: '',
      activo: true,
      created_at: nowIso,
      updated_at: nowIso
    });
    changed = true;
  }

  if (changed) saveStore(store);
}

// Formatea catálogos para Reciminsa Field excluyendo estrictamente precios confidenciales (Sección 2.2.5)
function buildFieldCatalogPayload(store, empresaId, lastSyncAtRaw = null) {
  const hasDifferentialSync = Boolean(lastSyncAtRaw);
  const lastSyncMs = hasDifferentialSync ? new Date(lastSyncAtRaw).getTime() : 0;
  const validSince = hasDifferentialSync && !isNaN(lastSyncMs) && lastSyncMs > 0 ? lastSyncMs : 0;

  const materiales = store.materiales
    .filter((m) => m.empresa_id === empresaId)
    .filter((m) => {
      if (validSince > 0) {
        return new Date(m.updated_at || m.created_at).getTime() >= validSince;
      }
      return true;
    })
    .map((m) => ({
      id: m.id,
      nombre: m.nombre,
      categoria: m.categoria || 'Reciclables',
      unidad_medida: m.unidad_medida || 'kg',
      activo: m.activo !== false
    }));

  const clientes = store.clientes
    .filter((c) => c.empresa_id === empresaId)
    .filter((c) => {
      if (validSince > 0) {
        return new Date(c.updated_at || c.created_at).getTime() >= validSince;
      }
      return true;
    })
    .map((c) => ({
      id: c.id,
      nombre_comercial: c.nombre_comercial,
      rnc_cedula: c.rnc_cedula || '',
      direccion: c.direccion || '',
      contacto_nombre: c.contacto_nombre || '',
      telefono: c.telefono || '',
      activo: c.activo !== false
    }));

  return { materiales, clientes };
}

function upsertCompanyCatalogsInStore(store, dbId, empresaId, catalogs = {}) {
  ensureEmpresaRecord(store, dbId, empresaId, catalogs);
  const nowIso = new Date().toISOString();
  const preciosMap = catalogs.precios && typeof catalogs.precios === 'object' ? catalogs.precios : {};

  // 1. Materiales (con soporte de baja diferencial activo: false cuando se elimina en Ops)
  if (Array.isArray(catalogs.materiales)) {
    const incomingExtIds = new Set();
    const incomingCodes = new Set();

    catalogs.materiales.forEach((m) => {
      if (!m) return;
      const extId = String(m.id || m.external_id || m.code || '').trim();
      const code = String(m.code || '').trim().toUpperCase();
      const nombre = String(m.name || m.nombre || code || '').trim();
      if (!nombre) return;

      if (extId) incomingExtIds.add(extId);
      if (code) incomingCodes.add(code);

      const priceObj = code && preciosMap[code] ? preciosMap[code] : null;
      const refPrice =
        m.precio_referencia_oficina !== undefined ? Number(m.precio_referencia_oficina) :
        m.precio_referencia !== undefined ? Number(m.precio_referencia) :
        m.purchase !== undefined ? Number(m.purchase) :
        m.priceBuy !== undefined ? Number(m.priceBuy) :
        priceObj && priceObj.purchase !== undefined ? Number(priceObj.purchase) :
        null;

      let existing = store.materiales.find(
        (x) => x.empresa_id === empresaId && (
          (extId && x.external_id === extId) ||
          (code && x.code === code) ||
          x.nombre.toLowerCase() === nombre.toLowerCase()
        )
      );

      const nextActive = m.activo !== false;

      if (existing) {
        existing.db_id = dbId;
        existing.nombre = nombre;
        if (code) existing.code = code;
        existing.categoria = m.categoria || m.category || existing.categoria || 'General';
        existing.unidad_medida = m.unidad_medida || m.unit || existing.unidad_medida || 'kg';
        if (refPrice !== null && !isNaN(refPrice)) {
          existing.precio_referencia_oficina = refPrice;
          existing.precio_referencia = refPrice;
        }
        existing.activo = nextActive;
        existing.updated_at = nowIso;
      } else {
        const defaultMatch = DEFAULT_RECYCLING_MATERIALS.find((d) => d.code === code);
        const resolvedPrice = (refPrice !== null && !isNaN(refPrice))
          ? refPrice
          : (defaultMatch ? defaultMatch.precio_referencia_oficina : 5.00);

        store.materiales.push({
          id: store.counters.material++,
          empresa_id: empresaId,
          db_id: dbId,
          external_id: extId || `mat-${store.counters.material}`,
          code: code || '',
          nombre,
          categoria: m.categoria || m.category || (defaultMatch ? defaultMatch.categoria : 'Reciclables'),
          unidad_medida: m.unidad_medida || m.unit || 'kg',
          precio_referencia_oficina: resolvedPrice,
          precio_referencia: resolvedPrice,
          activo: nextActive,
          created_at: nowIso,
          updated_at: nowIso
        });
      }
    });

    // Si Ops envía su lista maestra no vacía y tenía materiales propios que fueron dados de baja en Ops, marcarlos activo = false sin borrarlos
    if (catalogs.full_replace_materiales === true && catalogs.materiales.length > 0) {
      store.materiales.forEach((x) => {
        if (x.empresa_id === empresaId && !String(x.external_id || '').startsWith('mat-default-')) {
          const stillPresent =
            (x.external_id && incomingExtIds.has(x.external_id)) ||
            (x.code && incomingCodes.has(x.code));
          if (!stillPresent && x.activo !== false) {
            x.activo = false;
            x.updated_at = nowIso;
          }
        }
      });
    }
  }

  // Actualizar precios de oficina si llegaron aparte en preciosMap
  Object.entries(preciosMap).forEach(([codeKey, pObj]) => {
    if (!pObj || typeof pObj !== 'object') return;
    const code = String(pObj.code || codeKey || '').toUpperCase();
    const purchase = Number(pObj.purchase);
    if (!code || isNaN(purchase)) return;
    const mat = store.materiales.find((x) => x.empresa_id === empresaId && x.code === code);
    if (mat) {
      mat.precio_referencia_oficina = purchase;
      mat.precio_referencia = purchase;
      mat.updated_at = nowIso;
    }
  });

  // 2. Clientes
  if (Array.isArray(catalogs.clientes)) {
    const incomingClientExtIds = new Set();

    catalogs.clientes.forEach((c) => {
      if (!c) return;
      const extId = String(c.id || c.external_id || '').trim();
      const nombreComercial = String(c.nombre_comercial || c.name || c.company || '').trim();
      if (!nombreComercial) return;

      if (extId) incomingClientExtIds.add(extId);

      const rnc = String(c.rnc_cedula || c.nit || c.rnc || '').trim();
      const direccion = String(c.direccion || c.address || '').trim();
      const contacto = String(c.contacto_nombre || c.contact || '').trim();
      const telefono = String(c.telefono || c.phone || c.contact || '').trim();

      let existing = store.clientes.find(
        (x) => x.empresa_id === empresaId && (
          (extId && x.external_id === extId) ||
          (rnc && x.rnc_cedula === rnc) ||
          x.nombre_comercial.toLowerCase() === nombreComercial.toLowerCase()
        )
      );

      const nextActive = c.activo !== false;

      if (existing) {
        existing.db_id = dbId;
        existing.nombre_comercial = nombreComercial;
        existing.rnc_cedula = rnc;
        existing.direccion = direccion;
        existing.contacto_nombre = contacto;
        existing.telefono = telefono;
        existing.activo = nextActive;
        existing.updated_at = nowIso;
      } else {
        store.clientes.push({
          id: store.counters.cliente++,
          empresa_id: empresaId,
          db_id: dbId,
          external_id: extId || `cli-${store.counters.cliente}`,
          nombre_comercial: nombreComercial,
          rnc_cedula: rnc,
          direccion,
          contacto_nombre: contacto,
          telefono,
          activo: nextActive,
          created_at: nowIso,
          updated_at: nowIso
        });
      }
    });

    if (catalogs.full_replace_clientes === true && catalogs.clientes.length > 0) {
      store.clientes.forEach((x) => {
        if (x.empresa_id === empresaId && !String(x.external_id || '').startsWith('cli-general-')) {
          if (x.external_id && !incomingClientExtIds.has(x.external_id) && x.activo !== false) {
            x.activo = false;
            x.updated_at = nowIso;
          }
        }
      });
    }
  }

  // 3. Colaboradores
  if (Array.isArray(catalogs.colaboradores)) {
    catalogs.colaboradores.forEach((col) => {
      if (!col) return;
      upsertSingleColaborador(store, dbId, empresaId, col);
    });
  }
}

function upsertSingleColaborador(store, dbId, empresaId, col) {
  const nowIso = new Date().toISOString();
  const extId = String(col.id || col.external_id || col.code || '').trim();
  const nombre = String(col.nombre || col.name || '').trim();
  if (!nombre) return null;

  const telefono = String(col.telefono || col.mobile || col.phone || '').trim();
  const activo = col.estado_activo !== undefined
    ? Boolean(col.estado_activo)
    : String(col.status || 'ACTIVO').toUpperCase() === 'ACTIVO';

  let existing = store.colaboradores.find(
    (x) => x.empresa_id === empresaId && (
      (extId && x.external_id === extId) ||
      x.nombre.toLowerCase() === nombre.toLowerCase()
    )
  );

  if (existing) {
    existing.db_id = dbId;
    existing.nombre = nombre;
    if (extId) existing.external_id = extId;
    if (col.code) existing.code = col.code;
    if (telefono) existing.telefono = telefono;
    if (col.cedula) existing.cedula = col.cedula;
    if (col.cargo || col.role) existing.cargo = col.cargo || col.role;
    existing.estado_activo = activo;
    existing.updated_at = nowIso;
    return existing;
  }

  const created = {
    id: store.counters.colaborador++,
    empresa_id: empresaId,
    db_id: dbId,
    external_id: extId || `colab-${store.counters.colaborador}`,
    code: col.code || '',
    nombre,
    telefono,
    cedula: col.cedula || '',
    cargo: col.cargo || col.role || 'Operador de Campo',
    estado_activo: activo,
    // Sección 2.1.1: Solo se almacena pairing_code_hash (64 hex SHA-256) y pairing_expires_at
    pairing_code_hash: null,
    pairing_expires_at: null,
    created_at: nowIso,
    updated_at: nowIso
  };
  store.colaboradores.push(created);
  return created;
}

// ============================================================================
// PUENTE SUPABASE (SOLO BACKEND OPS - NUNCA EXPUESTO A RECIMINSA FIELD)
// ============================================================================

function supabaseRestRequest(method, endpointPath, bodyObj = null, extraHeaders = {}) {
  return new Promise((resolve) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return resolve({ ok: false, status: 0, data: null });

    const target = new URL(`${SUPABASE_URL}/rest/v1/${endpointPath.replace(/^\/+/, '')}`);
    const payloadStr = bodyObj ? JSON.stringify(bodyObj) : null;

    const options = {
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + target.search,
      method,
      timeout: 10000,
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        ...extraHeaders
      }
    };

    if (payloadStr) {
      options.headers['Content-Length'] = Buffer.byteLength(payloadStr);
    }

    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = raw ? JSON.parse(raw) : null; } catch (_) { parsed = raw; }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: parsed });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 408, data: null });
    });
    req.on('error', () => resolve({ ok: false, status: 0, data: null }));

    if (payloadStr) req.write(payloadStr);
    req.end();
  });
}

async function hydrateCompanyCatalogsFromSupabase(store, dbId, force = false) {
  if (!dbId || dbId === 'default') return;
  const lastSync = _lastSupabaseCatalogSyncByDb.get(dbId) || 0;
  if (!force && Date.now() - lastSync < 20000) return;
  _lastSupabaseCatalogSyncByDb.set(dbId, Date.now());

  try {
    const encodedId = encodeURIComponent(dbId);
    const resp = await supabaseRestRequest('GET', `user_data?id=eq.${encodedId}&select=data&limit=1`);
    if (resp.ok && Array.isArray(resp.data) && resp.data.length > 0 && resp.data[0].data) {
      const userData = resp.data[0].data;
      const parseKey = (suffix, fallback) => {
        const raw = userData[`${dbId}_${suffix}`] ?? userData[suffix];
        if (!raw) return fallback;
        if (typeof raw === 'string') {
          try { return JSON.parse(raw); } catch (_) { return fallback; }
        }
        return raw;
      };

      const materiales = parseKey('recim_material_codes', []);
      const clientes = parseKey('recim_clients', []);
      const precios = parseKey('recim_market_prices', {});
      const colaboradores = parseKey('recim_collaborators', []);
      const settings = parseKey('recim_settings', {});

      const empresaId = deriveEmpresaId(dbId);
      upsertCompanyCatalogsInStore(store, dbId, empresaId, {
        empresa_nombre: settings && (settings.companyName || settings.businessName),
        empresa_rnc: settings && (settings.companyRnc || settings.rnc),
        materiales,
        clientes,
        precios,
        colaboradores
      });
      saveStore(store);
    }
  } catch (_) {}
}

async function syncAcceptedBitacoraToSupabaseTable(entry) {
  if (process.env.DISABLE_SUPABASE_SYNC === '1') return;
  try {
    await supabaseRestRequest(
      'POST',
      'bitacora_recogida?on_conflict=client_record_uuid',
      {
        client_record_uuid: entry.client_record_uuid,
        empresa_id: entry.empresa_id || 1,
        colaborador_id: entry.colaborador_id,
        dispositivo_id: entry.dispositivo_id,
        material_id: entry.material_id,
        cliente_origen_id: entry.cliente_origen_id,
        peso_kg: entry.peso_kg,
        latitud_captura: entry.latitud_captura,
        longitud_captura: entry.longitud_captura,
        precision_gps: entry.precision_gps,
        alerta_catalogo_inactivo: Boolean(entry.alerta_catalogo_inactivo),
        origen_registro: entry.origen_registro || 'CAMPO',
        estado_registro: entry.estado_registro || 'REGISTRADO',
        modificado_por_admin_id: entry.modificado_por_admin_id || null,
        motivo_ajuste: entry.motivo_ajuste || null,
        notas: entry.notas || '',
        timestamp_captura: entry.timestamp_captura,
        sincronizado_at: entry.sincronizado_at
      },
      { 'Prefer': 'resolution=merge-duplicates,return=minimal' }
    );
  } catch (_) {}
}

// Espejo asíncrono hacia tablas relacionales de Supabase (empresas, colaboradores, dispositivos_campo, tracking_ubicaciones)
// para que Reciminsa Ops reciba eventos Realtime y consulte vista_monitoreo_flota directamente en BD,
// mientras Reciminsa Field mantiene CERO acceso a la base de datos.
async function syncDeviceTelemetryToSupabaseTables(empresa, colaborador, device, historyRow = null) {
  if (process.env.DISABLE_SUPABASE_SYNC === '1') return;
  try {
    if (empresa) {
      await supabaseRestRequest(
        'POST',
        'empresas?on_conflict=id',
        {
          id: empresa.id,
          db_id: empresa.db_id || 'default',
          nombre_comercial: empresa.nombre_comercial || 'RECIMINSA S.R.L.',
          rnc: empresa.rnc || `RNC-${empresa.id}`,
          activo: empresa.activo !== false
        },
        { 'Prefer': 'resolution=merge-duplicates,return=minimal' }
      );
    }

    if (colaborador) {
      await supabaseRestRequest(
        'POST',
        'colaboradores?on_conflict=id',
        {
          id: colaborador.id,
          empresa_id: colaborador.empresa_id,
          external_id: colaborador.external_id || null,
          nombre: colaborador.nombre,
          cedula: colaborador.cedula || null,
          telefono: colaborador.telefono || '',
          estado_activo: colaborador.estado_activo !== false,
          pairing_code_hash: colaborador.pairing_code_hash || null,
          pairing_expires_at: colaborador.pairing_expires_at || null
        },
        { 'Prefer': 'resolution=merge-duplicates,return=minimal' }
      );
    }

    if (device) {
      await supabaseRestRequest(
        'POST',
        'dispositivos_campo?on_conflict=android_id',
        {
          id: device.id,
          empresa_id: device.empresa_id,
          colaborador_id: device.colaborador_id,
          android_id: device.android_id,
          device_model: device.device_model || 'Android',
          api_token_hash: device.api_token_hash,
          activo: device.activo !== false,
          en_turno: device.en_turno !== false,
          revoked_at: device.revoked_at || null,
          last_latitude: device.last_latitude,
          last_longitude: device.last_longitude,
          last_accuracy: device.last_accuracy,
          last_speed: device.last_speed,
          gps_enabled: device.gps_enabled !== false,
          is_mock_location: Boolean(device.is_mock_location),
          battery_level: device.battery_level ?? 100,
          last_seen_at: device.last_seen_at
        },
        { 'Prefer': 'resolution=merge-duplicates,return=minimal' }
      );
    }

    if (historyRow) {
      await supabaseRestRequest(
        'POST',
        'tracking_ubicaciones',
        {
          empresa_id: historyRow.empresa_id,
          dispositivo_id: historyRow.dispositivo_id,
          latitud: historyRow.latitud,
          longitud: historyRow.longitud,
          velocidad: historyRow.velocidad,
          precision_gps: historyRow.precision_gps,
          is_mock: Boolean(historyRow.is_mock),
          timestamp_gps: historyRow.timestamp_gps,
          received_at: historyRow.received_at
        },
        { 'Prefer': 'return=minimal' }
      );
    }
  } catch (_) {}
}

// ============================================================================
// SECCIÓN 6: MIDDLEWARE DE SEGURIDAD Y VALIDACIÓN TRIPARTITA EN LA API
// ============================================================================

function authenticateFieldDevice(req, store) {
  // 10. Presencia obligatoria de cabeceras estándar únicas: X-Api-Key y X-Android-Id
  const rawApiKey = String(req.headers['x-api-key'] || '').trim();
  const androidId = String(req.headers['x-android-id'] || '').trim();

  if (!rawApiKey || !androidId) {
    return {
      ok: false,
      status: 401,
      payload: {
        error: 'Cabeceras de autenticación X-Api-Key y X-Android-Id son obligatorias'
      }
    };
  }

  // 11. Verificación Criptográfica Cruzada: SHA256(X-Api-Key) + android_id simultáneos
  const tokenHash = sha256Hex(rawApiKey);
  const device = store.dispositivos_campo.find(
    (d) => d.api_token_hash === tokenHash && d.android_id === androidId
  );

  if (!device) {
    return {
      ok: false,
      status: 401,
      payload: {
        error: 'Credenciales de dispositivo inválidas o no coinciden con el hardware ANDROID_ID'
      }
    };
  }

  // 12. Verificación de Vigencia Tripartita: dispositivos_campo.activo, colaboradores.estado_activo y empresas.activo
  const colaborador = store.colaboradores.find(
    (c) => c.id === device.colaborador_id && c.empresa_id === device.empresa_id
  );
  const empresa = ensureEmpresaRecord(store, device.db_id, device.empresa_id);

  const deviceActive = device.activo === true && !device.revoked_at;
  const colabActive = Boolean(colaborador && colaborador.estado_activo === true);
  const empresaActive = Boolean(empresa && empresa.activo === true);

  if (!deviceActive || !colabActive || !empresaActive) {
    return {
      ok: false,
      status: 403,
      payload: {
        code: 'DEVICE_REVOKED',
        error: !deviceActive
          ? 'Dispositivo revocado por administración en Reciminsa Ops'
          : (!colabActive ? 'Colaborador dado de baja o inactivo' : 'Empresa suspendida o inactiva')
      }
    };
  }

  // 13. Inyección de Contexto Confiable leído exclusivamente desde BD/Store
  return {
    ok: true,
    empresa_id: empresa.id,
    colaborador_id: colaborador.id,
    dispositivo_id: device.id,
    nombre_empleado: colaborador.nombre,
    device,
    colaborador,
    empresa
  };
}

// ============================================================================
// GENERACIÓN DE CÓDIGO ALFANUMÉRICO DE VINCULACIÓN (Sección 2.1)
// ============================================================================

function generateUniquePairingCode(store) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const num = crypto.randomInt(100000, 999999);
    const code = `REC-${num}`;
    const hash = sha256Hex(code);
    const collision = store.colaboradores.some((c) => c.pairing_code_hash === hash);
    if (!collision) return code;
  }
  return `REC-${Date.now().toString().slice(-6)}`;
}

// ============================================================================
// ENRUTADOR PRINCIPAL /api/v1/*
// ============================================================================

async function handleApiV1Request(req, res, parsedUrl, body = {}) {
  await initCloudStore();
  const store = loadStore();
  const method = req.method.toUpperCase();
  const pathname = parsedUrl.pathname.replace(/\/+$/, '');

  // --------------------------------------------------------------------------
  // 0. HEALTHCHECK & KEEPALIVE (Render Free + Supabase Free 24/7)
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/v1/health') {
    const wantsKeepalive = parsedUrl.searchParams.get('keepalive') === '1';
    const sixHoursMs = 6 * 60 * 60 * 1000;
    let supabaseKeepaliveOk = null;
    if (CLOUD_STORE_ENABLED && (wantsKeepalive || Date.now() - _cloudLastKeepaliveMs > sixHoursMs)) {
      _cloudLastKeepaliveMs = Date.now();
      const pingResp = await supabaseRestRequest(
        'GET',
        `user_data?id=eq.${encodeURIComponent(CLOUD_STORE_ID)}&select=id,updated_at&limit=1`
      );
      supabaseKeepaliveOk = pingResp.ok;
      if (!pingResp.ok) _cloudLastError = `HTTP ${pingResp.status}`;
    }

    return sendJson(res, 200, {
      status: 'ok',
      version: '2.0.0',
      service: 'reciminsa-ops-field-gateway-vjs',
      server_time: new Date().toISOString(),
      cloud_persistence: {
        enabled: CLOUD_STORE_ENABLED,
        provider: CLOUD_STORE_ENABLED ? 'supabase:user_data' : 'local_disk_only',
        store_id: CLOUD_STORE_ID,
        hydrated: _cloudHydrated,
        last_sync_at: _cloudLastSyncAt,
        last_error: _cloudLastError,
        supabase_keepalive_ok: supabaseKeepaliveOk
      }
    });
  }

  // ==========================================================================
  // BLOQUE A: ENDPOINTS PARA RECIMINSA FIELD (CAMPO - INSERT-ONLY)
  // ==========================================================================

  // 1. POST /api/v1/device/pair (Sección 2.1: Validación Atómica, Dispositivo Único y UPSERT)
  if (method === 'POST' && pathname === '/api/v1/device/pair') {
    const pairingCode = String(body.pairing_code || '').trim().toUpperCase();
    const androidId = String(body.android_id || req.headers['x-android-id'] || '').trim();
    const deviceModel = String(body.device_model || 'Android Field Terminal').trim().substring(0, 100);

    if (!pairingCode || !androidId) {
      return sendJson(res, 400, {
        error: 'Se requieren pairing_code y android_id para vincular el dispositivo'
      });
    }

    const codeHash = sha256Hex(pairingCode);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const colab = store.colaboradores.find((c) => c.pairing_code_hash === codeHash);
    if (!colab) {
      return sendJson(res, 401, {
        error: 'Pairing Code inválido o ya fue utilizado'
      });
    }

    const expiresMs = colab.pairing_expires_at ? new Date(colab.pairing_expires_at).getTime() : 0;
    if (!expiresMs || expiresMs <= nowMs) {
      colab.pairing_code_hash = null;
      colab.pairing_expires_at = null;
      saveStore(store);
      return sendJson(res, 401, {
        error: 'El Pairing Code ha expirado (vigencia estricta de 15 minutos vencida).'
      });
    }

    const empresa = ensureEmpresaRecord(store, colab.db_id, colab.empresa_id);
    if (colab.estado_activo === false || empresa.activo === false) {
      return sendJson(res, 403, {
        code: 'DEVICE_REVOKED',
        error: 'El colaborador o la empresa asociada se encuentra inactiva en Reciminsa Ops'
      });
    }

    // 4.b Revocación automática de equipos previos del mismo colaborador (evita marcadores fantasma duplicados)
    // Mantiene api_token_hash del equipo viejo para que su siguiente request reciba 403 DEVICE_REVOKED y limpie sesión
    store.dispositivos_campo.forEach((d) => {
      if (d.colaborador_id === colab.id && d.android_id !== androidId && d.activo) {
        d.activo = false;
        d.en_turno = false;
        d.revoked_at = nowIso;
      }
    });

    // 4.e Emisión de api_key de alta entropía almacenando solo SHA256(api_key) (64 chars hex)
    const rawApiKey = `rec_live_${crypto.randomBytes(20).toString('hex')}`;
    const apiTokenHash = sha256Hex(rawApiKey);

    // 4.c Soporte de reinstalación (UPSERT por android_id)
    let device = store.dispositivos_campo.find((d) => d.android_id === androidId);
    if (device) {
      device.empresa_id = colab.empresa_id;
      device.db_id = colab.db_id;
      device.colaborador_id = colab.id;
      device.colaborador_external_id = colab.external_id;
      device.device_model = deviceModel;
      device.api_token_hash = apiTokenHash;
      device.activo = true;
      device.en_turno = true;
      device.revoked_at = null;
      device.last_sync_at = null;
      device.last_seen_at = nowIso;
    } else {
      device = {
        id: store.counters.dispositivo++,
        empresa_id: colab.empresa_id,
        db_id: colab.db_id,
        colaborador_id: colab.id,
        colaborador_external_id: colab.external_id,
        android_id: androidId,
        device_model: deviceModel,
        api_token_hash: apiTokenHash,
        activo: true,
        en_turno: true,
        revoked_at: null,
        last_sync_at: null,
        last_latitude: null,
        last_longitude: null,
        last_accuracy: null,
        last_speed: 0,
        gps_enabled: true,
        is_mock_location: false,
        battery_level: 100,
        last_seen_at: nowIso,
        created_at: nowIso
      };
      store.dispositivos_campo.push(device);
    }

    // 4.d Invalidación inmediata del código (pairing_code_hash = NULL, pairing_expires_at = NULL)
    colab.pairing_code_hash = null;
    colab.pairing_expires_at = null;
    colab.updated_at = nowIso;

    await hydrateCompanyCatalogsFromSupabase(store, colab.db_id, false);
    ensureDefaultCatalogsForCompany(store, colab.db_id, colab.empresa_id);
    const { materiales, clientes } = buildFieldCatalogPayload(store, colab.empresa_id, null);
    saveStore(store);

    syncDeviceTelemetryToSupabaseTables(empresa, colab, device, null).catch(() => {});

    return sendJson(res, 200, {
      ok: true,
      success: true,
      api_key: rawApiKey,
      device_id: device.id,
      empresa_id: colab.empresa_id,
      colaborador_id: colab.id,
      nombre_empleado: colab.nombre,
      server_time: nowIso,
      colaborador: {
        id: colab.id,
        nombre: colab.nombre,
        telefono: colab.telefono || '',
        empresa_id: colab.empresa_id,
        empresa_nombre: empresa.nombre_comercial
      },
      materiales,
      clientes
    });
  }

  // 2. POST /api/v1/auth/sync (Sección 2.2: Validación X-Api-Key + X-Android-Id y Catálogos Diferenciales)
  if (method === 'POST' && pathname === '/api/v1/auth/sync') {
    const auth = authenticateFieldDevice(req, store);
    if (!auth.ok) return sendJson(res, auth.status, auth.payload);

    const { device, colaborador, empresa } = auth;
    const dbId = device.db_id;
    const empresaId = empresa.id;

    await hydrateCompanyCatalogsFromSupabase(store, dbId, false);
    ensureDefaultCatalogsForCompany(store, dbId, empresaId);

    const rawSince =
      (body.last_sync_at !== undefined && body.last_sync_at !== null && body.last_sync_at !== '')
        ? body.last_sync_at
        : ((body.client_last_sync !== undefined && body.client_last_sync !== null && body.client_last_sync !== '')
            ? body.client_last_sync
            : ((body.updated_since !== undefined && body.updated_since !== null && body.updated_since !== '')
                ? body.updated_since
                : null));

    let effectiveSince = rawSince;
    if (rawSince && !device.last_sync_at) {
      const sinceMs = new Date(rawSince).getTime();
      const pairRefMs = new Date(device.last_seen_at || device.created_at || 0).getTime();
      if (!isNaN(sinceMs) && !isNaN(pairRefMs) && Math.abs(sinceMs - pairRefMs) <= 5000) {
        effectiveSince = null;
      }
    }

    const { materiales, clientes } = buildFieldCatalogPayload(store, empresaId, effectiveSince);
    const serverTimeIso = new Date().toISOString();
    device.last_sync_at = serverTimeIso;
    saveStore(store);

    return sendJson(res, 200, {
      authenticated: true,
      nombre_empleado: colaborador.nombre,
      server_time: serverTimeIso,
      colaborador: {
        id: colaborador.id,
        nombre: colaborador.nombre,
        telefono: colaborador.telefono || '',
        empresa_id: empresa.id,
        empresa_nombre: empresa.nombre_comercial
      },
      materiales,
      clientes
    });
  }

  // 3. POST /api/v1/telemetry/location (Sección 3.2 y 3.3: Ciclo 10s, Filtro Null Island y Anti-Explosión)
  if (method === 'POST' && pathname === '/api/v1/telemetry/location') {
    const auth = authenticateFieldDevice(req, store);
    if (!auth.ok) return sendJson(res, auth.status, auth.payload);

    const { device, colaborador } = auth;
    const lat = Number(body.latitude);
    const lng = Number(body.longitude);
    const accuracy = Number(body.accuracy);

    if (
      body.latitude === undefined || body.longitude === undefined ||
      isNaN(lat) || isNaN(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180
    ) {
      return sendJson(res, 400, { error: 'Coordenadas GPS fuera de rango WGS84 (±90 lat, ±180 lng)' });
    }

    // Sección 3.1 y 3.2: Rechazo estricto de Null Island (0.0, 0.0)
    if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) {
      return sendJson(res, 400, { error: 'Lectura GPS inválida descartada: Null Island (0.0, 0.0) no permitida' });
    }

    // Sección 3.2: accuracy requerido (> 0)
    if (body.accuracy === undefined || isNaN(accuracy) || accuracy <= 0) {
      return sendJson(res, 400, { error: 'El campo accuracy es obligatorio y debe ser mayor a 0 metros' });
    }

    if (typeof body.gps_enabled !== 'boolean' || typeof body.is_mock !== 'boolean') {
      return sendJson(res, 400, { error: 'Los campos booleanos gps_enabled e is_mock son obligatorios' });
    }

    const speed = body.speed !== undefined && !isNaN(Number(body.speed)) && Number(body.speed) >= 0
      ? Number(body.speed)
      : 0;
    const isMock = Boolean(body.is_mock);
    const gpsEnabled = Boolean(body.gps_enabled);
    const batteryLevel = body.battery_level !== undefined && !isNaN(Number(body.battery_level))
      ? Math.max(0, Math.min(100, Math.round(Number(body.battery_level))))
      : (device.battery_level ?? 100);

    // Sección 4.1: Reloj exclusivo del servidor para inmunidad contra Clock Drift
    const serverNowMs = Date.now();
    const serverNowIso = new Date(serverNowMs).toISOString();
    const timestampGps = body.timestamp_gps || serverNowIso;

    // Sección 3.1 y 3.2: Filtro de imprecisión (> 150m): mantiene heartbeat activo sin contaminar polilínea de ruta
    const lowAccuracyFiltered = accuracy > 150;

    // 3.3.1 UPDATE constante de estado actual en dispositivos_campo
    device.en_turno = true;
    if (!lowAccuracyFiltered || device.last_latitude === null || device.last_latitude === undefined) {
      device.last_latitude = lat;
      device.last_longitude = lng;
      device.last_accuracy = accuracy;
      device.last_speed = speed;
    }
    device.gps_enabled = gpsEnabled;
    device.is_mock_location = isMock;
    device.battery_level = batteryLevel;
    device.last_seen_at = serverNowIso;

    // 3.3.2 INSERT condicional en tracking_ubicaciones SOLO si precisión <= 150m y (desplazamiento >= 15m o >= 5 minutos)
    const devTracks = store.tracking_ubicaciones.filter((t) => t.dispositivo_id === device.id);
    const lastTrack = devTracks.length > 0 ? devTracks[devTracks.length - 1] : null;

    let shouldInsertHistory = false;
    if (!lowAccuracyFiltered) {
      if (!lastTrack) {
        shouldInsertHistory = true;
      } else {
        const distMeters = haversineMeters(lastTrack.latitud, lastTrack.longitud, lat, lng);
        const elapsedMs = serverNowMs - new Date(lastTrack.received_at).getTime();
        if (distMeters >= 15 || elapsedMs >= 5 * 60 * 1000) {
          shouldInsertHistory = true;
        }
      }
    }

    let insertedTrackRow = null;
    if (shouldInsertHistory) {
      insertedTrackRow = {
        id: store.counters.tracking++,
        empresa_id: device.empresa_id,
        dispositivo_id: device.id,
        latitud: lat,
        longitud: lng,
        velocidad: speed,
        precision_gps: accuracy,
        is_mock: isMock,
        timestamp_gps: timestampGps,
        received_at: serverNowIso
      };
      store.tracking_ubicaciones.push(insertedTrackRow);

      const sixtyDaysAgoMs = serverNowMs - 60 * 24 * 60 * 60 * 1000;
      if (store.tracking_ubicaciones.length > 5000) {
        store.tracking_ubicaciones = store.tracking_ubicaciones.filter(
          (t) => new Date(t.received_at).getTime() >= sixtyDaysAgoMs
        );
      }
    }

    saveStore(store);
    syncDeviceTelemetryToSupabaseTables(auth.empresa, colaborador, device, insertedTrackRow).catch(() => {});

    return sendJson(res, 200, {
      ok: true,
      nombre_empleado: colaborador.nombre,
      en_turno: true,
      server_time: serverNowIso,
      history_recorded: shouldInsertHistory,
      low_accuracy_filtered: lowAccuracyFiltered
    });
  }

  // 3.b POST /api/v1/telemetry/shift-end (Sección 3.1: Cierre explícito de jornada laboral -> FUERA_DE_TURNO)
  if (method === 'POST' && pathname === '/api/v1/telemetry/shift-end') {
    const auth = authenticateFieldDevice(req, store);
    if (!auth.ok) return sendJson(res, auth.status, auth.payload);

    const { device, colaborador } = auth;
    const serverNowIso = new Date().toISOString();

    if (body.latitude !== undefined && body.longitude !== undefined) {
      const lat = Number(body.latitude);
      const lng = Number(body.longitude);
      if (!isNaN(lat) && !isNaN(lng) && !(Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)) {
        device.last_latitude = lat;
        device.last_longitude = lng;
      }
    }

    device.en_turno = false;
    device.last_speed = 0;
    device.last_seen_at = serverNowIso;
    saveStore(store);
    syncDeviceTelemetryToSupabaseTables(auth.empresa, colaborador, device, null).catch(() => {});

    return sendJson(res, 200, {
      ok: true,
      nombre_empleado: colaborador.nombre,
      en_turno: false,
      server_time: serverNowIso
    });
  }

  // 4. POST /api/v1/bitacora/entry (Sección 5: Envío Individual y por Lotes hasta 50, Idempotente por Ítem)
  if (method === 'POST' && pathname === '/api/v1/bitacora/entry') {
    const auth = authenticateFieldDevice(req, store);
    if (!auth.ok) return sendJson(res, auth.status, auth.payload);

    const { device, colaborador, empresa } = auth;

    // Sección 3.1 y 5: Bloqueo estricto si el dispositivo reporta Mock GPS activo
    if (device.is_mock_location === true || body.is_mock === true) {
      return sendJson(res, 403, {
        code: 'MOCK_GPS_DETECTED',
        error: 'Subida de bitácoras bloqueada: desactiva las ubicaciones simuladas (Mock GPS) para continuar'
      });
    }

    const rawEntries = Array.isArray(body.entries) ? body.entries : [body];
    if (rawEntries.length === 0) {
      return sendJson(res, 400, { error: 'El arreglo entries está vacío' });
    }
    if (rawEntries.length > 50) {
      return sendJson(res, 400, { error: 'El tamaño máximo de lote permitido es de 50 registros por petición' });
    }

    const dbId = device.db_id;
    const empresaId = empresa.id;
    ensureDefaultCatalogsForCompany(store, dbId, empresaId);

    const serverSyncIso = new Date().toISOString();
    const syncedUuids = [];
    const duplicatesIgnored = [];
    const rejectedEntries = [];

    for (const item of rawEntries) {
      if (!item || typeof item !== 'object') continue;

      const clientUuid = String(item.client_record_uuid || '').trim();
      if (!clientUuid) {
        rejectedEntries.push({
          client_record_uuid: null,
          reason: 'MISSING_CLIENT_RECORD_UUID'
        });
        continue;
      }

      // Sección 5.3.8.a: Idempotencia estricta ON CONFLICT (client_record_uuid) DO NOTHING
      const existingRecord = store.bitacoras.find((b) => b.client_record_uuid === clientUuid);
      if (existingRecord) {
        duplicatesIgnored.push(clientUuid);
        continue;
      }

      if (item.is_mock === true) {
        rejectedEntries.push({
          client_record_uuid: clientUuid,
          reason: 'MOCK_GPS_ACTIVE'
        });
        continue;
      }

      const pesoKg = Number(item.peso_kg);
      if (isNaN(pesoKg) || pesoKg <= 0) {
        rejectedEntries.push({
          client_record_uuid: clientUuid,
          reason: 'INVALID_WEIGHT'
        });
        continue;
      }

      // Sección 5.1: Aislamiento Multi-Empresa mediante validación de claves compuestas (id, empresa_id)
      const matId = Number(item.material_id);
      const matObj = store.materiales.find((m) => m.id === matId && m.empresa_id === empresaId);
      if (!matObj) {
        rejectedEntries.push({
          client_record_uuid: clientUuid,
          reason: 'MATERIAL_NOT_IN_COMPANY'
        });
        continue;
      }

      let cliObj = null;
      if (item.cliente_origen_id !== undefined && item.cliente_origen_id !== null && item.cliente_origen_id !== '') {
        const cliId = Number(item.cliente_origen_id);
        cliObj = store.clientes.find((c) => c.id === cliId && c.empresa_id === empresaId);
        if (!cliObj) {
          rejectedEntries.push({
            client_record_uuid: clientUuid,
            reason: 'CLIENT_NOT_IN_COMPANY'
          });
          continue;
        }
      } else {
        cliObj = store.clientes.find((c) => c.empresa_id === empresaId);
      }

      // Sección 5.3.8.b: Tolerancia a catálogos desactivados en ruta -> alerta_catalogo_inactivo = TRUE
      const alertaCatalogoInactivo = (matObj.activo === false) || (cliObj && cliObj.activo === false);

      const latCaptura = item.latitud_captura !== undefined ? Number(item.latitud_captura)
        : (item.latitud !== undefined ? Number(item.latitud) : device.last_latitude);
      const lngCaptura = item.longitud_captura !== undefined ? Number(item.longitud_captura)
        : (item.longitud !== undefined ? Number(item.longitud) : device.last_longitude);
      const precisionGps = item.precision_gps !== undefined ? Number(item.precision_gps) : (device.last_accuracy || null);

      const refPrice = typeof matObj.precio_referencia_oficina === 'number'
        ? matObj.precio_referencia_oficina
        : (typeof matObj.precio_referencia === 'number' ? matObj.precio_referencia : 0);

      const newBitacora = {
        id: store.counters.bitacora++,
        client_record_uuid: clientUuid,
        empresa_id: empresaId,
        db_id: dbId,
        colaborador_id: colaborador.id,
        colaborador_external_id: colaborador.external_id,
        colaborador_nombre: colaborador.nombre,
        dispositivo_id: device.id,
        material_id: matObj.id,
        material_external_id: matObj.external_id || '',
        material_nombre: matObj.nombre,
        unidad_medida: matObj.unidad_medida || 'kg',
        precio_referencia: refPrice,
        precio_referencia_oficina: refPrice,
        cliente_origen_id: cliObj ? cliObj.id : null,
        cliente_external_id: cliObj ? (cliObj.external_id || '') : '',
        cliente_nombre: cliObj ? cliObj.nombre_comercial : 'Punto de Recolección General',
        peso_kg: +pesoKg.toFixed(2),
        latitud: !isNaN(latCaptura) ? latCaptura : null,
        longitud: !isNaN(lngCaptura) ? lngCaptura : null,
        latitud_captura: !isNaN(latCaptura) ? latCaptura : null,
        longitud_captura: !isNaN(lngCaptura) ? lngCaptura : null,
        precision_gps: !isNaN(precisionGps) ? precisionGps : null,
        alerta_catalogo_inactivo: Boolean(alertaCatalogoInactivo),
        origen_registro: 'CAMPO',
        estado_registro: 'REGISTRADO',
        modificado_por_admin_id: null,
        motivo_ajuste: null,
        notas: String(item.notas || '').trim(),
        timestamp_captura: item.timestamp_captura || serverSyncIso,
        sincronizado_at: serverSyncIso,
        estado_aprobacion: 'PENDIENTE',
        guardado_en_supabase: false,
        accepted_at: null
      };

      store.bitacoras.unshift(newBitacora);
      syncedUuids.push(clientUuid);
    }

    saveStore(store);

    return sendJson(res, 200, {
      ok: true,
      nombre_empleado: colaborador.nombre,
      synced_uuids: syncedUuids,
      duplicates_ignored: duplicatesIgnored,
      rejected_entries: rejectedEntries,
      sincronizado_at: serverSyncIso
    });
  }

  // ==========================================================================
  // BLOQUE B: ENDPOINTS ADMINISTRATIVOS PARA RECIMINSA OPS (CONSOLA OFICINA)
  // ==========================================================================

  // 5. GET /api/v1/ops/fleet?db_id=... (Equivalente en tiempo real a vista_monitoreo_flota + Bandeja Bitácoras)
  if (method === 'GET' && pathname === '/api/v1/ops/fleet') {
    const dbId = String(parsedUrl.searchParams.get('db_id') || 'default').trim();
    const serverNowMs = Date.now();
    const devicesOut = [];
    const pairedColabIds = new Set();

    const companyDevices = store.dispositivos_campo.filter(
      (d) => (dbId === 'default' ? true : d.db_id === dbId) && d.activo === true
    );

    companyDevices.forEach((d) => {
      const colab = store.colaboradores.find(
        (c) => c.id === d.colaborador_id && c.empresa_id === d.empresa_id
      );
      if (!colab || colab.estado_activo === false) return;

      pairedColabIds.add(d.colaborador_id);

      const lastSeenMs = d.last_seen_at ? new Date(d.last_seen_at).getTime() : null;
      // Sección 4.1: segundos_sin_senal calculado exclusivamente con reloj del servidor
      const segundosSinSenal = lastSeenMs !== null
        ? Math.max(0, Math.floor((serverNowMs - lastSeenMs) / 1000))
        : null;

      const enTurno = d.en_turno !== false;
      let estadoConexion = 'DESCONECTADO';
      if (!enTurno) {
        estadoConexion = 'FUERA_DE_TURNO';
      } else if (segundosSinSenal !== null && segundosSinSenal <= 60) {
        estadoConexion = 'CONECTADO';
      }

      const hasPendingOtp = Boolean(
        colab.pairing_code_hash &&
        colab.pairing_expires_at &&
        new Date(colab.pairing_expires_at).getTime() > serverNowMs
      );

      const recentTrack = store.tracking_ubicaciones
        .filter((t) => t.dispositivo_id === d.id)
        .slice(-50)
        .map((t) => ({
          latitud: t.latitud,
          longitud: t.longitud,
          velocidad: t.velocidad,
          received_at: t.received_at
        }));

      devicesOut.push({
        id: d.id,
        dispositivo_id: d.id,
        empresa_id: d.empresa_id,
        db_id: d.db_id,
        colaborador_id: colab.id,
        colaborador_external_id: colab.external_id || d.colaborador_external_id || '',
        nombre_empleado: colab.nombre,
        colaborador_nombre: colab.nombre,
        telefono: colab.telefono || '',
        is_paired: true,
        en_turno: enTurno,
        estado_conexion: estadoConexion,
        is_connected: estadoConexion === 'CONECTADO',
        segundos_sin_senal: segundosSinSenal,
        delta_seconds: segundosSinSenal,
        has_active_pairing: hasPendingOtp,
        pairing_expires_at: hasPendingOtp ? colab.pairing_expires_at : null,
        android_id: d.android_id,
        device_model: d.device_model,
        last_latitude: d.last_latitude,
        last_longitude: d.last_longitude,
        last_speed: d.last_speed || 0,
        last_accuracy: d.last_accuracy || 0,
        gps_enabled: d.gps_enabled !== false,
        is_mock_location: Boolean(d.is_mock_location),
        battery_level: d.battery_level ?? 100,
        last_seen_at: d.last_seen_at,
        recent_track: recentTrack
      });
    });

    // Colaboradores activos con código temporal vigente (pendientes de enlazar su celular)
    store.colaboradores
      .filter((c) => (dbId === 'default' ? true : c.db_id === dbId) && c.estado_activo !== false && !pairedColabIds.has(c.id))
      .forEach((c) => {
        const otpValid = Boolean(
          c.pairing_code_hash &&
          c.pairing_expires_at &&
          new Date(c.pairing_expires_at).getTime() > serverNowMs
        );
        if (otpValid) {
          devicesOut.push({
            id: `otp-${c.id}`,
            empresa_id: c.empresa_id,
            db_id: c.db_id,
            colaborador_id: c.id,
            colaborador_external_id: c.external_id || '',
            nombre_empleado: c.nombre,
            colaborador_nombre: c.nombre,
            telefono: c.telefono || '',
            is_paired: false,
            en_turno: false,
            estado_conexion: 'PENDIENTE_VINCULACION',
            is_connected: false,
            segundos_sin_senal: null,
            delta_seconds: null,
            has_active_pairing: true,
            pairing_expires_at: c.pairing_expires_at,
            android_id: null,
            device_model: null,
            last_latitude: null,
            last_longitude: null,
            gps_enabled: true,
            is_mock_location: false,
            battery_level: null,
            last_seen_at: null,
            recent_track: []
          });
        }
      });

    const companyBitacoras = store.bitacoras.filter(
      (b) => dbId === 'default' ? true : b.db_id === dbId
    );

    return sendJson(res, 200, {
      server_time: new Date(serverNowMs).toISOString(),
      db_id: dbId,
      devices: devicesOut,
      bitacoras: companyBitacoras
    });
  }

  // 6. POST /api/v1/ops/pairing-code (Sección 2.1.1: Vigencia estricta de 15 minutos, guarda solo SHA-256 64 hex)
  if (method === 'POST' && pathname === '/api/v1/ops/pairing-code') {
    const dbId = String(body.db_id || 'default').trim();
    const empresaId = deriveEmpresaId(dbId, body.family_id);
    // Vigencia estricta de 15 minutos según Sección 2.1.1 v2.0
    const ttlMinutes = 15;

    if (!body.colaborador || (!body.colaborador.nombre && !body.colaborador.name)) {
      return sendJson(res, 400, { error: 'Datos del colaborador requeridos para emitir un Pairing Code' });
    }

    ensureEmpresaRecord(store, dbId, empresaId, body);

    if (body.catalogs && typeof body.catalogs === 'object') {
      upsertCompanyCatalogsInStore(store, dbId, empresaId, {
        ...body.catalogs,
        empresa_nombre: body.empresa_nombre || body.catalogs.empresa_nombre,
        empresa_rnc: body.empresa_rnc || body.catalogs.empresa_rnc
      });
    }

    const colab = upsertSingleColaborador(store, dbId, empresaId, body.colaborador);
    if (!colab) {
      return sendJson(res, 400, { error: 'No se pudo registrar el colaborador en el catálogo operativo' });
    }
    if (colab.estado_activo === false) {
      return sendJson(res, 403, { error: 'No se puede emitir Pairing Code para un colaborador inactivo' });
    }

    const pairingCode = generateUniquePairingCode(store);
    const expiresAtIso = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

    // Sección 2.1.1: Almacena únicamente su hash SHA-256 (64 chars hex) y pairing_expires_at en colaboradores
    delete colab.pairing_code;
    colab.pairing_code_hash = sha256Hex(pairingCode);
    colab.pairing_expires_at = expiresAtIso;
    colab.updated_at = new Date().toISOString();

    ensureDefaultCatalogsForCompany(store, dbId, empresaId);
    saveStore(store);

    return sendJson(res, 200, {
      success: true,
      empresa_id: empresaId,
      colaborador_id: colab.id,
      pairing_code: pairingCode,
      pairing_expires_at: expiresAtIso,
      ttl_minutes: ttlMinutes
    });
  }

  // 7. POST /api/v1/ops/catalogs/sync (Sincronización en caliente de Materiales, Precios, Clientes y Colaboradores)
  if (method === 'POST' && pathname === '/api/v1/ops/catalogs/sync') {
    const dbId = String(body.db_id || 'default').trim();
    const empresaId = deriveEmpresaId(dbId, body.family_id);
    const incomingCatalogs = body.catalogs || body;
    upsertCompanyCatalogsInStore(store, dbId, empresaId, {
      ...incomingCatalogs,
      full_replace_materiales: Array.isArray(incomingCatalogs.materiales),
      full_replace_clientes: Array.isArray(incomingCatalogs.clientes)
    });
    saveStore(store);
    return sendJson(res, 200, { success: true, empresa_id: empresaId, synced_at: new Date().toISOString() });
  }

  // 8. POST /api/v1/ops/revoke-device (Sección 6.12: Revocación lógica inmediata -> dispara 403 DEVICE_REVOKED en Field)
  if (method === 'POST' && pathname === '/api/v1/ops/revoke-device') {
    const dbId = String(body.db_id || 'default').trim();
    const extId = String(body.colaborador_external_id || '').trim();
    const nowIso = new Date().toISOString();

    const colab = store.colaboradores.find(
      (c) => (dbId === 'default' ? true : c.db_id === dbId) &&
      (c.external_id === extId || String(c.id) === extId || c.code === extId)
    );

    let revokedCount = 0;
    if (colab) {
      colab.pairing_code_hash = null;
      colab.pairing_expires_at = null;
      store.dispositivos_campo.forEach((d) => {
        if (d.colaborador_id === colab.id && d.activo !== false) {
          d.activo = false;
          d.en_turno = false;
          d.revoked_at = nowIso;
          revokedCount++;
        }
      });
    } else if (extId) {
      store.dispositivos_campo.forEach((d) => {
        if (d.colaborador_external_id === extId && d.activo !== false) {
          d.activo = false;
          d.en_turno = false;
          d.revoked_at = nowIso;
          revokedCount++;
        }
      });
    }

    saveStore(store);
    return sendJson(res, 200, { success: true, revoked_devices: revokedCount, revoked_at: nowIso });
  }

  // 8.b POST /api/v1/ops/company-status (Activación / Suspensión / Destrucción de empresa para Vigencia Tripartita Sección 6.12)
  if (method === 'POST' && pathname === '/api/v1/ops/company-status') {
    const dbId = String(body.db_id || 'default').trim();
    const empresaId = body.empresa_id ? Number(body.empresa_id) : deriveEmpresaId(dbId, body.family_id);
    const empresa = ensureEmpresaRecord(store, dbId, empresaId, body);
    const nowIso = new Date().toISOString();
    if (body.activo !== undefined) {
      empresa.activo = Boolean(body.activo);
    }
    empresa.updated_at = nowIso;

    let revokedDevices = 0;
    if (empresa.activo === false || body.destroy === true) {
      const targetDbId = `family_${body.family_id || empresaId}`;
      (store.colaboradores || []).forEach((c) => {
        if (c.empresa_id === empresaId || c.db_id === dbId || c.db_id === targetDbId) {
          c.pairing_code_hash = null;
          c.pairing_expires_at = null;
          c.updated_at = nowIso;
          if (body.destroy === true) {
            c.activo = false;
            c.estado_activo = false;
          }
        }
      });
      (store.dispositivos_campo || []).forEach((d) => {
        if (d.empresa_id === empresaId || d.db_id === dbId || d.db_id === targetDbId) {
          if (d.activo !== false || d.en_turno !== false) {
            d.activo = false;
            d.en_turno = false;
            d.revoked_at = nowIso;
            revokedDevices++;
          }
        }
      });
    }

    saveStore(store);
    return sendJson(res, 200, { success: true, empresa, revoked_devices: revokedDevices });
  }

  // 9. POST /api/v1/ops/bitacora/accept (Aceptar bitácora en Ops -> autoriza guardado en Supabase)
  if (method === 'POST' && pathname === '/api/v1/ops/bitacora/accept') {
    const entryId = Number(body.id);
    const entry = store.bitacoras.find((b) => b.id === entryId);
    if (!entry) {
      return sendJson(res, 404, { error: 'Bitácora de campo no encontrada en bandeja' });
    }
    if (entry.estado_registro === 'ANULADO') {
      return sendJson(res, 400, { error: 'No se puede aceptar una bitácora previamente ANULADA' });
    }

    let wasAdjusted = entry.estado_registro === 'AJUSTADO';
    if (body.colaborador_nombre !== undefined && String(body.colaborador_nombre).trim() !== entry.colaborador_nombre) {
      entry.colaborador_nombre = String(body.colaborador_nombre).trim() || entry.colaborador_nombre;
      wasAdjusted = true;
    }
    if (body.cliente_nombre !== undefined && String(body.cliente_nombre).trim() !== entry.cliente_nombre) {
      entry.cliente_nombre = String(body.cliente_nombre).trim() || entry.cliente_nombre;
      wasAdjusted = true;
    }
    if (body.material_nombre !== undefined && String(body.material_nombre).trim() !== entry.material_nombre) {
      entry.material_nombre = String(body.material_nombre).trim() || entry.material_nombre;
      wasAdjusted = true;
    }
    if (body.peso_kg !== undefined && Number(body.peso_kg) > 0 && +Number(body.peso_kg).toFixed(2) !== entry.peso_kg) {
      entry.peso_kg = +Number(body.peso_kg).toFixed(2);
      wasAdjusted = true;
    }
    if (body.precio_referencia !== undefined && !isNaN(Number(body.precio_referencia))) {
      entry.precio_referencia = +Number(body.precio_referencia).toFixed(2);
      entry.precio_referencia_oficina = entry.precio_referencia;
    }
    if (body.notas !== undefined && String(body.notas).trim() !== entry.notas) {
      entry.notas = String(body.notas).trim();
      wasAdjusted = true;
    }

    if (wasAdjusted || body.motivo_ajuste) {
      entry.estado_registro = 'AJUSTADO';
      entry.modificado_por_admin_id = parseAdminNumericId(body.modificado_por_admin_id) || entry.modificado_por_admin_id || 1;
      entry.motivo_ajuste = String(body.motivo_ajuste || entry.motivo_ajuste || 'Ajuste administrativo previo a aceptación en Reciminsa Ops').trim();
    }

    entry.estado_aprobacion = 'ACEPTADA';
    entry.guardado_en_supabase = true;
    entry.accepted_at = new Date().toISOString();

    saveStore(store);
    syncAcceptedBitacoraToSupabaseTable(entry).catch(() => {});

    return sendJson(res, 200, { success: true, entry });
  }

  // 10. POST /api/v1/ops/bitacora/update (Sección 5.1: Cambiar a AJUSTADO con rastro de auditoría)
  if (method === 'POST' && pathname === '/api/v1/ops/bitacora/update') {
    const entryId = Number(body.id);
    const entry = store.bitacoras.find((b) => b.id === entryId);
    if (!entry) {
      return sendJson(res, 404, { error: 'Bitácora no encontrada' });
    }

    const motivo = String(body.motivo_ajuste || '').trim();
    if (!motivo) {
      return sendJson(res, 400, { error: 'Se requiere motivo_ajuste para auditar cualquier ajuste en Reciminsa Ops' });
    }

    if (body.colaborador_nombre !== undefined) entry.colaborador_nombre = String(body.colaborador_nombre).trim() || entry.colaborador_nombre;
    if (body.cliente_nombre !== undefined) entry.cliente_nombre = String(body.cliente_nombre).trim() || entry.cliente_nombre;
    if (body.material_nombre !== undefined) entry.material_nombre = String(body.material_nombre).trim() || entry.material_nombre;
    if (body.peso_kg !== undefined && Number(body.peso_kg) > 0) entry.peso_kg = +Number(body.peso_kg).toFixed(2);
    if (body.precio_referencia !== undefined && !isNaN(Number(body.precio_referencia))) {
      entry.precio_referencia = +Number(body.precio_referencia).toFixed(2);
      entry.precio_referencia_oficina = entry.precio_referencia;
    }
    if (body.notas !== undefined) entry.notas = String(body.notas).trim();

    entry.estado_registro = 'AJUSTADO';
    entry.modificado_por_admin_id = parseAdminNumericId(body.modificado_por_admin_id) || 1;
    entry.motivo_ajuste = motivo;

    saveStore(store);
    return sendJson(res, 200, { success: true, entry });
  }

  // 11. POST /api/v1/ops/bitacora/delete o /annul (Sección 5.1: Cambiar a ANULADO dejando rastro de auditoría e impidiendo replay del UUID)
  if (method === 'POST' && (pathname === '/api/v1/ops/bitacora/delete' || pathname === '/api/v1/ops/bitacora/annul')) {
    const entryId = Number(body.id);
    const entry = store.bitacoras.find((b) => b.id === entryId);
    if (!entry) {
      return sendJson(res, 404, { error: 'Bitácora no encontrada' });
    }

    entry.estado_registro = 'ANULADO';
    entry.estado_aprobacion = 'ANULADA';
    entry.guardado_en_supabase = false;
    entry.modificado_por_admin_id = parseAdminNumericId(body.modificado_por_admin_id) || 1;
    entry.motivo_ajuste = String(body.motivo_ajuste || 'Registro anulado por administración en Reciminsa Ops').trim();
    entry.annulled_at = new Date().toISOString();

    saveStore(store);
    return sendJson(res, 200, { success: true, entry });
  }

  return sendJson(res, 404, { error: `Ruta API v1 no encontrada: ${method} ${pathname}` });
}

module.exports = { handleApiV1Request, initCloudStore, flushCloudStore };

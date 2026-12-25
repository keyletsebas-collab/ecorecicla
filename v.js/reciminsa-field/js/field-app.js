/* ============================================================================
   FIELD-APP.JS – Cliente Operativo Móvil Reciminsa Field (Versión 2.0 Producción)
   - Application ID: do.reciminsa.field (Keystore independiente: reciminsa-field-release.jks)
   - CERO conexión a Supabase (sin SDK, sin URLs, sin credenciales de BD).
   - Cabeceras únicas estándar: X-Api-Key y X-Android-Id (Sección 2.2.4 y Sección 6).
   - Persistencia cifrada local: EncryptedSharedPreferences vía AndroidFieldBridge.
   - Sincronización diferencial de catálogos (last_sync_at) ocultando bajas (activo: false).
   - Telemetría 10s (0.1 Hz), filtro Null Island (0,0) e imprecisión > 150m, y cierre
     explícito de turno POST /api/v1/telemetry/shift-end ("Fuera de turno").
   - Cola Offline-First idempotente en lotes de hasta 50 registros (synced_uuids /
     duplicates_ignored) y auto-revocación inmediata ante 403 DEVICE_REVOKED.
   ============================================================================ */

const STORAGE_KEYS = {
  STATE: 'recim_field_vjs_device_state',
  CATALOGS: 'recim_field_vjs_catalogs',
  QUEUE: 'recim_field_vjs_offline_queue',
  HW_ID: 'recim_field_vjs_android_id',
  SHIFT_ACTIVE: 'recim_field_vjs_shift_active'
};

const MAX_BATCH_SIZE = 50;

let _telemetryTimer = null;
let _queueWorkerTimer = null;
let _geoWatchId = null;
let _wakeLockSentinel = null;
let _initialFallbackTelemetryTimer = null;
let _dispatchedRealFix = false;
let _hasValidRecentFix = false;
let _lastValidFixMs = 0;
let _fieldSyncAbortController = null;

function resolveFieldApiBase(state) {
  const isNativeShell =
    window.location.hostname === '0.0.0.1' ||
    window.location.hostname === '0.0.0.0' ||
    window.location.protocol === 'file:' ||
    window.location.protocol === 'capacitor:';
  if (!isNativeShell && window.location.protocol.startsWith('http')) {
    const fallbackOrigin = window.location.origin;
    const saved = (state && state.api_base ? String(state.api_base) : '').trim().replace(/\/+$/, '');
    if (!saved || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(saved)) {
      return fallbackOrigin;
    }
    return saved;
  }
  return (state && state.api_base ? String(state.api_base) : 'https://reciminsa-ops-api.onrender.com').trim().replace(/\/+$/, '');
}

let _lastPosition = {
  latitude: 18.486058,
  longitude: -69.931212,
  speed: 0,
  accuracy: 4.8,
  is_mock: false,
  gps_enabled: true
};
let _batteryLevel = 100;

// Generador UUID v4 criptográfico (Sección 5.3.7: client_record_uuid único en teléfono)
function generateUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function escapeFieldHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showFieldToast(msg) {
  const el = document.getElementById('field-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._hideTimeout);
  el._hideTimeout = setTimeout(() => el.classList.add('hidden'), 3400);
}

// Extracción de Settings.Secure.ANDROID_ID y Modelo del Dispositivo (Sección 2.1.2)
function getHardwareTelemetry() {
  let androidId = null;
  let deviceModel = 'Android Field Terminal';

  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.getAndroidId === 'function') {
      androidId = window.AndroidFieldBridge.getAndroidId();
    }
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.getDeviceModel === 'function') {
      deviceModel = window.AndroidFieldBridge.getDeviceModel();
    }
  } catch (_) {}

  if (!androidId) {
    androidId = localStorage.getItem(STORAGE_KEYS.HW_ID);
    if (!androidId) {
      const hex = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      androidId = hex;
      localStorage.setItem(STORAGE_KEYS.HW_ID, androidId);
    }
  }

  if (deviceModel === 'Android Field Terminal' && typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    const match = ua.match(/\(([^)]+)\)/);
    if (match && match[1]) {
      deviceModel = match[1].split(';').slice(0, 2).join(' ').trim().substring(0, 60);
    }
  }

  return { androidId, deviceModel };
}

// Sección 2.1.5: Persistencia Cifrada Local en EncryptedSharedPreferences (Keystore de Android)
function getDeviceState() {
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.loadSecureCredentials === 'function') {
      const secureRaw = window.AndroidFieldBridge.loadSecureCredentials();
      if (secureRaw) {
        const parsed = JSON.parse(secureRaw);
        if (parsed && parsed.api_key) return parsed;
      }
    }
  } catch (_) {}

  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.STATE) || 'null');
  } catch (_) {
    return null;
  }
}

function saveDeviceState(state) {
  const serialized = JSON.stringify(state);
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.saveSecureCredentials === 'function') {
      window.AndroidFieldBridge.saveSecureCredentials(serialized);
    }
  } catch (_) {}
  localStorage.setItem(STORAGE_KEYS.STATE, serialized);
}

function clearDeviceCredentials() {
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.clearSecureCredentials === 'function') {
      window.AndroidFieldBridge.clearSecureCredentials();
    }
  } catch (_) {}
  localStorage.removeItem(STORAGE_KEYS.STATE);
}

function getLocalCatalogs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.CATALOGS) || '{"materiales":[],"clientes":[],"last_sync_at":null}');
  } catch (_) {
    return { materiales: [], clientes: [], last_sync_at: null };
  }
}

function saveLocalCatalogs(catalogs) {
  localStorage.setItem(STORAGE_KEYS.CATALOGS, JSON.stringify(catalogs));
}

// Fusión diferencial de catálogos preservando referencias históricas y actualizando "activo": false (Sección 2.2)
function mergeCatalogsIntoLocalCache(incomingMats, incomingClients, serverTimeIso, isDifferential) {
  const current = getLocalCatalogs();

  let nextMats = [];
  if (!isDifferential) {
    nextMats = Array.isArray(incomingMats) ? incomingMats : [];
  } else {
    const map = new Map((current.materiales || []).map((m) => [Number(m.id), m]));
    (Array.isArray(incomingMats) ? incomingMats : []).forEach((m) => {
      map.set(Number(m.id), { ...(map.get(Number(m.id)) || {}), ...m });
    });
    nextMats = Array.from(map.values());
  }

  let nextClients = [];
  if (!isDifferential) {
    nextClients = Array.isArray(incomingClients) ? incomingClients : [];
  } else {
    const map = new Map((current.clientes || []).map((c) => [Number(c.id), c]));
    (Array.isArray(incomingClients) ? incomingClients : []).forEach((c) => {
      map.set(Number(c.id), { ...(map.get(Number(c.id)) || {}), ...c });
    });
    nextClients = Array.from(map.values());
  }

  const updated = {
    materiales: nextMats,
    clientes: nextClients,
    last_sync_at: serverTimeIso || new Date().toISOString()
  };
  saveLocalCatalogs(updated);
  return updated;
}

function getOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.QUEUE) || '[]');
  } catch (_) {
    return [];
  }
}

function saveOfflineQueue(queue) {
  localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(queue));
}

function isWorkShiftActive() {
  return localStorage.getItem(STORAGE_KEYS.SHIFT_ACTIVE) !== 'false';
}

// Sección 2.2.4 y Sección 6.10: Estándar Único de Cabeceras de Autenticación (X-Api-Key y X-Android-Id)
function getAuthHeaders(state) {
  return {
    'Content-Type': 'application/json',
    'X-Api-Key': state.api_key,
    'X-Android-Id': state.android_id
  };
}

// Sección 5.3.9: Sincronización Reactiva de Identidad (nombre_empleado en cualquier respuesta 200 OK)
function applyReactiveEmployeeIdentity(data) {
  if (!data || typeof data !== 'object') return;
  const state = getDeviceState();
  if (!state) return;

  let updated = false;
  const reportedName = data.nombre_empleado || (data.colaborador && data.colaborador.nombre);
  if (reportedName && reportedName !== state.nombre_empleado) {
    state.nombre_empleado = reportedName;
    state.colaborador = {
      ...(state.colaborador || {}),
      nombre: reportedName
    };
    updated = true;
  }

  if (data.colaborador && typeof data.colaborador === 'object') {
    state.colaborador = { ...(state.colaborador || {}), ...data.colaborador };
    if (data.colaborador.id) state.colaborador_id = data.colaborador.id;
    if (data.colaborador.empresa_id) state.empresa_id = data.colaborador.empresa_id;
    updated = true;
  }

  if (updated) {
    saveDeviceState(state);
    const nameEl = document.getElementById('op-colab-name');
    if (nameEl) nameEl.textContent = state.nombre_empleado || (state.colaborador && state.colaborador.nombre) || 'Colaborador';
    const empEl = document.getElementById('op-empresa-name');
    if (empEl && state.colaborador && state.colaborador.empresa_nombre) {
      empEl.textContent = state.colaborador.empresa_nombre;
    }
  }
}

// Sección 6.12: Auto-desvinculación obligatoria ante 403 { "code": "DEVICE_REVOKED" }
function handleRevokedDeviceLockout(errData = {}) {
  stopAllFieldBackgroundServices();
  clearDeviceCredentials();

  const opScreen = document.getElementById('screen-operation');
  const pairScreen = document.getElementById('screen-pairing');
  if (opScreen) opScreen.classList.add('hidden');
  if (pairScreen) pairScreen.classList.remove('hidden');

  const submitBtn = document.getElementById('btn-pair-submit');
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = '🔗 Vincular Dispositivo y Sincronizar Catálogos';
  }
  const codeInput = document.getElementById('input-pairing-code');
  if (codeInput) codeInput.value = '';

  showFieldToast('⛔ ' + (errData.error || 'Dispositivo revocado (DEVICE_REVOKED). Servicio GPS detenido y api_key eliminado.'));
}

function stopAllFieldBackgroundServices() {
  if (_initialFallbackTelemetryTimer) {
    clearTimeout(_initialFallbackTelemetryTimer);
    _initialFallbackTelemetryTimer = null;
  }
  if (_telemetryTimer) {
    clearInterval(_telemetryTimer);
    _telemetryTimer = null;
  }
  if (_queueWorkerTimer) {
    clearInterval(_queueWorkerTimer);
    _queueWorkerTimer = null;
  }
  if (_geoWatchId !== null && 'geolocation' in navigator) {
    try { navigator.geolocation.clearWatch(_geoWatchId); } catch (_) {}
    _geoWatchId = null;
  }
  if (_wakeLockSentinel) {
    try { _wakeLockSentinel.release(); } catch (_) {}
    _wakeLockSentinel = null;
  }
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.stopTelemetryService === 'function') {
      window.AndroidFieldBridge.stopTelemetryService();
    }
  } catch (_) {}
}

// Lectura de nivel de batería (Sección 3.1)
async function initBatteryMonitor() {
  try {
    if (navigator.getBattery) {
      const bat = await navigator.getBattery();
      const updateBat = () => {
        _batteryLevel = Math.round((bat.level ?? 1) * 100);
        const lbl = document.getElementById('op-battery-label');
        if (lbl) lbl.textContent = `${_batteryLevel}%`;
      };
      updateBat();
      bat.addEventListener('levelchange', updateBat);
    }
  } catch (_) {}
}

// Permisos nativos de ubicación, Foreground Service y exclusión Doze Mode (Sección 3.1)
async function requestPermissionsAndWakeLock() {
  try {
    if (window.AndroidFieldBridge) {
      if (typeof window.AndroidFieldBridge.requestLocationAndServicePermissions === 'function') {
        window.AndroidFieldBridge.requestLocationAndServicePermissions();
      }
      if (typeof window.AndroidFieldBridge.requestIgnoreBatteryOptimizations === 'function') {
        window.AndroidFieldBridge.requestIgnoreBatteryOptimizations();
      }
      if (isWorkShiftActive() && typeof window.AndroidFieldBridge.startTelemetryService === 'function') {
        window.AndroidFieldBridge.startTelemetryService();
      }
    }
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      _wakeLockSentinel = await navigator.wakeLock.request('screen');
    }
  } catch (_) {}
}

// ============================================================================
// 1. VINCULACIÓN POR CÓDIGO (POST /api/v1/device/pair - Sección 2.1)
// ============================================================================
async function handleDevicePairing(e) {
  e.preventDefault();
  const codeInput = document.getElementById('input-pairing-code');
  const apiBaseInput = document.getElementById('input-api-base');
  const submitBtn = document.getElementById('btn-pair-submit');

  const pairingCode = (codeInput.value || '').trim().toUpperCase();
  const rawApiBase = apiBaseInput ? String(apiBaseInput.value || '').trim() : '';
  const apiBase = resolveFieldApiBase(rawApiBase ? { api_base: rawApiBase } : null);
  const { androidId, deviceModel } = getHardwareTelemetry();

  if (!pairingCode) {
    showFieldToast('⚠️ Ingresa el Pairing Code generado en Reciminsa Ops');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = '⏳ Validando Pairing Code...';

  try {
    const res = await fetch(`${apiBase}/api/v1/device/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        pairing_code: pairingCode,
        android_id: androidId,
        device_model: deviceModel
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.api_key) {
      showFieldToast('❌ ' + (data.error || 'Código inválido o expirado (15 min)'));
      submitBtn.disabled = false;
      submitBtn.textContent = '🔗 Vincular Dispositivo y Sincronizar Catálogos';
      return;
    }

    // Sección 2.1.5: Guardar api_key, colaborador_id, nombre_empleado y empresa_id en EncryptedSharedPreferences
    const nombreEmpleado = data.nombre_empleado || (data.colaborador && data.colaborador.nombre) || 'Colaborador de Campo';
    const colaboradorId = data.colaborador_id || (data.colaborador && data.colaborador.id) || 0;
    const empresaId = data.empresa_id || (data.colaborador && data.colaborador.empresa_id) || 1;

    const state = {
      api_base: apiBase,
      api_key: data.api_key,
      device_id: data.device_id,
      android_id: androidId,
      device_model: deviceModel,
      colaborador_id: colaboradorId,
      nombre_empleado: nombreEmpleado,
      empresa_id: empresaId,
      colaborador: data.colaborador || {
        id: colaboradorId,
        nombre: nombreEmpleado,
        empresa_id: empresaId
      },
      paired_at: data.server_time || new Date().toISOString()
    };

    saveDeviceState(state);
    localStorage.setItem(STORAGE_KEYS.SHIFT_ACTIVE, 'true');

    // Guardar catálogos iniciales devueltos en /device/pair (Sección 2.1.4.e)
    if (Array.isArray(data.materiales) || Array.isArray(data.clientes)) {
      mergeCatalogsIntoLocalCache(data.materiales || [], data.clientes || [], data.server_time, false);
    }

    showFieldToast(`✅ Vinculado a ${nombreEmpleado}`);
    bootOperationScreen({ skipInitialSync: true });
  } catch (_) {
    showFieldToast('❌ Error de red al conectar con Reciminsa Ops');
    submitBtn.disabled = false;
    submitBtn.textContent = '🔗 Vincular Dispositivo y Sincronizar Catálogos';
  }
}

// ============================================================================
// 2. SINCRONIZACIÓN DE CATÁLOGOS (POST /api/v1/auth/sync - Sección 2.2)
// ============================================================================
async function syncFieldCatalogs(manual = false) {
  const state = getDeviceState();
  if (!state || !state.api_key || !state.android_id) return;
  if (!navigator.onLine) {
    populateFieldSelects();
    if (manual) showFieldToast('📴 Modo Offline: Usando catálogos en caché local');
    return;
  }

  const apiBase = resolveFieldApiBase(state);
  const localCats = getLocalCatalogs();
  const hasLocalCatalogs = Array.isArray(localCats.materiales) && localCats.materiales.length > 0 && Array.isArray(localCats.clientes) && localCats.clientes.length > 0;
  // En pulsación manual o sin catálogos locales solicitamos listado completo (last_sync_at: null); en automático usamos sincronización diferencial
  const lastSyncAt = (manual || !hasLocalCatalogs) ? null : (localCats.last_sync_at || null);

  if (_fieldSyncAbortController) {
    try { _fieldSyncAbortController.abort(); } catch (_) {}
  }
  _fieldSyncAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

  try {
    const res = await fetch(`${apiBase}/api/v1/auth/sync`, {
      method: 'POST',
      headers: getAuthHeaders(state),
      body: JSON.stringify({ last_sync_at: lastSyncAt }),
      signal: _fieldSyncAbortController ? _fieldSyncAbortController.signal : undefined
    });

    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (errData.code === 'DEVICE_REVOKED') {
        handleRevokedDeviceLockout(errData);
        return;
      }
    }
    if (res.status === 401) {
      const errData = await res.json().catch(() => ({}));
      showFieldToast('⛔ ' + (errData.error || 'Sesión no autorizada'));
      return;
    }

    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();

    applyReactiveEmployeeIdentity(data);

    const updatedCatalogs = mergeCatalogsIntoLocalCache(
      data.materiales,
      data.clientes,
      data.server_time,
      Boolean(lastSyncAt)
    );
    populateFieldSelects();

    if (manual) {
      const activeMats = updatedCatalogs.materiales.filter((m) => m.activo !== false).length;
      const activeClis = updatedCatalogs.clientes.filter((c) => c.activo !== false).length;
      showFieldToast(`🔄 Catálogos sincronizados (${activeMats} mat. / ${activeClis} clientes activos)`);
    }
  } catch (_) {
    populateFieldSelects();
    if (manual) {
      showFieldToast('📴 Modo Offline: Usando catálogos en caché local');
    }
  }
}

function populateFieldSelects() {
  const { materiales, clientes } = getLocalCatalogs();
  const matSelect = document.getElementById('field-material-select');
  const cliSelect = document.getElementById('field-cliente-select');

  // Sección 2.2: Ocultar de los selectores cualquier cliente o material dado de baja (activo: false) sin borrar historial
  const activeMats = (materiales || []).filter((m) => m && m.activo !== false);
  const activeClients = (clientes || []).filter((c) => c && c.activo !== false);

  if (matSelect) {
    matSelect.innerHTML =
      `<option value="">-- Seleccionar Material --</option>` +
      activeMats.map((m) => `<option value="${Number(m.id) || 0}" data-nombre="${escapeFieldHtml(m.nombre)}">${escapeFieldHtml(m.nombre)} (${escapeFieldHtml(m.unidad_medida || 'kg')})</option>`).join('');
  }

  if (cliSelect) {
    let opts = `<option value="">-- Seleccionar Cliente / Punto --</option>`;
    opts += activeClients.map(
      (c) => `<option value="${Number(c.id) || 0}" data-nombre="${escapeFieldHtml(c.nombre_comercial)}">${escapeFieldHtml(c.nombre_comercial)}${c.rnc_cedula ? ' (' + escapeFieldHtml(c.rnc_cedula) + ')' : ''}</option>`
    ).join('');
    cliSelect.innerHTML = opts;
  }
}

// ============================================================================
// 3. TELEMETRÍA CADA 10 SEGUNDOS (0.1 Hz), FILTROS SATELITALES Y CIERRE DE TURNO
// ============================================================================
function startTelemetryEngine() {
  if (_initialFallbackTelemetryTimer) {
    clearTimeout(_initialFallbackTelemetryTimer);
    _initialFallbackTelemetryTimer = null;
  }
  if (_telemetryTimer) clearInterval(_telemetryTimer);
  if (_geoWatchId !== null && 'geolocation' in navigator) {
    try { navigator.geolocation.clearWatch(_geoWatchId); } catch (_) {}
    _geoWatchId = null;
  }
  _dispatchedRealFix = false;

  const handleGeoSuccess = (pos) => {
    const lat = Number(pos.coords.latitude);
    const lng = Number(pos.coords.longitude);
    const acc = pos.coords.accuracy !== null && !isNaN(pos.coords.accuracy)
      ? +(pos.coords.accuracy).toFixed(2)
      : 4.8;

    // Filtro Satelital 1 (Sección 3.1): Descartar lecturas nulas (0.0, 0.0) (Null Island) o accuracy <= 0
    if ((Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) || acc <= 0) {
      return;
    }

    // Filtro Satelital 2 (Sección 3.1): Descartar radio de imprecisión accuracy > 150m si existe lectura reciente válida (< 5 min)
    const nowMs = Date.now();
    if (acc > 150 && _hasValidRecentFix && (nowMs - _lastValidFixMs) < 5 * 60 * 1000) {
      return;
    }

    const prevLat = _lastPosition.latitude;
    const prevLng = _lastPosition.longitude;
    const movedSignificantly = Math.abs(lat - prevLat) > 0.0001 || Math.abs(lng - prevLng) > 0.0001;

    _hasValidRecentFix = true;
    _lastValidFixMs = nowMs;

    _lastPosition = {
      latitude: lat,
      longitude: lng,
      speed: pos.coords.speed !== null && !isNaN(pos.coords.speed) && pos.coords.speed >= 0
        ? +(pos.coords.speed).toFixed(2)
        : 0,
      accuracy: acc,
      is_mock: Boolean(pos.coords.isMock),
      gps_enabled: true
    };
    updateGpsUiBanner();

    if (!_dispatchedRealFix || movedSignificantly) {
      _dispatchedRealFix = true;
      if (_initialFallbackTelemetryTimer) {
        clearTimeout(_initialFallbackTelemetryTimer);
        _initialFallbackTelemetryTimer = null;
      }
      if (isWorkShiftActive()) {
        dispatchTelemetryPacket();
      }
    }
  };

  const handleGeoError = () => {
    if (!_hasValidRecentFix) {
      _lastPosition.gps_enabled = false;
      updateGpsUiBanner();
    }
    if (_initialFallbackTelemetryTimer) {
      clearTimeout(_initialFallbackTelemetryTimer);
      _initialFallbackTelemetryTimer = null;
      if (isWorkShiftActive()) {
        dispatchTelemetryPacket();
      }
    }
  };

  if ('geolocation' in navigator) {
    try {
      navigator.geolocation.getCurrentPosition(
        handleGeoSuccess,
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 4000 }
      );
      _geoWatchId = navigator.geolocation.watchPosition(
        handleGeoSuccess,
        handleGeoError,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
      );
    } catch (_) {}
  }

  if (isWorkShiftActive()) {
    // Espera breve (~600ms) para priorizar la lectura real de navigator.geolocation antes del primer ping
    _initialFallbackTelemetryTimer = setTimeout(() => {
      _initialFallbackTelemetryTimer = null;
      if (isWorkShiftActive() && !_dispatchedRealFix) {
        dispatchTelemetryPacket();
      }
    }, 'geolocation' in navigator ? 600 : 0);
  }
  _telemetryTimer = setInterval(() => {
    if (isWorkShiftActive()) {
      dispatchTelemetryPacket();
    }
  }, 10000);
}

function updateGpsUiBanner() {
  const coordsEl = document.getElementById('op-gps-coords');
  const statusEl = document.getElementById('op-gps-status');
  if (coordsEl) {
    coordsEl.textContent = `${Number(_lastPosition.latitude).toFixed(5)}, ${Number(_lastPosition.longitude).toFixed(5)} (±${_lastPosition.accuracy}m)`;
  }
  if (statusEl) {
    if (!isWorkShiftActive()) {
      statusEl.textContent = '🔵 Fuera de Turno';
      statusEl.style.color = '#60a5fa';
    } else if (_lastPosition.is_mock) {
      statusEl.textContent = '🚨 ALERTA: Mock GPS';
      statusEl.style.color = '#ef4444';
    } else if (_lastPosition.gps_enabled === false) {
      statusEl.textContent = '⚠️ Sensor GPS Apagado';
      statusEl.style.color = '#f59e0b';
    } else {
      statusEl.textContent = '🛰️ Ruta Activa (10s / 0.1 Hz)';
      statusEl.style.color = '#10b981';
    }
  }
}

async function dispatchTelemetryPacket() {
  const state = getDeviceState();
  if (!state || !state.api_key || !isWorkShiftActive()) return;

  const lat = Number(_lastPosition.latitude);
  const lng = Number(_lastPosition.longitude);
  const accuracy = Number(_lastPosition.accuracy) > 0 ? Number(_lastPosition.accuracy) : 4.8;

  // Nunca enviar Null Island (0.0, 0.0)
  if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) return;

  let isMock = Boolean(_lastPosition.is_mock);
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.isMockLocationActive === 'function') {
      if (window.AndroidFieldBridge.isMockLocationActive()) isMock = true;
    }
  } catch (_) {}
  _lastPosition.is_mock = isMock;

  updateGpsUiBanner();

  const payload = {
    latitude: lat,
    longitude: lng,
    accuracy: accuracy,
    speed: _lastPosition.speed >= 0 ? _lastPosition.speed : 0,
    gps_enabled: _lastPosition.gps_enabled !== false,
    is_mock: isMock,
    battery_level: _batteryLevel,
    timestamp_gps: new Date().toISOString()
  };

  try {
    const apiBase = resolveFieldApiBase(state);
    const res = await fetch(`${apiBase}/api/v1/telemetry/location`, {
      method: 'POST',
      headers: getAuthHeaders(state),
      body: JSON.stringify(payload)
    });

    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (errData.code === 'DEVICE_REVOKED') {
        handleRevokedDeviceLockout(errData);
      }
      return;
    }

    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      applyReactiveEmployeeIdentity(data);
    }
  } catch (_) {}
}

async function notifyShiftEndToBackend() {
  const state = getDeviceState();
  if (!state || !state.api_key) return;

  try {
    const apiBase = resolveFieldApiBase(state);
    const res = await fetch(`${apiBase}/api/v1/telemetry/shift-end`, {
      method: 'POST',
      headers: getAuthHeaders(state),
      body: JSON.stringify({
        latitude: _lastPosition.latitude,
        longitude: _lastPosition.longitude,
        timestamp_gps: new Date().toISOString()
      })
    });

    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (errData.code === 'DEVICE_REVOKED') {
        handleRevokedDeviceLockout(errData);
      }
      return;
    }

    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      applyReactiveEmployeeIdentity(data);
    }
  } catch (_) {}
}

function forceTelemetryPing() {
  if (!isWorkShiftActive()) {
    showFieldToast('ℹ️ Inicia tu jornada para transmitir ubicación en ruta');
    return;
  }
  dispatchTelemetryPacket();
  if ('geolocation' in navigator) {
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude);
          const lng = Number(pos.coords.longitude);
          const acc = pos.coords.accuracy !== null && !isNaN(pos.coords.accuracy) ? +(pos.coords.accuracy).toFixed(2) : 4.8;
          if (!((Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) || acc <= 0)) {
            const changed = Math.abs(lat - _lastPosition.latitude) > 0.00001 || Math.abs(lng - _lastPosition.longitude) > 0.00001;
            _lastPosition = {
              latitude: lat,
              longitude: lng,
              speed: pos.coords.speed !== null && !isNaN(pos.coords.speed) && pos.coords.speed >= 0 ? +(pos.coords.speed).toFixed(2) : 0,
              accuracy: acc,
              is_mock: Boolean(pos.coords.isMock),
              gps_enabled: true
            };
            _hasValidRecentFix = true;
            _lastValidFixMs = Date.now();
            updateGpsUiBanner();
            if (changed) dispatchTelemetryPacket();
          }
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 0, timeout: 3000 }
      );
    } catch (_) {}
  }
  showFieldToast('📡 Coordenada GPS enviada a Reciminsa Ops');
}

function applyShiftUiState() {
  const active = isWorkShiftActive();
  const btn = document.getElementById('btn-toggle-shift');
  const title = document.getElementById('op-shift-title');
  const sub = document.getElementById('op-wakelock-status');

  if (active) {
    if (btn) {
      btn.textContent = '⏸️ Finalizar Jornada';
      btn.style.color = '#10b981';
      btn.style.borderColor = 'rgba(16,185,129,0.45)';
    }
    if (title) title.textContent = '🟢 Reciminsa Ruta Activa - Enviando ubicación';
    if (sub) sub.innerHTML = `Foreground Service 10s activo &bull; 🔋 <span id="op-battery-label">${_batteryLevel}%</span>`;
  } else {
    if (btn) {
      btn.textContent = '▶️ Iniciar Jornada';
      btn.style.color = '#60a5fa';
      btn.style.borderColor = 'rgba(59,130,246,0.45)';
    }
    if (title) title.textContent = '🔵 Fuera de Turno (Rastreo GPS detenido)';
    if (sub) sub.innerHTML = `Privacidad activa fuera de horario &bull; 🔋 <span id="op-battery-label">${_batteryLevel}%</span>`;
  }
  updateGpsUiBanner();
}

async function toggleWorkShift() {
  const currentlyActive = isWorkShiftActive();
  const nextActive = !currentlyActive;
  localStorage.setItem(STORAGE_KEYS.SHIFT_ACTIVE, nextActive ? 'true' : 'false');

  applyShiftUiState();

  if (nextActive) {
    try {
      if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.startTelemetryService === 'function') {
        window.AndroidFieldBridge.startTelemetryService();
      }
    } catch (_) {}
    syncFieldCatalogs(false);
    dispatchTelemetryPacket();
    showFieldToast('🟢 Jornada iniciada: enviando ubicación cada 10s');
  } else {
    try {
      if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.stopTelemetryService === 'function') {
        window.AndroidFieldBridge.stopTelemetryService();
      }
    } catch (_) {}
    await notifyShiftEndToBackend();
    showFieldToast('🔵 Jornada finalizada: reportado como "Fuera de turno" en Ops');
  }
}

// ============================================================================
// 4. CAPTURA DE BITÁCORA Y COLA OFFLINE-FIRST EN LOTES DE 50 (Sección 5)
// ============================================================================
async function handleFieldBitacoraSubmit(e) {
  e.preventDefault();
  const cliSelect = document.getElementById('field-cliente-select');
  const matSelect = document.getElementById('field-material-select');
  const pesoInput = document.getElementById('field-peso-input');
  const notasInput = document.getElementById('field-notas-input');

  const clienteId = Number(cliSelect.value);
  const clienteNombre = cliSelect.options[cliSelect.selectedIndex]?.getAttribute('data-nombre') || 'Cliente';
  const materialId = Number(matSelect.value);
  const materialNombre = matSelect.options[matSelect.selectedIndex]?.getAttribute('data-nombre') || 'Material';
  const pesoKg = parseFloat(pesoInput.value);
  const notas = (notasInput.value || '').trim();

  if (!clienteId || !materialId || isNaN(pesoKg) || pesoKg <= 0) {
    showFieldToast('⚠️ Selecciona cliente, material y un peso mayor a 0 kg');
    return;
  }

  // Sección 3.1 y 5: Bloquear subida de nuevas bitácoras si se detecta Mock GPS
  if (_lastPosition.is_mock === true) {
    showFieldToast('🚨 Bloqueado: Desactiva el simulador de GPS (Mock Locations) para registrar bitácoras');
    return;
  }

  // Sección 5.3.7: Persistencia local inmediata con client_record_uuid (UUID v4) e is_synced = false
  const record = {
    client_record_uuid: generateUuidV4(),
    cliente_origen_id: clienteId,
    cliente_nombre: clienteNombre,
    material_id: materialId,
    material_nombre: materialNombre,
    peso_kg: +pesoKg.toFixed(2),
    latitud_captura: _lastPosition.latitude,
    longitud_captura: _lastPosition.longitude,
    precision_gps: _lastPosition.accuracy,
    notas,
    timestamp_captura: new Date().toISOString(),
    is_synced: false,
    sincronizado_at: null,
    sync_rejected_reason: null
  };

  const queue = getOfflineQueue();
  queue.unshift(record);
  saveOfflineQueue(queue);

  pesoInput.value = '';
  notasInput.value = '';
  renderOfflineQueueList();

  await flushOfflineBitacoraQueue(false);
}

async function flushOfflineBitacoraQueue(manual = false) {
  const state = getDeviceState();
  if (!state || !state.api_key) return;

  const queue = getOfflineQueue();
  const pending = queue.filter((item) => item.is_synced === false && !item.sync_rejected_reason);

  if (pending.length === 0) {
    if (manual) showFieldToast('✅ Cola sincronizada: no hay pesajes pendientes');
    return;
  }

  if (!navigator.onLine) {
    if (manual) showFieldToast('📴 Sin cobertura: la cola se enviará automáticamente al recuperar señal');
    return;
  }

  let totalSyncedCount = 0;

  try {
    // Sección 5.3.8: Envío en lotes de hasta 50 registros con confirmación individual por UUID
    for (let offset = 0; offset < pending.length; offset += MAX_BATCH_SIZE) {
      const batch = pending.slice(offset, offset + MAX_BATCH_SIZE).map((item) => ({
        client_record_uuid: item.client_record_uuid,
        cliente_origen_id: item.cliente_origen_id,
        material_id: item.material_id,
        peso_kg: item.peso_kg,
        latitud_captura: item.latitud_captura,
        longitud_captura: item.longitud_captura,
        precision_gps: item.precision_gps,
        notas: item.notas,
        timestamp_captura: item.timestamp_captura
      }));

      const apiBase = resolveFieldApiBase(state);
      const res = await fetch(`${apiBase}/api/v1/bitacora/entry`, {
        method: 'POST',
        headers: getAuthHeaders(state),
        body: JSON.stringify({ entries: batch })
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 403 && data.code === 'DEVICE_REVOKED') {
        handleRevokedDeviceLockout(data);
        return;
      }

      if (!res.ok) {
        showFieldToast('⚠️ ' + (data.error || 'Guardado en cola local (reintento automático)'));
        break;
      }

      applyReactiveEmployeeIdentity(data);

      const syncedAt = data.sincronizado_at || new Date().toISOString();
      const confirmedSet = new Set([
        ...(Array.isArray(data.synced_uuids) ? data.synced_uuids : []),
        ...(Array.isArray(data.duplicates_ignored) ? data.duplicates_ignored : [])
      ]);

      const rejectedMap = new Map();
      if (Array.isArray(data.rejected_entries)) {
        data.rejected_entries.forEach((rej) => {
          if (rej && rej.client_record_uuid) {
            rejectedMap.set(rej.client_record_uuid, rej.reason || 'REJECTED');
          }
        });
      }

      queue.forEach((item) => {
        if (confirmedSet.has(item.client_record_uuid)) {
          item.is_synced = true;
          item.sincronizado_at = item.sincronizado_at || syncedAt;
          totalSyncedCount++;
        } else if (rejectedMap.has(item.client_record_uuid)) {
          item.sync_rejected_reason = rejectedMap.get(item.client_record_uuid);
        }
      });

      saveOfflineQueue(queue);
    }

    renderOfflineQueueList();
    if (totalSyncedCount > 0) {
      showFieldToast(`📤 ${totalSyncedCount} pesaje(s) sincronizado(s) con Reciminsa Ops`);
    }
  } catch (_) {
    renderOfflineQueueList();
    if (manual) {
      showFieldToast('📴 Guardado en cola Offline-First (pendiente de señal)');
    }
  }
}

function renderOfflineQueueList() {
  const listEl = document.getElementById('field-local-queue-list');
  if (!listEl) return;

  const queue = getOfflineQueue();
  if (queue.length === 0) {
    listEl.innerHTML = `
      <div style="padding:14px; text-align:center; color:var(--text-muted); font-size:0.78rem;">
        Aún no se han capturado pesajes en este dispositivo.
      </div>
    `;
    return;
  }

  // Modo INSERT-Only estricto (Sección 5.1): Sin botones de editar ni eliminar en campo
  listEl.innerHTML = queue.slice(0, 15).map((item) => {
    let badgeHtml = `<span class="pill-badge pill-badge--amber">⏳ is_synced: 0</span>`;
    if (item.is_synced) {
      badgeHtml = `<span class="pill-badge pill-badge--green">✅ is_synced: 1</span>`;
    } else if (item.sync_rejected_reason) {
      badgeHtml = `<span class="pill-badge" style="background:rgba(239,68,68,0.18); color:#f87171;">⛔ ${escapeFieldHtml(item.sync_rejected_reason)}</span>`;
    }

    const safeMat = escapeFieldHtml(item.material_nombre || 'Material');
    const safeCli = escapeFieldHtml(item.cliente_nombre || 'Cliente');
    const safeNotas = item.notas ? ` &bull; 📝 ${escapeFieldHtml(item.notas)}` : '';
    const safeUuid = escapeFieldHtml(String(item.client_record_uuid || '').slice(0, 12));

    return `
      <div class="queue-item">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
          <strong style="min-width:0; flex:1 1 160px;">♻️ ${safeMat} — ${Number(item.peso_kg).toFixed(2)} kg</strong>
          ${badgeHtml}
        </div>
        <div style="color:var(--text-secondary); font-size:0.75rem;">
          🏢 ${safeCli}${safeNotas}
        </div>
        <div style="color:var(--text-muted); font-size:0.7rem; margin-top:4px; font-family:monospace;">
          UUID: ${safeUuid}... | Captura: ${escapeFieldHtml(new Date(item.timestamp_captura).toLocaleTimeString())}
          ${item.sincronizado_at ? ` | Sync: ${escapeFieldHtml(new Date(item.sincronizado_at).toLocaleTimeString())}` : ''}
        </div>
      </div>
    `;
  }).join('');
}

// ============================================================================
// BOOTSTRAP DEL CLIENTE MÓVIL RECIMINSA FIELD
// ============================================================================
function bootOperationScreen(options = {}) {
  const state = getDeviceState();
  if (!state || !state.api_key) return;

  document.getElementById('screen-pairing').classList.add('hidden');
  document.getElementById('screen-operation').classList.remove('hidden');

  const displayName = state.nombre_empleado || (state.colaborador && state.colaborador.nombre) || 'Colaborador Vinculado';
  document.getElementById('op-colab-name').textContent = displayName;

  const empEl = document.getElementById('op-empresa-name');
  if (empEl) {
    empEl.textContent = (state.colaborador && state.colaborador.empresa_nombre) || `Empresa #${state.empresa_id || 1}`;
  }
  document.getElementById('op-android-id').textContent = `ANDROID_ID: ${state.android_id}`;

  populateFieldSelects();
  renderOfflineQueueList();
  applyShiftUiState();
  requestPermissionsAndWakeLock();
  initBatteryMonitor();

  // Sección 2.2: Sincronizar catálogos e identidad en cada apertura de la app con red disponible
  if (!options.skipInitialSync && navigator.onLine) {
    syncFieldCatalogs(false);
  }

  // Iniciar motor de telemetría de 10 segundos (0.1 Hz)
  startTelemetryEngine();

  // Worker de resiliencia Offline-First (NET_CAPABILITY_INTERNET, lotes de hasta 50)
  if (_queueWorkerTimer) clearInterval(_queueWorkerTimer);
  _queueWorkerTimer = setInterval(() => {
    if (navigator.onLine) flushOfflineBitacoraQueue(false);
  }, 8000);
}

function updateNetworkStatusBadge() {
  const badge = document.getElementById('field-net-badge');
  if (!badge) return;
  if (navigator.onLine) {
    badge.className = 'pill-badge pill-badge--green';
    badge.textContent = '🌐 En línea';
    flushOfflineBitacoraQueue(false);
  } else {
    badge.className = 'pill-badge pill-badge--amber';
    badge.textContent = '📴 Offline (Cola SQLite)';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const { androidId, deviceModel } = getHardwareTelemetry();
  const hwIdEl = document.getElementById('hw-android-id');
  const hwModelEl = document.getElementById('hw-device-model');
  const apiBaseInput = document.getElementById('input-api-base');

  if (hwIdEl) hwIdEl.textContent = androidId;
  if (hwModelEl) hwModelEl.textContent = deviceModel;
  if (apiBaseInput) {
    const isNativeShell =
      window.location.hostname === '0.0.0.1' ||
      window.location.hostname === '0.0.0.0' ||
      window.location.protocol === 'file:' ||
      window.location.protocol === 'capacitor:';
    apiBaseInput.value = isNativeShell ? 'https://reciminsa-ops-api.onrender.com' : window.location.origin;
  }

  // Atajo oculto solo para soporte TI: 5 toques rápidos al ícono superior muestra/oculta la URL de API
  const brandBadge = document.querySelector('.field-brand-badge');
  const apiUrlGroup = document.getElementById('field-api-url-group');
  if (brandBadge && apiUrlGroup) {
    let tapCount = 0;
    let tapTimer = null;
    brandBadge.addEventListener('click', () => {
      tapCount++;
      clearTimeout(tapTimer);
      if (tapCount >= 5) {
        tapCount = 0;
        apiUrlGroup.classList.toggle('hidden');
        showFieldToast(apiUrlGroup.classList.contains('hidden') ? '🔒 Modo usuario restaurado' : '🛠️ Modo soporte TI: URL API visible');
      } else {
        tapTimer = setTimeout(() => { tapCount = 0; }, 1500);
      }
    });
  }

  window.addEventListener('online', updateNetworkStatusBadge);
  window.addEventListener('offline', updateNetworkStatusBadge);
  window.addEventListener('pagehide', () => {
    if (_fieldSyncAbortController) {
      try { _fieldSyncAbortController.abort(); } catch (_) {}
    }
  });
  updateNetworkStatusBadge();

  const existingState = getDeviceState();
  if (existingState && existingState.api_key) {
    bootOperationScreen();
  }

  if ('serviceWorker' in navigator && window.location.hostname !== '0.0.0.1' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  }
});

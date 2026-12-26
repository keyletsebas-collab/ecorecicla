/* ============================================================================
   FIELD-APP.JS – Cliente Operativo Móvil Reciminsa Field (Versión 2.1 Producción)
   - Application ID: do.reciminsa.field (CERO conexión a Supabase)
   - Cabeceras únicas estándar: X-Api-Key y X-Android-Id
   - Telemetría 10s (0.1 Hz) SOLO con coordenadas GPS reales (CERO coordenadas falsas por defecto)
   - Captura de Bitácoras con múltiples unidades (kg, lb, ton, u, sacos, pacas, m³, L)
     y soporte para materiales nuevos no existentes en catálogo
   - Captura de Egresos en Ruta (INSERT-Only + Cola Offline-First con UUID v4)
   - Puntos de Recolección enviados desde Ops + motor de notificaciones locales/Android
   - Consulta RNC / Empresa vía API Ops (/api/v1/company/lookup)
   ============================================================================ */

const STORAGE_KEYS = {
  STATE: 'recim_field_vjs_device_state',
  CATALOGS: 'recim_field_vjs_catalogs',
  QUEUE: 'recim_field_vjs_offline_queue',
  EXPENSE_QUEUE: 'recim_field_vjs_expense_queue',
  POINTS: 'recim_field_vjs_collection_points',
  NOTIFIED: 'recim_field_vjs_notified_keys',
  LAST_CODE: 'recim_field_vjs_last_pairing_code',
  HW_ID: 'recim_field_vjs_android_id',
  SHIFT_ACTIVE: 'recim_field_vjs_shift_active'
};

const MAX_BATCH_SIZE = 50;

let _telemetryTimer = null;
let _queueWorkerTimer = null;
let _pointsSyncTimer = null;
let _pointsNotifyTimer = null;
let _geoWatchId = null;
let _wakeLockSentinel = null;
let _dispatchedRealFix = false;
let _hasValidRecentFix = false;
let _lastValidFixMs = 0;
let _fieldSyncInFlight = null;
let _activeCollectionPoint = null;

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
window.resolveFieldApiBase = resolveFieldApiBase;

// Nunca inicializar con coordenadas sintéticas (evita líneas fantasma en el mapa de Ops)
let _lastPosition = {
  latitude: null,
  longitude: null,
  speed: 0,
  accuracy: null,
  is_mock: false,
  gps_enabled: true
};
let _batteryLevel = 100;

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

function haversineMetersField(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function showFieldToast(msg) {
  const el = document.getElementById('field-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._hideTimeout);
  el._hideTimeout = setTimeout(() => el.classList.add('hidden'), 3600);
}

function deliverFieldSystemNotification(title, body) {
  // 1. Notificación nativa Android (MAUI NotificationInterface)
  try {
    if (window.AndroidNative && typeof window.AndroidNative.ShowNotification === 'function') {
      window.AndroidNative.ShowNotification(String(title || 'Reciminsa Field'), String(body || ''));
    }
  } catch (_) {}

  // 2. Web Notification API (si el usuario concedió permiso)
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(String(title || 'Reciminsa Field'), { body: String(body || '') });
    }
  } catch (_) {}

  // 3. Banner visible dentro de la app
  const banner = document.getElementById('field-due-alert-banner');
  const txt = document.getElementById('field-due-alert-text');
  if (banner && txt) {
    txt.innerHTML = `<strong>🔔 ${escapeFieldHtml(title)}</strong><div style="margin-top:2px;">${escapeFieldHtml(body)}</div>`;
    banner.classList.remove('hidden');
  }
}

function dismissFieldAlertBanner() {
  const banner = document.getElementById('field-due-alert-banner');
  if (banner) banner.classList.add('hidden');
}

function switchFieldTab(tabName) {
  ['bitacora', 'egresos', 'puntos'].forEach((t) => {
    const panel = document.getElementById(`field-tab-${t}`);
    const btn = document.getElementById(`field-tab-btn-${t}`);
    if (panel) panel.classList.toggle('hidden', t !== tabName);
    if (btn) btn.classList.toggle('active', t === tabName);
  });
  if (tabName === 'puntos') {
    renderFieldCollectionPoints();
  }
}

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

function getRememberedPairingCode() {
  try {
    const st = getDeviceState();
    if (st && st.pairing_code) return String(st.pairing_code).trim().toUpperCase();
  } catch (_) {}
  try {
    return String(localStorage.getItem(STORAGE_KEYS.LAST_CODE) || '').trim().toUpperCase();
  } catch (_) {
    return '';
  }
}

function saveRememberedPairingCode(code) {
  const norm = String(code || '').trim().toUpperCase();
  if (!norm) {
    try { localStorage.removeItem(STORAGE_KEYS.LAST_CODE); } catch (_) {}
    return;
  }
  try { localStorage.setItem(STORAGE_KEYS.LAST_CODE, norm); } catch (_) {}
}

function clearRememberedPairingCode() {
  try { localStorage.removeItem(STORAGE_KEYS.LAST_CODE); } catch (_) {}
  const hint = document.getElementById('pairing-code-remembered-hint');
  if (hint) {
    hint.textContent = '';
    hint.classList.add('hidden');
  }
}

function renderFieldSessionMetaBadges(state) {
  const codeEl = document.getElementById('op-pairing-code');
  const modeEl = document.getElementById('op-db-mode-badge');
  const activeCode = (state && state.pairing_code) || getRememberedPairingCode();
  if (codeEl) {
    codeEl.textContent = activeCode ? `🔑 Código recordado: ${activeCode}` : '';
  }
  if (modeEl) {
    const directMode = state && state.require_field_confirmation === false;
    modeEl.textContent = directMode
      ? '⚡ Modo BD: Envío directo sin confirmación'
      : '📥 Modo BD: Requiere confirmación en Ops';
    modeEl.style.color = directMode ? '#34d399' : '#94a3b8';
  }
}

function clearDeviceCredentials() {
  try {
    if (window.AndroidFieldBridge && typeof window.AndroidFieldBridge.clearSecureCredentials === 'function') {
      window.AndroidFieldBridge.clearSecureCredentials();
    }
  } catch (_) {}
  localStorage.removeItem(STORAGE_KEYS.STATE);
  clearRememberedPairingCode();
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

function getLocalCollectionPoints() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.POINTS) || '[]');
  } catch (_) {
    return [];
  }
}

function saveLocalCollectionPoints(points) {
  localStorage.setItem(STORAGE_KEYS.POINTS, JSON.stringify(Array.isArray(points) ? points : []));
}

function getNotifiedKeysSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEYS.NOTIFIED) || '[]'));
  } catch (_) {
    return new Set();
  }
}

function saveNotifiedKeysSet(setObj) {
  const arr = Array.from(setObj).slice(-200);
  localStorage.setItem(STORAGE_KEYS.NOTIFIED, JSON.stringify(arr));
}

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

function getOfflineExpenseQueue() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.EXPENSE_QUEUE) || '[]');
  } catch (_) {
    return [];
  }
}

function saveOfflineExpenseQueue(queue) {
  localStorage.setItem(STORAGE_KEYS.EXPENSE_QUEUE, JSON.stringify(queue));
}

function isWorkShiftActive() {
  return localStorage.getItem(STORAGE_KEYS.SHIFT_ACTIVE) !== 'false';
}

function getAuthHeaders(state) {
  return {
    'Content-Type': 'application/json',
    'X-Api-Key': state.api_key,
    'X-Android-Id': state.android_id
  };
}

function applyReactiveEmployeeIdentity(data) {
  if (!data || typeof data !== 'object') return;
  const state = getDeviceState();
  if (!state) return;

  let updated = false;
  const reportedName = data.nombre_empleado || (data.colaborador && data.colaborador.nombre);
  if (reportedName && reportedName !== state.nombre_empleado) {
    state.nombre_empleado = reportedName;
    state.colaborador = { ...(state.colaborador || {}), nombre: reportedName };
    updated = true;
  }

  if (data.colaborador && typeof data.colaborador === 'object') {
    state.colaborador = { ...(state.colaborador || {}), ...data.colaborador };
    if (data.colaborador.id) state.colaborador_id = data.colaborador.id;
    if (data.colaborador.empresa_id) state.empresa_id = data.colaborador.empresa_id;
    updated = true;
  }

  if (data.pairing_code && data.pairing_code !== state.pairing_code) {
    state.pairing_code = String(data.pairing_code).trim().toUpperCase();
    saveRememberedPairingCode(state.pairing_code);
    updated = true;
  }
  if (data.require_field_confirmation !== undefined && Boolean(data.require_field_confirmation) !== Boolean(state.require_field_confirmation)) {
    state.require_field_confirmation = Boolean(data.require_field_confirmation);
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
    renderFieldSessionMetaBadges(state);
  }
}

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
  if (_telemetryTimer) { clearInterval(_telemetryTimer); _telemetryTimer = null; }
  if (_queueWorkerTimer) { clearInterval(_queueWorkerTimer); _queueWorkerTimer = null; }
  if (_pointsSyncTimer) { clearInterval(_pointsSyncTimer); _pointsSyncTimer = null; }
  if (_pointsNotifyTimer) { clearInterval(_pointsNotifyTimer); _pointsNotifyTimer = null; }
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
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      _wakeLockSentinel = await navigator.wakeLock.request('screen');
    }
  } catch (_) {}
}

// ============================================================================
// 1. VINCULACIÓN POR CÓDIGO (POST /api/v1/device/pair)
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairing_code: pairingCode,
        android_id: androidId,
        device_model: deviceModel
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.api_key) {
      if (res.status === 401 || res.status === 403) {
        clearRememberedPairingCode();
      }
      showFieldToast('❌ ' + (data.error || 'Código inválido o expirado (15 min)'));
      submitBtn.disabled = false;
      submitBtn.textContent = '🔗 Vincular Dispositivo y Sincronizar Catálogos';
      return;
    }

    const nombreEmpleado = data.nombre_empleado || (data.colaborador && data.colaborador.nombre) || 'Colaborador de Campo';
    const colaboradorId = data.colaborador_id || (data.colaborador && data.colaborador.id) || 0;
    const empresaId = data.empresa_id || (data.colaborador && data.colaborador.empresa_id) || 1;

    const state = {
      api_base: apiBase,
      api_key: data.api_key,
      pairing_code: data.pairing_code || pairingCode,
      require_field_confirmation: data.require_field_confirmation !== false,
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
    saveRememberedPairingCode(state.pairing_code);
    localStorage.setItem(STORAGE_KEYS.SHIFT_ACTIVE, 'true');

    if (Array.isArray(data.materiales) || Array.isArray(data.clientes)) {
      mergeCatalogsIntoLocalCache(data.materiales || [], data.clientes || [], data.server_time, false);
    }
    if (Array.isArray(data.puntos_recoleccion)) {
      saveLocalCollectionPoints(data.puntos_recoleccion);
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
// 2. SINCRONIZACIÓN DE CATÁLOGOS Y PUNTOS DE RECOLECCIÓN (POST /api/v1/auth/sync)
// ============================================================================
async function syncFieldCatalogs(manual = false) {
  const state = getDeviceState();
  if (!state || !state.api_key || !state.android_id) return;
  if (!navigator.onLine) {
    populateFieldSelects();
    renderFieldCollectionPoints();
    if (manual) showFieldToast('📴 Modo Offline: Usando catálogos en caché local');
    return;
  }

  if (_fieldSyncInFlight) {
    try { await _fieldSyncInFlight; } catch (_) {}
    if (!manual) return;
  }

  const runSync = async () => {
    const freshState = getDeviceState();
    if (!freshState || !freshState.api_key || !freshState.android_id) return;
    const apiBase = resolveFieldApiBase(freshState);
    const localCats = getLocalCatalogs();
    const hasLocalCatalogs = Array.isArray(localCats.materiales) && localCats.materiales.length > 0 && Array.isArray(localCats.clientes) && localCats.clientes.length > 0;
    const lastSyncAt = (manual || !hasLocalCatalogs) ? null : (localCats.last_sync_at || null);

    try {
      const res = await fetch(`${apiBase}/api/v1/auth/sync`, {
        method: 'POST',
        headers: getAuthHeaders(freshState),
        body: JSON.stringify({ last_sync_at: lastSyncAt })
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
      if (Array.isArray(data.puntos_recoleccion)) {
        saveLocalCollectionPoints(data.puntos_recoleccion);
      }

      populateFieldSelects();
      renderFieldCollectionPoints();
      checkCollectionPointNotifications();

      if (manual) {
        const activeMats = updatedCatalogs.materiales.filter((m) => m.activo !== false).length;
        const activeClis = updatedCatalogs.clientes.filter((c) => c.activo !== false).length;
        const pts = getLocalCollectionPoints().filter((p) => p.estado !== 'COMPLETADO').length;
        showFieldToast(`🔄 Sincronizado (${activeMats} mat · ${activeClis} cli · ${pts} puntos)`);
      }
    } catch (_) {
      populateFieldSelects();
      renderFieldCollectionPoints();
      if (manual) {
        showFieldToast('📴 Modo Offline: Usando catálogos en caché local');
      }
    }
  };

  _fieldSyncInFlight = runSync().finally(() => { _fieldSyncInFlight = null; });
  return _fieldSyncInFlight;
}

function populateFieldSelects() {
  const { materiales, clientes } = getLocalCatalogs();
  const matSelect = document.getElementById('field-material-select');
  const cliSelect = document.getElementById('field-cliente-select');

  const activeMats = (materiales || []).filter((m) => m && m.activo !== false);
  const activeClients = (clientes || []).filter((c) => c && c.activo !== false);

  if (matSelect) {
    const prevVal = matSelect.value;
    matSelect.innerHTML =
      `<option value="">-- Seleccionar Material --</option>` +
      activeMats.map((m) => `<option value="${Number(m.id) || 0}" data-nombre="${escapeFieldHtml(m.nombre)}" data-unidad="${escapeFieldHtml(m.unidad_medida || 'kg')}">${escapeFieldHtml(m.nombre)} (${escapeFieldHtml(m.unidad_medida || 'kg')})</option>`).join('') +
      `<option value="__CUSTOM__">➕ Otro / Material nuevo (escribir nombre)...</option>`;
    if (prevVal && Array.from(matSelect.options).some((o) => o.value === prevVal)) {
      matSelect.value = prevVal;
    }
    handleFieldMaterialSelectChange();
  }

  if (cliSelect) {
    const prevCli = cliSelect.value;
    let opts = `<option value="">-- Seleccionar Cliente / Punto --</option>`;
    opts += activeClients.map(
      (c) => `<option value="${Number(c.id) || 0}" data-nombre="${escapeFieldHtml(c.nombre_comercial)}">${escapeFieldHtml(c.nombre_comercial)}${c.rnc_cedula ? ' (' + escapeFieldHtml(c.rnc_cedula) + ')' : ''}</option>`
    ).join('');
    cliSelect.innerHTML = opts;
    if (prevCli && Array.from(cliSelect.options).some((o) => o.value === prevCli)) {
      cliSelect.value = prevCli;
    }
  }
}

function handleFieldMaterialSelectChange() {
  const matSelect = document.getElementById('field-material-select');
  const customGroup = document.getElementById('field-custom-material-group');
  const customInput = document.getElementById('field-custom-material-input');
  const unitSelect = document.getElementById('field-unidad-select');
  if (!matSelect) return;

  const isCustom = matSelect.value === '__CUSTOM__';
  if (customGroup) customGroup.classList.toggle('hidden', !isCustom);
  if (customInput) customInput.required = isCustom;

  if (!isCustom && unitSelect && matSelect.selectedIndex > 0) {
    const defaultUnit = matSelect.options[matSelect.selectedIndex]?.getAttribute('data-unidad');
    if (defaultUnit && Array.from(unitSelect.options).some((o) => o.value === defaultUnit)) {
      unitSelect.value = defaultUnit;
    }
  }
}

// ============================================================================
// 3. TELEMETRÍA GPS REAL (CERO COORDENADAS FALSAS POR DEFECTO)
// ============================================================================
function startTelemetryEngine() {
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

    if ((Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) || acc <= 0) {
      return;
    }

    const nowMs = Date.now();
    if (acc > 150 && _hasValidRecentFix && (nowMs - _lastValidFixMs) < 5 * 60 * 1000) {
      return;
    }

    const prevLat = _lastPosition.latitude;
    const prevLng = _lastPosition.longitude;
    const movedSignificantly =
      prevLat === null || prevLng === null ||
      Math.abs(lat - prevLat) > 0.0001 || Math.abs(lng - prevLng) > 0.0001;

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
    checkCollectionPointNotifications();

    if (!_dispatchedRealFix || movedSignificantly) {
      _dispatchedRealFix = true;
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
  };

  if ('geolocation' in navigator) {
    try {
      navigator.geolocation.getCurrentPosition(
        handleGeoSuccess,
        handleGeoError,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      );
      _geoWatchId = navigator.geolocation.watchPosition(
        handleGeoSuccess,
        handleGeoError,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
      );
    } catch (_) {}
  }

  _telemetryTimer = setInterval(() => {
    if (isWorkShiftActive() && _hasValidRecentFix) {
      dispatchTelemetryPacket();
    }
  }, 10000);
}

function updateGpsUiBanner() {
  const coordsEl = document.getElementById('op-gps-coords');
  const statusEl = document.getElementById('op-gps-status');
  if (coordsEl) {
    if (_hasValidRecentFix && _lastPosition.latitude !== null && _lastPosition.longitude !== null) {
      coordsEl.textContent = `${Number(_lastPosition.latitude).toFixed(5)}, ${Number(_lastPosition.longitude).toFixed(5)} (±${_lastPosition.accuracy}m)`;
    } else {
      coordsEl.textContent = _lastPosition.gps_enabled === false ? 'GPS desactivado / sin permiso' : 'Esperando señal GPS real...';
    }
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
    } else if (!_hasValidRecentFix) {
      statusEl.textContent = '📡 Buscando señal GPS...';
      statusEl.style.color = '#fbbf24';
    } else {
      statusEl.textContent = '🛰️ Ruta Activa (10s / 0.1 Hz)';
      statusEl.style.color = '#10b981';
    }
  }
}

async function dispatchTelemetryPacket() {
  const state = getDeviceState();
  if (!state || !state.api_key || !isWorkShiftActive()) return;

  // Nunca transmitir coordenadas falsas antes de recibir una fijación GPS real
  if (!_hasValidRecentFix || _lastPosition.latitude === null || _lastPosition.longitude === null) {
    return;
  }

  const lat = Number(_lastPosition.latitude);
  const lng = Number(_lastPosition.longitude);
  const accuracy = Number(_lastPosition.accuracy) > 0 ? Number(_lastPosition.accuracy) : 4.8;

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)) {
    return;
  }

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

  const body = { timestamp_gps: new Date().toISOString() };
  if (_hasValidRecentFix && _lastPosition.latitude !== null && _lastPosition.longitude !== null) {
    body.latitude = _lastPosition.latitude;
    body.longitude = _lastPosition.longitude;
  }

  try {
    const apiBase = resolveFieldApiBase(state);
    const res = await fetch(`${apiBase}/api/v1/telemetry/shift-end`, {
      method: 'POST',
      headers: getAuthHeaders(state),
      body: JSON.stringify(body)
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
  if (_hasValidRecentFix) {
    dispatchTelemetryPacket();
    showFieldToast('📡 Coordenada GPS enviada a Reciminsa Ops');
  } else {
    showFieldToast('📡 Buscando señal GPS real...');
  }

  if ('geolocation' in navigator) {
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude);
          const lng = Number(pos.coords.longitude);
          const acc = pos.coords.accuracy !== null && !isNaN(pos.coords.accuracy) ? +(pos.coords.accuracy).toFixed(2) : 4.8;
          if (!((Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) || acc <= 0)) {
            const changed =
              !_hasValidRecentFix ||
              _lastPosition.latitude === null ||
              Math.abs(lat - _lastPosition.latitude) > 0.00001 ||
              Math.abs(lng - _lastPosition.longitude) > 0.00001;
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
            if (changed) {
              dispatchTelemetryPacket();
              showFieldToast('📡 Coordenada GPS real enviada a Reciminsa Ops');
            }
          }
        },
        () => {
          // Si la sesión fue revocada y el GPS aún no fijaba, validar contra /auth/sync
          if (!_hasValidRecentFix) syncFieldCatalogs(false);
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 }
      );
    } catch (_) {}
  }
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
    if (_hasValidRecentFix) dispatchTelemetryPacket();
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
// 4. CAPTURA DE BITÁCORA (Unidades múltiples + Material nuevo)
// ============================================================================
function convertQtyToKg(qty, unit) {
  const u = String(unit || 'kg').toLowerCase();
  if (u === 'lb') return +(qty * 0.45359237).toFixed(2);
  if (u === 'ton') return +(qty * 1000).toFixed(2);
  return +qty.toFixed(2);
}

async function handleFieldBitacoraSubmit(e) {
  e.preventDefault();
  const cliSelect = document.getElementById('field-cliente-select');
  const matSelect = document.getElementById('field-material-select');
  const customMatInput = document.getElementById('field-custom-material-input');
  const pesoInput = document.getElementById('field-peso-input');
  const unitSelect = document.getElementById('field-unidad-select');
  const notasInput = document.getElementById('field-notas-input');

  const clienteId = Number(cliSelect.value);
  const clienteNombre = _activeCollectionPoint?.nombre || cliSelect.options[cliSelect.selectedIndex]?.getAttribute('data-nombre') || 'Cliente';
  const isCustomMaterial = matSelect.value === '__CUSTOM__';
  const materialId = isCustomMaterial ? null : Number(matSelect.value);
  const customMatName = isCustomMaterial ? (customMatInput?.value || '').trim() : '';
  const materialNombre = isCustomMaterial
    ? customMatName
    : (matSelect.options[matSelect.selectedIndex]?.getAttribute('data-nombre') || 'Material');
  const cantidad = parseFloat(pesoInput.value);
  const unidad = (unitSelect && unitSelect.value) || 'kg';
  const pesoKg = convertQtyToKg(cantidad, unidad);
  const notas = (notasInput.value || '').trim();

  if (!clienteId || (!materialId && !customMatName) || isNaN(cantidad) || cantidad <= 0) {
    showFieldToast('⚠️ Selecciona cliente, material (o escribe uno nuevo) y una cantidad mayor a 0');
    return;
  }

  if (_lastPosition.is_mock === true) {
    showFieldToast('🚨 Bloqueado: Desactiva el simulador de GPS (Mock Locations) para registrar bitácoras');
    return;
  }

  const record = {
    client_record_uuid: generateUuidV4(),
    cliente_origen_id: clienteId,
    cliente_nombre: clienteNombre,
    material_id: isCustomMaterial ? '__CUSTOM__' : materialId,
    material_nombre: materialNombre,
    material_nombre_custom: isCustomMaterial ? customMatName : '',
    es_material_nuevo: isCustomMaterial,
    cantidad: +cantidad.toFixed(2),
    unidad_medida: unidad,
    peso_kg: pesoKg,
    punto_recoleccion_id: _activeCollectionPoint ? _activeCollectionPoint.id : null,
    latitud_captura: _hasValidRecentFix ? _lastPosition.latitude : null,
    longitud_captura: _hasValidRecentFix ? _lastPosition.longitude : null,
    precision_gps: _hasValidRecentFix ? _lastPosition.accuracy : null,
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
  if (customMatInput) customMatInput.value = '';
  clearActiveCollectionPoint();
  renderOfflineQueueList();

  await flushOfflineBitacoraQueue(false);
}

async function flushOfflineBitacoraQueue(manual = false) {
  const state = getDeviceState();
  if (!state || !state.api_key) return;

  const queue = getOfflineQueue();
  const pending = queue.filter((item) => item.is_synced === false && !item.sync_rejected_reason);

  if (pending.length === 0) {
    if (manual) showFieldToast('✅ Cola de bitácoras sincronizada');
    return;
  }

  if (!navigator.onLine) {
    if (manual) showFieldToast('📴 Sin cobertura: la cola se enviará automáticamente al recuperar señal');
    return;
  }

  let totalSyncedCount = 0;
  let lastAutoSavedDirect = false;

  try {
    for (let offset = 0; offset < pending.length; offset += MAX_BATCH_SIZE) {
      const batch = pending.slice(offset, offset + MAX_BATCH_SIZE).map((item) => ({
        client_record_uuid: item.client_record_uuid,
        cliente_origen_id: item.cliente_origen_id,
        cliente_nombre_custom: item.punto_recoleccion_id ? item.cliente_nombre : undefined,
        material_id: item.material_id,
        material_nombre_custom: item.material_nombre_custom || undefined,
        cantidad: item.cantidad ?? item.peso_kg,
        unidad: item.unidad_medida || 'kg',
        peso_kg: item.peso_kg,
        punto_recoleccion_id: item.punto_recoleccion_id || undefined,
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
      if (data.auto_saved_to_db === true) lastAutoSavedDirect = true;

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
          item.auto_saved_to_db = Boolean(data.auto_saved_to_db);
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
      showFieldToast(
        lastAutoSavedDirect
          ? `⚡ ${totalSyncedCount} recogida(s) guardada(s) directo en la Base de Datos`
          : `📤 ${totalSyncedCount} recogida(s) sincronizada(s) con Reciminsa Ops`
      );
      syncFieldCatalogs(false);
    }
  } catch (_) {
    renderOfflineQueueList();
    if (manual) {
      showFieldToast('📴 Guardado en cola Offline-First (pendiente de señal)');
    }
  }
}

// ============================================================================
// 5. EGRESOS EN RUTA (INSERT-Only + Cola Offline-First)
// ============================================================================
async function handleFieldEgresoSubmit(e) {
  e.preventDefault();
  const catEl = document.getElementById('field-egreso-categoria');
  const conEl = document.getElementById('field-egreso-concepto');
  const monEl = document.getElementById('field-egreso-monto');
  const metEl = document.getElementById('field-egreso-metodo');
  const notEl = document.getElementById('field-egreso-notas');

  const categoria = (catEl?.value || 'Transporte').trim();
  const concepto = (conEl?.value || '').trim();
  const monto = parseFloat(monEl?.value);
  const metodoPago = (metEl?.value || 'Efectivo').trim();
  const notas = (notEl?.value || '').trim();

  if (!concepto || isNaN(monto) || monto <= 0) {
    showFieldToast('⚠️ Ingresa concepto y un monto mayor a 0');
    return;
  }

  if (_lastPosition.is_mock === true) {
    showFieldToast('🚨 Bloqueado: Desactiva Mock GPS para registrar egresos');
    return;
  }

  const record = {
    client_record_uuid: generateUuidV4(),
    categoria,
    concepto,
    monto: +monto.toFixed(2),
    metodo_pago: metodoPago,
    notas,
    fecha: new Date().toISOString().slice(0, 10),
    latitud_captura: _hasValidRecentFix ? _lastPosition.latitude : null,
    longitud_captura: _hasValidRecentFix ? _lastPosition.longitude : null,
    timestamp_captura: new Date().toISOString(),
    is_synced: false,
    sincronizado_at: null,
    sync_rejected_reason: null
  };

  const q = getOfflineExpenseQueue();
  q.unshift(record);
  saveOfflineExpenseQueue(q);

  if (conEl) conEl.value = '';
  if (monEl) monEl.value = '';
  if (notEl) notEl.value = '';
  renderOfflineQueueList();

  await flushOfflineExpenseQueue(false);
}

async function flushOfflineExpenseQueue(manual = false) {
  const state = getDeviceState();
  if (!state || !state.api_key) return;

  const queue = getOfflineExpenseQueue();
  const pending = queue.filter((item) => item.is_synced === false && !item.sync_rejected_reason);
  if (pending.length === 0) return;

  if (!navigator.onLine) {
    if (manual) showFieldToast('📴 Sin señal: egresos guardados en cola offline');
    return;
  }

  let syncedCount = 0;
  let lastAutoSavedExp = false;
  try {
    for (let offset = 0; offset < pending.length; offset += MAX_BATCH_SIZE) {
      const batch = pending.slice(offset, offset + MAX_BATCH_SIZE).map((item) => ({
        client_record_uuid: item.client_record_uuid,
        categoria: item.categoria,
        concepto: item.concepto,
        monto: item.monto,
        metodo_pago: item.metodo_pago,
        notas: item.notas,
        fecha: item.fecha,
        latitud_captura: item.latitud_captura,
        longitud_captura: item.longitud_captura,
        timestamp_captura: item.timestamp_captura
      }));

      const apiBase = resolveFieldApiBase(state);
      const res = await fetch(`${apiBase}/api/v1/egreso/entry`, {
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
        showFieldToast('⚠️ ' + (data.error || 'Egreso guardado en cola local'));
        break;
      }

      applyReactiveEmployeeIdentity(data);
      if (data.auto_saved_to_db === true) lastAutoSavedExp = true;
      const syncedAt = data.sincronizado_at || new Date().toISOString();
      const okSet = new Set([
        ...(Array.isArray(data.synced_uuids) ? data.synced_uuids : []),
        ...(Array.isArray(data.duplicates_ignored) ? data.duplicates_ignored : [])
      ]);

      queue.forEach((item) => {
        if (okSet.has(item.client_record_uuid)) {
          item.is_synced = true;
          item.auto_saved_to_db = Boolean(data.auto_saved_to_db);
          item.sincronizado_at = item.sincronizado_at || syncedAt;
          syncedCount++;
        }
      });
      saveOfflineExpenseQueue(queue);
    }

    renderOfflineQueueList();
    if (syncedCount > 0) {
      showFieldToast(
        lastAutoSavedExp
          ? `⚡ ${syncedCount} egreso(s) guardado(s) directo en la Base de Datos`
          : `💸 ${syncedCount} egreso(s) enviado(s) a Reciminsa Ops`
      );
    }
  } catch (_) {
    renderOfflineQueueList();
  }
}

async function flushAllOfflineQueues(manual = false) {
  await flushOfflineBitacoraQueue(manual);
  await flushOfflineExpenseQueue(manual);
}

function renderOfflineQueueList() {
  const listEl = document.getElementById('field-local-queue-list');
  if (!listEl) return;

  const bitItems = getOfflineQueue().map((x) => ({ ...x, _kind: 'bitacora' }));
  const expItems = getOfflineExpenseQueue().map((x) => ({ ...x, _kind: 'egreso' }));
  const merged = [...bitItems, ...expItems].sort((a, b) =>
    String(b.timestamp_captura || '').localeCompare(String(a.timestamp_captura || ''))
  );

  if (merged.length === 0) {
    listEl.innerHTML = `
      <div style="padding:14px; text-align:center; color:var(--text-muted); font-size:0.78rem;">
        Aún no se han capturado recogidas ni egresos en este dispositivo.
      </div>
    `;
    return;
  }

  listEl.innerHTML = merged.slice(0, 20).map((item) => {
    let badgeHtml = `<span class="pill-badge pill-badge--amber">⏳ is_synced: 0</span>`;
    if (item.is_synced) {
      badgeHtml = `<span class="pill-badge pill-badge--green">✅ is_synced: 1</span>`;
    } else if (item.sync_rejected_reason) {
      badgeHtml = `<span class="pill-badge" style="background:rgba(239,68,68,0.18); color:#f87171;">⛔ ${escapeFieldHtml(item.sync_rejected_reason)}</span>`;
    }

    const safeUuid = escapeFieldHtml(String(item.client_record_uuid || '').slice(0, 12));

    if (item._kind === 'egreso') {
      return `
        <div class="queue-item" style="border-color:rgba(245,158,11,0.3);">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
            <strong style="min-width:0; flex:1 1 160px; color:#fbbf24;">💸 ${escapeFieldHtml(item.concepto)} — RD$ ${Number(item.monto || 0).toFixed(2)}</strong>
            ${badgeHtml}
          </div>
          <div style="color:var(--text-secondary); font-size:0.75rem;">
            🏷️ ${escapeFieldHtml(item.categoria)} &bull; 💳 ${escapeFieldHtml(item.metodo_pago || 'Efectivo')}${item.notas ? ' &bull; 📝 ' + escapeFieldHtml(item.notas) : ''}
          </div>
          <div style="color:var(--text-muted); font-size:0.7rem; margin-top:4px; font-family:monospace;">
            UUID: ${safeUuid}... | Captura: ${escapeFieldHtml(new Date(item.timestamp_captura).toLocaleTimeString())}
          </div>
        </div>
      `;
    }

    const safeMat = escapeFieldHtml(item.material_nombre || 'Material');
    const safeCli = escapeFieldHtml(item.cliente_nombre || 'Cliente');
    const safeNotas = item.notas ? ` &bull; 📝 ${escapeFieldHtml(item.notas)}` : '';
    const qtyVal = Number(item.cantidad ?? item.peso_kg ?? 0).toFixed(2);
    const unitStr = escapeFieldHtml(item.unidad_medida || 'kg');

    return `
      <div class="queue-item">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
          <strong style="min-width:0; flex:1 1 160px;">♻️ ${safeMat}${item.es_material_nuevo ? ' 🆕' : ''} — ${qtyVal} ${unitStr}</strong>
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
// 6. PUNTOS DE RECOLECCIÓN ASIGNADOS + MOTOR DE NOTIFICACIONES
// ============================================================================
function renderFieldCollectionPoints() {
  const listEl = document.getElementById('field-collection-points-list');
  const badgeEl = document.getElementById('field-points-tab-badge');
  const points = getLocalCollectionPoints();
  const pendingCount = points.filter((p) => p.estado !== 'COMPLETADO').length;

  if (badgeEl) {
    badgeEl.textContent = String(pendingCount);
    badgeEl.classList.toggle('hidden', pendingCount === 0);
  }

  if (!listEl) return;
  if (points.length === 0) {
    listEl.innerHTML = `
      <div style="padding:14px; text-align:center; color:var(--text-muted); font-size:0.78rem; border:1px dashed var(--border); border-radius:10px;">
        No tienes puntos de recolección asignados todavía.<br>
        Cuando administración guarde puntos en <strong>Reciminsa Ops</strong>, aparecerán aquí automáticamente con alertas.
      </div>
    `;
    return;
  }

  listEl.innerHTML = points.map((pt) => {
    const isDone = pt.estado === 'COMPLETADO';
    const hasCoords = Number.isFinite(Number(pt.latitud)) && Number.isFinite(Number(pt.longitud)) && pt.latitud !== null;
    let distLabel = '';
    if (hasCoords && _hasValidRecentFix && _lastPosition.latitude !== null) {
      const m = haversineMetersField(_lastPosition.latitude, _lastPosition.longitude, Number(pt.latitud), Number(pt.longitud));
      distLabel = m < 1000 ? `${Math.round(m)} m de ti` : `${(m / 1000).toFixed(1)} km de ti`;
    }
    const sched = [pt.fecha_programada, pt.hora_programada].filter(Boolean).join(' · ') || 'Sin horario fijo';
    const navUrl = hasCoords
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(pt.latitud + ',' + pt.longitud)}`
      : (pt.direccion ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pt.direccion + ' Republica Dominicana')}` : '');

    return `
      <div class="field-point-card ${isDone ? 'field-point-card--done' : ''}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:5px;">
          <strong style="font-size:0.88rem; color:var(--text);">📍 ${escapeFieldHtml(pt.nombre)}</strong>
          <span class="pill-badge ${isDone ? 'pill-badge--green' : 'pill-badge--amber'}">${isDone ? '✅ Listo' : '⏳ Pendiente'}</span>
        </div>
        ${pt.direccion ? `<div style="color:var(--text-secondary); margin-bottom:4px;">🏠 ${escapeFieldHtml(pt.direccion)}</div>` : ''}
        <div style="color:var(--text-muted); font-size:0.74rem; margin-bottom:8px;">
          ⏰ ${escapeFieldHtml(sched)} (${escapeFieldHtml(pt.frecuencia || 'UNICA')})
          ${distLabel ? ` &bull; 📏 <strong>${escapeFieldHtml(distLabel)}</strong>` : ''}
          ${pt.telefono ? `<br>📞 ${escapeFieldHtml(pt.telefono)}` : ''}
          ${pt.notas ? `<br>📝 ${escapeFieldHtml(pt.notas)}` : ''}
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${navUrl ? `<button type="button" class="btn-field-secondary" onclick="openExternalNavigation('${escapeFieldHtml(navUrl)}')">🗺️ Navegar</button>` : ''}
          <button type="button" class="btn-field-secondary" style="border-color:rgba(16,185,129,0.5); color:#34d399;" onclick="startPickupAtPoint(${Number(pt.id)})">⚖️ Recoger Aquí</button>
          ${!isDone ? `<button type="button" class="btn-field-secondary" onclick="markCollectionPointComplete(${Number(pt.id)})">✅ Completar</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function openExternalNavigation(url) {
  try {
    if (window.AndroidNative && typeof window.AndroidNative.OpenUrl === 'function') {
      window.AndroidNative.OpenUrl(url);
      return;
    }
  } catch (_) {}
  window.open(url, '_blank');
}

function startPickupAtPoint(pointId) {
  const pt = getLocalCollectionPoints().find((p) => Number(p.id) === Number(pointId));
  if (!pt) return;
  _activeCollectionPoint = pt;

  const pill = document.getElementById('field-active-point-pill');
  const lbl = document.getElementById('field-active-point-label');
  if (pill && lbl) {
    lbl.textContent = `📍 Punto: ${pt.nombre}${pt.hora_programada ? ' (' + pt.hora_programada + ')' : ''}`;
    pill.classList.remove('hidden');
  }

  const cliSelect = document.getElementById('field-cliente-select');
  if (cliSelect) {
    const matchOpt = Array.from(cliSelect.options).find(
      (o) => Number(o.value) === Number(pt.cliente_id) ||
        (o.getAttribute('data-nombre') || '').toLowerCase() === String(pt.nombre || '').toLowerCase()
    );
    if (matchOpt) {
      cliSelect.value = matchOpt.value;
    } else if (cliSelect.options.length > 1) {
      cliSelect.selectedIndex = 1;
    }
  }

  const notasEl = document.getElementById('field-notas-input');
  if (notasEl && !notasEl.value.trim() && pt.direccion) {
    notasEl.value = `Recogida en ${pt.nombre} (${pt.direccion})`;
  }

  switchFieldTab('bitacora');
  showFieldToast(`📍 Punto "${pt.nombre}" cargado en Bitácora`);
}

function clearActiveCollectionPoint() {
  _activeCollectionPoint = null;
  const pill = document.getElementById('field-active-point-pill');
  if (pill) pill.classList.add('hidden');
}

async function markCollectionPointComplete(pointId) {
  const state = getDeviceState();
  if (!state || !state.api_key) return;
  try {
    const apiBase = resolveFieldApiBase(state);
    const res = await fetch(`${apiBase}/api/v1/collection-points/complete`, {
      method: 'POST',
      headers: getAuthHeaders(state),
      body: JSON.stringify({ id: Number(pointId) })
    });
    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      if (errData.code === 'DEVICE_REVOKED') { handleRevokedDeviceLockout(errData); return; }
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const pts = getLocalCollectionPoints();
    pts.forEach((p) => { if (Number(p.id) === Number(pointId)) p.estado = 'COMPLETADO'; });
    saveLocalCollectionPoints(pts);
    renderFieldCollectionPoints();
    showFieldToast('✅ Punto de recolección marcado como completado');
  } catch (_) {
    showFieldToast('⚠️ Sin señal para marcar completado ahora');
  }
}

function checkCollectionPointNotifications() {
  const points = getLocalCollectionPoints();
  if (!Array.isArray(points) || points.length === 0) return;

  const notified = getNotifiedKeysSet();
  let changed = false;
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const nowMins = now.getHours() * 60 + now.getMinutes();

  points.forEach((pt) => {
    if (!pt || pt.estado === 'COMPLETADO') return;

    // 1. Notificación inmediata enviada desde Ops (nuevo punto o botón "🔔 Notificar Field")
    if (pt.notify_ping_at) {
      const pingKey = `ping:${pt.id}:${pt.notify_ping_at}`;
      if (!notified.has(pingKey)) {
        notified.add(pingKey);
        changed = true;
        deliverFieldSystemNotification(
          `📍 Recogida Asignada: ${pt.nombre}`,
          pt.notify_message || `${pt.direccion || 'Punto de recolección'}${pt.hora_programada ? ' · Hora: ' + pt.hora_programada : ''}`
        );
      }
    }

    // 2. Notificación programada por horario (15 min antes hasta 2h después)
    if (pt.hora_programada && /^\d{2}:\d{2}/.test(pt.hora_programada)) {
      const dueToday = pt.frecuencia === 'DIARIA' || pt.frecuencia === 'SEMANAL' || !pt.fecha_programada || pt.fecha_programada === todayStr;
      if (dueToday) {
        const [hh, mm] = pt.hora_programada.split(':').map(Number);
        const schedMins = hh * 60 + mm;
        const diff = nowMins - schedMins; // -15..+120 min
        if (diff >= -15 && diff <= 120) {
          const schedKey = `sched:${pt.id}:${todayStr}`;
          if (!notified.has(schedKey)) {
            notified.add(schedKey);
            changed = true;
            deliverFieldSystemNotification(
              `⏰ Hora de Recogida: ${pt.nombre}`,
              `Programado para las ${pt.hora_programada}${pt.direccion ? ' en ' + pt.direccion : ''}`
            );
          }
        }
      }
    }

    // 3. Alerta de proximidad GPS (<= 250 metros del punto pendiente)
    if (_hasValidRecentFix && _lastPosition.latitude !== null && pt.latitud !== null && pt.longitud !== null) {
      const distM = haversineMetersField(_lastPosition.latitude, _lastPosition.longitude, Number(pt.latitud), Number(pt.longitud));
      if (distM <= 250) {
        const proxKey = `prox:${pt.id}:${todayStr}`;
        if (!notified.has(proxKey)) {
          notified.add(proxKey);
          changed = true;
          deliverFieldSystemNotification(
            `🚛 Llegaste al Punto: ${pt.nombre}`,
            `Estás a ${Math.round(distM)}m. Abre Puntos para registrar la recogida.`
          );
        }
      }
    }
  });

  if (changed) saveNotifiedKeysSet(notified);
}

// ============================================================================
// 7. CONSULTA EMPRESA / RNC DESDE FIELD (Vía Gateway Ops, CERO Supabase)
// ============================================================================
async function lookupCompanyInField() {
  const input = document.getElementById('field-company-lookup-input');
  const box = document.getElementById('field-company-lookup-result');
  const q = (input?.value || '').trim();
  if (!q) {
    showFieldToast('⚠️ Ingresa un RNC o nombre de empresa');
    return;
  }
  const state = getDeviceState();
  const apiBase = resolveFieldApiBase(state);
  if (box) {
    box.classList.remove('hidden');
    box.innerHTML = `<div class="field-lookup-result">🔍 Consultando DGII y mapa RD...</div>`;
  }
  try {
    const res = await fetch(`${apiBase}/api/v1/company/lookup?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!data || !data.found) {
      if (box) box.innerHTML = `<div class="field-lookup-result" style="border-color:rgba(245,158,11,0.4);">⚠️ No se encontraron resultados para "${escapeFieldHtml(q)}".</div>`;
      return;
    }
    const navUrl = (data.lat && data.lng)
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(data.lat + ',' + data.lng)}`
      : (data.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(data.address)}` : '');

    if (box) {
      box.innerHTML = `
        <div class="field-lookup-result">
          <div style="font-weight:800; color:#34d399; font-size:0.86rem;">🏢 ${escapeFieldHtml(data.name || data.tradeName)}</div>
          ${data.rnc ? `<div><strong>RNC:</strong> ${escapeFieldHtml(data.formattedRnc || data.rnc)} (${escapeFieldHtml(data.status || 'ACTIVO')})</div>` : ''}
          <div><strong>Dirección:</strong> ${escapeFieldHtml(data.address || 'No publicada en mapa')}</div>
          <div><strong>Teléfono:</strong> ${escapeFieldHtml(data.phone || 'No publicado')}</div>
          <div><strong>Correo:</strong> ${escapeFieldHtml(data.email || 'No publicado')}</div>
          ${navUrl ? `<div style="margin-top:8px;"><button type="button" class="btn-field-secondary" onclick="openExternalNavigation('${escapeFieldHtml(navUrl)}')">🗺️ Abrir en Google Maps</button></div>` : ''}
        </div>
      `;
    }
  } catch (_) {
    if (box) box.innerHTML = `<div class="field-lookup-result" style="border-color:rgba(239,68,68,0.4);">❌ Error de red consultando empresa.</div>`;
  }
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
  if (empEl && state.colaborador && state.colaborador.empresa_nombre) {
    empEl.textContent = state.colaborador.empresa_nombre;
  }

  document.getElementById('op-android-id').textContent = `ID: ${state.android_id}`;
  renderFieldSessionMetaBadges(state);

  applyShiftUiState();
  populateFieldSelects();
  renderFieldCollectionPoints();
  renderOfflineQueueList();
  initBatteryMonitor();
  requestPermissionsAndWakeLock();

  if (!options.skipInitialSync) {
    syncFieldCatalogs(false);
  } else {
    checkCollectionPointNotifications();
  }
  startTelemetryEngine();
  flushAllOfflineQueues(false);

  if (_queueWorkerTimer) clearInterval(_queueWorkerTimer);
  _queueWorkerTimer = setInterval(() => {
    if (navigator.onLine) {
      flushAllOfflineQueues(false);
    }
  }, 15000);

  if (_pointsSyncTimer) clearInterval(_pointsSyncTimer);
  _pointsSyncTimer = setInterval(() => {
    if (navigator.onLine) {
      syncFieldCatalogs(false);
    }
  }, 45000);

  if (_pointsNotifyTimer) clearInterval(_pointsNotifyTimer);
  _pointsNotifyTimer = setInterval(() => {
    checkCollectionPointNotifications();
  }, 30000);
}

function updateNetworkBadge() {
  const badge = document.getElementById('field-net-badge');
  if (!badge) return;
  if (navigator.onLine) {
    badge.textContent = '🌐 En línea';
    badge.className = 'pill-badge pill-badge--green';
    flushAllOfflineQueues(false);
  } else {
    badge.textContent = '📴 Offline (SQLite)';
    badge.className = 'pill-badge pill-badge--amber';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const { androidId, deviceModel } = getHardwareTelemetry();
  const hwIdEl = document.getElementById('hw-android-id');
  const hwModEl = document.getElementById('hw-device-model');
  const apiInput = document.getElementById('input-api-base');

  if (hwIdEl) hwIdEl.textContent = androidId;
  if (hwModEl) hwModEl.textContent = deviceModel;
  if (apiInput) {
    apiInput.value = resolveFieldApiBase(null);
  }

  // Gesto oculto para Soporte TI: 5 toques en el logo para mostrar/ocultar URL API
  const brandBadge = document.querySelector('.field-brand-badge');
  if (brandBadge) {
    let tapCount = 0;
    let tapResetTimer = null;
    brandBadge.addEventListener('click', () => {
      tapCount++;
      clearTimeout(tapResetTimer);
      tapResetTimer = setTimeout(() => { tapCount = 0; }, 2000);
      if (tapCount >= 5) {
        tapCount = 0;
        const grp = document.getElementById('field-api-url-group');
        if (grp) {
          grp.classList.toggle('hidden');
          showFieldToast(grp.classList.contains('hidden') ? '🔒 URL de API oculta' : '🛠️ Modo Soporte TI: URL de API visible');
        }
      }
    });
  }

  window.addEventListener('online', updateNetworkBadge);
  window.addEventListener('offline', updateNetworkBadge);
  updateNetworkBadge();

  const existingState = getDeviceState();
  if (existingState && existingState.api_key) {
    bootOperationScreen();
    return;
  }

  // Recordar último Pairing Code ingresado si todavía sigue vigente en el servidor
  const codeInput = document.getElementById('input-pairing-code');
  const rememberedCode = getRememberedPairingCode();
  if (codeInput) {
    codeInput.addEventListener('input', () => {
      const v = (codeInput.value || '').trim().toUpperCase();
      if (v.length >= 6) saveRememberedPairingCode(v);
    });
    if (rememberedCode) {
      codeInput.value = rememberedCode;
      const hint = document.getElementById('pairing-code-remembered-hint');
      if (navigator.onLine) {
        const apiBase = resolveFieldApiBase(null);
        fetch(`${apiBase}/api/v1/device/check-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairing_code: rememberedCode, android_id: androidId })
        })
          .then((r) => r.ok ? r.json() : null)
          .then((chk) => {
            if (!chk) return;
            if (chk.valid) {
              if (hint) {
                hint.textContent = `✅ Código recordado aún activo${chk.colaborador_nombre ? ' (' + chk.colaborador_nombre + ')' : ''} — toca Vincular`;
                hint.classList.remove('hidden');
              }
            } else {
              // Código expirado o revocado -> limpiar automáticamente
              clearRememberedPairingCode();
              if (codeInput.value.trim().toUpperCase() === rememberedCode) {
                codeInput.value = '';
              }
            }
          })
          .catch(() => {});
      } else if (hint) {
        hint.textContent = '💾 Código recordado localmente (se validará al conectar)';
        hint.classList.remove('hidden');
      }
    }
  }
});

window.handleDevicePairing = handleDevicePairing;
window.syncFieldCatalogs = syncFieldCatalogs;
window.forceTelemetryPing = forceTelemetryPing;
window.toggleWorkShift = toggleWorkShift;
window.handleFieldBitacoraSubmit = handleFieldBitacoraSubmit;
window.flushOfflineBitacoraQueue = flushOfflineBitacoraQueue;
window.handleFieldEgresoSubmit = handleFieldEgresoSubmit;
window.flushOfflineExpenseQueue = flushOfflineExpenseQueue;
window.flushAllOfflineQueues = flushAllOfflineQueues;
window.handleFieldMaterialSelectChange = handleFieldMaterialSelectChange;
window.switchFieldTab = switchFieldTab;
window.dismissFieldAlertBanner = dismissFieldAlertBanner;
window.openExternalNavigation = openExternalNavigation;
window.startPickupAtPoint = startPickupAtPoint;
window.clearActiveCollectionPoint = clearActiveCollectionPoint;
window.markCollectionPointComplete = markCollectionPointComplete;
window.lookupCompanyInField = lookupCompanyInField;

/* ============================================================================
   TELEMETRY-OPS.JS – Consola de Supervisión Geoespacial y Puntos de Recolección (Reciminsa Ops v2.1)
   Implementa:
   - Monitoreo de Telemetría cada 10s (0.1 Hz), gps_enabled, battery_level e is_mock
   - Algoritmo inmune a Clock Drift (segundos_sin_senal calculado en servidor)
   - Segmentación limpia de polilíneas (sin líneas fantasma a coordenadas por defecto ni saltos imposibles)
   - Gestión de Puntos de Recolección guardados -> envío a Reciminsa Field + notificaciones programadas e instantáneas
   ============================================================================ */

let _opsMap = null;
let _opsMarkers = {};
let _opsPolylines = {};
let _opsPointMarkers = {};
let _opsTelemetryInterval = null;
let _opsLocalSecondInterval = null;
let _opsRealtimeChannel = null;
let _opsFleetDevicesState = [];
let _opsCollectionPointsState = [];
let _opsPendingBitacorasCount = 0;
let _opsMapPickMode = false;

function _opsApiEndpoint(path) {
  return typeof window.getOpsApiUrl === 'function' ? window.getOpsApiUrl(path) : path;
}

function _getTelemetryOpsDbId() {
  try {
    const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
    if (s.familyId) return `family_${s.familyId}`;
    return s.accountId || 'default';
  } catch (_) {
    return 'default';
  }
}

function _escTele(val) {
  return typeof escapeHtml === 'function'
    ? escapeHtml(val)
    : String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function _haversineMetersOps(lat1, lon1, lat2, lon2) {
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

function _isLegacyFakeCoordOps(lat, lng) {
  return Math.abs(Number(lat) - 18.486058) < 0.00001 && Math.abs(Number(lng) - (-69.931212)) < 0.00001;
}

function formatElapsedDisconnection(deltaSeconds) {
  if (deltaSeconds === null || deltaSeconds === undefined) return 'Sin reportes previos';
  if (deltaSeconds <= 60) return `${deltaSeconds}s`;
  const mins = Math.max(1, Math.floor(deltaSeconds / 60));
  if (mins < 60) return `Sin señal hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `Sin señal hace ${hrs}h ${remMins}m`;
}

function resolveUnitVisualState(dev) {
  if (!dev || !dev.is_paired) return 'PENDIENTE_VINCULACION';
  if (dev.en_turno === false || dev.estado_conexion === 'FUERA_DE_TURNO') return 'FUERA_DE_TURNO';
  const secs = dev.segundos_sin_senal !== undefined && dev.segundos_sin_senal !== null
    ? Number(dev.segundos_sin_senal)
    : (dev.delta_seconds !== undefined && dev.delta_seconds !== null ? Number(dev.delta_seconds) : null);
  if (secs !== null && secs <= 60) return 'CONECTADO';
  return 'DESCONECTADO';
}

function renderTelemetryOpsPage(container) {
  container.innerHTML = `
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
      <div>
        <h2 class="section-title">🛰️ Supervisión Logística en Tiempo Real (Reciminsa Ops)</h2>
        <p class="section-subtitle">
          Muestreo: <strong>10s (0.1 Hz)</strong> &bull; Ventana crítica en reloj servidor: <strong>60 segundos</strong> &bull; Contador local: <strong>1 Hz</strong>
        </p>
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <button class="btn-secondary" onclick="refreshTelemetryOpsView(true)" style="font-size:0.84rem; padding:8px 14px;">
          🔄 Actualizar Ahora
        </button>
        <button class="btn-secondary" onclick="navigate('colaboradores')" style="font-size:0.84rem; padding:8px 14px;">
          🔑 Gestionar Pairing Codes
        </button>
        <button type="button" id="btn-ops-open-collection-points" class="btn-primary" onclick="openCollectionPointModal()" style="background:var(--clr-primary-light); color:#0a0f1d; font-weight:800; font-size:0.84rem; padding:8px 14px;">
          📍 Nuevo Punto de Recolección
        </button>
      </div>
    </div>

    <!-- KPIs de Estado de Flota -->
    <div class="stats-grid" style="margin-bottom:20px; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));">
      <div class="stat-card" style="border-color:rgba(16,185,129,0.4);">
        <div class="stat-label" style="color:#10b981;">🟢 Conectados (&le; 60s)</div>
        <div class="stat-value stat-value--green" id="tele-stat-online">0</div>
        <div class="stat-sub">en_turno = TRUE y &le; 60s</div>
      </div>
      <div class="stat-card" style="border-color:rgba(239,68,68,0.4);">
        <div class="stat-label" style="color:#f87171;">🔴 Sin Señal (&gt; 60s)</div>
        <div class="stat-value" id="tele-stat-offline" style="color:#f87171;">0</div>
        <div class="stat-sub">Coordenada congelada (&gt; 6 paquetes)</div>
      </div>
      <div class="stat-card" style="border-color:rgba(59,130,246,0.4);">
        <div class="stat-label" style="color:#60a5fa;">🔵 Fuera de Turno</div>
        <div class="stat-value" id="tele-stat-offshift" style="color:#60a5fa;">0</div>
        <div class="stat-sub">Jornada cerrada por chofer</div>
      </div>
      <div class="stat-card" style="border-color:rgba(245,158,11,0.4);">
        <div class="stat-label" style="color:#fbbf24;">📍 Puntos Guardados</div>
        <div class="stat-value" id="tele-stat-points" style="color:#fbbf24;">0</div>
        <div class="stat-sub">Enviados a Reciminsa Field</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">📥 Bitácoras Pendientes</div>
        <div class="stat-value stat-value--blue" id="tele-stat-pending-bit">0</div>
        <div class="stat-sub"><a href="javascript:void(0)" onclick="navigate('bitacoras')" style="color:var(--clr-primary-light);">Ir a auditoría de entrada &rarr;</a></div>
      </div>
    </div>

    <!-- Mapa Geoespacial + Lista de Unidades -->
    <div style="display:grid; grid-template-columns: 1.7fr 1fr; gap:18px; align-items:start; margin-bottom:20px;" class="telemetry-ops-grid">
      <div class="card card--elevated" style="padding:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">
          <div style="font-weight:700; font-size:0.92rem;">🗺️ Mapa Operativo de Recolectores y Puntos</div>
          <div style="display:flex; gap:12px; font-size:0.76rem; flex-wrap:wrap;">
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#10b981; display:inline-block;"></span> Conectado</span>
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#ef4444; border:2px solid #64748b; display:inline-block;"></span> Sin señal</span>
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#3b82f6; display:inline-block;"></span> Fuera de turno</span>
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#f59e0b; display:inline-block;"></span> Punto de Recolección</span>
          </div>
        </div>
        <div id="ops-map-pick-banner" class="hidden" style="margin-bottom:8px; padding:8px 12px; border-radius:8px; background:rgba(245,158,11,0.16); border:1px solid rgba(245,158,11,0.5); color:#fde68a; font-size:0.82rem; font-weight:700; display:none; justify-content:space-between; align-items:center; gap:8px;">
          <span>📌 Toca cualquier lugar del mapa para seleccionar las coordenadas del Punto de Recolección</span>
          <button type="button" class="btn-secondary" style="padding:4px 10px; font-size:0.75rem;" onclick="cancelOpsMapPickMode()">Cancelar</button>
        </div>
        <div id="ops-leaflet-map" style="width:100%; height:440px; border-radius:10px; overflow:hidden; border:1px solid var(--clr-border); background:#0f172a;"></div>
      </div>

      <div class="card card--elevated" style="padding:16px;">
        <h3 style="margin:0 0 12px 0; font-size:0.96rem; font-weight:700;">📡 Estado de Enlace por Unidad (Inmune a Clock Drift)</h3>
        <div id="ops-telemetry-units-list" style="display:flex; flex-direction:column; gap:10px; max-height:430px; overflow-y:auto;">
          <div style="padding:20px; text-align:center; color:var(--clr-text-muted); font-size:0.85rem;">Cargando telemetría...</div>
        </div>
      </div>
    </div>

    <!-- Panel de Puntos de Recolección Guardados (Enviados a Reciminsa Field con Alertas) -->
    <div class="card card--elevated" style="padding:18px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
        <div>
          <h3 style="margin:0; font-size:1.02rem; font-weight:800;">📍 Puntos de Recolección Guardados (Ruta &rarr; Reciminsa Field)</h3>
          <p style="margin:3px 0 0; font-size:0.8rem; color:var(--clr-text-muted);">
            Guarda ubicaciones y horarios de recogida. Se sincronizan automáticamente al teléfono de <strong>Reciminsa Field</strong> y disparan notificación al chofer cuando corresponde.
          </p>
        </div>
        <button type="button" class="btn-primary" onclick="openCollectionPointModal()" style="background:var(--clr-primary-light); color:#0a0f1d; font-weight:800; font-size:0.82rem; padding:8px 14px;">
          ➕ Agregar Punto
        </button>
      </div>
      <div id="ops-collection-points-list" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap:12px;">
        <div style="padding:16px; text-align:center; color:var(--clr-text-muted); font-size:0.84rem; grid-column:1/-1;">Cargando puntos de recolección...</div>
      </div>
    </div>

    <div id="ops-collection-point-modal-root"></div>

    <style>
      @media (max-width: 960px) {
        .telemetry-ops-grid { grid-template-columns: 1fr !important; }
      }
    </style>
  `;

  initOpsLeafletMap();
  initOpsSupabaseRealtimeTelemetry();
  refreshTelemetryOpsView(false);

  if (_opsTelemetryInterval) clearInterval(_opsTelemetryInterval);
  _opsTelemetryInterval = setInterval(() => {
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'telemetria') {
      refreshTelemetryOpsView(false);
    }
  }, 4000);

  if (_opsLocalSecondInterval) clearInterval(_opsLocalSecondInterval);
  _opsLocalSecondInterval = setInterval(() => {
    if (typeof getCurrentPage !== 'function' || getCurrentPage() !== 'telemetria') return;
    if (!Array.isArray(_opsFleetDevicesState) || _opsFleetDevicesState.length === 0) return;

    let stateChanged = false;
    _opsFleetDevicesState.forEach((dev) => {
      if (dev.is_paired && dev.en_turno !== false && dev.segundos_sin_senal !== null && dev.segundos_sin_senal !== undefined) {
        dev.segundos_sin_senal += 1;
        dev.delta_seconds = dev.segundos_sin_senal;
        if (dev.segundos_sin_senal > 60 && dev.estado_conexion === 'CONECTADO') {
          dev.estado_conexion = 'DESCONECTADO';
          dev.is_connected = false;
          stateChanged = true;
        }
      }
    });

    if (stateChanged) {
      renderTelemetryStateToDom();
    } else {
      renderOpsUnitsStatusList(_opsFleetDevicesState);
    }
  }, 1000);
}

function initOpsLeafletMap() {
  const mapEl = document.getElementById('ops-leaflet-map');
  if (!mapEl || typeof L === 'undefined') return;

  if (_opsMap) {
    try { _opsMap.remove(); } catch (_) {}
    _opsMap = null;
  }
  _opsMarkers = {};
  _opsPolylines = {};
  _opsPointMarkers = {};
  _opsMapPickMode = false;

  _opsMap = L.map('ops-leaflet-map').setView([18.4861, -69.9312], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap | Reciminsa Ops'
  }).addTo(_opsMap);

  _opsMap.on('click', (ev) => {
    if (!_opsMapPickMode) return;
    _opsMapPickMode = false;
    const banner = document.getElementById('ops-map-pick-banner');
    if (banner) banner.style.display = 'none';
    openCollectionPointModal(window._opsDraftCollectionPoint || null, {
      latitud: +ev.latlng.lat.toFixed(6),
      longitud: +ev.latlng.lng.toFixed(6)
    });
  });

  setTimeout(() => {
    try { if (_opsMap) _opsMap.invalidateSize(); } catch (_) {}
  }, 250);
}

function startOpsMapPickMode() {
  window._opsDraftCollectionPoint = _collectCollectionPointModalDraft();
  closeCollectionPointModal();
  _opsMapPickMode = true;
  const banner = document.getElementById('ops-map-pick-banner');
  if (banner) {
    banner.classList.remove('hidden');
    banner.style.display = 'flex';
  }
  document.getElementById('ops-leaflet-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (typeof showToast === 'function') {
    showToast('📌 Toca el mapa donde deseas ubicar el punto de recolección', 'info');
  }
}

function cancelOpsMapPickMode() {
  _opsMapPickMode = false;
  const banner = document.getElementById('ops-map-pick-banner');
  if (banner) banner.style.display = 'none';
  if (window._opsDraftCollectionPoint) {
    openCollectionPointModal(window._opsDraftCollectionPoint);
  }
}

function initOpsSupabaseRealtimeTelemetry() {
  try {
    if (typeof isSupabaseActive === 'undefined' || !isSupabaseActive || !supabaseClient) return;
    if (_opsRealtimeChannel) return;

    _opsRealtimeChannel = supabaseClient
      .channel('recim-ops-fleet-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dispositivos_campo' },
        () => {
          if (typeof getCurrentPage === 'function' && getCurrentPage() === 'telemetria') {
            refreshTelemetryOpsView(false);
          }
        }
      )
      .subscribe();
  } catch (_) {}
}

async function refreshTelemetryOpsView(manual = false) {
  try {
    const dbId = _getTelemetryOpsDbId();
    const res = await fetch(_opsApiEndpoint(`/api/v1/ops/fleet?db_id=${encodeURIComponent(dbId)}`));
    if (res.ok) {
      const data = await res.json();
      _opsFleetDevicesState = Array.isArray(data.devices) ? data.devices : [];
      _opsCollectionPointsState = Array.isArray(data.puntos_recoleccion) ? data.puntos_recoleccion : [];
      const bitacoras = Array.isArray(data.bitacoras) ? data.bitacoras : [];
      _opsPendingBitacorasCount = bitacoras.filter(
        (b) => b.estado_aprobacion !== 'ACEPTADA' && b.estado_registro !== 'ANULADO' && !b.guardado_en_supabase
      ).length;

      renderTelemetryStateToDom();

      if (manual && typeof showToast === 'function') {
        showToast('🛰️ Telemetría y puntos sincronizados en tiempo real', 'info');
      }
      return;
    }
  } catch (_) {}

  try {
    if (typeof isSupabaseActive !== 'undefined' && isSupabaseActive && supabaseClient) {
      const { data: rows, error } = await supabaseClient
        .from('vista_monitoreo_flota')
        .select('*');
      if (!error && Array.isArray(rows)) {
        _opsFleetDevicesState = rows.map((r) => ({
          id: r.dispositivo_id,
          dispositivo_id: r.dispositivo_id,
          empresa_id: r.empresa_id,
          colaborador_id: r.colaborador_id,
          nombre_empleado: r.nombre_empleado,
          colaborador_nombre: r.nombre_empleado,
          telefono: r.telefono || '',
          device_model: r.device_model,
          is_paired: true,
          en_turno: r.en_turno !== false,
          estado_conexion: r.estado_conexion,
          is_connected: r.estado_conexion === 'CONECTADO',
          segundos_sin_senal: r.segundos_sin_senal,
          delta_seconds: r.segundos_sin_senal,
          last_latitude: r.last_latitude,
          last_longitude: r.last_longitude,
          last_accuracy: r.last_accuracy,
          last_speed: r.last_speed,
          gps_enabled: r.gps_enabled !== false,
          is_mock_location: Boolean(r.is_mock_location),
          battery_level: r.battery_level ?? 100,
          last_seen_at: r.last_seen_at,
          recent_track: []
        }));
        renderTelemetryStateToDom();
      }
    }
  } catch (_) {}
}

function renderTelemetryStateToDom() {
  const pairedDevices = _opsFleetDevicesState.filter((d) => d.is_paired);
  const connectedCount = pairedDevices.filter((d) => resolveUnitVisualState(d) === 'CONECTADO').length;
  const disconnectedCount = pairedDevices.filter((d) => resolveUnitVisualState(d) === 'DESCONECTADO').length;
  const offShiftCount = pairedDevices.filter((d) => resolveUnitVisualState(d) === 'FUERA_DE_TURNO').length;

  const onlineEl = document.getElementById('tele-stat-online');
  const offlineEl = document.getElementById('tele-stat-offline');
  const offShiftEl = document.getElementById('tele-stat-offshift');
  const pointsEl = document.getElementById('tele-stat-points');
  const pendEl = document.getElementById('tele-stat-pending-bit');

  if (onlineEl) onlineEl.textContent = connectedCount;
  if (offlineEl) offlineEl.textContent = disconnectedCount;
  if (offShiftEl) offShiftEl.textContent = offShiftCount;
  if (pointsEl) pointsEl.textContent = _opsCollectionPointsState.length;
  if (pendEl) pendEl.textContent = _opsPendingBitacorasCount;

  updateOpsMapMarkers(pairedDevices);
  updateOpsCollectionPointMarkers(_opsCollectionPointsState);
  renderOpsUnitsStatusList(_opsFleetDevicesState);
  renderOpsCollectionPointsList(_opsCollectionPointsState);
}

/**
 * Construye segmentos continuos del rastro GPS evitando líneas fantasma:
 * - Descarta la coordenada heredada de prueba (18.486058, -69.931212)
 * - Filtra solo el último día/jornada activa
 * - Rompe la polilínea si existe un salto imposible (> 5 km en < 3 min o brecha > 3 horas)
 */
function buildCleanContinuousTrackSegments(recentTrack) {
  if (!Array.isArray(recentTrack) || recentTrack.length < 2) return [];

  const valid = recentTrack
    .map((t) => ({
      lat: Number(t.latitud),
      lng: Number(t.longitud),
      ts: t.received_at ? new Date(t.received_at).getTime() : 0
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .filter((p) => !(Math.abs(p.lat) < 0.000001 && Math.abs(p.lng) < 0.000001))
    .filter((p) => !_isLegacyFakeCoordOps(p.lat, p.lng));

  if (valid.length < 2) return [];

  const segments = [];
  let current = [[valid[0].lat, valid[0].lng]];

  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const distM = _haversineMetersOps(prev.lat, prev.lng, curr.lat, curr.lng);
    const dtMs = prev.ts && curr.ts ? Math.abs(curr.ts - prev.ts) : 60000;
    const isTeleportJump = distM > 5000 && dtMs < 3 * 60 * 1000;
    const isLongBreak = dtMs > 3 * 60 * 60 * 1000;

    if (isTeleportJump || isLongBreak) {
      if (current.length > 1) segments.push(current);
      current = [[curr.lat, curr.lng]];
    } else {
      current.push([curr.lat, curr.lng]);
    }
  }
  if (current.length > 1) segments.push(current);

  // Mostrar solo el segmento continuo más reciente del turno
  return segments.length > 0 ? [segments[segments.length - 1]] : [];
}

function updateOpsMapMarkers(pairedDevices) {
  if (!_opsMap || typeof L === 'undefined') return;

  const bounds = [];

  pairedDevices.forEach((dev) => {
    const lat = Number(dev.last_latitude);
    const lng = Number(dev.last_longitude);
    if (isNaN(lat) || isNaN(lng) || (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)) return;
    if (_isLegacyFakeCoordOps(lat, lng)) return;

    bounds.push([lat, lng]);

    const visualState = resolveUnitVisualState(dev);
    const secs = dev.segundos_sin_senal ?? dev.delta_seconds ?? 0;
    const empName = dev.nombre_empleado || dev.colaborador_nombre || 'Colaborador';

    let fillColor = '#ef4444';
    let strokeColor = '#64748b';
    let glowShadow = '0 0 6px rgba(239,68,68,0.6)';
    let statusBadge = `<span style="color:#ef4444; font-weight:800;">🔴 Desconectado (${formatElapsedDisconnection(secs)})</span>`;

    if (visualState === 'CONECTADO') {
      fillColor = '#10b981';
      strokeColor = '#059669';
      glowShadow = '0 0 12px rgba(16,185,129,0.85)';
      statusBadge = `<span style="color:#10b981; font-weight:800;">🟢 Conectado / En ruta (${secs}s)</span>`;
    } else if (visualState === 'FUERA_DE_TURNO') {
      fillColor = '#3b82f6';
      strokeColor = '#1d4ed8';
      glowShadow = '0 0 8px rgba(59,130,246,0.65)';
      statusBadge = `<span style="color:#3b82f6; font-weight:800;">🔵 Fuera de turno (Cierre de ruta)</span>`;
    }

    if (dev.is_mock_location || dev.gps_enabled === false) {
      strokeColor = '#dc2626';
    }

    const iconHtml = `
      <div style="
        width: 26px; height: 26px; border-radius: 50%;
        background: ${fillColor};
        border: 3px solid ${strokeColor};
        box-shadow: ${glowShadow};
        display:flex; align-items:center; justify-content:center; color:#fff; font-size:12px; font-weight:bold;
      ">${visualState === 'FUERA_DE_TURNO' ? '🅿️' : '🚛'}</div>
    `;

    const customIcon = L.divIcon({
      className: 'recim-ops-gps-marker',
      html: iconHtml,
      iconSize: [26, 26],
      iconAnchor: [13, 13]
    });

    const popupContent = `
      <div style="font-family:sans-serif; min-width:220px; font-size:12.5px; color:#0f172a;">
        <div style="font-weight:800; font-size:14px; margin-bottom:4px;">👷 ${_escTele(empName)}</div>
        <div style="margin-bottom:6px;">${statusBadge}</div>
        <div><strong>Hardware ID:</strong> <code>${_escTele(dev.android_id || 'N/A')}</code></div>
        <div><strong>Terminal:</strong> ${_escTele(dev.device_model || 'Android')} &bull; 🔋 ${Number(dev.battery_level ?? 100)}%</div>
        ${dev.is_mock_location ? `<div style="margin:4px 0; padding:4px 6px; border-radius:4px; background:#fef2f2; border:1px solid #ef4444; color:#b91c1c; font-weight:800;">🚨 ALERTA: GPS Falso (Mock Location) Detectado</div>` : ''}
        ${dev.gps_enabled === false ? `<div style="margin:4px 0; padding:4px 6px; border-radius:4px; background:#fffbeb; border:1px solid #f59e0b; color:#b45309; font-weight:800;">⚠️ ALERTA: Sensor GPS apagado manualmente</div>` : ''}
        <div><strong>Coordenada ${visualState === 'CONECTADO' ? 'Actual' : (visualState === 'FUERA_DE_TURNO' ? 'Cierre Ruta' : 'Congelada')}:</strong> ${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
        <div><strong>Velocidad:</strong> ${Number(dev.last_speed || 0).toFixed(1)} m/s | <strong>Precisión:</strong> &plusmn;${Number(dev.last_accuracy || 0).toFixed(1)}m</div>
        <div style="color:#475569; font-size:11px; margin-top:4px;">Último reporte servidor: ${_escTele(dev.last_seen_at ? new Date(dev.last_seen_at).toLocaleTimeString() : 'N/A')}</div>
      </div>
    `;

    if (_opsMarkers[dev.id]) {
      _opsMarkers[dev.id].setLatLng([lat, lng]);
      _opsMarkers[dev.id].setIcon(customIcon);
      _opsMarkers[dev.id].setPopupContent(popupContent);
    } else {
      _opsMarkers[dev.id] = L.marker([lat, lng], { icon: customIcon })
        .addTo(_opsMap)
        .bindPopup(popupContent);
    }

    const cleanSegments = buildCleanContinuousTrackSegments(dev.recent_track);
    const lineColor = visualState === 'CONECTADO' ? '#10b981' : (visualState === 'FUERA_DE_TURNO' ? '#3b82f6' : '#64748b');

    if (cleanSegments.length > 0 && cleanSegments[0].length > 1) {
      if (_opsPolylines[dev.id]) {
        _opsPolylines[dev.id].setLatLngs(cleanSegments[0]);
        _opsPolylines[dev.id].setStyle({ color: lineColor, dashArray: visualState === 'CONECTADO' ? null : '6, 6' });
      } else {
        _opsPolylines[dev.id] = L.polyline(cleanSegments[0], {
          color: lineColor,
          weight: 3,
          opacity: 0.75,
          dashArray: visualState === 'CONECTADO' ? null : '6, 6'
        }).addTo(_opsMap);
      }
    } else if (_opsPolylines[dev.id]) {
      try { _opsMap.removeLayer(_opsPolylines[dev.id]); } catch (_) {}
      delete _opsPolylines[dev.id];
    }
  });

  if (bounds.length > 0 && !_opsMap._hasCenteredOnce) {
    _opsMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    _opsMap._hasCenteredOnce = true;
  }
}

function updateOpsCollectionPointMarkers(points) {
  if (!_opsMap || typeof L === 'undefined') return;
  const activeIds = new Set();

  (points || []).forEach((pt) => {
    const lat = Number(pt.latitud);
    const lng = Number(pt.longitud);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)) return;
    activeIds.add(String(pt.id));

    const isDone = pt.estado === 'COMPLETADO';
    const bg = isDone ? '#10b981' : '#f59e0b';
    const icon = L.divIcon({
      className: 'recim-ops-point-marker',
      html: `<div style="width:24px;height:24px;border-radius:8px;background:${bg};border:2px solid #0f172a;box-shadow:0 2px 8px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-size:13px;">📍</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });

    const schedText = [pt.fecha_programada, pt.hora_programada].filter(Boolean).join(' ') || 'Sin hora fija';
    const popup = `
      <div style="font-family:sans-serif; min-width:200px; font-size:12px; color:#0f172a;">
        <div style="font-weight:800; font-size:13.5px; margin-bottom:3px;">📍 ${_escTele(pt.nombre)}</div>
        <div style="color:#475569; margin-bottom:4px;">${_escTele(pt.direccion || 'Sin dirección')}</div>
        <div><strong>Chofer:</strong> ${_escTele(pt.colaborador_nombre || 'Todos')}</div>
        <div><strong>Horario:</strong> ${_escTele(schedText)} (${_escTele(pt.frecuencia || 'UNICA')})</div>
        <div><strong>Estado:</strong> ${isDone ? '✅ Completado' : '⏳ Pendiente'}</div>
      </div>
    `;

    if (_opsPointMarkers[pt.id]) {
      _opsPointMarkers[pt.id].setLatLng([lat, lng]);
      _opsPointMarkers[pt.id].setIcon(icon);
      _opsPointMarkers[pt.id].setPopupContent(popup);
    } else {
      _opsPointMarkers[pt.id] = L.marker([lat, lng], { icon }).addTo(_opsMap).bindPopup(popup);
    }
  });

  Object.keys(_opsPointMarkers).forEach((id) => {
    if (!activeIds.has(String(id))) {
      try { _opsMap.removeLayer(_opsPointMarkers[id]); } catch (_) {}
      delete _opsPointMarkers[id];
    }
  });
}

function renderOpsUnitsStatusList(devices) {
  const listEl = document.getElementById('ops-telemetry-units-list');
  if (!listEl) return;

  if (devices.length === 0) {
    listEl.innerHTML = `
      <div style="padding:20px; text-align:center; color:var(--clr-text-muted); font-size:0.84rem; border:1px dashed var(--clr-border); border-radius:8px;">
        No hay dispositivos vinculados aún.<br><br>
        Ve a <strong>Colaboradores & Pairing</strong> para generar un código único (15 min) y vincular un terminal móvil.
      </div>
    `;
    return;
  }

  listEl.innerHTML = devices.map((dev) => {
    const visualState = resolveUnitVisualState(dev);
    const secs = dev.segundos_sin_senal ?? dev.delta_seconds;
    const empName = dev.nombre_empleado || dev.colaborador_nombre || 'Colaborador';

    let borderClr = 'rgba(245,158,11,0.35)';
    let bgClr = 'rgba(245,158,11,0.06)';
    let pillHtml = `<span style="background:rgba(245,158,11,0.2); color:#fbbf24; padding:2px 8px; border-radius:99px; font-size:0.72rem; font-weight:700;">🔑 Pairing activo (15m)</span>`;

    if (visualState === 'CONECTADO') {
      borderClr = 'rgba(16,185,129,0.45)';
      bgClr = 'rgba(16,185,129,0.07)';
      pillHtml = `<span style="background:rgba(16,185,129,0.2); color:#10b981; padding:2px 8px; border-radius:99px; font-size:0.72rem; font-weight:800;">🟢 Conectado (${secs ?? 0}s)</span>`;
    } else if (visualState === 'FUERA_DE_TURNO') {
      borderClr = 'rgba(59,130,246,0.45)';
      bgClr = 'rgba(59,130,246,0.08)';
      pillHtml = `<span style="background:rgba(59,130,246,0.2); color:#60a5fa; padding:2px 8px; border-radius:99px; font-size:0.72rem; font-weight:800;">🔵 Fuera de turno</span>`;
    } else if (visualState === 'DESCONECTADO') {
      borderClr = 'rgba(239,68,68,0.45)';
      bgClr = 'rgba(100,116,139,0.12)';
      pillHtml = `<span style="background:rgba(239,68,68,0.2); color:#f87171; padding:2px 8px; border-radius:99px; font-size:0.72rem; font-weight:800;">🔴 ${formatElapsedDisconnection(secs)}</span>`;
    }

    const hasRealCoord = dev.last_latitude !== null && dev.last_latitude !== undefined && !_isLegacyFakeCoordOps(dev.last_latitude, dev.last_longitude);
    const latStr = hasRealCoord
      ? `${Number(dev.last_latitude).toFixed(5)}, ${Number(dev.last_longitude).toFixed(5)}`
      : 'Esperando GPS real...';

    const safeAndroidId = _escTele(dev.android_id || 'Pendiente');
    const safeBattery = dev.battery_level !== null && dev.battery_level !== undefined ? Number(dev.battery_level) : null;

    return `
      <div style="padding:12px; border-radius:8px; border:1px solid ${borderClr}; background:${bgClr}; font-size:0.8rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:6px; flex-wrap:wrap;">
          <strong style="font-size:0.88rem; color:var(--clr-text);">👷 ${_escTele(empName)}</strong>
          ${pillHtml}
        </div>
        <div style="color:var(--clr-text-secondary); margin-bottom:4px; display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0;">
          <span>ANDROID_ID:</span> <code style="color:var(--clr-primary-light); font-size:0.75rem; max-width:100%; overflow-x:auto; display:inline-block;">${safeAndroidId}</code>
        </div>
        <div style="color:var(--clr-text-muted); font-size:0.75rem; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span>📱 ${_escTele(dev.device_model || 'Sin terminal')}</span>
          <span style="white-space:nowrap; display:inline-flex; align-items:center;">&bull; 🔋 ${safeBattery !== null ? `${safeBattery}%` : '--%'}</span>
        </div>
        <div style="color:var(--clr-text-muted); font-size:0.75rem; margin-top:2px;">
          📍 ${latStr}
        </div>
        ${dev.is_mock_location ? `<div style="margin-top:6px; padding:4px 8px; border-radius:6px; background:rgba(239,68,68,0.2); color:#fca5a5; font-size:0.73rem; font-weight:700;">🚨 GPS Falso Detectado (Mock Location)</div>` : ''}
        ${dev.gps_enabled === false ? `<div style="margin-top:6px; padding:4px 8px; border-radius:6px; background:rgba(245,158,11,0.2); color:#fcd34d; font-size:0.73rem; font-weight:700;">⚠️ Sensor GPS apagado en el teléfono</div>` : ''}
      </div>
    `;
  }).join('');
}

// ============================================================================
// GESTIÓN DE PUNTOS DE RECOLECCIÓN GUARDADOS (Ops -> Field + Notificaciones)
// ============================================================================
function renderOpsCollectionPointsList(points) {
  const wrap = document.getElementById('ops-collection-points-list');
  if (!wrap) return;

  if (!Array.isArray(points) || points.length === 0) {
    wrap.innerHTML = `
      <div style="grid-column:1/-1; padding:20px; text-align:center; border:1px dashed var(--clr-border); border-radius:10px; color:var(--clr-text-muted); font-size:0.84rem;">
        No tienes puntos de recolección guardados todavía.<br>
        Pulsa <strong>📍 Nuevo Punto de Recolección</strong> para guardar direcciones/clientes y enviarlos automáticamente con alertas a <strong>Reciminsa Field</strong>.
      </div>
    `;
    return;
  }

  wrap.innerHTML = points.map((pt) => {
    const isDone = pt.estado === 'COMPLETADO';
    const sched = [pt.fecha_programada, pt.hora_programada].filter(Boolean).join(' · ') || 'Cualquier hora';
    const freqLabel = pt.frecuencia === 'DIARIA' ? '🔁 Diaria' : (pt.frecuencia === 'SEMANAL' ? '📅 Semanal' : '📌 Única');
    const coordsOk = Number.isFinite(Number(pt.latitud)) && Number.isFinite(Number(pt.longitud)) && pt.latitud !== null;

    return `
      <div style="padding:14px; border-radius:10px; background:var(--clr-surface-2); border:1px solid ${isDone ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.38)'}; display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
          <strong style="font-size:0.92rem; color:var(--clr-text);">📍 ${_escTele(pt.nombre)}</strong>
          <span style="padding:2px 8px; border-radius:99px; font-size:0.7rem; font-weight:800; white-space:nowrap; background:${isDone ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)'}; color:${isDone ? '#10b981' : '#fbbf24'};">
            ${isDone ? '✅ Completado' : '⏳ Pendiente'}
          </span>
        </div>
        ${pt.direccion ? `<div style="font-size:0.79rem; color:var(--clr-text-secondary);">🏠 ${_escTele(pt.direccion)}</div>` : ''}
        <div style="font-size:0.76rem; color:var(--clr-text-muted); display:flex; flex-direction:column; gap:3px;">
          <div>👷 <strong>Chofer:</strong> ${_escTele(pt.colaborador_nombre || 'Todos los choferes')}</div>
          <div>⏰ <strong>Horario:</strong> ${_escTele(sched)} &bull; ${freqLabel}</div>
          ${pt.telefono ? `<div>📞 ${_escTele(pt.telefono)}${pt.correo ? ` &bull; ✉️ ${_escTele(pt.correo)}` : ''}</div>` : (pt.correo ? `<div>✉️ ${_escTele(pt.correo)}</div>` : '')}
          ${coordsOk ? `<div>🌐 GPS: ${Number(pt.latitud).toFixed(5)}, ${Number(pt.longitud).toFixed(5)}</div>` : ''}
          ${pt.notas ? `<div>📝 ${_escTele(pt.notas)}</div>` : ''}
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
          <button type="button" class="btn-secondary" style="font-size:0.74rem; padding:5px 9px; border-color:rgba(245,158,11,0.45); color:#fbbf24;" onclick="notifyCollectionPointNow(${Number(pt.id)})">
            🔔 Notificar Field
          </button>
          ${coordsOk ? `<button type="button" class="btn-secondary" style="font-size:0.74rem; padding:5px 9px;" onclick="focusCollectionPointOnMap(${Number(pt.latitud)}, ${Number(pt.longitud)})">🗺️ Ver</button>` : ''}
          <button type="button" class="btn-secondary" style="font-size:0.74rem; padding:5px 9px;" onclick="editCollectionPointById(${Number(pt.id)})">✏️ Editar</button>
          <button type="button" class="btn-danger" style="font-size:0.74rem; padding:5px 9px;" onclick="deleteCollectionPoint(${Number(pt.id)})">🗑️</button>
        </div>
      </div>
    `;
  }).join('');
}

function focusCollectionPointOnMap(lat, lng) {
  if (_opsMap) {
    _opsMap.setView([lat, lng], 16);
    document.getElementById('ops-leaflet-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function editCollectionPointById(pointId) {
  const pt = _opsCollectionPointsState.find((p) => Number(p.id) === Number(pointId));
  if (pt) openCollectionPointModal(pt);
}

function _collectCollectionPointModalDraft() {
  return {
    id: document.getElementById('cp-id')?.value || '',
    nombre: document.getElementById('cp-nombre')?.value.trim() || '',
    rnc: document.getElementById('cp-rnc')?.value.trim() || '',
    direccion: document.getElementById('cp-direccion')?.value.trim() || '',
    telefono: document.getElementById('cp-telefono')?.value.trim() || '',
    correo: document.getElementById('cp-correo')?.value.trim() || '',
    latitud: document.getElementById('cp-lat')?.value.trim() || '',
    longitud: document.getElementById('cp-lng')?.value.trim() || '',
    colaborador_id: document.getElementById('cp-colab')?.value || '',
    fecha_programada: document.getElementById('cp-fecha')?.value || '',
    hora_programada: document.getElementById('cp-hora')?.value || '',
    frecuencia: document.getElementById('cp-frecuencia')?.value || 'UNICA',
    notas: document.getElementById('cp-notas')?.value.trim() || ''
  };
}

function openCollectionPointModal(existing = null, pickedCoords = null) {
  let root = document.getElementById('ops-collection-point-modal-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'ops-collection-point-modal-root';
    document.body.appendChild(root);
  }

  const pt = { ...(existing || {}), ...(pickedCoords || {}) };
  const todayIso = new Date().toISOString().slice(0, 10);

  // Obtener lista de choferes vinculados/activos desde la flota actual
  const seenColabs = new Map();
  _opsFleetDevicesState.forEach((d) => {
    if (d.colaborador_id) {
      seenColabs.set(Number(d.colaborador_id), d.nombre_empleado || d.colaborador_nombre || `Chofer #${d.colaborador_id}`);
    }
  });
  const colabOptions = Array.from(seenColabs.entries())
    .map(([cid, cname]) => `<option value="${cid}" ${Number(pt.colaborador_id) === cid ? 'selected' : ''}>👷 ${_escTele(cname)}</option>`)
    .join('');

  const clients = typeof getClients === 'function' ? getClients() : [];
  const clientOpts = clients
    .map((c, idx) => `<option value="${idx}">${_escTele(c.name || '')}${c.nit ? ' (' + _escTele(c.nit) + ')' : ''}</option>`)
    .join('');

  root.innerHTML = `
    <div style="position:fixed; inset:0; background:rgba(0,0,0,0.78); backdrop-filter:blur(4px); z-index:9999; display:flex; align-items:center; justify-content:center; padding:14px; overflow-y:auto;">
      <div class="card card--elevated" style="max-width:560px; width:100%; padding:22px; background:var(--clr-surface-2); border:1px solid rgba(245,158,11,0.45); max-height:92vh; overflow-y:auto;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <h3 style="margin:0; font-size:1.08rem; color:#fbbf24;">📍 ${pt.id ? 'Editar' : 'Nuevo'} Punto de Recolección</h3>
          <button type="button" onclick="closeCollectionPointModal()" style="background:none; border:none; color:var(--clr-text-muted); font-size:1.25rem; cursor:pointer;">✕</button>
        </div>

        <input type="hidden" id="cp-id" value="${_escTele(pt.id || '')}" />

        ${clients.length > 0 ? `
          <div class="form-group" style="margin-bottom:10px;">
            <label class="form-label" style="font-size:0.78rem;">Cargar desde Cliente Guardado (Opcional)</label>
            <select id="cp-client-preset" class="form-select" onchange="applyClientToCollectionPointModal(this.value)">
              <option value="">-- Seleccionar cliente existente --</option>
              ${clientOpts}
            </select>
          </div>
        ` : ''}

        <div class="form-group" style="margin-bottom:10px;">
          <label class="form-label" style="font-size:0.78rem;">Buscar empresa / RNC / dirección (DGII + Mapa RD)</label>
          <div style="display:flex; gap:8px;">
            <input id="cp-lookup-input" type="text" class="form-input" placeholder="Ej: 101010632 o Supermercados Nacional Santo Domingo" style="flex:1;" />
            <button type="button" class="btn-secondary" onclick="lookupCompanyForCollectionPoint()" style="white-space:nowrap;">🔍 Buscar</button>
          </div>
        </div>

        <div class="form-row" style="grid-template-columns:2fr 1fr; gap:10px; margin-bottom:10px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Nombre del Punto / Empresa *</label>
            <input id="cp-nombre" type="text" class="form-input" value="${_escTele(pt.nombre || '')}" placeholder="Ej: Plaza Industrial Norte" required />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">RNC (Opcional)</label>
            <input id="cp-rnc" type="text" class="form-input" value="${_escTele(pt.rnc || '')}" placeholder="131000001" />
          </div>
        </div>

        <div class="form-group" style="margin-bottom:10px;">
          <label class="form-label" style="font-size:0.78rem;">Dirección Física</label>
          <input id="cp-direccion" type="text" class="form-input" value="${_escTele(pt.direccion || '')}" placeholder="Calle, sector, ciudad..." />
        </div>

        <div class="form-row" style="grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Teléfono</label>
            <input id="cp-telefono" type="text" class="form-input" value="${_escTele(pt.telefono || '')}" placeholder="809-000-0000" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Correo</label>
            <input id="cp-correo" type="email" class="form-input" value="${_escTele(pt.correo || '')}" placeholder="contacto@empresa.do" />
          </div>
        </div>

        <div class="form-row" style="grid-template-columns:1fr 1fr auto; gap:8px; align-items:end; margin-bottom:10px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Latitud GPS</label>
            <input id="cp-lat" type="number" step="0.000001" class="form-input" value="${pt.latitud !== undefined && pt.latitud !== null ? _escTele(pt.latitud) : ''}" placeholder="18.486100" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Longitud GPS</label>
            <input id="cp-lng" type="number" step="0.000001" class="form-input" value="${pt.longitud !== undefined && pt.longitud !== null ? _escTele(pt.longitud) : ''}" placeholder="-69.931200" />
          </div>
          <button type="button" class="btn-secondary" onclick="startOpsMapPickMode()" style="height:40px; white-space:nowrap;">📌 Elegir en Mapa</button>
        </div>

        <div class="form-row" style="grid-template-columns:1fr 1fr 1fr; gap:8px; margin-bottom:10px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Fecha Programada</label>
            <input id="cp-fecha" type="date" class="form-input" value="${_escTele(pt.fecha_programada || todayIso)}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Hora (Alerta)</label>
            <input id="cp-hora" type="time" class="form-input" value="${_escTele(pt.hora_programada || '09:00')}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Frecuencia</label>
            <select id="cp-frecuencia" class="form-select">
              <option value="UNICA" ${(pt.frecuencia || 'UNICA') === 'UNICA' ? 'selected' : ''}>Única</option>
              <option value="DIARIA" ${pt.frecuencia === 'DIARIA' ? 'selected' : ''}>Diaria</option>
              <option value="SEMANAL" ${pt.frecuencia === 'SEMANAL' ? 'selected' : ''}>Semanal</option>
            </select>
          </div>
        </div>

        <div class="form-group" style="margin-bottom:10px;">
          <label class="form-label" style="font-size:0.78rem;">Chofer Asignado (Reciminsa Field)</label>
          <select id="cp-colab" class="form-select">
            <option value="">🚛 Todos los choferes de la empresa</option>
            ${colabOptions}
          </select>
        </div>

        <div class="form-group" style="margin-bottom:16px;">
          <label class="form-label" style="font-size:0.78rem;">Instrucciones / Notas para el Chofer</label>
          <textarea id="cp-notas" class="form-input" rows="2" placeholder="Ej: Entrar por portón trasero, preguntar por encargado de almacén...">${_escTele(pt.notas || '')}</textarea>
        </div>

        <div style="display:flex; justify-content:flex-end; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn-secondary" onclick="closeCollectionPointModal()">Cancelar</button>
          <button type="button" class="btn-primary" onclick="saveCollectionPointFromModal()" style="background:#10b981; color:#06130d; font-weight:800;">
            📤 Guardar y Enviar a Reciminsa Field
          </button>
        </div>
      </div>
    </div>
  `;
}

function closeCollectionPointModal() {
  const root = document.getElementById('ops-collection-point-modal-root');
  if (root) root.innerHTML = '';
}

function applyClientToCollectionPointModal(idxStr) {
  if (idxStr === '' || typeof getClients !== 'function') return;
  const c = getClients()[Number(idxStr)];
  if (!c) return;
  if (document.getElementById('cp-nombre')) document.getElementById('cp-nombre').value = c.name || '';
  if (document.getElementById('cp-rnc')) document.getElementById('cp-rnc').value = c.nit || '';
  if (document.getElementById('cp-direccion')) document.getElementById('cp-direccion').value = c.address || '';
  if (document.getElementById('cp-telefono')) document.getElementById('cp-telefono').value = c.contact || c.phone || '';
  if (document.getElementById('cp-correo')) document.getElementById('cp-correo').value = c.email || '';
}

async function lookupCompanyForCollectionPoint() {
  const q = document.getElementById('cp-lookup-input')?.value.trim();
  if (!q) {
    if (typeof showToast === 'function') showToast('Ingresa un RNC, nombre de empresa o dirección', 'warning');
    return;
  }
  try {
    if (typeof showToast === 'function') showToast('🔍 Buscando empresa y ubicación en RD...', 'info');
    const res = await fetch(_opsApiEndpoint(`/api/v1/company/lookup?q=${encodeURIComponent(q)}`));
    const data = await res.json();
    if (data && data.found) {
      if (data.name && document.getElementById('cp-nombre')) document.getElementById('cp-nombre').value = data.tradeName || data.name;
      if (data.rnc && document.getElementById('cp-rnc')) document.getElementById('cp-rnc').value = data.rnc;
      if (data.address && document.getElementById('cp-direccion')) document.getElementById('cp-direccion').value = data.address;
      if (data.phone && document.getElementById('cp-telefono')) document.getElementById('cp-telefono').value = data.phone;
      if (data.email && document.getElementById('cp-correo')) document.getElementById('cp-correo').value = data.email;
      if (data.lat && document.getElementById('cp-lat')) document.getElementById('cp-lat').value = data.lat;
      if (data.lng && document.getElementById('cp-lng')) document.getElementById('cp-lng').value = data.lng;
      if (typeof showToast === 'function') showToast(`✅ Datos cargados (${data.source || 'DGII + Mapa'})`, 'success');
      return;
    }
    const geoRes = await fetch(_opsApiEndpoint(`/api/v1/geocode?q=${encodeURIComponent(q)}`));
    const geoData = await geoRes.json();
    if (geoData && Array.isArray(geoData.results) && geoData.results.length > 0) {
      const top = geoData.results[0];
      if (document.getElementById('cp-nombre') && !document.getElementById('cp-nombre').value) document.getElementById('cp-nombre').value = top.name;
      if (document.getElementById('cp-direccion')) document.getElementById('cp-direccion').value = top.address;
      if (document.getElementById('cp-lat')) document.getElementById('cp-lat').value = top.lat;
      if (document.getElementById('cp-lng')) document.getElementById('cp-lng').value = top.lng;
      if (top.phone && document.getElementById('cp-telefono')) document.getElementById('cp-telefono').value = top.phone;
      if (top.email && document.getElementById('cp-correo')) document.getElementById('cp-correo').value = top.email;
      if (typeof showToast === 'function') showToast('✅ Ubicación encontrada en mapa RD', 'success');
    } else if (typeof showToast === 'function') {
      showToast('⚠️ No se encontraron resultados automáticos; puedes llenar o tocar el mapa', 'warning');
    }
  } catch (_) {
    if (typeof showToast === 'function') showToast('❌ Error buscando ubicación', 'error');
  }
}

async function saveCollectionPointFromModal() {
  const draft = _collectCollectionPointModalDraft();
  if (!draft.nombre) {
    if (typeof showToast === 'function') showToast('⚠️ Escribe el nombre del punto de recolección', 'warning');
    return;
  }

  try {
    const res = await fetch(_opsApiEndpoint('/api/v1/ops/collection-points'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        db_id: _getTelemetryOpsDbId(),
        id: draft.id ? Number(draft.id) : undefined,
        nombre: draft.nombre,
        rnc: draft.rnc,
        direccion: draft.direccion,
        telefono: draft.telefono,
        correo: draft.correo,
        latitud: draft.latitud !== '' ? Number(draft.latitud) : null,
        longitud: draft.longitud !== '' ? Number(draft.longitud) : null,
        colaborador_id: draft.colaborador_id !== '' ? Number(draft.colaborador_id) : null,
        fecha_programada: draft.fecha_programada,
        hora_programada: draft.hora_programada,
        frecuencia: draft.frecuencia,
        notas: draft.notas,
        send_notification: true
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Error HTTP ' + res.status);
    }
    window._opsDraftCollectionPoint = null;
    closeCollectionPointModal();
    await refreshTelemetryOpsView(false);
    if (typeof showToast === 'function') {
      showToast(`📍 Punto "${draft.nombre}" guardado y enviado a Reciminsa Field`, 'success');
    }
  } catch (err) {
    if (typeof showToast === 'function') showToast('❌ Error guardando punto: ' + err.message, 'error');
  }
}

async function notifyCollectionPointNow(pointId) {
  try {
    const res = await fetch(_opsApiEndpoint('/api/v1/ops/collection-points/notify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(pointId) })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'Error');
    await refreshTelemetryOpsView(false);
    if (typeof showToast === 'function') {
      showToast('🔔 Recordatorio enviado a Reciminsa Field', 'success');
    }
  } catch (err) {
    if (typeof showToast === 'function') showToast('❌ No se pudo enviar recordatorio', 'error');
  }
}

async function deleteCollectionPoint(pointId) {
  const ok = typeof window.AppDialog !== 'undefined'
    ? await window.AppDialog.confirm('¿Eliminar este punto de recolección?', 'Eliminar Punto')
    : confirm('¿Eliminar este punto de recolección?');
  if (!ok) return;
  try {
    const res = await fetch(_opsApiEndpoint('/api/v1/ops/collection-points/delete'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(pointId) })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await refreshTelemetryOpsView(false);
    if (typeof showToast === 'function') showToast('🗑️ Punto de recolección eliminado', 'info');
  } catch (_) {
    if (typeof showToast === 'function') showToast('❌ Error al eliminar punto', 'error');
  }
}

window.renderTelemetryOpsPage = renderTelemetryOpsPage;
window.refreshTelemetryOpsView = refreshTelemetryOpsView;
window.openCollectionPointModal = openCollectionPointModal;
window.closeCollectionPointModal = closeCollectionPointModal;
window.startOpsMapPickMode = startOpsMapPickMode;
window.cancelOpsMapPickMode = cancelOpsMapPickMode;
window.applyClientToCollectionPointModal = applyClientToCollectionPointModal;
window.lookupCompanyForCollectionPoint = lookupCompanyForCollectionPoint;
window.saveCollectionPointFromModal = saveCollectionPointFromModal;
window.notifyCollectionPointNow = notifyCollectionPointNow;
window.deleteCollectionPoint = deleteCollectionPoint;
window.focusCollectionPointOnMap = focusCollectionPointOnMap;
window.editCollectionPointById = editCollectionPointById;

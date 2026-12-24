/* ============================================================================
   TELEMETRY-OPS.JS – Consola de Supervisión Geoespacial en Tiempo Real (Reciminsa Ops v2.0)
   Implementa:
   - Sección 3: Monitoreo de Telemetría cada 10s (0.1 Hz), gps_enabled, battery_level e is_mock
   - Sección 4.1: Algoritmo inmune a Clock Drift (segundos_sin_senal calculado en servidor)
   - Sección 4.2: Tres Estados Visuales en el Mapa + Temporizador Local de 1 Segundo:
     * CONECTADO (en_turno = TRUE y segundos_sin_senal <= 60): Marcador Verde (#10b981)
     * DESCONECTADO / SIN SEÑAL (en_turno = TRUE y segundos_sin_senal > 60): Marcador Rojo/Gris (#ef4444/#64748b) congelado
     * FUERA_DE_TURNO (en_turno = FALSE): Marcador Azul/Inactivo (#3b82f6) en último cierre de ruta
   ============================================================================ */

let _opsMap = null;
let _opsMarkers = {};
let _opsPolylines = {};
let _opsTelemetryInterval = null;
let _opsLocalSecondInterval = null;
let _opsRealtimeChannel = null;
let _opsFleetDevicesState = [];
let _opsPendingBitacorasCount = 0;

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
        <a href="/field/" target="_blank" class="btn-primary" style="background:var(--clr-primary-light); color:#0a0f1d; font-weight:700; font-size:0.84rem; padding:8px 14px; text-decoration:none;">
          📱 Abrir Reciminsa Field (/field) ↗
        </a>
      </div>
    </div>

    <!-- KPIs de Estado de Flota -->
    <div class="stats-grid" style="margin-bottom:20px; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));">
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
      <div class="stat-card">
        <div class="stat-label">📥 Bitácoras Pendientes</div>
        <div class="stat-value stat-value--blue" id="tele-stat-pending-bit">0</div>
        <div class="stat-sub"><a href="javascript:void(0)" onclick="navigate('bitacoras')" style="color:var(--clr-primary-light);">Ir a auditoría de entrada &rarr;</a></div>
      </div>
    </div>

    <!-- Mapa Geoespacial + Lista de Unidades -->
    <div style="display:grid; grid-template-columns: 1.7fr 1fr; gap:18px; align-items:start;" class="telemetry-ops-grid">
      <div class="card card--elevated" style="padding:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:8px;">
          <div style="font-weight:700; font-size:0.92rem;">🗺️ Mapa Operativo de Recolectores (vista_monitoreo_flota)</div>
          <div style="display:flex; gap:12px; font-size:0.76rem; flex-wrap:wrap;">
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#10b981; display:inline-block;"></span> Conectado (&le;60s)</span>
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#ef4444; border:2px solid #64748b; display:inline-block;"></span> Sin señal (&gt;60s)</span>
            <span style="display:inline-flex; align-items:center; gap:5px;"><span style="width:10px; height:10px; border-radius:50%; background:#3b82f6; display:inline-block;"></span> Fuera de turno</span>
          </div>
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
    <style>
      @media (max-width: 960px) {
        .telemetry-ops-grid { grid-template-columns: 1fr !important; }
      }
    </style>
  `;

  initOpsLeafletMap();
  initOpsSupabaseRealtimeTelemetry();
  refreshTelemetryOpsView(false);

  // Refresco desde servidor API cada 4s (trae segundos_sin_senal calculado con CURRENT_TIMESTAMP del servidor)
  if (_opsTelemetryInterval) clearInterval(_opsTelemetryInterval);
  _opsTelemetryInterval = setInterval(() => {
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'telemetria') {
      refreshTelemetryOpsView(false);
    }
  }, 4000);

  // Sección 4.2: Temporizador local de 1 segundo que incrementa segundos_sin_senal sin depender del reloj del navegador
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

  // Coordenada inicial por defecto: Santo Domingo, República Dominicana
  _opsMap = L.map('ops-leaflet-map').setView([18.4861, -69.9312], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap | Reciminsa Ops'
  }).addTo(_opsMap);
  setTimeout(() => {
    try { if (_opsMap) _opsMap.invalidateSize(); } catch (_) {}
  }, 250);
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
      const bitacoras = Array.isArray(data.bitacoras) ? data.bitacoras : [];
      _opsPendingBitacorasCount = bitacoras.filter(
        (b) => b.estado_aprobacion !== 'ACEPTADA' && b.estado_registro !== 'ANULADO' && !b.guardado_en_supabase
      ).length;

      renderTelemetryStateToDom();

      if (manual && typeof showToast === 'function') {
        showToast('🛰️ Telemetría sincronizada en tiempo real con la flota', 'info');
      }
      return;
    }
  } catch (_) {}

  // Respaldo directo contra Supabase (vista_monitoreo_flota) cuando Reciminsa Ops consulta directo la BD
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
  const pendEl = document.getElementById('tele-stat-pending-bit');

  if (onlineEl) onlineEl.textContent = connectedCount;
  if (offlineEl) offlineEl.textContent = disconnectedCount;
  if (offShiftEl) offShiftEl.textContent = offShiftCount;
  if (pendEl) pendEl.textContent = _opsPendingBitacorasCount;

  updateOpsMapMarkers(pairedDevices);
  renderOpsUnitsStatusList(_opsFleetDevicesState);
}

function updateOpsMapMarkers(pairedDevices) {
  if (!_opsMap || typeof L === 'undefined') return;

  const bounds = [];

  pairedDevices.forEach((dev) => {
    const lat = Number(dev.last_latitude);
    const lng = Number(dev.last_longitude);
    if (isNaN(lat) || isNaN(lng) || (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)) return;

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

    // Si hay alerta antifraude (Mock GPS o sensor GPS apagado), borde de alerta crítica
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

    const _esc = (val) => (typeof escapeHtml === 'function')
      ? escapeHtml(val)
      : String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const popupContent = `
      <div style="font-family:sans-serif; min-width:220px; font-size:12.5px; color:#0f172a;">
        <div style="font-weight:800; font-size:14px; margin-bottom:4px;">👷 ${_esc(empName)}</div>
        <div style="margin-bottom:6px;">${statusBadge}</div>
        <div><strong>Hardware ID:</strong> <code>${_esc(dev.android_id || 'N/A')}</code></div>
        <div><strong>Terminal:</strong> ${_esc(dev.device_model || 'Android')} &bull; 🔋 ${Number(dev.battery_level ?? 100)}%</div>
        ${dev.is_mock_location ? `<div style="margin:4px 0; padding:4px 6px; border-radius:4px; background:#fef2f2; border:1px solid #ef4444; color:#b91c1c; font-weight:800;">🚨 ALERTA: GPS Falso (Mock Location) Detectado</div>` : ''}
        ${dev.gps_enabled === false ? `<div style="margin:4px 0; padding:4px 6px; border-radius:4px; background:#fffbeb; border:1px solid #f59e0b; color:#b45309; font-weight:800;">⚠️ ALERTA: Sensor GPS apagado manualmente</div>` : ''}
        <div><strong>Coordenada ${visualState === 'CONECTADO' ? 'Actual' : (visualState === 'FUERA_DE_TURNO' ? 'Cierre Ruta' : 'Congelada')}:</strong> ${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
        <div><strong>Velocidad:</strong> ${Number(dev.last_speed || 0).toFixed(1)} m/s | <strong>Precisión:</strong> &plusmn;${Number(dev.last_accuracy || 0).toFixed(1)}m</div>
        <div style="color:#475569; font-size:11px; margin-top:4px;">Último reporte servidor: ${_esc(dev.last_seen_at ? new Date(dev.last_seen_at).toLocaleTimeString() : 'N/A')}</div>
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

    if (Array.isArray(dev.recent_track) && dev.recent_track.length > 1) {
      const latlngs = dev.recent_track
        .map((t) => [Number(t.latitud), Number(t.longitud)])
        .filter(([a, b]) => !isNaN(a) && !isNaN(b));
      const lineColor = visualState === 'CONECTADO' ? '#10b981' : (visualState === 'FUERA_DE_TURNO' ? '#3b82f6' : '#64748b');
      if (_opsPolylines[dev.id]) {
        _opsPolylines[dev.id].setLatLngs(latlngs);
        _opsPolylines[dev.id].setStyle({ color: lineColor });
      } else {
        _opsPolylines[dev.id] = L.polyline(latlngs, {
          color: lineColor,
          weight: 3,
          opacity: 0.75,
          dashArray: visualState === 'CONECTADO' ? null : '6, 6'
        }).addTo(_opsMap);
      }
    }
  });

  if (bounds.length > 0 && !_opsMap._hasCenteredOnce) {
    _opsMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    _opsMap._hasCenteredOnce = true;
  }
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

  const _esc = (val) => (typeof escapeHtml === 'function')
    ? escapeHtml(val)
    : String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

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

    const latStr = dev.last_latitude !== null && dev.last_latitude !== undefined
      ? `${Number(dev.last_latitude).toFixed(5)}, ${Number(dev.last_longitude).toFixed(5)}`
      : 'Sin coordenadas aún';

    const safeAndroidId = _esc(dev.android_id || 'Pendiente');
    const safeBattery = dev.battery_level !== null && dev.battery_level !== undefined ? Number(dev.battery_level) : null;

    return `
      <div style="padding:12px; border-radius:8px; border:1px solid ${borderClr}; background:${bgClr}; font-size:0.8rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:6px; flex-wrap:wrap;">
          <strong style="font-size:0.88rem; color:var(--clr-text);">👷 ${_esc(empName)}</strong>
          ${pillHtml}
        </div>
        <div style="color:var(--clr-text-secondary); display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:6px 10px; font-size:0.76rem;">
          <div style="display:flex; align-items:center; gap:4px; min-width:0;">📱 <strong>ANDROID_ID:</strong> <code style="display:inline-block; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:bottom;" title="${safeAndroidId}">${safeAndroidId}</code></div>
          <div>🏷️ <strong>Equipo:</strong> ${_esc(dev.device_model || '—')} ${safeBattery !== null ? `<span style="white-space:nowrap; display:inline-block;">(🔋 ${safeBattery}%)</span>` : ''}</div>
          <div>📍 <strong>${visualState === 'CONECTADO' ? 'Posición:' : (visualState === 'FUERA_DE_TURNO' ? 'Cierre ruta:' : 'Congelada:')}</strong> ${_esc(latStr)}</div>
          <div>🚗 <strong>Velocidad:</strong> ${Number(dev.last_speed || 0).toFixed(1)} m/s</div>
        </div>
        ${dev.is_mock_location ? `<div style="margin-top:6px; padding:5px 8px; border-radius:6px; background:rgba(239,68,68,0.2); border:1px solid #ef4444; color:#fca5a5; font-size:0.74rem; font-weight:800;">🚨 ALERTA DE AUDITORÍA: GPS Simulado (Mock Location) activo — Bitácoras bloqueadas</div>` : ''}
        ${dev.gps_enabled === false ? `<div style="margin-top:6px; padding:5px 8px; border-radius:6px; background:rgba(245,158,11,0.18); border:1px solid #f59e0b; color:#fcd34d; font-size:0.74rem; font-weight:700;">⚠️ Sensor GPS apagado en el teléfono (${Number(dev.battery_level ?? 100)}% batería)</div>` : ''}
        ${dev.last_latitude && _opsMap ? `
          <div style="margin-top:8px; text-align:right;">
            <button type="button" onclick="focusOpsMapOnDevice(${Number(dev.last_latitude)}, ${Number(dev.last_longitude)}, ${Number(dev.id) || 0})" style="background:var(--clr-surface-3); border:1px solid var(--clr-border); color:var(--clr-primary-light); border-radius:6px; padding:4px 10px; font-size:0.74rem; cursor:pointer; font-weight:600;">
              🎯 Centrar en Mapa
            </button>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function focusOpsMapOnDevice(lat, lng, devId) {
  if (!_opsMap) return;
  _opsMap.setView([lat, lng], 16);
  if (_opsMarkers[devId]) {
    _opsMarkers[devId].openPopup();
  }
}

window.renderTelemetryOpsPage = renderTelemetryOpsPage;
window.refreshTelemetryOpsView = refreshTelemetryOpsView;
window.focusOpsMapOnDevice = focusOpsMapOnDevice;

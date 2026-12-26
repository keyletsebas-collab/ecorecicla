/* =============================================
   FINANCE.JS – Ingresos y Egresos
   ============================================= */

const INCOME_CATEGORIES_KEYS = ['Materiales', 'Empresarial', 'Otros'];
const EXPENSE_CATEGORIES_KEYS = ['Operación', 'Transporte', 'Salarios', 'Mantenimiento', 'Servicios', 'Otros'];

function addFinanceEntry(type, entry) {
  const baseKey = type === 'ingreso' ? 'recim_ingresos' : 'recim_egresos';
  const list = JSON.parse(localStorage.getItem(userKey(baseKey)) || '[]');
  const newEntry = {
    id: `${type.toUpperCase().slice(0, 3)}-${Date.now()}`,
    currency: (typeof getCurrency === 'function') ? getCurrency().code : 'DOP',
    ...entry,
    createdAt: new Date().toISOString()
  };
  list.unshift(newEntry);
  localStorage.setItem(userKey(baseKey), JSON.stringify(list));
}

// NOTE: Firebase sync is handled centrally by sync.js (syncPushData / syncPullData).
// Do NOT add on('value') listeners here — they bypass delete logic and restore deleted data.

function _finLang() {
  try {
    return (typeof getSettings === 'function' ? getSettings().language : null) || 'es';
  } catch (_) {
    return 'es';
  }
}

function _finText(key, es, en, pt) {
  if (typeof t === 'function') {
    const val = t(key);
    if (val && val !== key) return val;
  }
  const lang = _finLang();
  if (lang === 'en') return en;
  if (lang === 'pt') return pt || es;
  return es;
}

function _translateFinanceCategory(cat) {
  if (!cat) return '—';
  const key = 'cat.' + cat;
  if (typeof t === 'function') {
    const val = t(key);
    if (val && val !== key) return val;
  }
  const extra = {
    'Ventas': { es: 'Ventas', en: 'Sales', pt: 'Vendas' },
    'Compras': { es: 'Compras', en: 'Purchases', pt: 'Compras' },
    'General': { es: 'General', en: 'General', pt: 'Geral' }
  };
  if (extra[cat]) {
    const lang = _finLang();
    return extra[cat][lang] || extra[cat].es;
  }
  return cat;
}

function exportFinanceEntriesExcel(type) {
  if (typeof window.exportFinanceToExcel === 'function') {
    window.exportFinanceToExcel(type);
  } else if (typeof showToast === 'function') {
    showToast('❌ Exportador Excel no disponible', 'error');
  }
}

function exportFinanceEntriesPDF(type) {
  const baseKey = type === 'ingreso' ? 'recim_ingresos' : 'recim_egresos';
  const entries = JSON.parse(localStorage.getItem(userKey(baseKey)) || '[]');
  if (typeof window.generateFinancePDF === 'function') {
    window.generateFinancePDF(type, entries);
  } else if (typeof showToast === 'function') {
    showToast('❌ Generador PDF no disponible', 'error');
  }
}
window.exportFinanceEntriesExcel = exportFinanceEntriesExcel;
window.exportFinanceEntriesPDF = exportFinanceEntriesPDF;

// ---- Category breakdown renderer ----
function renderCategoryBreakdown(entries, isIncome) {
  if (entries.length === 0) return '';
  const totals = {};
  let grand = 0;
  entries.forEach(e => {
    const cat = e.category || '—';
    const converted = typeof getConvertedAmount === 'function' ? getConvertedAmount(e.amount, e.currency) : (e.amount || 0);
    totals[cat] = (totals[cat] || 0) + converted;
    grand += converted;
  });
  if (grand === 0) return '';
  const color = isIncome ? 'var(--clr-primary)' : '#ef4444';
  const rows = Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, amt]) => {
      const pct = Math.round((amt / grand) * 100);
      return `
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:0.82rem;margin-bottom:4px;gap:8px;">
          <span style="font-weight:600;">${_translateFinanceCategory(cat)}</span>
          <span style="color:var(--clr-text-muted);white-space:nowrap;">${formatMoney(amt)} <span style="font-size:0.75rem;">(${pct}%)</span></span>
        </div>
        <div style="background:var(--clr-surface-3);border-radius:4px;height:7px;overflow:hidden;">
          <div style="height:100%;background:${color};width:${pct}%;transition:width .4s;"></div>
        </div>
      </div>`;
    }).join('');
  return `
    <div class="card" style="margin-bottom:16px;">
      <h3 class="section-title" style="margin-bottom:14px;font-size:0.95rem;">📊 ${_finText('fin.by_category', 'Por Categoría', 'By Category', 'Por Categoria')}</h3>
      ${rows}
    </div>`;
}


// =============================================
// INGRESOS PAGE
// =============================================

function renderIngresosPage(container) {
  if (typeof sanitizeFinancialData === 'function') sanitizeFinancialData();
  const entries = JSON.parse(localStorage.getItem(userKey('recim_ingresos')) || '[]');
  const total = entries.reduce((s, e) => s + (typeof getConvertedAmount === 'function' ? getConvertedAmount(e.amount, e.currency) : (e.amount || 0)), 0);

  container.innerHTML = `
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
      <div>
        <h2 class="section-title">${t('inc.title')}</h2>
        <p class="section-subtitle">${t('inc.subtitle')}</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn-secondary" onclick="exportFinanceEntriesExcel('ingreso')" style="padding:8px 14px; font-size:0.84rem;">
          📊 ${_finText('fin.export_excel', 'Exportar Excel', 'Export Excel', 'Exportar Excel')}
        </button>
        <button type="button" class="btn-secondary" onclick="exportFinanceEntriesPDF('ingreso')" style="padding:8px 14px; font-size:0.84rem;">
          📄 ${_finText('fin.export_pdf', 'Exportar PDF', 'Export PDF', 'Exportar PDF')}
        </button>
      </div>
    </div>

    <div class="finance-grid">
      <!-- Form -->
      <div class="card card--elevated" style="min-width:0;">
        <h3 class="section-title" style="margin-bottom:16px;">${t('inc.new')}</h3>
        <form onsubmit="handleAddIncome(event)" style="display:flex;flex-direction:column;gap:14px;">
          <div class="form-group">
            <label class="form-label">${t('lbl.concept')}</label>
            <input id="inc-concept" type="text" class="form-input" placeholder="${t('inc.concept_ph')}" required />
          </div>
          <div class="form-row" style="grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));">
            <div class="form-group" style="min-width:0;">
              <label class="form-label">${t('lbl.amount')} (${getCurrency().symbol})</label>
              <input id="inc-amount" type="number" class="form-input" placeholder="0.00" min="0" step="0.01" style="min-width:0; width:100%;" required />
            </div>
            <div class="form-group" style="min-width:0;">
              <label class="form-label">${t('lbl.date')}</label>
              <input id="inc-date" type="date" class="form-input" value="${new Date().toISOString().split('T')[0]}" style="min-width:0 !important; width:100%;" required />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">${t('lbl.category')}</label>
            <select id="inc-category" class="form-select">
              ${INCOME_CATEGORIES_KEYS.map(c => `<option value="${c}">${_translateFinanceCategory(c)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">${t('lbl.notes')} (${_finText('fin.optional', 'opcional', 'optional', 'opcional')})</label>
            <input id="inc-notes" type="text" class="form-input" placeholder="${t('fin.observations_ph')}" />
          </div>
          <button type="submit" class="btn-primary">${t('inc.btn')}</button>
        </form>
      </div>

      <!-- Summary + List -->
      <div style="min-width:0;">
        <div class="stat-card" style="margin-bottom:16px;">
          <div class="stat-label">${t('inc.total')}</div>
          <div class="stat-value stat-value--green">${formatMoney(total)}</div>
          <div class="stat-sub">${entries.length} ${t('inc.records')}</div>
        </div>

        ${renderCategoryBreakdown(entries, true)}

        <div class="card">
          <h3 class="section-title" style="margin-bottom:12px; font-size:1rem;">${t('inc.last')}</h3>
          ${renderFinanceList(entries, 'ingreso')}
        </div>
      </div>
    </div>
  `;
}

function handleAddIncome(evt) {
  evt.preventDefault();
  const concept = document.getElementById('inc-concept').value.trim();
  const amount = parseFloat(document.getElementById('inc-amount').value) || 0;
  const date = document.getElementById('inc-date').value;
  const category = document.getElementById('inc-category').value;
  const notes = document.getElementById('inc-notes').value.trim();

  if (!concept || amount <= 0) { showToast(t('err.fill_fields'), 'error'); return; }

  addFinanceEntry('ingreso', { concept, amount, date, category, notes });
  showToast(t('toast.inc_saved'), 'success');
  navigate('ingresos');
}

// =============================================
// EGRESOS PAGE
// =============================================

function renderEgresosPage(container) {
  if (typeof sanitizeFinancialData === 'function') sanitizeFinancialData();
  const entries = JSON.parse(localStorage.getItem(userKey('recim_egresos')) || '[]');
  const total = entries.reduce((s, e) => s + (typeof getConvertedAmount === 'function' ? getConvertedAmount(e.amount, e.currency) : (e.amount || 0)), 0);

  container.innerHTML = `
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
      <div>
        <h2 class="section-title">${t('exp.title')}</h2>
        <p class="section-subtitle">${t('exp.subtitle')}</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn-secondary" onclick="exportFinanceEntriesExcel('egreso')" style="padding:8px 14px; font-size:0.84rem;">
          📊 ${_finText('fin.export_excel', 'Exportar Excel', 'Export Excel', 'Exportar Excel')}
        </button>
        <button type="button" class="btn-secondary" onclick="exportFinanceEntriesPDF('egreso')" style="padding:8px 14px; font-size:0.84rem;">
          📄 ${_finText('fin.export_pdf', 'Exportar PDF', 'Export PDF', 'Exportar PDF')}
        </button>
      </div>
    </div>

    <!-- Bandeja de Egresos en Ruta enviados desde Reciminsa Field -->
    <div class="card card--elevated" style="margin-bottom:18px; border:1px solid rgba(239,68,68,0.28);">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <h3 style="margin:0; font-size:0.98rem;">📥 Egresos Reportados en Ruta (Reciminsa Field)</h3>
          <span id="ops-field-egresos-badge" style="background:rgba(16,185,129,0.2); color:#10b981; font-size:0.74rem; font-weight:800; padding:3px 9px; border-radius:99px;">0 pendientes</span>
        </div>
        <button type="button" class="btn-secondary" onclick="fetchFieldEgresosForOpsPanel(true)" style="font-size:0.8rem; padding:6px 12px;">
          🔄 Actualizar Bandeja Field
        </button>
      </div>
      <div id="ops-field-egresos-wrap" style="font-size:0.84rem; color:var(--clr-text-muted);">
        Consultando egresos de campo...
      </div>
    </div>

    <div class="finance-grid">
      <!-- Form -->
      <div class="card card--elevated" style="min-width:0;">
        <h3 class="section-title" style="margin-bottom:16px;">${t('exp.new')}</h3>
        <form onsubmit="handleAddExpense(event)" style="display:flex;flex-direction:column;gap:14px;">
          <div class="form-group">
            <label class="form-label">${t('lbl.concept')}</label>
            <input id="exp-concept" type="text" class="form-input" placeholder="${t('exp.concept_ph')}" required />
          </div>
          <div class="form-row" style="grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));">
            <div class="form-group" style="min-width:0;">
              <label class="form-label">${t('lbl.amount')} (${getCurrency().symbol})</label>
              <input id="exp-amount" type="number" class="form-input" placeholder="0.00" min="0" step="0.01" style="min-width:0; width:100%;" required />
            </div>
            <div class="form-group" style="min-width:0;">
              <label class="form-label">${t('lbl.date')}</label>
              <input id="exp-date" type="date" class="form-input" value="${new Date().toISOString().split('T')[0]}" style="min-width:0 !important; width:100%;" required />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">${t('lbl.category')}</label>
            <select id="exp-category" class="form-select">
              ${EXPENSE_CATEGORIES_KEYS.map(c => `<option value="${c}">${_translateFinanceCategory(c)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">${t('lbl.notes')} (${_finText('fin.optional', 'opcional', 'optional', 'opcional')})</label>
            <input id="exp-notes" type="text" class="form-input" placeholder="${t('fin.observations_ph')}" />
          </div>
          <button type="submit" class="btn-primary" style="background:linear-gradient(135deg,#ef4444,#b91c1c);box-shadow:0 4px 15px rgba(239,68,68,0.3);">${t('exp.btn')}</button>
        </form>
      </div>

      <!-- Summary + List -->
      <div style="min-width:0;">
        <div class="stat-card" style="margin-bottom:16px;border-color:rgba(239,68,68,0.2);">
          <div class="stat-label">${t('exp.total')}</div>
          <div class="stat-value stat-value--red">${formatMoney(total)}</div>
          <div class="stat-sub">${entries.length} ${t('inc.records')}</div>
        </div>

        ${renderCategoryBreakdown(entries, false)}

        <div class="card">
          <h3 class="section-title" style="margin-bottom:12px; font-size:1rem;">${t('exp.last')}</h3>
          ${renderFinanceList(entries, 'egreso')}
        </div>
      </div>
    </div>
  `;
  setTimeout(() => fetchFieldEgresosForOpsPanel(false), 60);
}

let _pendingFieldEgresos = [];

function _opsFinApi(p) {
  return typeof window.getOpsApiUrl === 'function' ? window.getOpsApiUrl(p) : p;
}

function _opsFinDbId() {
  try {
    const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
    if (s.familyId) return `family_${s.familyId}`;
    return s.accountId || 'default';
  } catch (_) {
    return 'default';
  }
}

async function fetchFieldEgresosForOpsPanel(showToastFeedback = false) {
  const wrap = document.getElementById('ops-field-egresos-wrap');
  const badge = document.getElementById('ops-field-egresos-badge');
  if (!wrap) return;
  try {
    const res = await fetch(_opsFinApi(`/api/v1/ops/fleet?db_id=${encodeURIComponent(_opsFinDbId())}`));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const all = Array.isArray(data.egresos_campo) ? data.egresos_campo : [];
    const reqConfirm = data.empresa_settings ? data.empresa_settings.require_field_confirmation !== false : true;

    // Fusionar localmente egresos auto-aprobados (Confirmación = No) sin duplicar
    const autoExps = all.filter(e => e.auto_aprobada === true && e.estado_registro !== 'ANULADO');
    if (autoExps.length > 0) {
      const currentLocal = JSON.parse(localStorage.getItem(userKey('recim_egresos')) || '[]');
      const existingRefs = new Set(currentLocal.map(x => String(x.ref || x.id || '')));
      let added = false;
      autoExps.forEach((item) => {
        const refId = `EGR-FIELD-${item.id}`;
        if (!existingRefs.has(refId)) {
          addFinanceEntry('egreso', {
            concept: `${item.concepto} (${item.colaborador_nombre || 'Chofer'})`,
            amount: Number(item.monto) || 0,
            date: item.fecha || new Date().toISOString().split('T')[0],
            category: item.categoria || 'Transporte',
            notes: `${item.notas || ''} [Campo Directo BD · ${item.metodo_pago || 'Efectivo'}]`.trim(),
            ref: refId
          });
          existingRefs.add(refId);
          added = true;
        }
      });
      if (added) {
        navigate('egresos');
        return;
      }
    }

    _pendingFieldEgresos = all.filter(e => e.estado_aprobacion !== 'ACEPTADA' && e.estado_registro !== 'ANULADO');
    if (badge) {
      badge.textContent = reqConfirm
        ? `${_pendingFieldEgresos.length} pendiente${_pendingFieldEgresos.length === 1 ? '' : 's'}`
        : `⚡ Directo a BD (${_pendingFieldEgresos.length} pend.)`;
      badge.style.background = _pendingFieldEgresos.length > 0 ? '#f59e0b' : 'rgba(16,185,129,0.2)';
      badge.style.color = _pendingFieldEgresos.length > 0 ? '#0a0f1d' : '#10b981';
    }
    if (showToastFeedback) {
      showToast(`🔄 Bandeja de egresos de campo actualizada (${_pendingFieldEgresos.length} pendientes)`, 'info');
    }
    if (_pendingFieldEgresos.length === 0) {
      wrap.innerHTML = `<div style="padding:12px; text-align:center; background:var(--clr-surface-2); border-radius:8px; border:1px dashed var(--clr-border);">✅ No hay egresos de ruta pendientes de aprobación.</div>`;
      return;
    }
    const esc = (v) => typeof escapeHtml === 'function' ? escapeHtml(v) : String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    wrap.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${_pendingFieldEgresos.map(e => `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 12px; border-radius:8px; background:var(--clr-surface-3); border:1px solid var(--clr-border);">
            <div style="flex:1 1 220px; min-width:0;">
              <div style="font-weight:700; color:var(--clr-text);">💸 ${esc(e.concepto)} <span style="color:#f87171;">(${formatMoney(e.monto)})</span></div>
              <div style="font-size:0.76rem; color:var(--clr-text-muted);">
                👷 ${esc(e.colaborador_nombre || 'Chofer')} &bull; 🏷️ ${esc(e.categoria || 'Transporte')} &bull; 💳 ${esc(e.metodo_pago || 'Efectivo')} &bull; 📅 ${esc(e.fecha || '')}
                ${e.notas ? ` &bull; 📝 ${esc(e.notas)}` : ''}
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" onclick="acceptFieldEgreso(${Number(e.id)})" style="background:#10b981; color:#06130d; border:none; border-radius:6px; padding:6px 10px; font-size:0.78rem; font-weight:800; cursor:pointer;">✅ Aceptar</button>
              <button type="button" onclick="annulFieldEgreso(${Number(e.id)})" style="background:rgba(239,68,68,0.16); color:#f87171; border:1px solid rgba(239,68,68,0.35); border-radius:6px; padding:6px 10px; font-size:0.78rem; font-weight:700; cursor:pointer;">🗑️ Rechazar</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } catch (_) {
    wrap.innerHTML = `<div style="padding:10px; color:var(--clr-text-muted);">⚠️ Sin conexión con bandeja de egresos de campo.</div>`;
  }
}

async function acceptFieldEgreso(egresoId) {
  const item = _pendingFieldEgresos.find(x => Number(x.id) === Number(egresoId));
  if (!item) return;
  try {
    const res = await fetch(_opsFinApi('/api/v1/ops/egreso/accept'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(egresoId) })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    addFinanceEntry('egreso', {
      concept: `${item.concepto} (${item.colaborador_nombre || 'Chofer'})`,
      amount: Number(item.monto) || 0,
      date: item.fecha || new Date().toISOString().split('T')[0],
      category: item.categoria || 'Transporte',
      notes: `${item.notas || ''} [Campo · ${item.metodo_pago || 'Efectivo'}]`.trim(),
      ref: `EGR-FIELD-${item.id}`
    });
    if (typeof window.syncPushData === 'function') window.syncPushData(true);
    showToast(`✅ Egreso de campo #${egresoId} aprobado y registrado`, 'success');
    navigate('egresos');
  } catch (err) {
    showToast('❌ No se pudo aceptar el egreso: ' + err.message, 'error');
  }
}

async function annulFieldEgreso(egresoId) {
  const motivo = await window.AppDialog.prompt('Motivo de rechazo del egreso de campo:', 'Comprobante o monto no válido', 'Rechazar Egreso');
  if (motivo === null) return;
  try {
    const res = await fetch(_opsFinApi('/api/v1/ops/egreso/annul'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(egresoId), motivo_ajuste: motivo.trim() || 'Rechazado por Ops' })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    showToast(`🗑️ Egreso de campo #${egresoId} rechazado`, 'info');
    fetchFieldEgresosForOpsPanel(false);
  } catch (err) {
    showToast('❌ Error al rechazar egreso', 'error');
  }
}
window.fetchFieldEgresosForOpsPanel = fetchFieldEgresosForOpsPanel;
window.acceptFieldEgreso = acceptFieldEgreso;
window.annulFieldEgreso = annulFieldEgreso;

function handleAddExpense(evt) {
  evt.preventDefault();
  const concept = document.getElementById('exp-concept').value.trim();
  const amount = parseFloat(document.getElementById('exp-amount').value) || 0;
  const date = document.getElementById('exp-date').value;
  const category = document.getElementById('exp-category').value;
  const notes = document.getElementById('exp-notes').value.trim();

  if (!concept || amount <= 0) { showToast(t('err.fill_fields'), 'error'); return; }

  addFinanceEntry('egreso', { concept, amount, date, category, notes });
  showToast(t('toast.exp_saved'), 'success');
  navigate('egresos');
}

// ---- Shared list renderer ----
function renderFinanceList(entries, type) {
  if (entries.length === 0) {
    return `<div class="empty-state">
      <div class="empty-state-icon">${type === 'ingreso' ? '💰' : '💸'}</div>
      <p class="empty-state-text">${t('empty.no_records')}</p>
    </div>`;
  }

  const isIncome = type === 'ingreso';

  return `<div style="display:flex;flex-direction:column;gap:8px;max-height:420px;overflow-y:auto;">
    ${entries.map(e => `
      <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--clr-surface-3);border-radius:var(--r-sm);border:1px solid var(--clr-border);">
        <div style="flex:1;min-width:0;">
          <div style="font-size:0.88rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${e.concept}</div>
          <div style="font-size:0.75rem;color:var(--clr-text-muted);">${formatDate(e.date)} &bull; ${_translateFinanceCategory(e.category)}${e.notes ? ' &bull; ' + e.notes : ''}</div>
        </div>
        <div style="font-weight:700;color:${isIncome ? 'var(--clr-primary-light)' : '#f87171'};white-space:nowrap;">
          ${isIncome ? '+' : '-'}${formatMoney(e.amount, e.currency || 'DOP')}
        </div>
        <button class="btn-danger" style="padding:5px 8px;font-size:0.75rem;" onclick="deleteFinanceEntry('${type}','${e.id}')">✕</button>
      </div>`).join('')}
  </div>`;
}

async function deleteFinanceEntry(type, id) {
  const ok = await window.AppDialog.confirm('¿Estás seguro de que deseas eliminar este registro?', 'Eliminar Registro');
  if (!ok) return;
  const baseKey = type === 'ingreso' ? 'recim_ingresos' : 'recim_egresos';
  const list = JSON.parse(localStorage.getItem(userKey(baseKey)) || '[]').filter(e => e.id !== id);
  localStorage.setItem(userKey(baseKey), JSON.stringify(list));
  if (window.forceSync) {
    try { await window.forceSync(); } catch (_) {}
  }
  showToast(t('toast.del_entry'), 'success');
  rerenderCurrentPage();
}

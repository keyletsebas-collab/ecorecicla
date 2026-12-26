/* =============================================
   BITACORAS.JS – Bitácoras de Recogida (Facturas Básicas)
   Depends on: materials.js, i18n.js, excel-utils.js, invoices.js (for saveInvoice/getAllInvoices)
   ============================================= */

function switchBitacoraTab(tabName) {
  document.querySelectorAll('.bitacora-tab').forEach(t_ => t_.classList.remove('active'));
  document.querySelectorAll('.bitacora-tab-content').forEach(c => c.classList.remove('active'));
  const btn = document.getElementById(`bit-tab-btn-${tabName}`);
  const content = document.getElementById(`bit-tab-${tabName}`);
  if (btn) btn.classList.add('active');
  if (content) content.classList.add('active');
}

function _escBit(val) {
  if (typeof escapeHtml === 'function') return escapeHtml(val);
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// =============================================
// TAB 1: CONTEO DE BITÁCORAS
// =============================================
function renderCountTab() {
  const invoices = getAllInvoices();
  const basicInvoices = invoices.filter(i => i.type === 'basica');

  const materialTotals = {};
  basicInvoices.forEach(inv => {
    (inv.items || []).forEach(item => {
      if (!materialTotals[item.matId]) {
        materialTotals[item.matId] = { name: item.name, icon: item.icon, qty: 0, peso: 0, subtotal: 0, count: 0 };
      }
      materialTotals[item.matId].qty += item.qty;
      materialTotals[item.matId].peso += (item.peso || 0);
      materialTotals[item.matId].subtotal += (item.totalCompra || 0);
      materialTotals[item.matId].count += 1;
    });
  });

  const rows = Object.entries(materialTotals).map(([id, m]) => `
    <tr>
      <td>${_escBit(m.icon)} ${_escBit(m.name)}</td>
      <td>${m.qty.toFixed(2)} [unidades/lb]</td>
      <td>${m.peso.toFixed(2)} kg</td>
      <td><span class="badge badge--green">${formatMoney(m.subtotal)}</span></td>
    </tr>
  `).join('');

  const grandTotal = basicInvoices.reduce((sum, i) => sum + (i.totalVenta || 0), 0);

  return `
    <div class="stats-grid" style="margin-bottom:24px;">
      <div class="stat-card">
        <div class="stat-label">${t('bit.total_records')}</div>
        <div class="stat-value stat-value--green">${basicInvoices.length}</div>
        <div class="stat-sub">${t('bit.total_records_sub')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${t('bit.total_invested')}</div>
        <div class="stat-value stat-value--blue">${formatMoney(basicInvoices.reduce((s,i) => s + (i.totalCompra||0), 0))}</div>
        <div class="stat-sub">${t('bit.total_invested_sub')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Valor Est. al Vender</div>
        <div class="stat-value stat-value--green">${formatMoney(grandTotal)}</div>
        <div class="stat-sub">No cuenta como ingreso hasta vender</div>
      </div>
    </div>

    <div style="display:flex; justify-content:flex-end; margin-bottom:16px;">
      <button class="btn-secondary" onclick="exportBitacorasListToExcel(getAllInvoices().filter(i => i.type === 'basica'))">
        ${t('bit.export_excel')}
      </button>
    </div>

    ${rows.length > 0 ? `
    <div class="card">
      <h3 class="section-title" style="margin-bottom:16px;">${t('inv.count_by_mat')}</h3>
      <div style="overflow-x:auto;">
        <table class="data-table">
          <thead>
            <tr>
              <th>${t('inv.col_mat')}</th>
              <th>${t('bit.accum_qty')}</th>
              <th>${t('inv.col_weight')}</th>
              <th>${t('bit.buy_cost_col')}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>` : `
    <div class="empty-state">
      <div class="empty-state-icon">📊</div>
      <p class="empty-state-text">${t('bit.empty_msg')}</p>
    </div>`}
  `;
}

// =============================================
// TAB 2: CREACIÓN DE BITÁCORAS
// =============================================
function renderBasicForm() {
  return `
    <div class="card" style="max-width: 950px; margin: 0 auto;">
      <div class="card-header">
        <h3 class="card-title">${t('inv.basic_title')}</h3>
        <p class="card-subtitle">${t('inv.basic_sub')}</p>
      </div>

      <div class="form-row" style="margin-bottom: 15px;">
        <div class="form-group" style="margin-bottom: 0;">
          <label class="form-label">${t('inv.select_client')}</label>
          <select id="basic-client-select" class="form-select" onchange="autofillBasicClient(this.value)">
            <option value="">${t('bit.manual_client_opt')}</option>
          </select>
        </div>
      </div>

      <div class="form-row" style="grid-template-columns: repeat(3, 1fr);">
        <div class="form-group">
          <label class="form-label">${t('lbl.client')}</label>
          <input id="basic-client" type="text" class="form-input" list="basic-clients-datalist" placeholder="Nombre completo" />
          <datalist id="basic-clients-datalist">
            ${(function() {
              const clients = JSON.parse(localStorage.getItem(userKey('recim_clients')) || '[]');
              return clients.map(c => `<option value="${_escBit(c.name || '')}">${_escBit(c.nit ? c.nit : '')}</option>`).join('');
            })()}
          </datalist>
        </div>
        <div class="form-group">
          <label class="form-label">${t('lbl.invoice_date')}</label>
          <input id="basic-date" type="date" class="form-input" />
        </div>
        <div class="form-group">
          <label class="form-label">${t('inv.collaborator')}</label>
          <select id="basic-colab" class="form-select">
            ${(function() {
              const colabs = JSON.parse(localStorage.getItem(userKey('recim_collaborators')) || '[]');
              let options = `<option value="">${_escBit(t('inv.no_collaborator'))}</option>`;
              colabs.forEach(c => {
                const cName = _escBit(c.name || '');
                const cRole = _escBit(c.role || '');
                options += `<option value="${cName}">${cName} (${cRole})</option>`;
              });
              return options;
            })()}
          </select>
        </div>
      </div>

      <div class="bitacora-items-container" id="basic-items-entry-container" style="margin-top:20px;">
        <!-- Rows will be added here -->
      </div>

      <div style="margin-top:10px; display:flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
         <button class="btn-secondary" onclick="addBasicEntryRow()" style="margin-bottom:0;">
           ${t('lbl.add_material')}
         </button>
         <div id="basic-live-totals" style="text-align:right; font-weight:700; color:var(--clr-primary-light);">
           ${t('bit.est_total')}: ${formatMoney(0)}
         </div>
      </div>

      <div class="form-group" style="margin-top:24px;">
        <label class="form-label">${t('lbl.extra_notes')}</label>
        <textarea id="basic-notes" class="form-input" style="height:80px;" placeholder="${t('lbl.notes')}..."></textarea>
      </div>

      <div style="display:flex; gap:10px; margin-top:30px;">
        <button class="btn-primary" onclick="saveBasicInvoiceBatch()" style="flex:2;">${t('bit.save_btn')}</button>
        <button class="btn-outline" onclick="initBasicForm()" style="flex:1;">${t('inv.clear_form')}</button>
      </div>
    </div>
  `;
}

function populateBasicClientSelect() {
  const select = document.getElementById('basic-client-select');
  if (!select) return;
  
  const clients = JSON.parse(localStorage.getItem(userKey('recim_clients')) || '[]');
  
  let options = `<option value="">${_escBit(t('bit.manual_client_opt'))}</option>`;
  clients.forEach(c => {
    const typeLabel = c.type === 'empresa' ? t('bit.type_company') : t('bit.type_person');
    options += `<option value="${_escBit(c.id)}">${_escBit(c.name)} (${_escBit(typeLabel)}${c.nit ? ' - ' + _escBit(c.nit) : ''})</option>`;
  });
  
  select.innerHTML = options;
}

function autofillBasicClient(clientId) {
  const input = document.getElementById('basic-client');
  if (!input) return;
  
  if (!clientId) {
    input.value = '';
    return;
  }
  
  const clients = JSON.parse(localStorage.getItem(userKey('recim_clients')) || '[]');
  const client = clients.find(c => c.id === clientId);
  if (client) {
    input.value = client.name;
  }
}
window.autofillBasicClient = autofillBasicClient;

function initBasicForm() {
  const container = document.getElementById('bit-tab-crear');
  if (container) {
    container.innerHTML = renderBasicForm();
    addBasicEntryRow();
    const today = new Date().toISOString().split('T')[0];
    const el = document.getElementById('basic-date');
    if (el) el.value = today;
    populateBasicClientSelect();
  }
}

function addBasicEntryRow() {
  const container = document.getElementById('basic-items-entry-container');
  if (!container) return;

  const mats = getMaterialCodes();
  const options = mats.map(m => `<option value="${_escBit(m.id)}">${_escBit(m.icon)} ${_escBit(m.name)}</option>`).join('');

  const rowId = `row-${Date.now()}`;
  const isMobile = window.innerWidth < 768;
  
  const html = document.createElement('div');
  html.id = rowId;
  html.className = 'bitacora-row card';
  html.style.padding = '15px';
  html.style.marginBottom = '10px';
  html.style.background = 'var(--clr-surface-2)';
  html.style.border = '1px solid var(--clr-border)';
  
  html.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
      <h4 style="margin:0; font-size:14px; color:var(--clr-text-muted);">${t('bit.item_lbl')}</h4>
      <button class="btn-icon" onclick="removeBasicEntryRow('${rowId}')" title="${t('btn.delete')}" style="color:#ef4444;">✕</button>
    </div>
    <div class="form-row" style="grid-template-columns: ${isMobile ? '1fr' : '2fr 1fr'}; margin-bottom:10px;">
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.material_lbl')}</label>
        <select class="form-select row-mat" onchange="const m = getMaterialCodes().find(x=>x.id===this.value); const row = this.closest('.bitacora-row'); row.querySelector('.row-code').value = m?m.code:''; const prices = (typeof getMarketPrices === 'function') ? getMarketPrices() : {}; const mPrice = m ? (prices[m.code] || { purchase: 0, sell: 0 }) : { purchase: 0, sell: 0 }; row.querySelector('.row-pbuy').value = mPrice.purchase; row.querySelector('.row-psell').value = mPrice.sell; calculateBatchTotals()">
          <option value="" disabled selected>${t('bit.select_ph')}</option>
          ${options}
        </select>
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.code_lbl')}</label>
        <input type="text" class="form-input row-code" readonly style="background:var(--clr-surface); font-family:monospace; font-size:0.8rem;" />
      </div>
    </div>
    
    <div class="form-row" style="grid-template-columns: 1fr 1fr; margin-bottom:10px;">
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.qty_lbl')}</label>
        <input type="number" class="form-input row-qty" placeholder="0" min="0" step="0.01" oninput="calculateBatchTotals()" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.unit_lbl')}</label>
        <select class="form-select row-unit">
          <option value="lb" selected>libra</option>
          <option value="kg">kg</option>
          <option value="unidad">unidad</option>
          <option value="litros">litros</option>
          <option value="kilos">kilos</option>
        </select>
      </div>
    </div>

    <div class="form-row" style="grid-template-columns: 1fr 1fr;">
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.pbuy_lbl')} (${getCurrency().symbol})</label>
        <input type="number" class="form-input row-pbuy" placeholder="0" min="0" step="0.1" oninput="calculateBatchTotals()" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" style="font-size:12px;">${t('bit.psell_lbl')} (${getCurrency().symbol})</label>
        <input type="number" class="form-input row-psell" placeholder="0" min="0" step="0.1" oninput="calculateBatchTotals()" />
      </div>
    </div>
  `;
  
  container.appendChild(html);
  calculateBatchTotals();
}

function removeBasicEntryRow(id) {
  const row = document.getElementById(id);
  if (row) row.remove();
  calculateBatchTotals();
}

function calculateBatchTotals() {
  let totalCompra = 0;
  let totalVenta = 0;
  document.querySelectorAll('.bitacora-row').forEach(row => {
    const qty = parseFloat(row.querySelector('.row-qty').value) || 0;
    const pbuy = parseFloat(row.querySelector('.row-pbuy').value) || 0;
    const psell = parseFloat(row.querySelector('.row-psell').value) || 0;

    totalCompra += qty * pbuy;
    totalVenta += qty * psell;
  });

  const label = document.getElementById('basic-live-totals');
  if (label) {
    label.innerHTML = `<span style="color:#f87171;">Egreso Compra: -${formatMoney(totalCompra)}</span>` +
      (totalVenta > 0 ? ` <span style="font-size:0.78rem; color:var(--clr-text-muted); font-weight:500;">(Venta est. al vender: ${formatMoney(totalVenta)} · sin ingreso aún)</span>` : '');
  }
}

async function saveBasicInvoiceBatch() {
  const rows = document.querySelectorAll('.bitacora-row');
  const items = [];
  const mats = getMaterialCodes();

  rows.forEach(tr => {
    const matId = tr.querySelector('.row-mat').value;
    const qty = parseFloat(tr.querySelector('.row-qty').value) || 0;
    const unit = tr.querySelector('.row-unit').value || 'lb';
    const pesoInput = tr.querySelector('.row-peso');
    let peso = 0;
    if (pesoInput) {
      peso = parseFloat(pesoInput.value) || 0;
    } else {
      const uNorm = String(unit).trim().toLowerCase();
      if (uNorm === 'kg' || uNorm === 'kilo' || uNorm === 'kilos' || uNorm.includes('kilogram')) peso = qty;
      else if (uNorm === 'lb' || uNorm === 'lbs' || uNorm.includes('libra')) peso = qty * 0.453592;
      else if (uNorm === 'ton' || uNorm === 'tn' || uNorm === 'tm' || uNorm.includes('tonelada')) peso = qty * 1000;
      else if (uNorm === 'g' || uNorm === 'gr' || uNorm.includes('gram')) peso = qty / 1000;
    }
    const pbuy = parseFloat(tr.querySelector('.row-pbuy').value) || 0;
    const psell = parseFloat(tr.querySelector('.row-psell').value) || 0;

    if (qty > 0 && pbuy >= 0) {
      const mat = mats.find(m => m.id === matId) || { name: 'Desconocido', icon: '♻️' };
      const totalCompra = qty * pbuy;
      const totalVenta = qty * psell;
      items.push({
        id: Date.now() + Math.random(),
        matId, name: mat.name, icon: mat.icon,
        qty, peso, unit,
        priceBuy: pbuy, priceSell: psell,
        totalCompra, totalVenta, balance: totalVenta - totalCompra
      });
    }
  });

  if (items.length === 0) {
    showToast('❌ Agrega al menos un material con cantidad', 'error');
    return;
  }

  const clientSelect = document.getElementById('basic-client-select');
  const clientId = clientSelect ? clientSelect.value : '';
  const client = document.getElementById('basic-client').value.trim() || 'Cliente General';
  const date = document.getElementById('basic-date').value || new Date().toISOString().split('T')[0];
  const notes = document.getElementById('basic-notes').value.trim();
  const collaborator = document.getElementById('basic-colab')?.value || '';

  const totalC = items.reduce((s, i) => s + i.totalCompra, 0);
  const totalV = items.reduce((s, i) => s + i.totalVenta, 0);
  const balanceTotal = totalV - totalC;

  const invoice = {
    id: `BIT-${Date.now()}`,
    type: 'basica', typeName: 'Bitácora',
    client, clientId, date, notes,
    items,
    totalCompra: totalC,
    totalVenta: totalV,
    total: totalC,
    balance: balanceTotal,
    collaborator,
    createdAt: new Date().toISOString()
  };

  saveInvoice(invoice);

  // Finance entries: Las bitácoras representan compras/recogidas de materiales,
  // por lo que SOLO afectan egresos (costo de compra) y NO ingresos.
  if (totalC > 0) {
    addFinanceEntry('egreso', {
      concept: `Compra Bitácora: ${invoice.id} – ${client}`,
      amount: totalC, date, category: 'Materiales', ref: invoice.id
    });
  }

  showToast(`✅ Bitácora guardada ${invoice.id}`, 'success');
  initBasicForm();

  if (await window.AppDialog.confirm("¿Deseas descargar el Excel de este registro?", "Descargar Excel")) {
    exportarExcelResiduos(invoice);
  }
}


// =============================================
// RENDER BITACORAS PAGE (Reciminsa Ops v.js)
// Incluye Panel de Aprobación de Bitácoras enviadas por API desde Reciminsa Field
// =============================================
let _pendingFieldBitacoras = [];
let _fieldBitacorasPollInterval = null;

function renderBitacorasPage(container) {
  container.innerHTML = `
    <div class="page-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
      <div>
        <h2 class="section-title">${t('inv.bit_title')}</h2>
        <p class="section-subtitle">${t('inv.bit_subtitle')} — Recepción API Reciminsa Field & Control Supabase</p>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <button class="btn-secondary" onclick="fetchFieldBitacorasForOpsPanel(true)" style="font-size:0.82rem; padding:8px 14px;">
          🔄 Sincronizar Bandeja API
        </button>
        <button class="btn-secondary" onclick="navigate('telemetria')" style="font-size:0.82rem; padding:8px 14px; border-color:rgba(16,185,129,0.4); color:#10b981;">
          🛰️ Ver Mapa GPS
        </button>
      </div>
    </div>

    <!-- PANEL DE BITÁCORAS ENVIADAS POR API DESDE RECIMINSA FIELD (PENDIENTES DE GUARDAR EN SUPABASE) -->
    <div id="ops-field-bitacoras-panel" class="card card--elevated" style="margin-bottom:24px; border:1px solid rgba(16,185,129,0.35); background:linear-gradient(180deg, rgba(16,185,129,0.06) 0%, rgba(15,23,42,0.4) 100%);">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
        <div style="display:flex; align-items:center; gap:10px;">
          <span style="font-size:1.4rem;">📥</span>
          <div>
            <h3 style="margin:0; font-size:1.05rem; font-weight:700; color:var(--clr-text);">
              Panel de Bitácoras Recibidas por API (Reciminsa Field)
              <span id="ops-field-pending-badge" style="margin-left:8px; background:#f59e0b; color:#0a0f1d; font-size:0.75rem; padding:2px 8px; border-radius:999px; font-weight:800; white-space:nowrap; display:inline-block;">0 pendientes</span>
            </h3>
            <p id="ops-field-confirm-mode-desc" style="margin:3px 0 0 0; font-size:0.78rem; color:var(--clr-text-muted);">
              🔒 Regla de seguridad: Las bitácoras enviadas desde dispositivos de campo <strong>solo se guardan en Supabase</strong> cuando son revisadas y <strong>Aceptadas</strong> en este panel (solo registran su costo como Egreso; sin Ingreso hasta vender).
            </p>
          </div>
        </div>
      </div>

      <div id="ops-field-bitacoras-table-wrap">
        <div style="padding:18px; text-align:center; color:var(--clr-text-muted); font-size:0.85rem;">
          Cargando bitácoras recibidas desde la API de campo...
        </div>
      </div>
    </div>

    <div class="invoice-tabs">
      <button class="invoice-tab bitacora-tab active" id="bit-tab-btn-crear" onclick="switchBitacoraTab('crear')">
        ${t('bit.tab_create')}
      </button>
      <button class="invoice-tab bitacora-tab" id="bit-tab-btn-conteo" onclick="switchBitacoraTab('conteo'); refreshBitacoraCountTab()">
        ${t('bit.tab_count')}
      </button>
    </div>

    <div id="bit-tab-crear" class="invoice-tab-content bitacora-tab-content active">
      <!-- Initialized by initBasicForm -->
    </div>

    <div id="bit-tab-conteo" class="invoice-tab-content bitacora-tab-content">
      <div id="bitacora-count-inner"></div>
    </div>

    <div id="ops-field-bitacora-edit-modal-root"></div>
  `;

  initBasicForm();
  fetchFieldBitacorasForOpsPanel();

  if (_fieldBitacorasPollInterval) clearInterval(_fieldBitacorasPollInterval);
  _fieldBitacorasPollInterval = setInterval(() => {
    if (typeof getCurrentPage === 'function' && getCurrentPage() === 'bitacoras') {
      fetchFieldBitacorasForOpsPanel(false);
    }
  }, 5000);
}

function refreshBitacoraCountTab() {
  const inner = document.getElementById('bitacora-count-inner');
  if (inner) inner.innerHTML = renderCountTab();
}

function _getBitacorasOpsDbId() {
  try {
    const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
    if (s.familyId) return `family_${s.familyId}`;
    return s.accountId || 'default';
  } catch (_) {
    return 'default';
  }
}

function _opsBitApi(path) {
  return typeof window.getOpsApiUrl === 'function' ? window.getOpsApiUrl(path) : path;
}

async function fetchFieldBitacorasForOpsPanel(showToastFeedback = false) {
  const wrap = document.getElementById('ops-field-bitacoras-table-wrap');
  const badge = document.getElementById('ops-field-pending-badge');
  if (!wrap) return;

  try {
    const dbId = _getBitacorasOpsDbId();
    const res = await fetch(_opsBitApi(`/api/v1/ops/fleet?db_id=${encodeURIComponent(dbId)}`));
    if (!res.ok) throw new Error('Error HTTP ' + res.status);
    const data = await res.json();
    const allBits = Array.isArray(data.bitacoras) ? data.bitacoras : [];
    const reqConfirm = data.empresa_settings ? data.empresa_settings.require_field_confirmation !== false : true;

    const modeDesc = document.getElementById('ops-field-confirm-mode-desc');
    if (modeDesc) {
      modeDesc.innerHTML = reqConfirm
        ? '🔒 <strong>Confirmación manual activa:</strong> Las bitácoras de Field esperan tu revisión aquí antes de guardarse en la Base de Datos (solo generan Egreso por compra; el Ingreso se registra al vender). <a href="#" onclick="event.preventDefault(); navigate(\'ajustes\')" style="color:var(--clr-primary-light); text-decoration:underline;">Cambiar en Ajustes</a>'
        : '⚡ <strong>Envío directo a BD activo:</strong> Las bitácoras enviadas desde Reciminsa Field se guardan automáticamente en la Base de Datos (solo generan Egreso por compra; el Ingreso se registra al vender). <a href="#" onclick="event.preventDefault(); navigate(\'ajustes\')" style="color:var(--clr-primary-light); text-decoration:underline;">Cambiar en Ajustes</a>';
    }

    // Fusionar localmente cualquier bitácora auto-aprobada (cuando Confirmación = No) sin duplicar
    const autoAcceptedBits = allBits.filter(b => b.auto_aprobada === true && b.estado_registro !== 'ANULADO');
    if (autoAcceptedBits.length > 0 && typeof getAllInvoices === 'function' && typeof saveInvoice === 'function') {
      const existingIds = new Set(getAllInvoices().map(x => String(x.id)));
      let mergedAny = false;
      autoAcceptedBits.forEach((acc) => {
        const invId = `BIT-FIELD-${acc.id}`;
        if (!existingIds.has(invId)) {
          _persistAcceptedFieldBitacoraLocally(acc, true);
          existingIds.add(invId);
          mergedAny = true;
        }
      });
      if (mergedAny) refreshBitacoraCountTab();
    }

    // Mostrar las pendientes de aprobación (excluyendo las ANULADAS por administración)
    _pendingFieldBitacoras = allBits.filter(
      b => b.estado_aprobacion !== 'ACEPTADA' && b.estado_registro !== 'ANULADO' && !b.guardado_en_supabase
    );

    if (badge) {
      badge.textContent = `${_pendingFieldBitacoras.length} pendiente${_pendingFieldBitacoras.length === 1 ? '' : 's'}`;
      badge.style.background = _pendingFieldBitacoras.length > 0 ? '#f59e0b' : 'rgba(16,185,129,0.2)';
      badge.style.color = _pendingFieldBitacoras.length > 0 ? '#0a0f1d' : '#10b981';
    }

    if (showToastFeedback) {
      showToast(`🔄 Bandeja API actualizada (${_pendingFieldBitacoras.length} pendientes)`, 'info');
    }

    renderOpsFieldBitacorasPanelTable();
  } catch (err) {
    wrap.innerHTML = `
      <div style="padding:16px; text-align:center; color:var(--clr-text-muted); font-size:0.84rem;">
        ⚠️ Servidor API local no detectado o sin bitácoras pendientes en cola.
      </div>
    `;
  }
}

function renderOpsFieldBitacorasPanelTable() {
  const wrap = document.getElementById('ops-field-bitacoras-table-wrap');
  if (!wrap) return;

  if (_pendingFieldBitacoras.length === 0) {
    wrap.innerHTML = `
      <div style="padding:20px; text-align:center; background:var(--clr-surface-2); border-radius:8px; border:1px dashed var(--clr-border); color:var(--clr-text-muted); font-size:0.85rem;">
        ✅ No hay bitácoras de campo pendientes de aprobación. Cuando un chofer envíe una bitácora desde <strong>Reciminsa Field</strong> aparecerá aquí para editarla, aceptarla (guardar en Supabase) o eliminarla.
      </div>
    `;
    return;
  }

  const _esc = (val) => (typeof escapeHtml === 'function')
    ? escapeHtml(val)
    : String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const rowsHtml = _pendingFieldBitacoras.map(b => {
    const safeId = Number(b.id) || 0;
    const fechaStr = b.timestamp_captura ? new Date(b.timestamp_captura).toLocaleString() : 'N/A';
    const cantidad = Number(b.cantidad !== undefined && b.cantidad !== null ? b.cantidad : (b.peso_kg || 0)).toFixed(2);
    const peso = Number(b.peso_kg || 0).toFixed(2);
    const precio = Number(b.precio_referencia || 0).toFixed(2);
    const subtotal = (Number(b.cantidad !== undefined && b.cantidad !== null ? b.cantidad : (b.peso_kg || 0)) * Number(b.precio_referencia || 0)).toFixed(2);
    const gpsText = (b.latitud && b.longitud)
      ? `${Number(b.latitud).toFixed(4)}, ${Number(b.longitud).toFixed(4)}`
      : 'Sin GPS';
    const unidad = _esc(b.unidad_medida || 'kg');
    const notasHtml = b.notas ? _esc(b.notas) : '<span style="color:var(--clr-text-muted);">Sin notas</span>';

    return `
      <tr style="border-bottom:1px solid var(--clr-border);">
        <td style="padding:10px 12px; font-family:monospace; font-size:0.78rem; color:var(--clr-text-muted);">
          #${safeId}<br><span style="font-size:0.72rem;">${_esc(fechaStr)}</span>
        </td>
        <td style="padding:10px 12px; font-weight:600;">
          👷 ${_esc(b.colaborador_nombre || 'Colaborador')}<br>
          <span style="font-size:0.72rem; color:var(--clr-text-muted);">📍 ${_esc(gpsText)}</span>
        </td>
        <td style="padding:10px 12px;">
          🏢 ${_esc(b.cliente_nombre || 'Cliente General')}
          ${b.alerta_catalogo_inactivo ? `<div style="margin-top:4px; display:inline-block; background:rgba(245,158,11,0.18); border:1px solid rgba(245,158,11,0.45); color:#fbbf24; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;">⚠️ Catálogo dado de baja en ruta</div>` : ''}
          ${b.estado_registro === 'AJUSTADO' ? `<div style="margin-top:4px; display:inline-block; background:rgba(59,130,246,0.18); border:1px solid rgba(59,130,246,0.45); color:#60a5fa; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;" title="${_esc(b.motivo_ajuste || '')}">📝 AJUSTADO</div>` : ''}
        </td>
        <td style="padding:10px 12px; font-weight:700; color:var(--clr-primary-light);">
          ♻️ ${_esc(b.material_nombre || 'Material')}
          ${b.es_material_nuevo ? `<div style="margin-top:4px; display:inline-block; background:rgba(168,85,247,0.2); border:1px solid rgba(168,85,247,0.45); color:#d8b4fe; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;">🆕 Material nuevo (no en catálogo)</div>` : ''}
        </td>
        <td style="padding:10px 12px; font-weight:700;">
          ${cantidad} ${unidad}
          ${unidad.toLowerCase() !== 'kg' && Number(b.peso_kg) > 0 && Number(b.peso_kg) !== Number(b.cantidad) ? `<div style="font-size:0.7rem; color:var(--clr-text-muted); font-weight:500;">≈ ${peso} kg</div>` : ''}
        </td>
        <td style="padding:10px 12px; font-size:0.8rem;">
          RD$${precio}/${unidad}<br>
          <strong style="color:#10b981;">Total: RD$${subtotal}</strong>
        </td>
        <td style="padding:10px 12px; font-size:0.78rem; color:var(--clr-text-secondary); max-width:180px; white-space:normal;">
          ${notasHtml}
        </td>
        <td style="padding:10px 12px; text-align:center;">
          <div style="display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">
            <button type="button" onclick="acceptFieldBitacora(${safeId})" style="background:#10b981; color:#06130d; border:none; border-radius:6px; padding:6px 10px; font-size:0.76rem; font-weight:800; cursor:pointer;" title="Aceptar y Guardar en Supabase">
              ✅ Aceptar
            </button>
            <button type="button" onclick="openEditFieldBitacoraModal(${safeId})" style="background:rgba(59,130,246,0.16); color:#60a5fa; border:1px solid rgba(59,130,246,0.35); border-radius:6px; padding:6px 10px; font-size:0.76rem; font-weight:700; cursor:pointer;" title="Editar antes de guardar en Supabase">
              ✏️ Editar
            </button>
            <button type="button" onclick="deleteFieldBitacora(${safeId})" style="background:rgba(239,68,68,0.16); color:#f87171; border:1px solid rgba(239,68,68,0.35); border-radius:6px; padding:6px 10px; font-size:0.76rem; font-weight:700; cursor:pointer;" title="Eliminar / Rechazar bitácora">
              🗑️ Eliminar
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  wrap.innerHTML = `
    <div style="overflow-x:auto; background:var(--clr-surface-2); border-radius:8px; border:1px solid var(--clr-border);">
      <table class="data-table" style="width:100%; min-width:780px; border-collapse:collapse; font-size:0.83rem;">
        <thead>
          <tr style="background:var(--clr-surface-3); border-bottom:1px solid var(--clr-border);">
            <th style="padding:10px 12px; text-align:left;">ID / Captura</th>
            <th style="padding:10px 12px; text-align:left;">Chofer / GPS</th>
            <th style="padding:10px 12px; text-align:left;">Cliente Origen</th>
            <th style="padding:10px 12px; text-align:left;">Material</th>
            <th style="padding:10px 12px; text-align:left;">Peso</th>
            <th style="padding:10px 12px; text-align:left;">Precio / Total</th>
            <th style="padding:10px 12px; text-align:left;">Notas</th>
            <th style="padding:10px 12px; text-align:center;">Acciones (Supabase)</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
}

function _resolveMaterialPricesForBitacora(accepted) {
  const mats = typeof getMaterialCodes === 'function' ? getMaterialCodes() : [];
  const market = typeof getMarketPrices === 'function' ? getMarketPrices() : {};
  const matched = mats.find((m) =>
    (accepted.material_external_id && String(m.id) === String(accepted.material_external_id)) ||
    String(m.name || '').trim().toLowerCase() === String(accepted.material_nombre || '').trim().toLowerCase()
  );
  const code = matched && matched.code ? String(matched.code).toUpperCase() : '';
  const mp = code && market[code] ? market[code] : null;

  const apiBuy = Number(accepted.precio_compra ?? accepted.precio_referencia ?? 0);
  const priceBuy = apiBuy > 0
    ? apiBuy
    : Number((mp && mp.purchase) ?? (matched && matched.priceBuy) ?? 0);

  const apiSell = Number(accepted.precio_venta ?? 0);
  const priceSell = apiSell > 0
    ? apiSell
    : Number((mp && mp.sell) ?? (matched && matched.priceSell) ?? 0);

  return { priceBuy: Number.isFinite(priceBuy) ? priceBuy : 0, priceSell: Number.isFinite(priceSell) ? priceSell : 0 };
}

function _persistAcceptedFieldBitacoraLocally(accepted, isAutoDirect = false) {
  const cantidadVal = Number(accepted.cantidad !== undefined && accepted.cantidad !== null ? accepted.cantidad : (accepted.peso_kg || 0));
  const pesoKg = Number(accepted.peso_kg || cantidadVal || 0);
  const { priceBuy, priceSell } = _resolveMaterialPricesForBitacora(accepted);
  const totalCompra = +(cantidadVal * priceBuy).toFixed(2);
  const totalVenta = +(cantidadVal * priceSell).toFixed(2);
  const fecha = (accepted.timestamp_captura || new Date().toISOString()).substring(0, 10);

  // Si el chofer capturó un material nuevo que no existía en el catálogo, registrarlo automáticamente en Códigos de Materiales
  if (accepted.es_material_nuevo && accepted.material_nombre && typeof getMaterialCodes === 'function' && typeof saveMaterialCodes === 'function') {
    const existingMats = getMaterialCodes();
    const existsAlready = existingMats.some(m => String(m.name || '').trim().toLowerCase() === String(accepted.material_nombre).trim().toLowerCase());
    if (!existsAlready) {
      const cleanCode = String(accepted.material_nombre).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) + String(Date.now()).slice(-2);
      existingMats.push({
        id: `mat-field-${accepted.id || Date.now()}`,
        code: cleanCode || `MAT${String(Date.now()).slice(-3)}`,
        name: accepted.material_nombre,
        icon: '♻️',
        unit: accepted.unidad_medida || 'kg',
        priceBuy,
        priceSell
      });
      saveMaterialCodes(existingMats);
    }
  }

  const invId = `BIT-FIELD-${accepted.id}`;
  const existingInv = typeof getAllInvoices === 'function' ? getAllInvoices().find(x => String(x.id) === invId) : null;
  if (!existingInv) {
    const invoice = {
      id: invId,
      type: 'basica',
      typeName: isAutoDirect ? 'Bitácora (Campo Directo BD)' : 'Bitácora (Campo API)',
      source: isAutoDirect ? 'RECIMINSA_FIELD_DIRECT' : 'RECIMINSA_FIELD_API',
      autoApproved: Boolean(isAutoDirect),
      client: accepted.cliente_nombre || 'Cliente de Campo',
      clientId: accepted.cliente_external_id || (accepted.cliente_origen_id ? String(accepted.cliente_origen_id) : ''),
      date: fecha,
      notes: `${accepted.notas || ''} [GPS: ${accepted.latitud ?? accepted.latitud_captura ?? 'N/A'}, ${accepted.longitud ?? accepted.longitud_captura ?? 'N/A'}]`.trim(),
      items: [
        {
          id: Date.now() + Math.random(),
          matId: accepted.material_external_id || String(accepted.material_id || `custom-${accepted.id}`),
          name: accepted.material_nombre || 'Material Reciclable',
          icon: '♻️',
          qty: cantidadVal,
          peso: pesoKg,
          unit: accepted.unidad_medida || 'kg',
          priceBuy,
          priceSell,
          totalCompra,
          totalVenta,
          balance: +(totalVenta - totalCompra).toFixed(2)
        }
      ],
      totalCompra,
      totalVenta,
      total: totalCompra,
      balance: +(totalVenta - totalCompra).toFixed(2),
      collaborator: accepted.colaborador_nombre || '',
      createdAt: accepted.timestamp_captura || new Date().toISOString(),
      approvedAt: accepted.accepted_at || new Date().toISOString()
    };

    if (typeof saveInvoice === 'function') {
      saveInvoice(invoice);
    }

    // Regla contable estricta: al recibir una bitácora SOLO se registra el Egreso (costo de compra).
    // El Ingreso NO se registra hasta que el material se vende.
    if (totalCompra > 0 && typeof addFinanceEntry === 'function') {
      const existingEgresos = JSON.parse(localStorage.getItem(userKey('recim_egresos')) || '[]');
      if (!existingEgresos.some(e => String(e.ref) === invId)) {
        addFinanceEntry('egreso', {
          concept: `Compra Bitácora Campo #${accepted.id} – ${invoice.client} (${accepted.colaborador_nombre || 'Chofer'})`,
          amount: totalCompra,
          date: fecha,
          category: 'Materiales',
          ref: invId
        });
      }
    }
  }
}

// Aceptar bitácora de campo -> Ahora sí se guarda en Supabase y en el registro oficial de Reciminsa Ops
async function acceptFieldBitacora(entryId, editedPayload = null) {
  const b = _pendingFieldBitacoras.find(x => x.id === Number(entryId));
  if (!b && !editedPayload) return;

  try {
    const dbId = _getBitacorasOpsDbId();
    const res = await fetch(_opsBitApi('/api/v1/ops/bitacora/accept'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: Number(entryId),
        db_id: dbId,
        ...(editedPayload || {})
      })
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast('❌ ' + (data.error || 'No se pudo aceptar la bitácora'), 'error');
      return;
    }

    const accepted = data.entry || b;
    _persistAcceptedFieldBitacoraLocally(accepted, false);

    if (typeof window.syncPushData === 'function') {
      window.syncPushData(true);
    }

    closeEditFieldBitacoraModal();
    await fetchFieldBitacorasForOpsPanel(false);
    refreshBitacoraCountTab();
    showToast(`✅ Bitácora #${accepted.id} aceptada (egreso por compra registrado)`, 'success');
  } catch (err) {
    showToast('❌ Error al guardar bitácora en Supabase: ' + err.message, 'error');
  }
}

// Abrir modal para Editar una bitácora enviada por API antes de aceptarla
function openEditFieldBitacoraModal(entryId) {
  const b = _pendingFieldBitacoras.find(x => x.id === Number(entryId));
  if (!b) return;

  let modalRoot = document.getElementById('ops-field-bitacora-edit-modal-root');
  if (!modalRoot) {
    modalRoot = document.createElement('div');
    modalRoot.id = 'ops-field-bitacora-edit-modal-root';
    document.body.appendChild(modalRoot);
  }

  const _esc = (val) => (typeof escapeHtml === 'function')
    ? escapeHtml(val)
    : String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const safeId = Number(b.id) || 0;

  modalRoot.innerHTML = `
    <div style="position:fixed; inset:0; background:rgba(0,0,0,0.75); backdrop-filter:blur(4px); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;">
      <div class="card card--elevated" style="max-width:520px; width:100%; padding:24px; background:var(--clr-surface-2); border:1px solid rgba(59,130,246,0.4);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <h3 style="margin:0; font-size:1.12rem; color:#60a5fa;">✏️ Editar Bitácora de Campo #${safeId}</h3>
          <button type="button" onclick="closeEditFieldBitacoraModal()" style="background:none; border:none; color:var(--clr-text-muted); font-size:1.2rem; cursor:pointer;">✕</button>
        </div>

        <div class="form-row" style="grid-template-columns:1fr 1fr; gap:12px; margin-bottom:12px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Chofer / Colaborador</label>
            <input id="edit-fb-colab" type="text" class="form-input" value="${_esc(b.colaborador_nombre || '')}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Cliente / Punto de Recogida</label>
            <input id="edit-fb-cliente" type="text" class="form-input" value="${_esc(b.cliente_nombre || '')}" />
          </div>
        </div>

        <div class="form-row" style="grid-template-columns:2fr 1fr 1fr 1fr; gap:10px; margin-bottom:12px;">
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Material</label>
            <input id="edit-fb-material" type="text" class="form-input" value="${_esc(b.material_nombre || '')}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Cantidad</label>
            <input id="edit-fb-peso" type="number" step="0.01" min="0.01" class="form-input" value="${Number(b.cantidad ?? b.peso_kg ?? 0)}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Unidad</label>
            <select id="edit-fb-unidad" class="form-select">
              ${['kg', 'lb', 'ton', 'u', 'sacos', 'pacas', 'm³', 'L'].map(u => `<option value="${u}" ${(b.unidad_medida || 'kg') === u ? 'selected' : ''}>${u}</option>`).join('')}
            </select>
          </div>
          <div class="form-group" style="margin:0;">
            <label class="form-label" style="font-size:0.78rem;">Costo Compra (RD$)</label>
            <input id="edit-fb-precio" type="number" step="0.01" min="0" class="form-input" value="${Number(b.precio_compra ?? b.precio_referencia ?? 0)}" />
          </div>
        </div>

        <div class="form-group" style="margin-bottom:12px;">
          <label class="form-label" style="font-size:0.78rem;">Notas / Observaciones</label>
          <textarea id="edit-fb-notas" class="form-input" style="height:60px;">${_esc(b.notas || '')}</textarea>
        </div>

        <div class="form-group" style="margin-bottom:18px;">
          <label class="form-label" style="font-size:0.78rem; color:#fbbf24;">Motivo del Ajuste Administrativo (Auditoría obligatoria) *</label>
          <input id="edit-fb-motivo" type="text" class="form-input" placeholder="Ej: Corrección por error de digitación de báscula en rampa" value="${_esc(b.motivo_ajuste || '')}" required />
        </div>

        <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn-secondary" onclick="closeEditFieldBitacoraModal()">Cancelar</button>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-secondary" onclick="saveEditedFieldBitacoraOnly(${safeId})" style="border-color:rgba(59,130,246,0.45); color:#60a5fa;">
              💾 Guardar Edición
            </button>
            <button type="button" class="btn-primary" onclick="saveAndAcceptFieldBitacora(${safeId})" style="background:#10b981; color:#06130d; font-weight:800;">
              ✅ Guardar y Aceptar en Supabase
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function closeEditFieldBitacoraModal() {
  const modalRoot = document.getElementById('ops-field-bitacora-edit-modal-root');
  if (modalRoot) modalRoot.innerHTML = '';
}

function _getCurrentAdminAuditId() {
  try {
    const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
    return s.accountId || s.email || 1;
  } catch (_) {
    return 1;
  }
}

function _collectEditedFieldBitacoraInputs() {
  const qty = parseFloat(document.getElementById('edit-fb-peso')?.value) || 0;
  const unidad = document.getElementById('edit-fb-unidad')?.value || 'kg';
  const uLow = unidad.toLowerCase();
  const pesoKg = uLow === 'lb' ? +(qty * 0.45359237).toFixed(2) : (uLow === 'ton' ? +(qty * 1000).toFixed(2) : qty);
  return {
    colaborador_nombre: document.getElementById('edit-fb-colab')?.value.trim() || 'Colaborador',
    cliente_nombre: document.getElementById('edit-fb-cliente')?.value.trim() || 'Cliente General',
    material_nombre: document.getElementById('edit-fb-material')?.value.trim() || 'Material',
    cantidad: qty,
    unidad_medida: unidad,
    peso_kg: pesoKg,
    precio_referencia: parseFloat(document.getElementById('edit-fb-precio')?.value) || 0,
    notas: document.getElementById('edit-fb-notas')?.value.trim() || '',
    motivo_ajuste: document.getElementById('edit-fb-motivo')?.value.trim() || '',
    modificado_por_admin_id: _getCurrentAdminAuditId()
  };
}

async function saveEditedFieldBitacoraOnly(entryId) {
  const payload = _collectEditedFieldBitacoraInputs();
  if (payload.peso_kg <= 0) {
    showToast('❌ El peso debe ser mayor a 0 kg', 'error');
    return;
  }
  if (!payload.motivo_ajuste) {
    showToast('⚠️ Ingresa el motivo del ajuste para el rastro de auditoría', 'warning');
    return;
  }

  try {
    const res = await fetch(_opsBitApi('/api/v1/ops/bitacora/update'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(entryId), ...payload })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast('❌ ' + (data.error || 'Error al editar bitácora'), 'error');
      return;
    }
    closeEditFieldBitacoraModal();
    await fetchFieldBitacorasForOpsPanel(false);
    showToast(`✏️ Bitácora #${entryId} actualizada en la bandeja`, 'success');
  } catch (err) {
    showToast('❌ Error de red al actualizar la bitácora', 'error');
  }
}

async function saveAndAcceptFieldBitacora(entryId) {
  const payload = _collectEditedFieldBitacoraInputs();
  if (payload.peso_kg <= 0) {
    showToast('❌ El peso debe ser mayor a 0 kg', 'error');
    return;
  }
  if (!payload.motivo_ajuste) {
    showToast('⚠️ Ingresa el motivo del ajuste para el rastro de auditoría', 'warning');
    return;
  }
  await acceptFieldBitacora(entryId, payload);
}

// Anular bitácora recibida por API con rastro de auditoría ANULADO (Sección 5.1)
async function deleteFieldBitacora(entryId) {
  const motivo = await window.AppDialog.prompt(
    `Anular bitácora de campo #${entryId} (estado_registro = ANULADO):\nIngresa el motivo de anulación para auditoría:`,
    'Error de digitación reportado por recolector',
    'Anular Bitácora de Campo'
  );
  if (motivo === null) return;
  if (!motivo.trim()) {
    showToast('⚠️ Debes especificar el motivo de anulación para auditoría', 'warning');
    return;
  }

  try {
    const res = await fetch(_opsBitApi('/api/v1/ops/bitacora/delete'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: Number(entryId),
        motivo_ajuste: motivo.trim(),
        modificado_por_admin_id: _getCurrentAdminAuditId()
      })
    });
    if (!res.ok) {
      showToast('❌ No se pudo anular la bitácora', 'error');
      return;
    }
    await fetchFieldBitacorasForOpsPanel(false);
    showToast(`🗑️ Bitácora #${entryId} marcada como ANULADA (con rastro de auditoría)`, 'info');
  } catch (err) {
    showToast('❌ Error al anular la bitácora', 'error');
  }
}

window.fetchFieldBitacorasForOpsPanel = fetchFieldBitacorasForOpsPanel;
window.acceptFieldBitacora = acceptFieldBitacora;
window.openEditFieldBitacoraModal = openEditFieldBitacoraModal;
window.closeEditFieldBitacoraModal = closeEditFieldBitacoraModal;
window.saveEditedFieldBitacoraOnly = saveEditedFieldBitacoraOnly;
window.saveAndAcceptFieldBitacora = saveAndAcceptFieldBitacora;
window.deleteFieldBitacora = deleteFieldBitacora;

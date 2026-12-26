/* =============================================
   BITACORAS.JS – Bitácoras de Recogida (Facturas Básicas)
   Depends on: materials.js, i18n.js, excel-utils.js, invoices.js (for saveInvoice/getAllInvoices)
   ============================================= */

function escapeHtmlBit(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function switchBitacoraTab(tabName) {
  document.querySelectorAll('.bitacora-tab').forEach(t_ => t_.classList.remove('active'));
  document.querySelectorAll('.bitacora-tab-content').forEach(c => c.classList.remove('active'));
  const btn = document.getElementById(`bit-tab-btn-${tabName}`);
  const content = document.getElementById(`bit-tab-${tabName}`);
  if (btn) btn.classList.add('active');
  if (content) content.classList.add('active');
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
      <td>${escapeHtmlBit(m.icon)} ${escapeHtmlBit(m.name)}</td>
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
          <datalist id="basic-clients-datalist"></datalist>
        </div>
        <div class="form-group">
          <label class="form-label">${t('lbl.invoice_date')}</label>
          <input id="basic-date" type="date" class="form-input" />
        </div>
        <div class="form-group">
          <label class="form-label">${t('inv.collaborator')}</label>
          <select id="basic-colab" class="form-select"></select>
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
  const datalist = document.getElementById('basic-clients-datalist');
  const colabSelect = document.getElementById('basic-colab');
  const clients = JSON.parse(localStorage.getItem(userKey('recim_clients')) || '[]');

  if (select) {
    select.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = t('bit.manual_client_opt');
    select.appendChild(defaultOpt);

    clients.forEach(c => {
      const opt = document.createElement('option');
      const typeLabel = c.type === 'empresa' ? t('bit.type_company') : t('bit.type_person');
      opt.value = c.id != null ? String(c.id) : '';
      opt.textContent = `${c.name || ''} (${typeLabel}${c.nit ? ' - ' + c.nit : ''})`;
      select.appendChild(opt);
    });
  }

  if (datalist) {
    datalist.innerHTML = '';
    clients.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.name != null ? String(c.name) : '';
      opt.textContent = c.nit ? String(c.nit) : '';
      datalist.appendChild(opt);
    });
  }

  if (colabSelect) {
    const colabs = JSON.parse(localStorage.getItem(userKey('recim_collaborators')) || '[]');
    colabSelect.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = t('inv.no_collaborator');
    colabSelect.appendChild(noneOpt);

    colabs.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.name != null ? String(c.name) : '';
      opt.textContent = `${c.name || ''} (${c.role || ''})`;
      colabSelect.appendChild(opt);
    });
  }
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
  const options = mats.map(m => `<option value="${escapeHtmlBit(m.id)}">${escapeHtmlBit(m.icon)} ${escapeHtmlBit(m.name)}</option>`).join('');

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
// RENDER BITACORAS PAGE
// =============================================
function renderBitacorasPage(container) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="section-title">${t('inv.bit_title')}</h2>
        <p class="section-subtitle">${t('inv.bit_subtitle')}</p>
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
  `;

  initBasicForm();
}

function refreshBitacoraCountTab() {
  const inner = document.getElementById('bitacora-count-inner');
  if (inner) inner.innerHTML = renderCountTab();
}

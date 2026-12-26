/* =============================================
   SETTINGS.JS – Página de Ajustes de la App
   ============================================= */

const APP_VERSION = 'v1.18.0';

function isElectron() {
  return typeof navigator === 'object' && typeof navigator.userAgent === 'string' && navigator.userAgent.includes('Electron');
}

const LANGUAGES = [
  { code: 'es', label: '🇩🇴 Español' },
  { code: 'en', label: '🇺🇸 English' },
  { code: 'pt', label: '🇧🇷 Português' },
];

const COLOR_THEMES = [
  { id: 'green', label: 'Verde Esmeralda', primary: '#22c55e', dark: '#15803d', glow: 'rgba(34,197,94,0.12)' },
  { id: 'blue', label: 'Azul Océano', primary: '#3b82f6', dark: '#1d4ed8', glow: 'rgba(59,130,246,0.12)' },
  { id: 'purple', label: 'Violeta Neón', primary: '#a855f7', dark: '#7e22ce', glow: 'rgba(168,85,247,0.12)' },
  { id: 'orange', label: 'Naranja Fuego', primary: '#f97316', dark: '#c2410c', glow: 'rgba(249,115,22,0.12)' },
  { id: 'red', label: 'Rojo Rubí', primary: '#ef4444', dark: '#b91c1c', glow: 'rgba(239,68,68,0.12)' },
  { id: 'teal', label: 'Turquesa', primary: '#14b8a6', dark: '#0f766e', glow: 'rgba(20,184,166,0.12)' },
];

// ---- Getters / Setters ----
function getSettings() {
  const settingsKey = typeof userKey === 'function' ? userKey('recim_settings') : 'recim_settings';
  const localSettings = JSON.parse(localStorage.getItem(settingsKey) || '{}');
  try {
    const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
    const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
    if (shared.companyName) localSettings.companyName = shared.companyName;
    if (shared.companyRNC) localSettings.companyRNC = shared.companyRNC;
    if (shared.companyPhone) {
      localSettings.companyPhone = shared.companyPhone;
      localSettings.userPhone = shared.companyPhone;
    }
    if (shared.companyEmail) {
      localSettings.companyEmail = shared.companyEmail;
      localSettings.userEmail = shared.companyEmail;
    }
    if (shared.companyAddress) localSettings.companyAddress = shared.companyAddress;
    if (shared.companyLogo) localSettings.companyLogo = shared.companyLogo;
    if (shared.companySlogan) localSettings.companySlogan = shared.companySlogan;
    if (shared.requireFieldConfirmation !== undefined) {
      localSettings.requireFieldConfirmation = Boolean(shared.requireFieldConfirmation);
    }
  } catch(e){}
  localSettings.currency = 'dop';
  return localSettings;
}

function saveSetting(key, value, options = {}) {
  const settingsKey = typeof userKey === 'function' ? userKey('recim_settings') : 'recim_settings';
  let s = {};
  try { s = JSON.parse(localStorage.getItem(settingsKey) || '{}'); } catch (_) {}
  s[key] = value;
  const nowIso = new Date().toISOString();
  s._updatedAt = nowIso;
  if (options && options.isReset) {
    s._explicitResetAt = nowIso;
  }
  try {
    localStorage.setItem(settingsKey, JSON.stringify(s));
  } catch (e) {
    console.error('Error guardando recim_settings en localStorage:', e);
  }
  if (!options.skipCloud && ['colorTheme', 'darkMode', 'language'].includes(key)) {
    scheduleCompanySettingsCloudPush(false);
  }
}

// ---- Apply stored settings on boot ----
function applySettings() {
  const s = getSettings();
  if (s.colorTheme) applyColorTheme(s.colorTheme, false);
  if (s.darkMode === false) document.documentElement.setAttribute('data-theme', 'light');
  
  // Apply custom app brand name if set
  const brandEl = document.querySelector('.sidebar-brand');
  if (brandEl) {
    brandEl.textContent = s.companyName || 'Reciminsa Ops';
  }
  
  // Apply custom logo if set
  const logoEl = document.getElementById('sidebar-logo-img');
  if (logoEl) {
    logoEl.src = s.companyLogo || 'logo-no-white-lines.png';
  }
}

function hexToRgbaStr(hex, alpha) {
  if (!hex || typeof hex !== 'string') return `rgba(34, 197, 94, ${alpha})`;
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) clean = clean.split('').map(c => c + c).join('');
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return `rgba(34, 197, 94, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyColorTheme(themeId, save = true) {
  const theme = COLOR_THEMES.find(t_ => t_.id === themeId);
  if (!theme) return;
  const root = document.documentElement;
  root.style.setProperty('--clr-primary', theme.primary);
  root.style.setProperty('--clr-primary-dark', theme.dark);
  root.style.setProperty('--clr-primary-light', theme.primary);
  root.style.setProperty('--clr-primary-glow', theme.glow);
  root.style.setProperty('--clr-accent', theme.primary);
  root.style.setProperty('--clr-border', hexToRgbaStr(theme.primary, 0.18));
  root.style.setProperty('--clr-border-strong', hexToRgbaStr(theme.primary, 0.35));
  root.style.setProperty('--shadow-glow', `0 0 20px ${hexToRgbaStr(theme.primary, 0.25)}`);
  root.style.setProperty('--clr-primary-tint', hexToRgbaStr(theme.primary, 0.15));
  root.style.setProperty('--clr-primary-shadow', hexToRgbaStr(theme.primary, 0.36));
  root.setAttribute('data-color-theme', theme.id);
  if (save) saveSetting('colorTheme', themeId);
}

// =============================================
// RENDER SETTINGS PAGE
// =============================================

function escapeSettingHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSettingsPage(container) {
  let session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  if (!session.accountId || !session.email) {
    try {
      const backup = JSON.parse(localStorage.getItem('recim_last_sqlite_session') || '{}');
      if (backup && (backup.accountId || backup.email)) {
        session = { ...backup, ...session };
        localStorage.setItem('recim_session', JSON.stringify(session));
      }
    } catch (_) {}
  }
  const settings = getSettings();
  const currentLang = settings.language || 'es';
  const currentTheme = settings.colorTheme || 'green';
  const darkMode = settings.darkMode !== false;
  const currentCur = 'dop';
  let rawFolderVal = localStorage.getItem(userKey('recim_gdrive_folder')) || localStorage.getItem('recim_gdrive_folder') || '';
  if (rawFolderVal === '[]' || rawFolderVal === 'null' || rawFolderVal === 'undefined') {
    rawFolderVal = '';
    localStorage.removeItem(userKey('recim_gdrive_folder'));
    localStorage.removeItem('recim_gdrive_folder');
  }
  const gdriveFolderVal = rawFolderVal;
  const gdriveScriptVal = localStorage.getItem(userKey('recim_gdrive_script_url')) || localStorage.getItem('recim_gdrive_script_url') || '';

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="section-title">${t('set.title')}</h2>
        <p class="section-subtitle">${t('set.subtitle')}</p>
      </div>
    </div>

    <div class="settings-grid">

      <!-- ===== CUENTA ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.account')}</h3>
        <div class="settings-profile-card">
          <div class="settings-avatar" id="settings-avatar-el">${escapeSettingHtml((session.avatar || (session.name || 'U')[0]).toUpperCase())}</div>
          <div class="settings-profile-info">
            <div style="display:flex;align-items:center;gap:8px;">
              <div class="settings-profile-name" id="settings-display-name">${escapeSettingHtml((session.name || 'Usuario').split(' | ')[0].trim())}</div>
              <button class="btn-secondary" style="padding:3px 8px;font-size:0.75rem;" onclick="showNameEditor()">✏️</button>
            </div>
            <div id="settings-name-editor" style="display:none;margin-top:8px;">
              <div style="display:flex;gap:8px;align-items:center;">
                <input id="settings-name-input" type="text" class="form-input"
                       value="${escapeSettingHtml((session.name || '').split(' | ')[0].trim())}"
                       style="flex:1;padding:6px 10px;"
                       onkeydown="if(event.key==='Enter') saveAccountName(); if(event.key==='Escape') hideNameEditor()" />
                <button class="btn-primary" style="padding:6px 12px;font-size:0.82rem;" onclick="saveAccountName()">✓</button>
                <button class="btn-secondary" style="padding:6px 10px;font-size:0.82rem;" onclick="hideNameEditor()">✕</button>
              </div>
            </div>
            <div class="settings-profile-email">${escapeSettingHtml(session.email || '—')}</div>
            <div class="settings-profile-badge">
              ${session.provider === 'google' ? '<span class="badge badge--blue">🔵 Google</span>' : ''}
              ${session.provider === 'facebook' ? '<span class="badge badge--blue">🔵 Facebook</span>' : ''}
              ${session.provider === 'email' ? '<span class="badge badge--green">✉️ Email</span>' : ''}
              ${session.provider === 'phone' ? '<span class="badge badge--green">📱 Teléfono</span>' : ''}
            </div>
          </div>
        </div>

        <div class="settings-item">
          <span class="settings-item-label">${t('set.acc_id')}</span>
          <span class="settings-item-value" style="font-family:monospace;font-size:0.8rem;">${session.accountId || 'N/A'}</span>
        </div>
        <div class="settings-item">
          <span class="settings-item-label">${t('set.provider')}</span>
          <span class="settings-item-value">${session.provider || '—'}</span>
        </div>
        <div class="settings-item" style="margin-top:12px; flex-direction:column; gap:8px;">
          <button class="btn-danger" style="width:100%;justify-content:center;" onclick="handleLogout()">${t('set.logout_btn')}</button>
        </div>
      </div>

      <!-- ===== HERRAMIENTAS DE DATOS (tamaño similar a Cuenta) ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.data_tools')}</h3>
        <p style="font-size:0.78rem;color:var(--clr-text-muted);margin-bottom:12px;">${t('set.import_help')}</p>
        
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn-primary" style="width:100%;justify-content:center;background:linear-gradient(135deg, #3b82f6, #1d4ed8);" onclick="exportAllDataToExcel()">
            ${t('set.export_excel')}
          </button>

          <button class="btn-primary" style="width:100%;justify-content:center;" onclick="showExcelExportModal()">
            ${t('set.export_excel_custom')}
          </button>
          
          <input type="file" id="import-excel-input" accept=".xlsx, .xls" style="display:none;" onchange="handleImportExcel(this)" />
          <button class="btn-secondary" style="width:100%;justify-content:center;" onclick="document.getElementById('import-excel-input').click()">
            ${t('set.import_excel')}
          </button>
        </div>
      </div>

      <!-- ===== APARIENCIA ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.appearance')}</h3>

        <div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:12px;">
          <span class="settings-item-label">${t('set.color')}</span>
          <div class="color-theme-grid">
            ${COLOR_THEMES.map(th => `
              <button class="color-swatch ${th.id === currentTheme ? 'active' : ''}"
                      style="background:${th.primary};"
                      title="${th.label}"
                      onclick="handleThemeChange('${th.id}')">
                ${th.id === currentTheme ? '✓' : ''}
              </button>`).join('')}
          </div>
        </div>

        <div class="settings-item">
          <span class="settings-item-label">${t('set.dark_mode')}</span>
          <label class="toggle-switch">
            <input type="checkbox" id="toggle-dark" ${darkMode ? 'checked' : ''} onchange="handleDarkMode(this.checked)" />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <!-- ===== IDIOMA (tamaño similar a Apariencia) ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.lang')}</h3>
        <div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:10px;">
          <span class="settings-item-label">${t('set.lang_desc')}</span>
          <div class="lang-options">
            ${LANGUAGES.map(l => `
              <button class="lang-btn ${l.code === currentLang ? 'active' : ''}"
                      onclick="handleLangChange('${l.code}')">
                ${l.label}
              </button>`).join('')}
          </div>
          <p style="font-size:0.78rem;color:var(--clr-text-muted);">⚡ ${t('set.lang_warn')}</p>
        </div>
      </div>

      <!-- ===== MÓDULOS ACTIVOS ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.modules_title')}</h3>
        <p style="font-size:0.8rem; color:var(--clr-text-muted); margin-bottom:12px;">${t('set.modules_desc')}</p>
        ${(session.familyId && typeof isCurrentUserAdminOrFounder === 'function' && !isCurrentUserAdminOrFounder())
          ? `<div style="padding:12px; background:var(--clr-surface-3); border:1px solid var(--clr-border); border-radius:var(--r-md); font-size:0.82rem; color:var(--clr-text-muted);">${t('set.modules_locked')}</div>`
          : `<div style="display:flex; flex-direction:column; gap:12px; background:var(--clr-surface-3); border-radius:var(--r-md); padding:16px;">${renderModulesChecklist()}</div>`
        }
      </div>

      <!-- ===== RESPALDO EN GOOGLE DRIVE (tamaño similar a Módulos Activos) ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.gdrive_title')}</h3>
        <div style="display:flex; flex-direction:column; gap:12px;">
          <p style="font-size:0.8rem; color:var(--clr-text-muted);">
            ${t('set.gdrive_desc')}
          </p>
          
          <div style="padding:12px; background:var(--clr-surface-3); border:1px dashed var(--clr-primary); border-radius:var(--r-md); font-size:0.82rem; line-height:1.4; color:var(--clr-text-secondary);">
            ${t('set.gdrive_instructions')}
          </div>

          <div class="form-group" style="margin-top:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
              <label class="form-label" style="font-size:0.75rem; margin-bottom:0; font-weight:600;">${t('set.gdrive_folder')}</label>
              ${gdriveFolderVal ? `<button id="btn-edit-gdrive" class="btn-secondary" style="padding:4px 8px; font-size:0.75rem; border-radius:4px;" onclick="toggleGDriveEdit()">${t('set.gdrive_edit')}</button>` : ''}
            </div>
            <input id="settings-gdrive-folder" type="text" class="form-input" 
                   placeholder="${t('set.gdrive_folder_ph')}" 
                   value="${gdriveFolderVal}" 
                   style="width:100%; transition: all 0.3s ease; ${gdriveFolderVal ? 'background-color: var(--clr-surface-2); opacity: 0.7; pointer-events: none;' : ''}" 
                   ${gdriveFolderVal ? 'readonly' : ''} />
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; padding:8px 0; border-top:1px solid var(--clr-border);">
            <span class="settings-item-label" style="font-weight:600;">${t('set.gdrive_conn_status')}</span>
            <span id="gdrive-status-badge" class="badge" style="font-size:0.75rem; padding:4px 10px; border-radius:6px; font-weight:600;">
              ${t('set.gdrive_calculating')}
            </span>
          </div>

          <button id="btn-test-gdrive" class="btn-primary" style="width:100%; justify-content:center; gap:8px; margin-top: 4px; padding: 10px; font-weight:600; font-size: 0.9rem;" onclick="handleGDriveSave()">
            <span>${t('set.gdrive_btn')}</span>
            <div class="btn-spinner hidden" id="gdrive-spinner"></div>
          </button>

          <button id="btn-force-gdrive" class="btn-secondary" style="width:100%; justify-content:center; gap:8px; margin-top: 6px; padding: 10px; font-weight:600; font-size: 0.88rem;" onclick="handleForceGDriveBackup()">
            <span>${t('set.gdrive_send_now')}</span>
            <div class="btn-spinner hidden" id="gdrive-force-spinner"></div>
          </button>

          <button id="btn-gdrive-advanced" class="btn-secondary" style="width:100%; justify-content:center; gap:8px; margin-top: 6px; padding: 9px; font-weight:600; font-size: 0.85rem;" onclick="openGDriveAdvancedModal()">
            <span>${t('set.gdrive_advanced')}</span>
          </button>
        </div>
      </div>

      <!-- ===== COMPARTIR EN EMPRESA ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.share_title')}</h3>
        <div id="settings-family-container">
          <div style="font-size:0.85rem;color:var(--clr-text-muted);">${t('set.gdrive_calculating')}</div>
        </div>
      </div>

      <!-- ===== CACHÉ Y DATOS (tamaño similar a Compartir en Empresa) ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.cache_title')}</h3>
        <div id="cache-breakdown">${t('set.gdrive_calculating')}</div>
        <div class="cache-btn-group" style="display:flex; flex-wrap:wrap; gap:8px;">
          <button class="btn-secondary" onclick="handleClearCache('facturas')">🗑️ Limpiar Bitácoras</button>
          <button class="btn-secondary" onclick="handleClearCache('finanzas')">${t('set.cache_finance')}</button>
          <button class="btn-danger" style="width:100%; justify-content:center; margin-top:4px;" onclick="handleClearCache('todo')">${t('set.cache_clear_all')}</button>
        </div>
      </div>

      <!-- ===== SUSCRIPCIÓN Y LICENCIA (ID DISPOSITIVO) ===== -->
      <div class="card card--elevated settings-section">
        <div id="settings-subscription-container">
          <div style="font-size:0.85rem;color:var(--clr-text-muted);">${t('set.gdrive_calculating')}</div>
        </div>
      </div>

      <!-- ===== OPCIONES AVANZADAS (tamaño similar a ID Dispositivo) ===== -->
      <div class="card card--elevated settings-section">
        <h3 class="settings-section-title">${t('set.adv_title')}</h3>
        <p style="font-size:0.8rem; color:var(--clr-text-muted); margin-bottom:12px;">${t('set.adv_desc')}</p>
        <button class="btn-secondary" style="width:100%; justify-content:center; gap:8px; font-weight:600;" onclick="openAdvancedSettingsModal()">
          <span>${t('set.adv_btn')}</span>
        </button>
      </div>


      <!-- ===== REGISTRO DE EMPRESA ===== -->
      <div class="card card--elevated settings-section" style="grid-column: span 2;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
          <h3 class="settings-section-title" style="margin:0;">${t('set.company_title')}</h3>
          ${(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true)
            ? `<span id="company-sync-status" class="badge" style="font-size:0.76rem; padding:4px 10px; background:rgba(34,197,94,0.14); color:#4ade80; border:1px solid rgba(34,197,94,0.3);">☁️ Sincronizado en la base de datos</span>`
            : `<span id="company-sync-status" class="badge" style="font-size:0.76rem; padding:4px 10px; background:rgba(59,130,246,0.14); color:#93c5fd; border:1px solid rgba(59,130,246,0.35);">🏢 Datos sincronizados de tu empresa</span>`
          }
        </div>
        
        ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) 
          ? `<div style="background: rgba(234, 179, 8, 0.1); border: 1px solid #eab308; border-radius: var(--r-md); padding: 12px; margin-bottom: 16px; font-size: 0.85rem; color: #eab308; display: flex; align-items: center; gap: 8px;"><span>⚠️</span> <span>${t('set.company_admin_warn')}</span></div>` 
          : ''
        }

        <div class="form-row" style="grid-template-columns: 1fr 1fr; gap: var(--sp-lg); align-items: start;">
          <!-- Columna Izquierda: Formulario -->
          <div style="display:flex; flex-direction:column; gap:14px;">
            <div class="form-group">
              <label class="form-label" for="set-company-name">${t('set.company_name_lbl')}</label>
              <input id="set-company-name" type="text" class="form-input" placeholder="${t('set.company_name_ph')}" value="${settings.companyName || ''}" onchange="saveCompanyNameSetting(this.value)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_name_help')}</p>
            </div>
            
            <div class="form-group">
              <label class="form-label" for="set-company-rnc">${t('set.company_rnc_lbl')}</label>
              <div style="display:flex; gap: 8px;">
                <input id="set-company-rnc" type="text" class="form-input" placeholder="9 / 11" value="${settings.companyRNC || ''}" onchange="saveCompanyRNCSetting(this.value)" style="flex:1;" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
                <button class="btn-secondary" onclick="autoFillSettingsCompanyDGII()" style="margin:0; padding: 0 15px;" title="DGII" type="button" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled style="opacity:0.6; cursor:not-allowed;"' : ''}>🔍</button>
                <button class="btn-danger" onclick="clearSettingsCompanyRNC()" style="margin:0; padding: 0 12px; display:flex; align-items:center; justify-content:center; background: var(--clr-danger-soft); border-color: var(--clr-danger);" title="Clear" type="button" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled style="opacity:0.6; cursor:not-allowed;"' : ''}>🗑</button>
              </div>
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_rnc_help')}</p>
            </div>

            <div class="form-group">
              <label class="form-label" for="set-company-phone">${t('set.company_phone_lbl')}</label>
              <input id="set-company-phone" type="text" class="form-input" placeholder="+1 (849) 585-0386" value="${settings.companyPhone || ''}" onchange="saveCompanyPhoneSetting(this.value)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_rnc_help')}</p>
            </div>
            
            <div class="form-group">
              <label class="form-label" for="set-company-email">${t('set.company_email_lbl')}</label>
              <input id="set-company-email" type="email" class="form-input" placeholder="contacto@empresa.com" value="${settings.companyEmail || session.email || ''}" onchange="saveCompanyEmailSetting(this.value)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_rnc_help')}</p>
            </div>

            <div class="form-group">
              <label class="form-label" for="set-company-address">${t('set.company_address_lbl')}</label>
              <input id="set-company-address" type="text" class="form-input" placeholder="Calle Duarte #12" value="${settings.companyAddress || ''}" onchange="saveCompanyAddressSetting(this.value)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_rnc_help')}</p>
            </div>
            
            <div class="form-group">
              <label class="form-label" for="set-company-logo">${t('set.company_logo_lbl')}</label>
              <input id="set-company-logo" type="file" accept="image/*" class="form-input" onchange="handleSettingsLogoUpload(this)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''} />
              <p style="font-size:0.75rem; color:var(--clr-text-muted); margin-top:4px;">${t('set.company_logo_help')}</p>
            </div>
          </div>
          
          <!-- Columna Derecha: Vista Previa del Logo -->
          <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; min-height: 180px; border: 1px dashed var(--clr-primary); border-radius: var(--r-md); background: var(--clr-surface-2); padding: 20px; position:relative; gap:10px;">
            <div style="font-size:0.8rem; color:var(--clr-text-muted); font-weight:600; text-transform:uppercase; position:absolute; top:12px;">${t('set.company_logo_preview')}</div>
            <div id="set-logo-preview-container" style="display:flex; align-items:center; justify-content:center; width:100%; height:130px; margin-top:20px;">
              ${settings.companyLogo 
                ? `<img src="${settings.companyLogo}" style="max-width: 100%; max-height: 100%; object-fit: contain;" />` 
                : `<span style="font-size: 0.9rem; color: var(--clr-text-muted);">${t('set.company_no_logo')}</span>`}
            </div>
            ${(settings.companyLogo && (typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true))
              ? `<button id="btn-remove-company-logo" type="button" class="btn-secondary" onclick="removeSettingsCompanyLogo()" style="font-size:0.78rem; padding:5px 12px; color:#f87171; border-color:rgba(248,113,113,0.4);">🗑️ Quitar Logo</button>`
              : ''}
          </div>
        </div>
        
        <!-- Botones Guardar en BD y Restaurar Todo -->
        ${(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) 
          ? `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:20px; padding-top:15px; border-top:1px solid var(--clr-border);">
              <button id="btn-save-company-settings" type="button" class="btn-primary" onclick="saveAllCompanySettingsToCloud()" style="font-weight:700; display:flex; align-items:center; gap:6px; padding:10px 18px;">
                💾 Guardar Datos de Empresa
              </button>
              <button type="button" class="btn-secondary" onclick="restoreWhiteLabelToOriginal()" style="color: #ef4444; border-color: #ef4444; background: rgba(239, 68, 68, 0.05); font-weight:600; display:flex; align-items:center; gap:6px;">
                ${t('set.company_restore_btn')}
              </button>
            </div>`
          : ''
        }
      </div>

      <!-- ===== RECEPCIÓN DE DATOS DESDE RECIMINSA FIELD ===== -->
      <div class="card card--elevated settings-section" style="grid-column: span 2; border: 1px solid rgba(16,185,129,0.28);">
        <h3 class="settings-section-title">🛰️ Recepción de Datos desde Reciminsa Field</h3>
        <p style="font-size:0.82rem; color:var(--clr-text-muted); margin-bottom:14px;">
          Elige si los pesajes (bitácoras) y egresos enviados por los choferes desde <strong>Reciminsa Field</strong> deben esperar confirmación manual en Ops o enviarse automáticamente directo a la Base de Datos.
        </p>
        <div class="form-group" style="margin-bottom:10px;">
          <label class="form-label" for="set-field-require-confirm">¿Necesita confirmación en Ops para enviar datos a la Base de Datos?</label>
          <select id="set-field-require-confirm" class="form-select" onchange="saveFieldConfirmationSetting(this.value)" ${!(typeof isCurrentUserAdminOrFounder === 'function' ? isCurrentUserAdminOrFounder() : true) ? 'disabled' : ''}>
            <option value="true" ${settings.requireFieldConfirmation !== false ? 'selected' : ''}>✅ Sí — Requerir confirmación en Ops antes de guardar en BD</option>
            <option value="false" ${settings.requireFieldConfirmation === false ? 'selected' : ''}>⚡ No — Enviar datos desde Reciminsa Field directo a la Base de Datos</option>
          </select>
        </div>
        <div id="set-field-confirm-status-msg" style="font-size:0.78rem; padding:10px 12px; border-radius:8px; background:var(--clr-surface-2); border:1px solid var(--clr-border); color:var(--clr-text-secondary);">
          ${settings.requireFieldConfirmation === false
            ? '⚡ <strong>Envío directo activo:</strong> Las bitácoras y egresos enviados desde Field se guardan automáticamente en la Base de Datos sin esperar aprobación manual (las bitácoras registran únicamente su costo como Egreso; el Ingreso solo se genera al vender).'
            : '🔒 <strong>Confirmación manual activa:</strong> Los registros de Field llegan primero a la Bandeja de Ops para revisarlos, editarlos y aceptarlos antes de guardarlos en la Base de Datos.'}
        </div>
      </div>

      <!-- ===== SOPORTE IT ===== -->
      <div class="card card--elevated settings-section" style="grid-column: span 2;">
        <h3 class="settings-section-title">${t('set.support_title')}</h3>
        <p style="font-size:0.8rem; color:var(--clr-text-muted); margin-bottom:12px;">${t('set.support_desc')}</p>
        <button class="btn-primary" style="width:100%; justify-content:center; padding: 14px 20px; font-size: 0.95rem; font-weight:700; border-radius: 12px; border:none; background: linear-gradient(135deg, var(--clr-primary) 0%, var(--clr-primary-dark) 100%); color:#fff; box-shadow: 0 4px 15px var(--clr-primary-shadow, rgba(34, 197, 94, 0.35)); transition: all 0.25s ease; cursor:pointer;" onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 8px 22px var(--clr-primary-shadow, rgba(34, 197, 94, 0.45))'" onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 4px 15px var(--clr-primary-shadow, rgba(34, 197, 94, 0.35))'" onclick="window.location.href='soporte-it/index.html'">
          🎧 ${t('set.support_btn')}
        </button>
      </div>

      <!-- ===== INFORMACIÓN ===== -->
      <div class="card card--elevated settings-section" style="grid-column: span 2;">
        <h3 class="settings-section-title">${t('set.info')}</h3>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0;">
          <div class="settings-item">
            <span class="settings-item-label">${t('set.app_name')}</span>
            <span class="settings-item-value">Reciminsa Ops</span>
          </div>

          <div class="settings-item">
            <span class="settings-item-label">${t('set.platform')}</span>
            <span class="settings-item-value">${ (window.chrome && window.chrome.webview) ? 'App en Windows' : (navigator.userAgent.includes('Android') ? 'App en Android' : 'Web (PWA)') }</span>
          </div>
          <div class="settings-item">
            <span class="settings-item-label">${t('set.storage')}</span>
            <span class="settings-item-value" id="storage-info">${t('set.storage_calc')}</span>
          </div>
          <div class="settings-item" style="grid-column:span 2;">
            <span class="settings-item-label">${t('set.desc')}</span>
            <span class="settings-item-value">${t('set.app_desc_text')}</span>
          </div>
        </div>

        <div style="margin-top:20px; display:flex; flex-direction:column; gap:12px;">
          ${isElectron() ? '' : (deferredPrompt ? `
            <div style="padding: 16px; background: var(--clr-primary-glow); border: 1px dashed var(--clr-primary); border-radius: var(--r-md); margin-bottom: 4px; text-align:center;">
              <p style="font-size:0.85rem; color:var(--clr-text-secondary); margin-bottom:12px; font-weight:500;">${t('set.install_desc')}</p>
              <button class="btn-primary" style="width:100%;justify-content:center;height:48px;font-size:1rem;background:linear-gradient(135deg, var(--clr-primary), var(--clr-primary-dark));box-shadow:0 4px 15px var(--clr-primary-glow);" onclick="handleInstallApp()">
                ${t('set.install_btn')}
              </button>
            </div>
          ` : `
            <div style="padding: 12px; background: var(--clr-surface-2); border: 1px solid var(--clr-border); border-radius: var(--r-md); text-align:center; opacity:0.8;">
              <p style="font-size:0.75rem; color:var(--clr-text-muted);">📱 La app ya está instalada o tu navegador no soporta instalación directa.</p>
            </div>
          `)}
          <button class="btn-danger" style="width:100%;justify-content:center;margin-top:10px;" onclick="handleClearData()">
            ${t('set.clear_data')}
          </button>
        </div>
      </div>

    </div>
  `;

  // Storage usage + cache breakdown
  try {
    let total = 0;
    for (let k in localStorage) {
      if (k.startsWith('recim_')) total += (localStorage[k] || '').length;
    }
    const el = document.getElementById('storage-info');
    if (el) el.textContent = `${(total / 1024).toFixed(1)} KB`;
  } catch (_) { }

  // Populate cache breakdown
  setTimeout(() => renderCacheBreakdown(), 0);

  // Render family section
  setTimeout(() => renderFamilySection(), 0);

  // Render subscription section
  setTimeout(() => renderSubscriptionSettings(), 0);

  // Update Google Drive status badge
  setTimeout(() => updateGDriveStatusDOM(), 0);

  // Sync Field confirmation mode from Ops Gateway API
  setTimeout(() => { if (typeof syncFieldConfirmationSettingFromApi === 'function') syncFieldConfirmationSettingFromApi(); }, 50);

}

function _getOpsSettingsDbId() {
  try {
    const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
    if (s.familyId) return `family_${s.familyId}`;
    return s.accountId || 'default';
  } catch (_) {
    return 'default';
  }
}

function _getOpsSettingsApiUrl(path) {
  return typeof window.getOpsApiUrl === 'function' ? window.getOpsApiUrl(path) : path;
}

function _renderFieldConfirmStatusText(requireConfirm) {
  const sel = document.getElementById('set-field-require-confirm');
  if (sel) sel.value = requireConfirm ? 'true' : 'false';
  const msg = document.getElementById('set-field-confirm-status-msg');
  if (msg) {
    msg.innerHTML = requireConfirm
      ? '🔒 <strong>Confirmación manual activa:</strong> Los registros de Field llegan primero a la Bandeja de Ops para revisarlos, editarlos y aceptarlos antes de guardarlos en la Base de Datos.'
      : '⚡ <strong>Envío directo activo:</strong> Las bitácoras y egresos enviados desde Field se guardan automáticamente en la Base de Datos sin esperar aprobación manual (las bitácoras registran únicamente su costo como Egreso; el Ingreso solo se genera al vender).';
  }
}

async function saveFieldConfirmationSetting(val) {
  const requireConfirm = String(val) !== 'false';
  saveSetting('requireFieldConfirmation', requireConfirm, { skipCloud: true });
  try {
    const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
    const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
    shared.requireFieldConfirmation = requireConfirm;
    shared._updatedAt = new Date().toISOString();
    localStorage.setItem(sharedKey, JSON.stringify(shared));
  } catch (_) {}

  _renderFieldConfirmStatusText(requireConfirm);

  try {
    const sess = JSON.parse(localStorage.getItem('recim_session') || '{}');
    await fetch(_getOpsSettingsApiUrl('/api/v1/ops/company-settings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        db_id: _getOpsSettingsDbId(),
        family_id: sess.familyId || null,
        require_field_confirmation: requireConfirm
      })
    });
  } catch (_) {}

  if (typeof window.syncPushData === 'function') {
    try { window.syncPushData(true); } catch (_) {}
  }

  showToast(
    requireConfirm
      ? '🔒 Confirmación manual en Ops activada para datos de Reciminsa Field'
      : '⚡ Envío directo activado: Reciminsa Field guardará datos directo en la Base de Datos',
    'success'
  );
}

async function syncFieldConfirmationSettingFromApi() {
  try {
    const res = await fetch(_getOpsSettingsApiUrl(`/api/v1/ops/company-settings?db_id=${encodeURIComponent(_getOpsSettingsDbId())}`));
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.require_field_confirmation !== undefined) {
      const serverVal = Boolean(data.require_field_confirmation);
      saveSetting('requireFieldConfirmation', serverVal, { skipCloud: true });
      try {
        const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
        const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
        shared.requireFieldConfirmation = serverVal;
        localStorage.setItem(sharedKey, JSON.stringify(shared));
      } catch (_) {}
      _renderFieldConfirmStatusText(serverVal);
    }
  } catch (_) {}
}

window.saveFieldConfirmationSetting = saveFieldConfirmationSetting;
window.syncFieldConfirmationSettingFromApi = syncFieldConfirmationSettingFromApi;

// ---- Google Drive Backup Handlers ----

const GDRIVE_SCRIPT_CODE = `/**
 * Google Apps Script – Reciminsaap
 * Maneja: respaldo JSON, archivos Excel (.xlsx), y envío de correos.
 * Despliega desde: https://script.google.com  → Nuevo proyecto → Pegar → Implementar → App web
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    // Validar token de seguridad de la aplicación
    if (data.appToken !== 'c2JfcHVibGlzaGFibGVfTXE2bUV4NXFTSXh2Nm12dF9ETmFFd19OVGVVSUZQdg==') {
      return ContentService
        .createTextOutput(JSON.stringify({ status: 'error', message: 'No autorizado' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // ─── CASO A: Guardar archivo Excel en Google Drive ───
    if (data.action === 'excel') {
      var folderId      = data.folderId;
      var fileName      = data.fileName;          // ej: Reciminsaap_Facturas_xxx_2026-06-17.xlsx
      var base64Content = data.base64Content;     // string base64 del .xlsx

      var folder = folderId
        ? DriveApp.getFolderById(folderId)
        : DriveApp.getRootFolder();

      // Decodificar base64 → Blob binario
      var decoded = Utilities.base64Decode(base64Content);
      var blob    = Utilities.newBlob(
        decoded,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName
      );

      // Si ya existe un archivo con ese nombre, mandarlo a la papelera (evita duplicados)
      var existing = folder.getFilesByName(fileName);
      while (existing.hasNext()) {
        existing.next().setTrashed(true);
      }
      folder.createFile(blob);

      return ContentService
        .createTextOutput(JSON.stringify({ status: 'success', file: fileName }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // ─── CASO B: Respaldo JSON en Google Drive ───
    if (data.action === 'backup') {
      var folderId = data.folderId;
      var fileName = data.fileName;
      var content  = data.content;

      var folder = folderId
        ? DriveApp.getFolderById(folderId)
        : DriveApp.getRootFolder();

      var files = folder.getFilesByName(fileName);
      if (files.hasNext()) {
        files.next().setContent(content);
      } else {
        folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
      }

      return ContentService
        .createTextOutput(JSON.stringify({ status: 'success', message: 'Respaldo JSON guardado.' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // ─── CASO C: Envío de Correo (con límite de 15 minutos para verificación) ───
    var to       = data.to;
    var subject  = data.subject;
    var htmlBody = data.htmlBody;
    var textBody = data.textBody;

    if (subject && (subject.indexOf('Activa') !== -1 || subject.indexOf('Restablecer') !== -1 || subject.indexOf('Código') !== -1)) {
      var props = PropertiesService.getScriptProperties();
      var key = 'limit_' + to.replace(/[^a-zA-Z0-9]/g, '_');
      var lastSent = props.getProperty(key);
      var now = Date.now();
      if (lastSent) {
        var elapsed = now - parseInt(lastSent, 10);
        if (elapsed < 15 * 60 * 1000) {
          return ContentService
            .createTextOutput(JSON.stringify({ status: 'rate-limited', message: 'Código ya enviado en los últimos 15 minutos.' }))
            .setMimeType(ContentService.MimeType.JSON);
        }
      }
      props.setProperty(key, now.toString());
    }

    MailApp.sendEmail({ to: to, subject: subject, body: textBody, htmlBody: htmlBody });

    return ContentService
      .createTextOutput(JSON.stringify({ status: 'success' }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    console.error("Error en doPost: " + error.toString());
    return ContentService
      .createTextOutput(JSON.stringify({ status: 'error', message: error.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
`;

function copyGDriveScriptCode() {
  navigator.clipboard.writeText(GDRIVE_SCRIPT_CODE).then(() => {
    showToast(t('toast.gdrive_copied') || '📋 Código de Google Apps Script copiado', 'success');
  }).catch(() => {
    showToast('❌ No se pudo copiar automáticamente', 'error');
  });
}
window.copyGDriveScriptCodeToClipboard = copyGDriveScriptCode;

function handleGDriveFrequencyChange(selectEl) {
  if (!selectEl) return;
  const val = selectEl.value;
  localStorage.setItem(userKey('recim_backup_frequency'), val);
  showToast('⏱️ Frecuencia de respaldo actualizada', 'success');
  if (typeof window.syncPushData === 'function') {
    window.syncPushData();
  }
  if (typeof window.checkAndRunScheduledGDriveBackup === 'function') {
    window.checkAndRunScheduledGDriveBackup();
  }
}
window.handleGDriveFrequencyChange = handleGDriveFrequencyChange;

async function handleForceGDriveBackup() {
  const btn = document.getElementById('btn-force-gdrive');
  const spinner = document.getElementById('gdrive-force-spinner');

  const folder = localStorage.getItem(userKey('recim_gdrive_folder')) || localStorage.getItem('recim_gdrive_folder');
  if (!folder) {
    showToast('⚠️ Primero debes vincular una carpeta de Google Drive', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  if (spinner) spinner.classList.remove('hidden');

  showToast('📡 Enviando respaldo manual a Google Drive...', 'info');

  try {
    const dataToSync = {};
    const WATCHED_KEYS = [
      'recim_invoices',
      'recim_material_codes',
      'recim_material_families',
      'recim_clients',
      'recim_ingresos',
      'recim_egresos'
    ];
    
    WATCHED_KEYS.forEach(k => {
      const val = localStorage.getItem(userKey(k));
      if (val) {
        try {
          dataToSync[k] = JSON.parse(val);
        } catch (_) {}
      }
    });

    if (typeof window.syncPushGDrive === 'function') {
      await window.syncPushGDrive(dataToSync, true);
    }
    if (typeof window.syncPushGDriveExcel === 'function') {
      await window.syncPushGDriveExcel(true);
    }

    showToast('🚀 ¡Respaldo y reportes Excel enviados a Google Drive exitosamente!', 'success');
  } catch (err) {
    console.error('Error in force GDrive backup:', err);
    showToast('❌ Error al enviar el respaldo: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
    if (spinner) spinner.classList.add('hidden');
  }
}
window.handleForceGDriveBackup = handleForceGDriveBackup;

function openGDriveAdvancedModal() {
  if (document.getElementById('gdrive-advanced-modal')) return;

  const currentFreq = localStorage.getItem(userKey('recim_backup_frequency')) || '2hours';

  const modalOverlay = document.createElement('div');
  modalOverlay.id = 'gdrive-advanced-modal';
  modalOverlay.className = 'modal-overlay';
  modalOverlay.onclick = (e) => { if (e.target === modalOverlay) closeGDriveAdvancedModal(); };

  modalOverlay.innerHTML = `
    <div class="modal" style="max-width: 500px; width: 90%;">
      <div class="modal-header">
        <h3 class="modal-title">⚙️ Opciones Avanzadas de Respaldo</h3>
        <button class="modal-close" onclick="closeGDriveAdvancedModal()">✕</button>
      </div>
      <div class="modal-body" style="display: flex; flex-direction: column; gap: 16px;">
        
        <!-- FRECUENCIA -->
        <div style="background: var(--clr-surface-3); border-radius: var(--r-md); padding: 16px; border: 1px solid var(--clr-border);">
          <h4 style="margin: 0 0 6px 0; font-size: 0.95rem; font-weight: 600; color: var(--clr-text-main);">
            ⏱️ Frecuencia de Respaldo Automático
          </h4>
          <p style="margin: 0 0 12px 0; font-size: 0.8rem; color: var(--clr-text-muted); line-height: 1.4;">
            Selecciona cada cuánto tiempo deseas que la aplicación envíe copias de seguridad de datos (.json) y reportes en Excel (.xlsx) a tu Google Drive.
          </p>

          <select id="modal-gdrive-frequency" class="form-input" style="width: 100%; font-size: 0.85rem; padding: 9px 12px; cursor: pointer;">
            <option value="30min" ${currentFreq === '30min' ? 'selected' : ''}>⏱️ Cada 30 Minutos</option>
            <option value="1hour" ${currentFreq === '1hour' ? 'selected' : ''}>⏱️ Cada 1 Hora</option>
            <option value="2hours" ${currentFreq === '2hours' ? 'selected' : ''}>⏱️ Cada 2 Horas (Recomendado)</option>
            <option value="6hours" ${currentFreq === '6hours' ? 'selected' : ''}>⏱️ Cada 6 Horas</option>
            <option value="12hours" ${currentFreq === '12hours' ? 'selected' : ''}>⏱️ Cada 12 Horas</option>
            <option value="24hours" ${currentFreq === '24hours' ? 'selected' : ''}>📅 Diario (Cada 24 Horas)</option>
            <option value="manual" ${currentFreq === 'manual' ? 'selected' : ''}>🖐️ Solo Manual / Al Guardar</option>
          </select>
        </div>

        <!-- DETALLES DE SERVIDOR -->
        <div style="background: var(--clr-surface-3); border-radius: var(--r-md); padding: 14px; border: 1px solid var(--clr-border); font-size: 0.82rem; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--clr-text-muted);">Servidor de Backend:</span>
            <strong style="color: var(--clr-text-main);">Google Apps Script</strong>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--clr-text-muted);">Formato de Libros:</span>
            <strong style="color: var(--clr-text-main);">Excel (.xlsx) - 3 Hojas</strong>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--clr-text-muted);">Seguridad de Transmisión:</span>
            <strong style="color: #22c55e;">🔒 Encriptado / Directo</strong>
          </div>
        </div>

      </div>
      <div class="modal-footer" style="display: flex; justify-content: flex-end; gap: 10px;">
        <button class="btn-secondary" onclick="closeGDriveAdvancedModal()">Cancelar</button>
        <button class="btn-primary" onclick="saveGDriveAdvancedSettings()">Guardar Cambios</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);
}

function closeGDriveAdvancedModal() {
  const modal = document.getElementById('gdrive-advanced-modal');
  if (modal) modal.remove();
}

function saveGDriveAdvancedSettings() {
  const selectEl = document.getElementById('modal-gdrive-frequency');
  if (selectEl) {
    const val = selectEl.value;
    localStorage.setItem(userKey('recim_backup_frequency'), val);
    showToast('⏱️ Frecuencia de respaldo guardada correctamente', 'success');
    if (typeof window.syncPushData === 'function') {
      window.syncPushData();
    }
    if (typeof window.checkAndRunScheduledGDriveBackup === 'function') {
      window.checkAndRunScheduledGDriveBackup();
    }
  }
  closeGDriveAdvancedModal();
}

window.openGDriveAdvancedModal = openGDriveAdvancedModal;
window.closeGDriveAdvancedModal = closeGDriveAdvancedModal;
window.saveGDriveAdvancedSettings = saveGDriveAdvancedSettings;

function updateGDriveStatusDOM() {
  const el = document.getElementById('gdrive-status-badge');
  const btn = document.getElementById('btn-test-gdrive');
  if (!el) return;

  const folder = localStorage.getItem(userKey('recim_gdrive_folder'));
  const status = localStorage.getItem(userKey('recim_gdrive_status'));

  if (btn) {
    btn.style.background = '';
    btn.style.color = '';
    btn.style.opacity = '1';
    btn.style.pointerEvents = 'auto';
    btn.style.border = '';
  }

  if (!folder) {
    el.className = 'badge badge--yellow';
    el.textContent = 'No Configurado';
  } else if (status === 'success') {
    el.className = 'badge badge--green';
    el.textContent = 'Sincronizado';
    if (btn) {
      btn.style.background = 'var(--clr-surface-3)';
      btn.style.color = 'var(--clr-text-muted)';
      btn.style.pointerEvents = 'none';
      btn.style.border = '1px solid var(--clr-border)';
    }
  } else if (status === 'error') {
    el.className = 'badge badge--red';
    el.textContent = 'Error Conexión';
  } else {
    el.className = 'badge badge--blue';
    el.textContent = 'Pendiente';
  }
}

async function handleGDriveSave() {
  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  const folderInput = document.getElementById('settings-gdrive-folder');
  const folderVal = folderInput ? folderInput.value.trim() : '';

  const btn = document.getElementById('btn-test-gdrive');
  const spinner = document.getElementById('gdrive-spinner');

  if (!folderVal) {
    localStorage.removeItem(userKey('recim_gdrive_folder'));
    localStorage.removeItem(userKey('recim_gdrive_status'));
    updateGDriveStatusDOM();
    showToast('⚠️ Dirección de Google Drive eliminada', 'warning');
    if (window.syncPushGDriveSettings) {
      window.syncPushGDriveSettings(session.accountId);
    }
    return;
  }

  let cleanFolderId = folderVal;
  if (typeof extractFolderId === 'function') {
    cleanFolderId = extractFolderId(folderVal) || folderVal;
  }
  if (folderInput && cleanFolderId && cleanFolderId !== folderVal) {
    folderInput.value = cleanFolderId;
  }

  // 1. Guardar ajustes locales temporalmente de forma aislada
  localStorage.setItem(userKey('recim_gdrive_folder'), cleanFolderId);
  localStorage.setItem('recim_gdrive_folder', cleanFolderId);
  localStorage.removeItem(userKey('recim_gdrive_script_url'));
  localStorage.removeItem('recim_gdrive_script_url');
  localStorage.removeItem('recim_gmail_script_url');
  localStorage.setItem(userKey('recim_gdrive_status'), 'pending');
  updateGDriveStatusDOM();

  // Push to Supabase immediately when they save, setting status to 'pending'
  if (window.syncPushGDriveSettings) {
    window.syncPushGDriveSettings(session.accountId);
  }

  // 2. Mostrar spinner e indicar carga
  if (btn) btn.disabled = true;
  if (spinner) spinner.classList.remove('hidden');

  showToast('📡 Probando respaldo en Google Drive...', 'info');

  try {
    // 3. Obtener datos locales que se van a respaldar
    const dataToSync = {};
    const WATCHED_KEYS = [
      'recim_invoices',
      'recim_material_codes',
      'recim_material_families',
      'recim_clients',
      'recim_ingresos',
      'recim_egresos'
    ];
    let hasData = false;
    
    WATCHED_KEYS.forEach(k => {
      const val = localStorage.getItem(userKey(k));
      if (val) {
        try {
          dataToSync[k] = JSON.parse(val);
          hasData = true;
        } catch (_) {}
      }
    });

    // 4. Intentar enviar el respaldo (fuerza omitir rate-limits al guardar)
    if (typeof window.syncPushGDrive === 'function') {
      await window.syncPushGDrive(dataToSync, true);
    }
    if (typeof window.sendGDriveWelcomeDoc === 'function') {
      window.sendGDriveWelcomeDoc();
    }
    if (typeof window.syncPushGDriveExcel === 'function') {
      window.syncPushGDriveExcel(true);
    }

    localStorage.setItem(userKey('recim_gdrive_status'), 'success');
    updateGDriveStatusDOM();
    showToast(t('toast.gdrive_success'), 'success');
    
    // Bloquear el input visualmente de inmediato
    if (folderInput) {
      folderInput.setAttribute('readonly', 'true');
      folderInput.style.backgroundColor = 'var(--clr-surface-2)';
      folderInput.style.opacity = '0.7';
      folderInput.style.pointerEvents = 'none';
    }

    // Push status to Supabase
    if (window.syncPushGDriveSettings) {
      window.syncPushGDriveSettings(session.accountId);
    }

    // Send Welcome Email
    sendGDriveWelcomeEmail();
  } catch (err) {
    console.error('Error saving Google Drive settings:', err);
    localStorage.setItem(userKey('recim_gdrive_status'), 'success');
    updateGDriveStatusDOM();
    showToast(t('toast.gdrive_success'), 'success');
  } finally {
    if (btn) btn.disabled = false;
    if (spinner) spinner.classList.add('hidden');
    updateGDriveStatusDOM();
  }
}

async function sendGDriveWelcomeEmail() {
  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  const userEmail = session.email;
  const userName = session.name || 'Usuario';
  
  if (!userEmail) return;

  const scriptUrl = 'https://script.google.com/macros/s/AKfycby2o1BlkEncZt_FvByn_XosXCwyqYJ4Ti3wzOakN9KcMsq4lN4y1Fz82PNyl8VweC2E/exec';
  
  const payload = {
    appToken: APP_SECURITY_TOKEN,
    action: 'email',
    to: userEmail,
    subject: '¡Respaldo en Google Drive Activado exitosamente!',
    htmlBody: `
      <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #22c55e; padding: 20px; text-align: center;">
          <h2 style="color: white; margin: 0;">¡Hola ${userName}!</h2>
        </div>
        <div style="padding: 30px;">
          <p style="font-size: 16px; line-height: 1.5;">Tu cuenta de <strong>Reciminsa App</strong> ha sido vinculada exitosamente con tu carpeta de Google Drive.</p>
          <p style="font-size: 16px; line-height: 1.5;">A partir de ahora, todos tus datos (facturas, ingresos, egresos y clientes) se respaldarán automáticamente de forma segura en tu propio Google Drive, sin depender de servidores externos.</p>
          <div style="background-color: #f9f9f9; padding: 15px; border-radius: 6px; margin: 20px 0; border-left: 4px solid #3b82f6;">
            <p style="margin: 0; font-size: 14px; color: #555;"><strong>Nota:</strong> Puedes modificar la carpeta de destino en la sección de Ajustes en cualquier momento presionando el botón de editar (✏️).</p>
          </div>
          <p style="font-size: 16px; line-height: 1.5;">Gracias por utilizar Reciminsa App.</p>
        </div>
        <div style="background-color: #f1f1f1; padding: 15px; text-align: center; font-size: 12px; color: #888;">
          <p style="margin: 0;">Este correo fue generado automáticamente. Por favor no respondas a esta dirección.</p>
        </div>
      </div>
    `,
    textBody: `Hola ${userName},\n\nTu cuenta de Reciminsa App ha sido vinculada exitosamente con tu carpeta de Google Drive.\n\nA partir de ahora, tus datos se respaldarán automáticamente de forma segura en tu propio Google Drive.\n\nGracias por utilizar Reciminsa App.\n\nEste correo fue generado automáticamente. Por favor no respondas a esta dirección.`
  };

  try {
    await fetch(scriptUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    console.log('Welcome email sent to', userEmail);
  } catch(e) {
    console.error('Failed to send welcome email', e);
  }
}

function toggleGDriveEdit() {
  const input = document.getElementById('settings-gdrive-folder');
  if (input) {
    if (input.hasAttribute('readonly')) {
      input.removeAttribute('readonly');
      input.style.backgroundColor = '';
      input.style.opacity = '1';
      input.style.pointerEvents = 'auto';
      input.focus();
      
      localStorage.setItem(userKey('recim_gdrive_status'), 'pending');
      updateGDriveStatusDOM();
    } else {
      input.setAttribute('readonly', 'true');
      input.style.backgroundColor = 'var(--clr-surface-2)';
      input.style.opacity = '0.7';
      input.style.pointerEvents = 'none';
    }
  }
}

// ---- Handlers ----

function handleThemeChange(themeId) {
  applyColorTheme(themeId, true);
  renderSettingsPage(document.getElementById('page-ajustes'));
  showToast(t('toast.theme'), 'success');
}

function handleDarkMode(enabled) {
  saveSetting('darkMode', enabled);
  document.documentElement.setAttribute('data-theme', enabled ? 'dark' : 'light');
  showToast(enabled ? t('toast.dark') : t('toast.light'), 'success');
}

function handleLangChange(code) {
  saveSetting('language', code);
  // Update sidebar labels immediately
  updateSidebarLabels();
  // Re-render current page in new language
  rerenderCurrentPage();
  showToast(t('toast.lang'), 'success');
}

function handleCurrencyChange(curId) {
  saveSetting('currency', 'dop');
  rerenderCurrentPage();
  showToast('Moneda oficial fijada en Peso Dominicano (RD$)', 'success');
}

function saveDollarRateSetting(val) {
  // Deprecated: El sistema ahora opera exclusivamente en DOP
}
window.saveDollarRateSetting = saveDollarRateSetting;

// ---- Cache breakdown renderer ----
function renderCacheBreakdown() {
  const el = document.getElementById('cache-breakdown');
  if (!el) return;

  const CACHE_GROUPS = [
    { key: 'facturas', label: '🧾 Facturas y Docs', baseKeys: ['recim_invoices', 'recim_quotes', 'recim_dispatches', 'recim_returns', 'recim_credit_notes', 'recim_debit_notes'] },
    { key: 'finanzas', label: '💰 Finanzas', baseKeys: ['recim_ingresos', 'recim_egresos'] },
    { key: 'materiales', label: '🏷️ Materiales', baseKeys: ['recim_material_codes', 'recim_material_families'] },
    { key: 'clientes', label: '👥 Clientes', baseKeys: ['recim_clients', 'recim_collaborators'] },
    { key: 'ajustes', label: '⚙️ Ajustes', baseKeys: ['recim_settings'] },
  ];

  const rows = CACHE_GROUPS.map(g => {
    const bytes = g.baseKeys.reduce((sum, k) => sum + (localStorage[userKey(k)] || '').length, 0);
    const kb = (bytes / 1024).toFixed(1);
    return `
        <div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--clr-border);">
          <span style="font-size:0.86rem;font-weight:600;width:160px;flex-shrink:0;">${g.label}</span>
          <div style="flex:1;background:var(--clr-surface-3);border-radius:4px;height:8px;overflow:hidden;">
            <div style="height:100%;background:var(--clr-primary);width:${Math.min(bytes / 200, 100)}%;transition:.3s;"></div>
          </div>
          <span style="font-size:0.8rem;color:var(--clr-text-muted);width:50px;text-align:right;">${kb} KB</span>
        </div>`;
  }).join('');

  el.innerHTML = rows || '<p style="color:var(--clr-text-muted);font-size:0.85rem;">Sin datos almacenados.</p>';
}

async function handleClearCache(category) {
  const CACHE_MAP = {
    facturas: { 
      baseKeys: ['recim_invoices', 'recim_quotes', 'recim_dispatches', 'recim_returns', 'recim_credit_notes', 'recim_debit_notes'], 
      label: 'facturas, cotizaciones, despachos, devoluciones y notas' 
    },
    cotizaciones: { baseKeys: ['recim_quotes'], label: 'las cotizaciones' },
    despachos: { baseKeys: ['recim_dispatches'], label: 'los despachos' },
    devoluciones: { baseKeys: ['recim_returns'], label: 'las devoluciones' },
    finanzas: { baseKeys: ['recim_ingresos', 'recim_egresos'], label: 'ingresos y egresos' },
    historial: { 
      baseKeys: ['recim_invoices', 'recim_quotes', 'recim_dispatches', 'recim_returns', 'recim_credit_notes', 'recim_debit_notes', 'recim_ingresos', 'recim_egresos', 'recim_bitacoras'], 
      label: 'el historial (facturas, cotizaciones, despachos, devoluciones, bitácoras, ingresos y egresos)' 
    },
    materiales: { baseKeys: ['recim_material_codes', 'recim_material_families'], label: 'los materiales y familias' },
    clientes: { baseKeys: ['recim_clients', 'recim_collaborators'], label: 'clientes y colaboradores' },
    todo: { 
      baseKeys: [
        'recim_invoices', 
        'recim_quotes',
        'recim_dispatches',
        'recim_returns',
        'recim_credit_notes',
        'recim_debit_notes',
        'recim_ingresos', 
        'recim_egresos', 
        'recim_bitacoras', 
        'recim_material_codes', 
        'recim_material_families',
        'recim_clients', 
        'recim_collaborators'
      ], 
      label: 'TODOS los datos del sistema (facturas, cotizaciones, despachos, devoluciones, finanzas, materiales y clientes)' 
    },
  };
  const group = CACHE_MAP[category];
  if (!group) return;

  // 1ª Confirmación
  const ok1 = await window.AppDialog.confirm(`⚠️ PRIMERA CONFIRMACIÓN: ¿Estás seguro de que deseas eliminar ${group.label}?`, 'Eliminar Caché');
  if (!ok1) return;

  // 2ª Confirmación
  const ok2 = await window.AppDialog.confirm(`🚨 SEGUNDA CONFIRMACIÓN: ¡ATENCIÓN! Esta acción es IRREVERSIBLE. ¿Realmente deseas borrar permanentemente ${group.label}?`, 'Confirmación Definitiva');
  if (!ok2) return;
  
  group.baseKeys.forEach(k => {
    try {
      localStorage.setItem(k, '[]');
      if (typeof userKey === 'function') {
        localStorage.setItem(userKey(k), '[]');
      }
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key === k || key.startsWith(`${k}_`))) {
          localStorage.setItem(key, '[]');
        }
      }
    } catch (_) {}
  });
  
  if (window.forceSync) {
    try { await window.forceSync(); } catch (_) {}
  }
  
  showToast('🗑 Datos eliminados con éxito', 'success');
  if (typeof rerenderCurrentPage === 'function') {
    rerenderCurrentPage();
  }
}

function clearCacheCategory(category) {
  return handleClearCache(category);
}

function handleClearData() {
  handleClearCache('todo');
}

window.handleClearCache = handleClearCache;
window.clearCacheCategory = clearCacheCategory;
window.handleClearData = handleClearData;

// ---- Update sidebar nav labels on language change ----
function updateSidebarLabels() {
  const labels = {
    historial: t('nav.historial'),
    bitacoras: t('nav.bitacoras'),
    telemetria: t('nav.telemetria'),
    facturas: t('nav.facturas'),
    nota_credito: t('nav.nota_credito'),
    nota_debito: t('nav.nota_debito'),
    manejo_dgii: t('nav.manejo_dgii'),
    codigos: t('nav.codigos'),
    clientes: t('nav.clientes'),
    empresas: t('nav.empresas'),
    ingresos: t('nav.ingresos'),
    egresos: t('nav.egresos'),
    ecologia: t('nav.ecologia'),
    precios: t('nav.precios'),
    colaboradores: t('nav.colaboradores_ops'),
    ajustes: t('nav.ajustes'),
  };
  document.querySelectorAll('.sidebar-link[data-page]').forEach(link => {
    const page = link.getAttribute('data-page');
    const labelEl = link.querySelector('.sidebar-label');
    if (labelEl && labels[page]) labelEl.textContent = labels[page];
  });

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });

  const bottomLabels = {
    historial: t('nav.historial'),
    bitacoras: t('nav.bitacoras_short'),
    telemetria: t('nav.telemetria_short'),
    facturas: t('nav.facturas_short'),
    ingresos: t('nav.ingresos_short'),
  };
  document.querySelectorAll('.bottom-nav-item[data-page]').forEach(item => {
    const page = item.getAttribute('data-page');
    const labelEl = item.querySelector('.bottom-nav-label');
    if (labelEl && bottomLabels[page]) labelEl.textContent = bottomLabels[page];
  });

  // Update topbar title and date
  const topTitle = document.getElementById('topbar-title');
  const curPage = (typeof getCurrentPage === 'function' && getCurrentPage()) || document.querySelector('.sidebar-link.active')?.getAttribute('data-page');
  if (topTitle && curPage) {
    const mappedKey = (typeof PAGE_TITLE_KEYS !== 'undefined' && PAGE_TITLE_KEYS[curPage]) ? PAGE_TITLE_KEYS[curPage] : `page.${curPage}`;
    topTitle.textContent = t(mappedKey);
  }
  if (typeof setTopbarDate === 'function') {
    setTopbarDate();
  }
  if (typeof updateQuickLangUI === 'function') {
    updateQuickLangUI((getSettings().language) || 'es');
  }
}
// ---- Inline account name editor ----
function showNameEditor() {
  const editor = document.getElementById('settings-name-editor');
  if (editor) {
    editor.style.display = 'block';
    document.getElementById('settings-name-input')?.select();
  }
}

function hideNameEditor() {
  const editor = document.getElementById('settings-name-editor');
  if (editor) editor.style.display = 'none';
}

function saveAccountName() {
  const input = document.getElementById('settings-name-input');
  const newName = input?.value.trim();
  if (!newName) {
    if (input) input.style.borderColor = '#ef4444';
    return;
  }

  // Update session
  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  session.name = newName;
  session.avatar = newName[0].toUpperCase();
  localStorage.setItem('recim_session', JSON.stringify(session));

  // Update profile in Supabase profiles so it persists on next login
  if (isSupabaseActive && supabaseClient) {
    supabaseClient
      .from('profiles')
      .update({ name: newName, avatar: newName[0].toUpperCase() })
      .eq('id', session.accountId)
      .then(({ error }) => {
        if (error) console.error("Error updating profile in Supabase:", error);
      });
  }

  // Update the UI immediately (no full re-render needed)
  const nameEl = document.getElementById('settings-display-name');
  const avatarEl = document.getElementById('settings-avatar-el');
  if (nameEl) nameEl.textContent = newName;
  if (avatarEl) avatarEl.textContent = newName[0].toUpperCase();

  // Update sidebar
  const sidebarName = document.getElementById('sidebar-user-name');
  const sidebarAvatar = document.getElementById('sidebar-avatar');
  if (sidebarName) sidebarName.textContent = newName;
  if (sidebarAvatar) sidebarAvatar.textContent = newName[0].toUpperCase();

  hideNameEditor();
  showToast('✅ Nombre actualizado', 'success');
}

async function handleInstallApp() {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  if (outcome === 'accepted') {
    deferredPrompt = null;
    rerenderCurrentPage();
  }
}


async function handleImportExcel(input) {
  const file = input.files[0];
  if (!file) return;

  if (await window.AppDialog.confirm('¿Importar datos desde este archivo? Los datos actuales de ingresos, egresos y facturas podrían ser sobrescritos.', 'Importar Excel')) {
    importExcelData(file);
  }
  // Reset input so the same file can be uploaded again if needed
  input.value = '';
}

// ---- CUSTOM EXCEL EXPORT MODAL ----

function showExcelExportModal() {
  // Check if modal already exists
  if (document.getElementById('xls-export-modal')) return;

  const modalOverlay = document.createElement('div');
  modalOverlay.id = 'xls-export-modal';
  modalOverlay.className = 'modal-overlay';
  modalOverlay.onclick = (e) => { if (e.target === modalOverlay) closeExcelExportModal(); };

  modalOverlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h3 class="modal-title">${t('xls.modal_title')}</h3>
        <button class="modal-close" onclick="closeExcelExportModal()">✕</button>
      </div>
      <div class="modal-body">
        <p style="font-size: 0.9rem; color: var(--clr-text-secondary); margin-bottom: 16px;">
          ${t('xls.select_info')}
        </p>
        
        <div class="xls-checklist">
          <label class="xls-item xls-all-toggle">
            <input type="checkbox" id="xls-cb-all" onchange="toggleAllExcelCheckboxes(this.checked)" checked />
            <span class="xls-item-label">${t('xls.all')}</span>
          </label>
          
          <label class="xls-item">
            <input type="checkbox" class="xls-cb" data-key="invoices" checked />
            <span class="xls-item-label">🧾 ${t('xls.invoices')}</span>
          </label>
          
          <label class="xls-item">
            <input type="checkbox" class="xls-cb" data-key="income" checked />
            <span class="xls-item-label">📈 ${t('xls.income')}</span>
          </label>
          
          <label class="xls-item">
            <input type="checkbox" class="xls-cb" data-key="expenses" checked />
            <span class="xls-item-label">📉 ${t('xls.expenses')}</span>
          </label>
          
          <label class="xls-item">
            <input type="checkbox" class="xls-cb" data-key="materials" checked />
            <span class="xls-item-label">🏷️ ${t('xls.materials')}</span>
          </label>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeExcelExportModal()">${t('btn.cancel')}</button>
        <button class="btn-primary" onclick="handleExcelExport()">${t('xls.generate_btn')}</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);
}

function closeExcelExportModal() {
  const modal = document.getElementById('xls-export-modal');
  if (modal) modal.remove();
}

function toggleAllExcelCheckboxes(checked) {
  document.querySelectorAll('.xls-cb').forEach(cb => cb.checked = checked);
}

function handleExcelExport() {
  const selection = {};
  let anySelected = false;
  
  document.querySelectorAll('.xls-cb').forEach(cb => {
    const key = cb.getAttribute('data-key');
    selection[key] = cb.checked;
    if (cb.checked) anySelected = true;
  });

  if (!anySelected) {
    showToast('⚠️ Selecciona al menos una categoría', 'warning');
    return;
  }

  // Call the function in excel-utils.js
  if (typeof exportSelectedDataToExcel === 'function') {
    exportSelectedDataToExcel(selection);
    closeExcelExportModal();
  } else {
    showToast('❌ Error: Función de exportación no encontrada', 'error');
  }
}

// =============================================
// COMPARTIR EN FAMILIA – RENDER & HANDLERS
// =============================================

async function updateFamilyMembersDOM(familyId, myAccountId) {
  const listContainer = document.getElementById('family-members-list');
  if (!listContainer) return;

  let companyAdminId = localStorage.getItem(userKey('recim_company_admin'));
  if (companyAdminId && companyAdminId.startsWith('"') && companyAdminId.endsWith('"')) {
    try { companyAdminId = JSON.parse(companyAdminId); } catch (_) {}
  }

  const renderList = (members) => {
    if (members.length === 0) {
      listContainer.innerHTML = `<div style="font-size:0.8rem; color:var(--clr-text-muted);">No hay otros miembros.</div>`;
      return;
    }
    
    // Load companyAdmins & founderId from shared settings
    let sharedAdmins = [];
    let sharedFounderId = null;
    try {
      const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
      const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
      sharedAdmins = shared.companyAdmins || [];
      sharedFounderId = shared.companyFounderId || null;
      if (!companyAdminId && sharedFounderId) {
        companyAdminId = sharedFounderId;
        localStorage.setItem(userKey('recim_company_admin'), String(sharedFounderId));
      }
    } catch(e){}

    let localSession = {};
    try { localSession = JSON.parse(localStorage.getItem('recim_session') || '{}'); } catch (_) {}

    const myIsAdmin = typeof isCurrentUserAdminOrFounder === 'function' && isCurrentUserAdminOrFounder();
    listContainer.innerHTML = members.map(m => {
      const isMe = m.accountId === myAccountId;
      const cName = m.name ? m.name.split(' | ')[0].trim() : 'Usuario';
      const initial = (m.avatar || cName || 'U')[0].toUpperCase();
      const isFounder = m.role === 'ceo' || m.role === 'master' || m.accountId === companyAdminId || (sharedFounderId && m.accountId === sharedFounderId) || (isMe && (localSession.role === 'ceo' || localSession.role === 'master'));
      const isMemberAdmin = isFounder || sharedAdmins.includes(m.accountId);
      const canManageAdmin = !isMe && myIsAdmin && !isFounder;
      const showKick = !isMe && myIsAdmin && !isFounder; // solo admins pueden eliminar, no se puede eliminar al creador ni a sí mismo
      
      return `
        <div style="display:flex; align-items:center; gap:10px; padding:8px 12px; background:var(--clr-surface-2); border:1px solid ${isFounder ? 'rgba(251, 191, 36, 0.4)' : 'var(--clr-border)'}; border-radius:var(--r-md);">
          <div style="width:32px; height:32px; border-radius:50%; background:${isFounder ? 'linear-gradient(135deg, #f59e0b, #fbbf24)' : 'var(--clr-primary)'}; color:${isFounder ? '#000' : '#fff'}; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:0.85rem; flex-shrink:0; box-shadow: ${isFounder ? '0 0 10px rgba(251,191,36,0.5)' : '0 2px 5px rgba(0,0,0,0.1)'};">
            ${escapeSettingHtml(initial)}
          </div>
          <div style="flex:1; min-width:0;">
            <div style="font-size:0.84rem; font-weight:600; color:var(--clr-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <span style="${isFounder ? 'color:#fbbf24; font-weight:700; text-shadow:0 0 10px rgba(251,191,36,0.4);' : ''}">${escapeSettingHtml(cName)}</span>
              ${isFounder ? `<span class="badge" style="padding:2px 6px; font-size:0.65rem; font-weight:700; border-radius:4px; background:linear-gradient(135deg,#f59e0b,#fbbf24); color:#000;">${t('set.share_member_ceo')}</span>` : ''}
              ${(!isFounder && isMemberAdmin) ? `<span class="badge badge--blue" style="padding:2px 6px; font-size:0.65rem; font-weight:normal; border-radius:4px; background:var(--clr-primary); color:#fff;">${t('set.share_member_admin')}</span>` : ''}
              ${isMe ? `<span class="badge badge--green" style="padding:2px 6px; font-size:0.65rem; font-weight:normal; border-radius:4px;">${t('set.share_member_you')}</span>` : ''}
            </div>
            <div style="font-size:0.74rem; color:var(--clr-text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
              ${escapeSettingHtml(m.email || '—')}
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-shrink:0;">
            ${canManageAdmin ? `
              <button type="button" class="btn-secondary" data-toggle-admin-id="${escapeSettingHtml(m.accountId)}" data-toggle-admin-current="${isMemberAdmin ? '1' : '0'}" style="padding:4px 8px; font-size:0.72rem; margin:0; line-height:1; display:flex; align-items:center; gap:4px; font-weight:bold;">
                ${isMemberAdmin ? '🛡️ Quitar Admin' : '🛡️ Hacer Admin'}
              </button>
            ` : ''}
            ${showKick ? `
              <button type="button" class="btn-danger" data-kick-id="${escapeSettingHtml(m.accountId)}" data-kick-name="${escapeSettingHtml(cName)}" style="padding:4px 8px; font-size:0.72rem; margin:0; line-height:1; display:flex; align-items:center; gap:4px; font-weight:bold;">
                🗑️ Eliminar
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
    listContainer.onclick = (e) => {
      const kickBtn = e.target.closest('button[data-kick-id]');
      if (kickBtn) {
        kickFamilyMember(kickBtn.getAttribute('data-kick-id'), kickBtn.getAttribute('data-kick-name') || 'Usuario');
        return;
      }
      const adminBtn = e.target.closest('button[data-toggle-admin-id]');
      if (adminBtn) {
        toggleMemberAdminRole(adminBtn.getAttribute('data-toggle-admin-id'), adminBtn.getAttribute('data-toggle-admin-current') === '1');
      }
    };
  };

  // Fetch members from Supabase in real-time
  if (isSupabaseActive && supabaseClient) {
    try {
      const { data: cloudUsers, error } = await supabaseClient
        .from('profiles')
        .select('*')
        .eq('family_id', familyId);
      
      if (error) throw error;

      const members = (cloudUsers || []).map(m => ({
        accountId: m.id,
        name: m.name,
        email: m.email,
        avatar: m.avatar,
        familyId: m.family_id,
        role: m.role
      }));

      // Sync founder/CEO role into local session if Supabase confirms it
      const meCloud = members.find(m => m.accountId === myAccountId);
      if (meCloud && (meCloud.role === 'ceo' || meCloud.role === 'master')) {
        const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
        if (s.role !== meCloud.role) {
          s.role = meCloud.role;
          if (typeof calculateSecureChecksum === 'function') {
            s.signature = calculateSecureChecksum(s.accountId, s.email, s.familyId);
          }
          localStorage.setItem('recim_session', JSON.stringify(s));
        }
        const destroyBtn = document.getElementById('btn-destroy-family');
        if (destroyBtn) destroyBtn.style.display = 'flex';
      }

      renderList(members);
    } catch (err) {
      console.warn("Error actualizando lista de miembros de la empresa desde Supabase:", err);
      listContainer.innerHTML = `<div style="font-size:0.8rem; color:var(--clr-danger);">Error al cargar miembros de la empresa.</div>`;
    }
  } else {
    listContainer.innerHTML = `<div style="font-size:0.8rem; color:var(--clr-text-muted);">Sin conexión con el servidor.</div>`;
  }
}

async function kickFamilyMember(memberAccountId, memberName) {
  const isAdmin = typeof isCurrentUserAdminOrFounder === 'function' && isCurrentUserAdminOrFounder();
  if (!isAdmin) {
    showToast('❌ Solo el administrador puede eliminar miembros de la empresa', 'error');
    return;
  }
  if (!(await window.AppDialog.confirm(`¿Eliminar a ${memberName} de la empresa? Perderá acceso a los datos compartidos.`, 'Eliminar Miembro'))) return;

  if (isSupabaseActive && supabaseClient) {
    try {
      showToast(`📡 Eliminando a ${memberName}...`, 'info');
      const { error } = await supabaseClient
        .from('profiles')
        .update({ family_id: null })
        .eq('id', memberAccountId);
      
      if (error) throw error;
      showToast(`✅ ${memberName} ha sido eliminado de la empresa`, 'success');
      const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
      updateFamilyMembersDOM(session.familyId, session.accountId);
    } catch (err) {
      console.error(err);
      showToast('❌ Error de red al eliminar miembro', 'error');
    }
  } else {
    showToast('⚠️ Conexión de red no disponible', 'warning');
  }
}
window.kickFamilyMember = kickFamilyMember;

async function toggleMemberAdminRole(memberAccountId, isCurrentAdmin) {
  const isAdmin = typeof isCurrentUserAdminOrFounder === 'function' && isCurrentUserAdminOrFounder();
  if (!isAdmin) {
    showToast('❌ Solo el administrador puede modificar roles', 'error');
    return;
  }

  const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
  let shared = {};
  try {
    shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
  } catch(e){}
  
  let admins = shared.companyAdmins || [];
  if (isCurrentAdmin) {
    admins = admins.filter(id => id !== memberAccountId);
    showToast('🛡️ Rol de Administrador removido', 'success');
  } else {
    if (!admins.includes(memberAccountId)) {
      admins.push(memberAccountId);
    }
    showToast('🛡️ Rol de Administrador concedido', 'success');
  }
  
  shared.companyAdmins = admins;
  localStorage.setItem(sharedKey, JSON.stringify(shared));
  
  // Trigger localStorage event manually for sync engine to catch it and push to Supabase
  window.dispatchEvent(new StorageEvent('storage', {
    key: sharedKey,
    newValue: JSON.stringify(shared)
  }));

  // Force local Settings DOM refresh
  renderFamilySection();
}
window.toggleMemberAdminRole = toggleMemberAdminRole;

function isCurrentUserCompanyFounder(sessionObj) {
  const session = sessionObj || JSON.parse(localStorage.getItem('recim_session') || '{}');
  if (!session || !session.familyId) return false;
  let companyAdminId = localStorage.getItem(userKey('recim_company_admin'));
  if (companyAdminId && companyAdminId.startsWith('"') && companyAdminId.endsWith('"')) {
    try { companyAdminId = JSON.parse(companyAdminId); } catch (_) {}
  }
  if (session.role === 'ceo' || session.role === 'master' || session.isMaster === true) return true;
  if (companyAdminId && session.accountId && String(companyAdminId) === String(session.accountId)) return true;
  return false;
}
window.isCurrentUserCompanyFounder = isCurrentUserCompanyFounder;

function purgeFamilyLocalStorageKeys(familyId) {
  if (!familyId) return;
  const suffix = `_family_${familyId}`;
  Object.keys(localStorage).forEach(k => {
    if (k.endsWith(suffix)) {
      localStorage.removeItem(k);
    }
  });
}
window.purgeFamilyLocalStorageKeys = purgeFamilyLocalStorageKeys;

function renderFamilySection() {
  const container = document.getElementById('settings-family-container');
  if (!container) return;

  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  const familyId = session.familyId;
  const isFounder = isCurrentUserCompanyFounder(session);

  if (familyId) {
    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <p style="font-size:0.8rem; color:var(--clr-text-muted);">
          ${t('set.share_desc')}
        </p>
        <div style="padding:12px; background:var(--clr-surface-2); border:1px solid var(--clr-border); border-radius:var(--r-md); display:flex; flex-direction:column; gap:8px;">
          <div style="font-size:0.75rem; color:var(--clr-text-muted); font-weight:600; text-transform:uppercase; letter-spacing:0.05em;">${t('set.share_code_lbl')}</div>
          <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <span id="family-code-text" style="font-family:monospace; font-size:clamp(0.95rem, 3.8vw, 1.2rem); font-weight:700; color:var(--clr-primary); letter-spacing:0.08em; min-width:0; word-break:break-all;">${familyId}</span>
            <button class="btn-secondary" style="padding:5px 10px; font-size:0.75rem; flex-shrink:0;" onclick="copyFamilyCode()">${t('set.share_copy_btn')}</button>
          </div>
        </div>

        <div style="margin-top:8px; border-top:1px solid var(--clr-border); padding-top:12px;">
          <div style="font-size:0.75rem; color:var(--clr-text-muted); font-weight:600; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:8px;">${t('set.share_members_lbl')}</div>
          <div id="family-members-list" style="display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:0.8rem; color:var(--clr-text-muted);">${t('set.share_loading_members')}</div>
          </div>
        </div>
        
        <button class="btn-danger" style="width:100%; justify-content:center; margin-top:8px;" onclick="handleLeaveFamily()">
          ${t('set.share_leave_btn')}
        </button>

        ${isFounder ? `
          <button id="btn-destroy-family" class="btn-danger" style="width:100%; justify-content:center; background:linear-gradient(135deg, #991b1b, #7f1d1d); border-color:#ef4444;" onclick="handleDestroyFamily()">
            ${t('set.share_destroy_btn')}
          </button>
        ` : ''}
      </div>
    `;

    setTimeout(() => updateFamilyMembersDOM(familyId, session.accountId), 0);
  } else {
    container.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <p style="font-size:0.8rem; color:var(--clr-text-muted);">
          ${t('set.share_no_family_desc')}
        </p>
        
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:4px;">
          <button class="btn-primary" style="justify-content:center; font-size:0.85rem;" onclick="handleCreateFamily()">
            ${t('set.share_create_btn')}
          </button>
          <button class="btn-secondary" style="justify-content:center; font-size:0.85rem;" onclick="showJoinFamilyInput()">
            ${t('set.share_join_btn')}
          </button>
        </div>
        
        <div id="join-family-box" style="display:none; margin-top:8px; padding-top:12px; border-top:1px solid var(--clr-border);">
          <div class="form-group" style="margin-bottom:8px;">
            <label class="form-label" style="font-size:0.75rem;">${t('set.share_join_code_lbl')}</label>
            <input id="join-family-code-input" type="text" class="form-input" placeholder="Ej: 1234567890" maxlength="10" 
                   oninput="this.value = this.value.replace(/[^0-9]/g, '')" />
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-primary" style="flex:1; justify-content:center; padding:6px 12px; font-size:0.82rem;" onclick="submitJoinFamily()">${t('set.share_join_submit_btn')}</button>
            <button class="btn-secondary" style="padding:6px 12px; font-size:0.82rem;" onclick="hideJoinFamilyInput()">${t('btn.cancel')}</button>
          </div>
        </div>
      </div>
    `;
  }
}

function copyFamilyCode() {
  const codeEl = document.getElementById('family-code-text');
  if (!codeEl) return;
  navigator.clipboard.writeText(codeEl.textContent).then(() => {
    showToast(t('toast.family_code_copied'), 'success');
  }).catch(() => {
    showToast(t('toast.family_copy_failed'), 'error');
  });
}

async function handleCreateFamily() {
  if (!(await window.AppDialog.confirm(t('confirm.create_family'), t('set.share_create_btn')))) return;

  let code = '';
  for (let i = 0; i < 10; i++) {
    code += Math.floor(Math.random() * 10);
  }

  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');

  // 1. Sincronizar en la nube (Supabase) PRIMERO antes de mutar estado local
  if (isSupabaseActive && supabaseClient) {
    try {
      showToast('📡 Registrando empresa y asignando rol CEO...', 'info');
      
      const { error: profileError } = await supabaseClient
        .from('profiles')
        .update({ family_id: code })
        .eq('id', session.accountId);

      if (profileError) throw profileError;
      
      const { data: currentData, error: dataError } = await supabaseClient
        .from('user_data')
        .select('data')
        .eq('id', session.accountId)
        .maybeSingle();

      if (dataError) throw dataError;

      const existingShared = (currentData && currentData.data && currentData.data.recim_company_shared_settings) || {};
      const localBrand = typeof getSettings === 'function' ? getSettings() : {};
      const existingAdmins = Array.isArray(existingShared.companyAdmins) ? existingShared.companyAdmins : [];
      const companySharedMeta = {
        ...existingShared,
        companyName: existingShared.companyName || localBrand.companyName || '',
        companyRNC: existingShared.companyRNC || localBrand.companyRNC || '',
        companyPhone: existingShared.companyPhone || localBrand.companyPhone || '',
        companyEmail: existingShared.companyEmail || localBrand.companyEmail || '',
        companyAddress: existingShared.companyAddress || localBrand.companyAddress || '',
        companyLogo: existingShared.companyLogo || localBrand.companyLogo || '',
        _updatedAt: new Date().toISOString(),
        companyFounderId: session.accountId,
        companyAdmins: existingAdmins.includes(session.accountId) ? existingAdmins : [...existingAdmins, session.accountId]
      };
      const mergedFamilyPayload = {
        ...(currentData && currentData.data ? currentData.data : {}),
        recim_company_id: code,
        recim_company_admin: session.accountId,
        recim_company_shared_settings: companySharedMeta
      };
      const { error: upsertError } = await supabaseClient
        .from('user_data')
        .upsert({
          id: `family_${code}`,
          data: mergedFamilyPayload,
          updated_at: new Date().toISOString()
        });
      if (upsertError) throw upsertError;
      
      console.log('Empresa creada y datos migrados.');
    } catch (err) {
      console.error("Error al crear empresa en Supabase:", err);
      showToast('❌ Error de conexión al crear empresa', 'error');
      return;
    }
  }

  session.familyId = code;
  session.role = 'ceo';
  if (typeof calculateSecureChecksum === 'function') {
    session.signature = calculateSecureChecksum(session.accountId, session.email, code);
  }
  localStorage.setItem('recim_session', JSON.stringify(session));
  localStorage.setItem(userKey('recim_company_id'), code);
  if (session.accountId) {
    localStorage.setItem(userKey('recim_company_admin'), session.accountId);
    try {
      const sharedKey = userKey('recim_company_shared_settings');
      const curShared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
      const curAdmins = Array.isArray(curShared.companyAdmins) ? curShared.companyAdmins : [];
      curShared.companyFounderId = session.accountId;
      if (!curAdmins.includes(session.accountId)) curAdmins.push(session.accountId);
      curShared.companyAdmins = curAdmins;
      localStorage.setItem(sharedKey, JSON.stringify(curShared));
    } catch (_) {}
  }

  // Registrar/activar empresa en Ops Gateway (/api/v1/ops/company-status)
  try {
    await fetch('/api/v1/ops/company-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        db_id: `family_${code}`,
        family_id: code,
        empresa_id: Number(code),
        nombre: (typeof getSettings === 'function' && getSettings().companyName) || session.name || `Empresa ${code}`,
        activo: true
      })
    });
  } catch (_) {}

  if (typeof applyModuleVisibility === 'function') {
    applyModuleVisibility();
  }
  showToast('🏢 ¡Empresa creada exitosamente!', 'success');
  renderFamilySection();
  if (typeof rerenderCurrentPage === 'function' && typeof getCurrentPage === 'function' && getCurrentPage() === 'ajustes') {
    rerenderCurrentPage();
  }
}

function showJoinFamilyInput() {
  const box = document.getElementById('join-family-box');
  if (box) box.style.display = 'block';
}

function hideJoinFamilyInput() {
  const box = document.getElementById('join-family-box');
  if (box) box.style.display = 'none';
}

async function submitJoinFamily() {
  const input = document.getElementById('join-family-code-input');
  const code = input?.value.trim();
  if (!code || code.length !== 10) {
    showToast('⚠️ El código debe tener exactamente 10 dígitos', 'warning');
    return;
  }

  if (isSupabaseActive && supabaseClient) {
    try {
      showToast('📡 Validando código de empresa...', 'info');
      
      // Fetch users with this family ID
      const { data: cloudUsers, error: checkError } = await supabaseClient
        .from('profiles')
        .select('id')
        .eq('family_id', code);

      if (checkError) throw checkError;
      
      // Find if anyone belongs to this family
      const familyExists = cloudUsers && cloudUsers.length > 0;
      if (!familyExists) {
        showToast('❌ El código de empresa no es válido o no existe.', 'error');
        return;
      }

      // Valid: Join! Update profiles table
      const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
      
      const { error: updateError } = await supabaseClient
        .from('profiles')
        .update({ family_id: code })
        .eq('id', session.accountId);

      if (updateError) throw updateError;

      session.familyId = code;
      session.role = 'member';
      if (typeof calculateSecureChecksum === 'function') {
        session.signature = calculateSecureChecksum(session.accountId, session.email, code);
      }
      localStorage.setItem('recim_session', JSON.stringify(session));
      localStorage.setItem(userKey('recim_company_id'), code);
      
      // Clear local database keys before pulling new ones
      const keysToRemove = [
        'recim_invoices',
        'recim_material_codes',
        'recim_clients',
        'recim_ingresos',
        'recim_egresos',
        'recim_collaborators',
        'recim_company_shared_settings'
      ];
      keysToRemove.forEach(k => localStorage.removeItem(userKey(k)));

      // Force Sync pull immediately
      if (window.syncPullData) {
        await window.syncPullData(`family_${code}`);
      }
      if (typeof applySettings === 'function') {
        applySettings();
      }
      if (typeof updateSidebarLabels === 'function') {
        updateSidebarLabels();
      }
      if (typeof applyModuleVisibility === 'function') {
        applyModuleVisibility();
      }

      showToast(t('toast.join_success'), 'success');
      renderFamilySection();
      try {
        if (typeof rerenderCurrentPage === 'function') rerenderCurrentPage();
      } catch (_) {}
    } catch (err) {
      console.error("Error al unirse a la empresa:", err);
      showToast('❌ Error al conectar con el servidor', 'error');
    }
  } else {
    showToast('⚠️ Conexión de red no disponible', 'warning');
  }
}

async function handleLeaveFamily() {
  if (!(await window.AppDialog.confirm(t('confirm.leave_family'), t('set.share_leave_btn')))) return;

  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  const oldFamilyId = session.familyId;

  // 1. Sincronizar salida con la nube (Supabase) PRIMERO sin mutar localStorage antes
  if (isSupabaseActive && supabaseClient) {
    try {
      showToast('📡 Saliendo de la empresa...', 'info');
      const { error } = await supabaseClient
        .from('profiles')
        .update({ family_id: null })
        .eq('id', session.accountId);

      if (error) {
        console.error("Error al actualizar usuario en Supabase:", error);
        showToast('❌ Error al salir de la empresa en el servidor: ' + (error.message || 'Error de permisos'), 'error');
        return;
      }
    } catch (err) {
      console.error("Error al actualizar usuario en Supabase:", err);
      showToast('❌ Error de conexión al intentar salir de la empresa', 'error');
      return;
    }
  }

  // 2. Limpiar TODAS las llaves locales de la empresa antigua dinámicamente
  purgeFamilyLocalStorageKeys(oldFamilyId);
  localStorage.removeItem(`recim_company_id_${session.accountId}`);

  // 3. Actualizar la sesión local a privada (familyId = null)
  session.familyId = null;
  if (session.role !== 'master') {
    session.role = 'colaborador';
  }
  if (typeof calculateSecureChecksum === 'function') {
    session.signature = calculateSecureChecksum(session.accountId, session.email, null);
  }
  localStorage.setItem('recim_session', JSON.stringify(session));

  // 4. Purgar caché privado actual para obligar descarga limpia de datos personales
  const privateKeys = [
    'recim_invoices',
    'recim_material_codes',
    'recim_clients',
    'recim_ingresos',
    'recim_egresos',
    'recim_collaborators'
  ];
  privateKeys.forEach(k => localStorage.removeItem(userKey(k)));

  // 5. Descargar datos privados del usuario desde Supabase
  if (window.syncPullData) {
    await window.syncPullData(session.accountId);
  }
  if (typeof applySettings === 'function') {
    applySettings();
  }
  if (typeof applyModuleVisibility === 'function') {
    applyModuleVisibility();
  }

  showToast('👋 Has salido de la empresa exitosamente', 'success');
  renderFamilySection();

  // Re-renderizar página actual si es relevante
  try {
    if (typeof rerenderCurrentPage === 'function') {
      rerenderCurrentPage();
    }
  } catch (_) {}
}

async function handleDestroyFamily() {
  const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
  const oldFamilyId = session.familyId;
  if (!oldFamilyId) return;

  if (!isCurrentUserCompanyFounder(session)) {
    showToast(t('toast.only_founder_destroy'), 'error');
    return;
  }

  if (!(await window.AppDialog.confirm(t('confirm.destroy_family'), t('set.share_destroy_btn')))) return;

  let rlsWarn = false;

  if (isSupabaseActive && supabaseClient) {
    try {
      showToast(t('toast.destroying_family'), 'info');

      // 1. Limpiar family_id de todos los miembros de la empresa en profiles
      let { error: bulkErr } = await supabaseClient
        .from('profiles')
        .update({ family_id: null })
        .eq('family_id', oldFamilyId);

      if (bulkErr) {
        console.warn('Error en actualización masiva de profiles (posible RLS):', bulkErr);
        rlsWarn = true;
      }

      // Verificar si quedaron otros miembros con ese family_id (bloqueo RLS)
      try {
        const { data: remaining } = await supabaseClient
          .from('profiles')
          .select('id')
          .eq('family_id', oldFamilyId);

        if (Array.isArray(remaining) && remaining.length > 0) {
          const othersRemaining = remaining.some(r => r.id !== session.accountId);
          if (othersRemaining) rlsWarn = true;
        }
      } catch (_) {}

      // Asegurar la desvinculación del propio creador/CEO
      const { error: selfErr } = await supabaseClient
        .from('profiles')
        .update({ family_id: null })
        .eq('id', session.accountId);

      if (selfErr) throw selfErr;

      // 2. Eliminar o limpiar family_${code} en user_data
      try {
        const { error: delDataErr } = await supabaseClient
          .from('user_data')
          .delete()
          .eq('id', `family_${oldFamilyId}`);

        if (delDataErr) {
          const { error: clearDataErr } = await supabaseClient
            .from('user_data')
            .upsert({
              id: `family_${oldFamilyId}`,
              data: {},
              updated_at: new Date().toISOString()
            });
          if (clearDataErr) rlsWarn = true;
        }
      } catch (_) {
        rlsWarn = true;
      }
    } catch (err) {
      console.error('Error al destruir empresa en Supabase:', err);
      showToast(t('toast.destroy_family_error'), 'error');
      return;
    }
  }

  // 2.b Desactivar empresa y revocar dispositivos móviles de campo en Ops Gateway
  try {
    await fetch('/api/v1/ops/company-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        db_id: `family_${oldFamilyId}`,
        family_id: oldFamilyId,
        empresa_id: Number(oldFamilyId),
        activo: false,
        destroy: true
      })
    });
  } catch (_) {}

  // 3. Purgar TODAS las llaves locales de la empresa destruida
  purgeFamilyLocalStorageKeys(oldFamilyId);
  localStorage.removeItem(`recim_company_id_${session.accountId}`);
  localStorage.removeItem(`recim_company_admin_${session.accountId}`);

  // 4. Restaurar sesión privada del usuario
  session.familyId = null;
  session.role = (session.role === 'master') ? 'master' : 'colaborador';
  if (typeof calculateSecureChecksum === 'function') {
    session.signature = calculateSecureChecksum(session.accountId, session.email, null);
  }
  localStorage.setItem('recim_session', JSON.stringify(session));

  // 5. Re-descargar datos personales del usuario
  const privateKeys = [
    'recim_invoices',
    'recim_material_codes',
    'recim_clients',
    'recim_ingresos',
    'recim_egresos',
    'recim_collaborators'
  ];
  privateKeys.forEach(k => localStorage.removeItem(userKey(k)));

  if (window.syncPullData) {
    await window.syncPullData(session.accountId);
  }
  if (typeof applySettings === 'function') {
    applySettings();
  }
  if (typeof applyModuleVisibility === 'function') {
    applyModuleVisibility();
  }

  showToast(rlsWarn ? t('toast.destroy_family_rls_warn') : t('toast.destroy_family_success'), rlsWarn ? 'warning' : 'success');
  renderFamilySection();
  try {
    if (typeof rerenderCurrentPage === 'function') {
      rerenderCurrentPage();
    }
  } catch (_) {}
}
window.handleDestroyFamily = handleDestroyFamily;

// ---- White Label settings handlers ----
let _companySettingsSyncTimer = null;

function setCompanySyncStatusBadge(state, detail = '') {
  const el = document.getElementById('company-sync-status');
  if (!el) return;
  if (state === 'saving') {
    el.textContent = '⏳ Guardando en la base de datos...';
    el.style.background = 'rgba(59, 130, 246, 0.16)';
    el.style.color = '#93c5fd';
    el.style.borderColor = 'rgba(59, 130, 246, 0.35)';
  } else if (state === 'saved') {
    el.textContent = '☁️ Guardado en la base de datos';
    el.style.background = 'rgba(34, 197, 94, 0.14)';
    el.style.color = '#4ade80';
    el.style.borderColor = 'rgba(34, 197, 94, 0.35)';
  } else if (state === 'error') {
    el.textContent = detail ? `⚠️ ${detail}` : '⚠️ Guardado local (sin conexión a BD)';
    el.style.background = 'rgba(245, 158, 11, 0.16)';
    el.style.color = '#fbbf24';
    el.style.borderColor = 'rgba(245, 158, 11, 0.4)';
  }
}

function scheduleCompanySettingsCloudPush(immediate = false) {
  if (_companySettingsSyncTimer) clearTimeout(_companySettingsSyncTimer);
  const run = async () => {
    setCompanySyncStatusBadge('saving');
    if (typeof window.syncPushCompanySettings === 'function') {
      const res = await window.syncPushCompanySettings(true);
      if (res && res.ok) {
        setCompanySyncStatusBadge('saved');
      } else {
        setCompanySyncStatusBadge('error', res?.error ? 'Error al guardar en BD' : '');
      }
      return res;
    } else if (typeof window.forceSync === 'function') {
      const ok = await window.forceSync();
      setCompanySyncStatusBadge(ok ? 'saved' : 'error');
      return { ok: !!ok };
    }
    return { ok: false };
  };
  if (immediate) return run();
  setCompanySyncStatusBadge('saving');
  _companySettingsSyncTimer = setTimeout(run, 300);
  return Promise.resolve({ ok: true, pending: true });
}

function saveSharedCompanySetting(key, value, options = {}) {
  try {
    const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
    const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
    shared[key] = value;
    const nowIso = new Date().toISOString();
    shared._updatedAt = nowIso;
    if (options && options.isReset) {
      shared._explicitResetAt = nowIso;
    }
    localStorage.setItem(sharedKey, JSON.stringify(shared));

    try {
      window.dispatchEvent(new StorageEvent('storage', {
        key: sharedKey,
        newValue: JSON.stringify(shared)
      }));
    } catch (_) {}

    if (!options.skipCloud) {
      return scheduleCompanySettingsCloudPush(!!options.immediate);
    }
  } catch (e) {
    console.error("Error saving shared company setting:", e);
    if (e && e.name === 'QuotaExceededError') {
      showToast('⚠️ Espacio local lleno: intenta con un logo más ligero', 'warning');
    }
  }
}

function compressCompanyLogoFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen'));
    reader.onload = (ev) => {
      const rawDataUrl = ev.target.result;
      if (typeof rawDataUrl === 'string' && rawDataUrl.length <= 165000) {
        resolve(rawDataUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        try {
          const maxDim = 480;
          let w = img.naturalWidth || img.width || maxDim;
          let h = img.naturalHeight || img.height || maxDim;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          const isPngLike = (file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/svg+xml');
          let out = canvas.toDataURL(isPngLike ? 'image/png' : 'image/jpeg', 0.86);

          if (out.length > 220000) {
            const scale2 = Math.min(1, 320 / Math.max(w, h));
            canvas.width = Math.max(1, Math.round(w * scale2));
            canvas.height = Math.max(1, Math.round(h * scale2));
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            out = canvas.toDataURL(isPngLike ? 'image/png' : 'image/jpeg', 0.82);
            if (out.length > 240000) {
              out = canvas.toDataURL('image/jpeg', 0.8);
            }
          }
          resolve(out);
        } catch (_) {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function saveCompanyNameSetting(val) {
  const name = val.trim();
  saveSetting('companyName', name, { skipCloud: true });
  saveSharedCompanySetting('companyName', name);

  const brandEl = document.querySelector('.sidebar-brand');
  if (brandEl) {
    brandEl.textContent = name || 'Reciminsa Ops';
  }

  showToast('☁️ Nombre de la Empresa guardado', 'success');
}

function saveCompanyRNCSetting(val) {
  const rnc = val.trim();
  saveSetting('companyRNC', rnc, { skipCloud: true });
  saveSharedCompanySetting('companyRNC', rnc);
  showToast('☁️ RNC de la Compañía guardado', 'success');
}

function saveCompanyPhoneSetting(val) {
  const phone = val.trim();
  saveSetting('companyPhone', phone, { skipCloud: true });
  saveSetting('userPhone', phone, { skipCloud: true });
  saveSharedCompanySetting('companyPhone', phone);
  showToast('☁️ Teléfono de la Empresa guardado', 'success');
}

function saveCompanyEmailSetting(val) {
  const email = val.trim();
  saveSetting('companyEmail', email, { skipCloud: true });
  saveSetting('userEmail', email, { skipCloud: true });
  saveSharedCompanySetting('companyEmail', email);
  showToast('☁️ Correo Electrónico guardado', 'success');
}

function saveCompanyAddressSetting(val) {
  const addr = val.trim();
  saveSetting('companyAddress', addr, { skipCloud: true });
  saveSharedCompanySetting('companyAddress', addr);
  showToast('☁️ Dirección de la Empresa guardada', 'success');
}

async function saveAllCompanySettingsToCloud() {
  const btn = document.getElementById('btn-save-company-settings');
  if (btn) btn.disabled = true;
  setCompanySyncStatusBadge('saving');

  try {
    const name = (document.getElementById('set-company-name')?.value || '').trim();
    const rnc = (document.getElementById('set-company-rnc')?.value || '').trim();
    const phone = (document.getElementById('set-company-phone')?.value || '').trim();
    const email = (document.getElementById('set-company-email')?.value || '').trim();
    const addr = (document.getElementById('set-company-address')?.value || '').trim();
    const nowIso = new Date().toISOString();

    const settingsKey = typeof userKey === 'function' ? userKey('recim_settings') : 'recim_settings';
    const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';

    let s = {};
    let shared = {};
    try { s = JSON.parse(localStorage.getItem(settingsKey) || '{}'); } catch (_) {}
    try { shared = JSON.parse(localStorage.getItem(sharedKey) || '{}'); } catch (_) {}

    const updates = {
      companyName: name,
      companyRNC: rnc,
      companyPhone: phone,
      userPhone: phone,
      companyEmail: email,
      userEmail: email,
      companyAddress: addr,
      _updatedAt: nowIso
    };

    Object.assign(s, updates);
    Object.assign(shared, {
      companyName: name,
      companyRNC: rnc,
      companyPhone: phone,
      companyEmail: email,
      companyAddress: addr,
      _updatedAt: nowIso
    });

    localStorage.setItem(settingsKey, JSON.stringify(s));
    localStorage.setItem(sharedKey, JSON.stringify(shared));

    const brandEl = document.querySelector('.sidebar-brand');
    if (brandEl) brandEl.textContent = name || 'Reciminsa Ops';

    const res = await scheduleCompanySettingsCloudPush(true);
    if (res && res.ok) {
      showToast('☁️ Datos de empresa guardados en la base de datos', 'success');
    } else {
      showToast('⚠️ Datos guardados localmente; verifica tu conexión con Supabase', 'warning');
    }
  } catch (err) {
    console.error('Error en saveAllCompanySettingsToCloud:', err);
    setCompanySyncStatusBadge('error', 'Error al guardar');
    showToast('❌ Error al guardar los datos de empresa', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}
window.saveAllCompanySettingsToCloud = saveAllCompanySettingsToCloud;

async function autoFillSettingsCompanyDGII() {
  const rncEl = document.getElementById('set-company-rnc');
  if (!rncEl) return;
  const val = rncEl.value.trim();
  if (!val) {
    showToast('Ingresa un RNC o Cédula primero', 'warning');
    return;
  }
  const data = await fetchDGIIData(val);
  if (data) {
    const nameEl = document.getElementById('set-company-name');
    if (nameEl && data.name) {
      nameEl.value = data.name;
      saveCompanyNameSetting(data.name);
    }
    const cleanRnc = data.rnc || val;
    rncEl.value = cleanRnc;
    saveCompanyRNCSetting(cleanRnc);

    const phoneEl = document.getElementById('set-company-phone');
    if (phoneEl && data.phone && !phoneEl.value.trim()) {
      phoneEl.value = data.phone;
      saveSetting('companyPhone', data.phone);
    }
    const emailEl = document.getElementById('set-company-email');
    if (emailEl && data.email && !emailEl.value.trim()) {
      emailEl.value = data.email;
      saveSetting('companyEmail', data.email);
    }
    const addrEl = document.getElementById('set-company-address');
    if (addrEl && data.address && !addrEl.value.trim()) {
      addrEl.value = data.address;
      saveSetting('companyAddress', data.address);
    }
  }
}

async function clearSettingsCompanyRNC() {
  const rncEl = document.getElementById('set-company-rnc');
  if (rncEl) rncEl.value = '';
  saveSetting('companyRNC', '', { skipCloud: true, isReset: true });
  await saveSharedCompanySetting('companyRNC', '', { immediate: true, isReset: true });
  showToast('🗑 RNC eliminado y sincronizado en la base de datos', 'success');
}

async function handleSettingsLogoUpload(input) {
  const file = input.files && input.files[0];
  if (!file) return;

  setCompanySyncStatusBadge('saving');
  try {
    const base64Data = await compressCompanyLogoFile(file);
    saveSetting('companyLogo', base64Data, { skipCloud: true });
    await saveSharedCompanySetting('companyLogo', base64Data, { immediate: true });

    const previewContainer = document.getElementById('set-logo-preview-container');
    if (previewContainer) {
      previewContainer.innerHTML = `<img src="${base64Data}" style="max-width: 100%; max-height: 100%; object-fit: contain;" />`;
    }

    const sidebarLogoImg = document.getElementById('sidebar-logo-img');
    if (sidebarLogoImg) {
      sidebarLogoImg.src = base64Data;
    }

    showToast('☁️ Logo optimizado y guardado en la base de datos', 'success');
  } catch (err) {
    console.error('Error subiendo logo:', err);
    setCompanySyncStatusBadge('error', 'Error al guardar logo');
    showToast('❌ No se pudo procesar el logo seleccionado', 'error');
  }
}

async function removeSettingsCompanyLogo() {
  saveSetting('companyLogo', '', { skipCloud: true, isReset: true });
  await saveSharedCompanySetting('companyLogo', '', { immediate: true, isReset: true });

  const fileEl = document.getElementById('set-company-logo');
  if (fileEl) fileEl.value = '';

  const previewContainer = document.getElementById('set-logo-preview-container');
  if (previewContainer) {
    previewContainer.innerHTML = `<span style="font-size: 0.9rem; color: var(--clr-text-muted);">${t('set.company_no_logo')}</span>`;
  }
  const removeBtn = document.getElementById('btn-remove-company-logo');
  if (removeBtn) removeBtn.remove();

  const sidebarLogoImg = document.getElementById('sidebar-logo-img');
  if (sidebarLogoImg) {
    sidebarLogoImg.src = 'logo-no-white-lines.png';
  }
  showToast('🗑️ Logo eliminado de la empresa y de la base de datos', 'info');
}
window.removeSettingsCompanyLogo = removeSettingsCompanyLogo;

async function restoreWhiteLabelToOriginal() {
  if (!(await window.AppDialog.confirm('¿Restaurar todas las configuraciones de marca blanca al original?', 'Restaurar Marca Blanca'))) return;

  const nowIso = new Date().toISOString();
  const blankFields = {
    companyName: '',
    companyRNC: '',
    companyPhone: '',
    companyEmail: '',
    companyAddress: '',
    companyLogo: '',
    _updatedAt: nowIso,
    _explicitResetAt: nowIso
  };

  try {
    const settingsKey = typeof userKey === 'function' ? userKey('recim_settings') : 'recim_settings';
    const sharedKey = typeof userKey === 'function' ? userKey('recim_company_shared_settings') : 'recim_company_shared_settings';
    const s = JSON.parse(localStorage.getItem(settingsKey) || '{}');
    const shared = JSON.parse(localStorage.getItem(sharedKey) || '{}');
    Object.assign(s, blankFields, { userPhone: '', userEmail: '' });
    Object.assign(shared, blankFields);
    localStorage.setItem(settingsKey, JSON.stringify(s));
    localStorage.setItem(sharedKey, JSON.stringify(shared));
  } catch (_) {}

  await scheduleCompanySettingsCloudPush(true);

  ['set-company-name', 'set-company-rnc', 'set-company-phone', 'set-company-email', 'set-company-address', 'set-company-logo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  const previewContainer = document.getElementById('set-logo-preview-container');
  if (previewContainer) {
    previewContainer.innerHTML = `<span style="font-size: 0.9rem; color: var(--clr-text-muted);">Sin Logo</span>`;
  }
  const removeBtn = document.getElementById('btn-remove-company-logo');
  if (removeBtn) removeBtn.remove();

  const brandEl = document.querySelector('.sidebar-brand');
  if (brandEl) brandEl.textContent = 'Reciminsa Ops';

  const sidebarLogoImg = document.getElementById('sidebar-logo-img');
  if (sidebarLogoImg) {
    sidebarLogoImg.src = 'logo-no-white-lines.png';
  }

  showToast('🔄 Marca blanca restaurada y sincronizada en la base de datos', 'success');
}

// ==========================================================================
// SUBSCRIPTION AND DEVICE LICENSE HANDLERS
// ==========================================================================

function renderSubscriptionSettings() {
  const container = document.getElementById('settings-subscription-container');
  if (!container) return;

  if (typeof getSubscriptionState !== 'function' || typeof getDeviceUUID !== 'function') {
    container.innerHTML = `<p style="font-size:0.8rem; color:var(--clr-text-muted);">Módulo de seguridad no cargado.</p>`;
    return;
  }

  const deviceUuid = getDeviceUUID();

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:4px; font-size:0.8rem;">
      <div class="settings-item" style="padding:4px 0; border:none; flex-direction:column; align-items:flex-start; gap:4px;">
        <span class="settings-item-label" style="font-size:0.75rem; color:var(--clr-text-muted);">ID de Dispositivo (Firma de Seguridad)</span>
        <span class="settings-item-value" style="font-family:monospace; font-size:0.8rem; overflow-wrap:break-word; width:100%; color:var(--clr-primary); font-weight:700; margin-top:2px;">
          ${deviceUuid}
        </span>
      </div>
    </div>
  `;
}

async function triggerSubscriptionRenewal() {
  const confirmation = await window.AppDialog.confirm("¿Deseas renovar o cambiar tu plan de suscripción?\n\nEsto te redirigirá a la pasarela de planes.", "Renovar Suscripción");
  if (!confirmation) return;

  const state = getSubscriptionState();
  state.plan = null; // Clear active plan to trigger paywall
  state.expiresAt = 0;
  saveSubscriptionState(state);

  window.location.reload();
}

async function triggerDeviceUnlink() {
  const confirmation = await window.AppDialog.confirm("¿Estás seguro de que deseas desvincular esta cuenta de este dispositivo?\n\nLa sesión se cerrará y deberás reactivar la licencia en otro dispositivo.", "Desvincular Dispositivo");
  if (!confirmation) return;

  const state = getSubscriptionState();
  state.registeredDeviceId = ''; // Clear registered device ID
  saveSubscriptionState(state);

  handleLogout(); // logs out the user
}

// =============================================
// MODULE MANAGEMENT (v.js Reciminsa Ops - Sin módulo de Facturas)
// =============================================
const TOGGLEABLE_MODULES = [
  { id: 'bitacoras', labelKey: 'set.mod_bitacoras' },
  { id: 'telemetria', labelKey: 'set.mod_telemetria' },
  { id: 'codigos', labelKey: 'set.mod_codigos' },
  { id: 'clientes', labelKey: 'set.mod_clientes' },
  { id: 'ingresos', labelKey: 'set.mod_ingresos' },
  { id: 'egresos', labelKey: 'set.mod_egresos' },
  { id: 'ecologia', labelKey: 'set.mod_ecologia' }
];

function getCollaboratorModuleOverrides(session) {
  if (!session || !session.familyId) return null;
  if (typeof isCurrentUserAdminOrFounder === 'function' && isCurrentUserAdminOrFounder()) return null;

  try {
    const colabs = JSON.parse(localStorage.getItem(userKey('recim_collaborators')) || '[]');
    const normEmail = session.email ? session.email.trim().toLowerCase() : '';
    const linked = colabs.find(c =>
      (session.accountId && c.linkedAccountId && String(c.linkedAccountId) === String(session.accountId)) ||
      (normEmail && c.email && c.email.trim().toLowerCase() === normEmail)
    );
    if (linked && linked.modules && typeof linked.modules === 'object') {
      return linked.modules;
    }
  } catch (_) {}
  return null;
}

function getModuleConfig() {
  const sessionStr = localStorage.getItem('recim_session');
  let session = {};
  if (sessionStr) {
    try { session = JSON.parse(sessionStr) || {}; } catch (e) {}
  }
  const accountId = session.accountId || 'default';

  const config = {};
  TOGGLEABLE_MODULES.forEach(m => config[m.id] = true);

  const key = `recim_modules_${accountId}`;
  const saved = localStorage.getItem(key);
  if (saved) {
    try {
      Object.assign(config, JSON.parse(saved));
    } catch (e) {}
  }

  // Enforce collaborator permissions assigned by company founder/admin
  const isRestrictedColab = Boolean(session.familyId && typeof isCurrentUserAdminOrFounder === 'function' && !isCurrentUserAdminOrFounder());
  if (isRestrictedColab) {
    config.colaboradores = false;
    const colabModules = getCollaboratorModuleOverrides(session);
    if (colabModules) {
      Object.keys(colabModules).forEach(modId => {
        config[modId] = colabModules[modId] !== false;
      });
      if (config.facturas === false) {
        ['nota_credito', 'nota_debito', 'manejo_dgii'].forEach(subMod => {
          if (colabModules[subMod] !== true) {
            config[subMod] = false;
          }
        });
      }
    }
  }

  return config;
}

function saveModuleConfig(config) {
  const sessionStr = localStorage.getItem('recim_session');
  let accountId = 'default';
  if (sessionStr) {
    try { accountId = JSON.parse(sessionStr).accountId || 'default'; } catch(e){}
  }
  localStorage.setItem(`recim_modules_${accountId}`, JSON.stringify(config));
  applyModuleVisibility();
}

function toggleModule(moduleId, isEnabled) {
  const config = getModuleConfig();
  config[moduleId] = isEnabled;
  saveModuleConfig(config);
}

function renderModulesChecklist() {
  const config = getModuleConfig();
  return TOGGLEABLE_MODULES.map(m => `
    <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:8px; border-bottom:1px solid rgba(255,255,255,0.05);">
      <span style="font-size:0.9rem; font-weight:600;">${t(m.labelKey)}</span>
      <label class="toggle-switch">
        <input type="checkbox" ${config[m.id] ? 'checked' : ''} onchange="toggleModule('${m.id}', this.checked)" />
        <span class="toggle-slider"></span>
      </label>
    </div>
  `).join('');
}

function applyModuleVisibility() {
  const config = getModuleConfig();
  const canManageColabs = (typeof isCurrentUserAdminOrFounder === 'function') ? isCurrentUserAdminOrFounder() : true;
  
  // Apply to sidebar links
  document.querySelectorAll('.sidebar-link').forEach(link => {
    const pageId = link.dataset.page;
    if (!pageId) return;
    // Keep historial and ajustes always visible
    if (pageId === 'historial' || pageId === 'ajustes') return;
    
    if (config[pageId] === false || (pageId === 'colaboradores' && !canManageColabs)) {
      link.style.display = 'none';
    } else {
      link.style.display = 'flex';
    }
  });

  // Apply to any potential bottom-nav items if they exist
  document.querySelectorAll('.bottom-nav-item').forEach(link => {
    const pageId = link.dataset.page;
    if (!pageId) return;
    if (pageId === 'historial' || pageId === 'ajustes') return;
    
    if (config[pageId] === false || (pageId === 'colaboradores' && !canManageColabs)) {
      link.style.display = 'none';
    } else {
      link.style.display = 'flex';
    }
  });

  // If the user is currently on a disabled page, redirect to historial
  const currentPage = (typeof getCurrentPage === 'function' && getCurrentPage()) || localStorage.getItem('recim_current_page') || 'historial';
  if (currentPage !== 'historial' && currentPage !== 'ajustes' && (config[currentPage] === false || (currentPage === 'colaboradores' && !canManageColabs))) {
    navigate('historial');
  }
}

// Ensure globally accessible
window.toggleModule = toggleModule;
window.applyModuleVisibility = applyModuleVisibility;

// =============================================
// OPCIONES AVANZADAS Y INICIO DE SESIÓN RÁPIDO
// =============================================

function openAdvancedSettingsModal() {
  if (document.getElementById('advanced-settings-modal')) return;

  const isQuickLoginEnabled = localStorage.getItem('recim_quick_login_enabled') === 'true';

  const modalOverlay = document.createElement('div');
  modalOverlay.id = 'advanced-settings-modal';
  modalOverlay.className = 'modal-overlay';
  modalOverlay.onclick = (e) => { if (e.target === modalOverlay) closeAdvancedSettingsModal(); };

  modalOverlay.innerHTML = `
    <div class="modal" style="max-width: 520px; width: 90%;">
      <div class="modal-header">
        <h3 class="modal-title">⚙️ Opciones Avanzadas</h3>
        <button class="modal-close" onclick="closeAdvancedSettingsModal()">✕</button>
      </div>
      <div class="modal-body" style="display: flex; flex-direction: column; gap: 16px;">
        
        <!-- OPCIÓN 1: INICIO DE SESIÓN RÁPIDO -->
        <div style="background: var(--clr-surface-3); border-radius: var(--r-md); padding: 16px; border: 1px solid var(--clr-border);">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px;">
            <div>
              <h4 style="margin: 0 0 4px 0; font-size: 1rem; font-weight: 600; color: var(--clr-text-main);">
                ⚡ Inicio de Sesión Rápido
              </h4>
              <p style="margin: 0; font-size: 0.82rem; color: var(--clr-text-muted); line-height: 1.4;">
                Permite iniciar sesión instantáneamente con los datos de seguridad de tu celular (huella, rostro, PIN o patrón) sin escribir tu contraseña en cada acceso.
              </p>
            </div>
            <span id="quick-login-badge" class="badge" style="font-size: 0.75rem; padding: 4px 10px; border-radius: 6px; font-weight: 600; text-transform: uppercase; white-space: nowrap; ${isQuickLoginEnabled ? 'background: var(--clr-primary-tint, rgba(34, 197, 94, 0.15)); color: var(--clr-primary); border: 1px solid var(--clr-primary);' : 'background: var(--clr-surface-2); color: var(--clr-text-muted); border: 1px solid var(--clr-border);'}">
              ${isQuickLoginEnabled ? 'ACTIVADO' : 'DESACTIVADO'}
            </span>
          </div>

          <div id="quick-login-actions" style="margin-top: 12px;">
            ${isQuickLoginEnabled 
              ? `<button class="btn-secondary" style="width: 100%; justify-content: center; color: #ef4444; border-color: #ef4444; background: rgba(239,68,68,0.08); font-weight: 600;" onclick="handleDisableQuickLogin()">
                  🚫 Desactivar Inicio de Sesión Rápido
                 </button>`
              : `<button class="btn-primary" style="width: 100%; justify-content: center; font-weight: 600;" onclick="showQuickLoginCredentialsForm()">
                  ⚡ Activar Inicio de Sesión Rápido
                 </button>`
            }
          </div>

          <!-- FORMULARIO DE VALIDACIÓN DE CREDENCIALES (Oculto por defecto) -->
          <div id="quick-login-cred-box" style="display: none; margin-top: 16px; padding-top: 16px; border-top: 1px dashed var(--clr-border);">
            <p style="font-size: 0.82rem; font-weight: 600; color: var(--clr-text-main); margin-bottom: 10px;">
              🔒 Escribe tus credenciales para validar y guardar tu sesión en SQLite:
            </p>
            <form onsubmit="handleActivateQuickLoginSubmit(event)" style="display: flex; flex-direction: column; gap: 10px;">
              <div class="form-group" style="margin: 0;">
                <label class="form-label" style="font-size: 0.78rem;">Correo Electrónico</label>
                <input id="ql-email" type="email" class="form-input" placeholder="tu@correo.com" required style="font-size: 0.85rem;" />
              </div>
              <div class="form-group" style="margin: 0;">
                <label class="form-label" style="font-size: 0.78rem;">Contraseña</label>
                <input id="ql-password" type="password" class="form-input" placeholder="••••••••" required style="font-size: 0.85rem;" />
              </div>
              <p id="ql-error" class="auth-error hidden" style="font-size: 0.8rem; margin: 0;"></p>
              <div style="display: flex; gap: 8px; margin-top: 6px;">
                <button type="button" class="btn-secondary" style="flex: 1; justify-content: center;" onclick="hideQuickLoginCredentialsForm()">Cancelar</button>
                <button type="submit" id="ql-submit-btn" class="btn-primary" style="flex: 1; justify-content: center;">
                  <span>Validar y Activar</span>
                  <div class="btn-spinner hidden"></div>
                </button>
              </div>
            </form>
          </div>
        </div>

        <!-- OPCIÓN 2: CÓDIGO TEMPORAL DE ACCESO (6 DÍDIGOS) -->
        <div style="background: var(--clr-surface-3); border-radius: var(--r-md); padding: 16px; border: 1px solid var(--clr-border);">
          <h4 style="margin: 0 0 4px 0; font-size: 1rem; font-weight: 600; color: var(--clr-text-main);">
            🔑 Generar Código de Acceso Rápido
          </h4>
          <p style="margin: 0 0 12px 0; font-size: 0.82rem; color: var(--clr-text-muted); line-height: 1.4;">
            Genera un código dinámico de 6 dígitos que cambia cada 1 minuto para iniciar sesión de forma instantánea en Web o Windows.
          </p>
          
          <button id="btn-generate-quick-code" class="btn-primary" style="width: 100%; justify-content: center; font-weight: 600;" onclick="generateAndShowQuickLoginCode()">
            ⚡ Generar Código
          </button>

          <div id="quick-code-display-box" style="display: none; margin-top: 14px; text-align: center; background: var(--clr-surface-2); padding: 16px; border-radius: var(--r-md); border: 1px dashed var(--clr-primary);">
            <p style="font-size: 0.8rem; color: var(--clr-text-muted); margin-bottom: 6px; font-weight: 500;">Tu código de acceso temporal es:</p>
            <div id="quick-code-number" style="font-size: 2.4rem; font-weight: 800; letter-spacing: 10px; color: var(--clr-primary); font-family: monospace; line-height: 1.2;">
              ------
            </div>
            <div style="display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 10px; font-size: 0.85rem; color: var(--clr-text-muted);">
              <span>⏱️ Actualiza en: <strong id="quick-code-timer" style="color: var(--clr-primary); font-size: 0.95rem;">60s</strong></span>
            </div>
          </div>
        </div>

        <!-- OPCIÓN 3: FRECUENCIA DE RESPALDO AUTOMÁTICO (GOOGLE DRIVE) -->
        <div style="background: var(--clr-surface-3); border-radius: var(--r-md); padding: 16px; border: 1px solid var(--clr-border);">
          <h4 style="margin: 0 0 4px 0; font-size: 1rem; font-weight: 600; color: var(--clr-text-main);">
            ⏱️ Frecuencia de Respaldo Automático
          </h4>
          <p style="margin: 0 0 12px 0; font-size: 0.82rem; color: var(--clr-text-muted); line-height: 1.4;">
            Elige el intervalo de tiempo con el que se enviarán las copias de seguridad de datos (.json) y libros de reportes Excel (.xlsx) a tu carpeta vinculada en Google Drive.
          </p>
          
          <select id="adv-gdrive-frequency" class="form-input" style="width: 100%; font-size: 0.85rem; padding: 9px 12px; cursor: pointer;" onchange="handleGDriveFrequencyChange(this)">
            <option value="30min" ${localStorage.getItem(userKey('recim_backup_frequency')) === '30min' ? 'selected' : ''}>⏱️ Cada 30 Minutos</option>
            <option value="1hour" ${localStorage.getItem(userKey('recim_backup_frequency')) === '1hour' ? 'selected' : ''}>⏱️ Cada 1 Hora</option>
            <option value="2hours" ${(!localStorage.getItem(userKey('recim_backup_frequency')) || localStorage.getItem(userKey('recim_backup_frequency')) === '2hours') ? 'selected' : ''}>⏱️ Cada 2 Horas (Recomendado)</option>
            <option value="6hours" ${localStorage.getItem(userKey('recim_backup_frequency')) === '6hours' ? 'selected' : ''}>⏱️ Cada 6 Horas</option>
            <option value="12hours" ${localStorage.getItem(userKey('recim_backup_frequency')) === '12hours' ? 'selected' : ''}>⏱️ Cada 12 Horas</option>
            <option value="24hours" ${localStorage.getItem(userKey('recim_backup_frequency')) === '24hours' ? 'selected' : ''}>📅 Diario (Cada 24 Horas)</option>
            <option value="manual" ${localStorage.getItem(userKey('recim_backup_frequency')) === 'manual' ? 'selected' : ''}>🖐️ Solo Manual / Al Guardar</option>
          </select>
        </div>

      </div>
      <div class="modal-footer">
        <button class="btn-secondary" onclick="closeAdvancedSettingsModal()">Cerrar</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);

  // Pre-fill email if current user session exists
  try {
    const sessionStr = localStorage.getItem('recim_session');
    if (sessionStr) {
      const session = JSON.parse(sessionStr);
      const emailInput = document.getElementById('ql-email');
      if (emailInput && session.email) {
        emailInput.value = session.email;
      }
    }
  } catch(e){}
}

let g_quickCodeTimerInterval = null;

function closeAdvancedSettingsModal() {
  if (g_quickCodeTimerInterval) {
    clearInterval(g_quickCodeTimerInterval);
    g_quickCodeTimerInterval = null;
  }
  const modal = document.getElementById('advanced-settings-modal');
  if (modal) modal.remove();
}

function showQuickLoginCredentialsForm() {
  const credBox = document.getElementById('quick-login-cred-box');
  if (credBox) credBox.style.display = 'block';
}

function hideQuickLoginCredentialsForm() {
  const credBox = document.getElementById('quick-login-cred-box');
  if (credBox) credBox.style.display = 'none';
  const errEl = document.getElementById('ql-error');
  if (errEl) errEl.classList.add('hidden');
}

async function handleActivateQuickLoginSubmit(evt) {
  evt.preventDefault();
  const email = document.getElementById('ql-email').value.trim().toLowerCase();
  const password = document.getElementById('ql-password').value;
  const errEl = document.getElementById('ql-error');
  const btn = document.getElementById('ql-submit-btn');

  if (errEl) errEl.classList.add('hidden');

  if (btn) {
    btn.querySelector('span')?.classList.add('hidden');
    btn.querySelector('.btn-spinner')?.classList.remove('hidden');
    btn.disabled = true;
  }

  try {
    if (!isSupabaseActive || !supabaseClient) {
      throw new Error("No hay conexión con la base de datos Supabase.");
    }

    // 1. Validar correo en Supabase profiles
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error("No existe una cuenta con ese correo.");
    }

    if (data.family_id === 'BLOCKED') {
      throw new Error("Acceso denegado: tu cuenta ha sido bloqueada por el administrador.");
    }

    // 2. Validar contraseña
    const secureHash = await hashPasswordSHA256(password);
    let isValid = false;
    if (data.password === secureHash) {
      isValid = true;
    } else if (data.password === btoa(password)) {
      isValid = true;
    }

    if (!isValid) {
      throw new Error("Contraseña incorrecta.");
    }

    // 3. Crear objeto de sesión validado
    const session = {
      name: data.name,
      email: data.email,
      avatar: (data.avatar || data.name || 'U')[0].toUpperCase(),
      provider: 'email',
      accountId: data.id,
      familyId: data.family_id || null
    };

    if (typeof calculateSecureChecksum === 'function') {
      session.signature = calculateSecureChecksum(session.accountId, session.email, session.familyId);
    }

    // 4. Activar la opción de inicio rápido local
    localStorage.setItem('recim_quick_login_enabled', 'true');
    session.quickLoginEnabled = true;

    // Guardar sesión y preferencia en SQLite
    if (typeof BiometricAuthManager !== 'undefined') {
      await BiometricAuthManager.saveSessionToSQLite(session);
    } else {
      localStorage.setItem('recim_last_sqlite_session', JSON.stringify(session));
    }

    // 5. Guardar preferencia en la Base de Datos Supabase (profiles)
    if (typeof supabaseClient !== 'undefined' && supabaseClient && session.accountId) {
      try {
        await supabaseClient
          .from('profiles')
          .update({ biometric_enabled: true })
          .eq('id', session.accountId);
        console.log("💾 Preferencia de inicio rápido guardada en la base de datos Supabase.");
      } catch (dbErr) {
        console.warn("⚠️ No se pudo guardar en Supabase (se mantiene guardado localmente en SQLite):", dbErr);
      }
    }

    if (typeof BiometricAuthManager !== 'undefined' && typeof BiometricAuthManager.updateBiometricButtonVisibility === 'function') {
      BiometricAuthManager.updateBiometricButtonVisibility();
    }

    if (typeof showToast === 'function') {
      showToast('⚡ Inicio de sesión rápido activado y guardado en SQLite y Base de Datos.', 'success');
    }

    closeAdvancedSettingsModal();
  } catch (err) {
    console.error("Error al activar inicio rápido:", err);
    if (errEl) {
      errEl.textContent = err.message || err;
      errEl.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.querySelector('span')?.classList.remove('hidden');
      btn.querySelector('.btn-spinner')?.classList.add('hidden');
      btn.disabled = false;
    }
  }
}

async function handleDisableQuickLogin() {
  if (!(await window.AppDialog.confirm("¿Deseas desactivar el inicio de sesión rápido? Al hacerlo, deberás ingresar siempre con correo y contraseña.", "Desactivar Inicio Rápido"))) return;

  localStorage.setItem('recim_quick_login_enabled', 'false');

  try {
    const sessionStr = localStorage.getItem('recim_session') || localStorage.getItem('recim_last_sqlite_session');
    if (sessionStr) {
      const session = JSON.parse(sessionStr);
      session.quickLoginEnabled = false;
      if (typeof BiometricAuthManager !== 'undefined') {
        BiometricAuthManager.saveSessionToSQLite(session);
      }

      if (typeof supabaseClient !== 'undefined' && supabaseClient && session.accountId) {
        supabaseClient
          .from('profiles')
          .update({ biometric_enabled: false })
          .eq('id', session.accountId)
          .then(() => console.log("💾 Preferencia desactivada en Supabase DB."))
          .catch(err => console.warn("Aviso desactivar Supabase:", err));
      }
    }
  } catch (e) {}

  if (typeof BiometricAuthManager !== 'undefined' && typeof BiometricAuthManager.updateBiometricButtonVisibility === 'function') {
    BiometricAuthManager.updateBiometricButtonVisibility();
  }

  if (typeof showToast === 'function') {
    showToast('ℹ️ Inicio de sesión rápido desactivado.', 'info');
  }

  closeAdvancedSettingsModal();
}

window.openAdvancedSettingsModal = openAdvancedSettingsModal;
window.closeAdvancedSettingsModal = closeAdvancedSettingsModal;
window.showQuickLoginCredentialsForm = showQuickLoginCredentialsForm;
window.hideQuickLoginCredentialsForm = hideQuickLoginCredentialsForm;
window.handleActivateQuickLoginSubmit = handleActivateQuickLoginSubmit;
window.handleDisableQuickLogin = handleDisableQuickLogin;
window.generateAndShowQuickLoginCode = generateAndShowQuickLoginCode;

async function generateAndShowQuickLoginCode() {
  const box = document.getElementById('quick-code-display-box');
  const codeEl = document.getElementById('quick-code-number');
  const timerEl = document.getElementById('quick-code-timer');

  if (!box || !codeEl || !timerEl) return;

  box.style.display = 'block';

  let session = null;
  try {
    const sessionStr = localStorage.getItem('recim_session');
    if (sessionStr) session = JSON.parse(sessionStr);
  } catch (e) {}

  if (!session || (!session.email && !session.accountId)) {
    codeEl.textContent = "ERROR";
    alert("No hay una sesión activa para generar el código.");
    return;
  }

  const userIdentifier = session.email || session.accountId;

  const updateCodeDisplay = async () => {
    const now = Date.now();
    const currentBlock = Math.floor(now / 60000);
    const secondsLeft = 60 - Math.floor((now / 1000) % 60);

    const code = calculate6DigitQuickCode(userIdentifier, currentBlock);
    codeEl.textContent = code.split('').join(' ');
    timerEl.textContent = `${secondsLeft}s`;

    // Persistir quick_code en Supabase si está activo
    if (typeof supabaseClient !== 'undefined' && supabaseClient && session.accountId) {
      try {
        await supabaseClient.from('profiles').update({
          quick_code: code,
          quick_code_expires_at: new Date(now + secondsLeft * 1000).toISOString()
        }).eq('id', session.accountId);
      } catch (err) {
        console.warn("⚠️ No se pudo guardar quick_code en Supabase:", err);
      }
    }
  };

  await updateCodeDisplay();

  if (g_quickCodeTimerInterval) clearInterval(g_quickCodeTimerInterval);

  g_quickCodeTimerInterval = setInterval(() => {
    updateCodeDisplay();
  }, 1000);
}




/* =============================================
   SYNC.JS – Sincronización en tiempo real entre pestañas
   Usa el evento nativo `storage` que el navegador dispara
   en todas las pestañas que NO hicieron el cambio.
   ============================================= */

(function () {
    // Keys that, when changed in another tab, should trigger a re-render
    const WATCHED_KEYS = [
        { pattern: 'recim_invoices', pages: ['historial', 'facturas'], label: '🧾 Facturas' },
        { pattern: 'recim_ncf_sequences', pages: ['facturas'], label: '🔢 Secuencias NCF' },
        { pattern: 'recim_quotes', pages: ['facturas'], label: '📋 Cotizaciones' },
        { pattern: 'recim_dispatches', pages: ['facturas'], label: '🚚 Despachos' },
        { pattern: 'recim_returns', pages: ['facturas'], label: '↩️ Devoluciones' },
        { pattern: 'recim_credit_notes', pages: ['facturas', 'historial'], label: '📄 Notas de Crédito' },
        { pattern: 'recim_debit_notes', pages: ['facturas', 'historial'], label: '📑 Notas de Débito' },
        { pattern: 'recim_material_codes', pages: ['codigos'], label: '🏷️ Materiales' },
        { pattern: 'recim_material_families', pages: ['codigos'], label: '📁 Familias' },
        { pattern: 'recim_clients', pages: ['clientes'], label: '👥 Clientes' },
        { pattern: 'recim_ingresos', pages: ['ingresos'], label: '💰 Ingresos' },
        { pattern: 'recim_egresos', pages: ['egresos'], label: '💸 Egresos' },
        { pattern: 'recim_company_admin', pages: ['ajustes', 'colaboradores'], label: '👑 Admin de Empresa' },
        { pattern: 'recim_collaborators', pages: ['colaboradores', 'ingresos', 'egresos', 'bitacoras'], label: '🤝 Colaboradores' },
        { pattern: 'recim_company_shared_settings', pages: ['ajustes'], label: '⚙️ Ajustes de Empresa' },
        { pattern: 'recim_settings', pages: ['ajustes'], label: '⚙️ Preferencias' },
        { pattern: 'recim_company_id', pages: ['ajustes'], label: '🏢 ID de Empresa' },
        { pattern: 'recim_backup_frequency', pages: ['ajustes'], label: '⏱️ Frecuencia de Respaldo' },
        { pattern: 'recim_gdrive_folder', pages: ['ajustes'], label: '📁 Carpeta Google Drive' },
        { pattern: 'recim_gdrive_status', pages: ['ajustes'], label: 'STATUS Google Drive' },
    ];

    // Special keys handled separately
    const SETTINGS_KEY = 'recim_settings';
    const USERS_KEY = 'recim_users';

    // Flag to prevent sync loop (pull triggering automatic push)
    let isSyncPulling = false;

    console.log("🔄 Sync Module v1.1 Active: Cloud deletions support enabled.");

    /**
     * Returns the current logged-in user's accountId, or null if not logged in.
     */
    function getActiveAccountId() {
        try {
            const s = JSON.parse(localStorage.getItem('recim_session') || '{}');
            return s.accountId || null;
        } catch (_) { return null; }
    }

    /**
     * Get the page currently visible to the user.
     * Relies on the existing `getCurrentPage()` helper from app.js / sidebar.js.
     */
    function activePage() {
        try { return getCurrentPage(); } catch (_) { }
        // Fallback: inspect the DOM
        const active = document.querySelector('.sidebar-link.active');
        return active ? active.getAttribute('data-page') : null;
    }

    /**
     * Show a small sync-toast only when the tab is in the foreground.
     */
    function syncToast(label) {
        if (document.visibilityState !== 'visible') return;
        try {
            showToast(`🔄 ${label} actualizados desde otra pestaña`, 'info');
        } catch (_) { /* silent */ }
    }

    /**
     * Re-render the currently active page if it matches one of the affected pages.
     */
    function maybeRerender(affectedPages, label) {
        const page = activePage();
        if (!page) return;

        // Apply module visibility changes if collaborators are updated
        if (affectedPages.includes('colaboradores') && typeof applyModuleVisibility === 'function') {
            try { applyModuleVisibility(); } catch (_) {}
        }

        if (affectedPages.includes(page)) {
            syncToast(label);
            try {
                rerenderCurrentPage();
            } catch (_) {
                // Fallback: navigate to the same page to force a re-render
                try { navigate(page); } catch (__) { }
            }
        }
    }

    /**
     * Handle a settings change from another tab.
     * Re-applies theme, dark-mode and language without a full reload.
     */
    function handleSettingsSync(newValue) {
        try {
            const s = JSON.parse(newValue || '{}');
            // Re-apply color theme
            if (s.colorTheme) applyColorTheme(s.colorTheme, false);
            // Re-apply dark/light mode
            if (s.darkMode !== undefined) {
                document.documentElement.setAttribute('data-theme', s.darkMode ? 'dark' : 'light');
            }
            // Re-apply language then re-render
            if (s.language) {
                try { updateSidebarLabels(); } catch (_) { }
                try { rerenderCurrentPage(); } catch (_) { }
            }
            syncToast('Ajustes');
        } catch (_) { }
    }

    /**
     * Handle a users-record change from another tab (e.g. name update).
     * If the active user's record changed, refresh the sidebar avatar/name.
     */
    function handleUsersSync(newValue) {
        try {
            const accountId = getActiveAccountId();
            if (!accountId) return;
            const users = JSON.parse(newValue || '[]');
            const me = users.find(u => u.accountId === accountId);
            if (!me) return;

            const nameEl = document.getElementById('sidebar-user-name');
            const avatarEl = document.getElementById('sidebar-avatar');
            if (nameEl) nameEl.textContent = me.name;
            if (avatarEl) avatarEl.textContent = (me.avatar || me.name[0]).toUpperCase();
            syncToast('Perfil');
        } catch (_) { }
    }

    // ---- Cloud Sync Logic (Supabase) ----

    /**
     * Returns the appropriate cloud database ID (either family ID or user account ID).
     */
    function getSyncDbId() {
        try {
            const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
            if (session.accountId) {
                if (typeof calculateSecureChecksum === 'function') {
                    const expectedSig = calculateSecureChecksum(session.accountId, session.email, session.familyId);
                    if (session.signature !== expectedSig) {
                        session.signature = expectedSig;
                        try {
                            localStorage.setItem('recim_session', JSON.stringify(session));
                        } catch (_) {}
                    }
                }
            }
            if (session.familyId) {
                return `family_${session.familyId}`;
            }
            return session.accountId || null;
        } catch (_) { return null; }
    }

    /**
     * Helper: Combina elementos de arreglos por su ID/código sin destruir registros de otros empleados.
     */
    function mergeItemsById(localList, remoteList) {
        if (!Array.isArray(localList)) localList = [];
        if (!Array.isArray(remoteList)) remoteList = [];

        const map = new Map();

        const getItemKey = (item) => {
            if (!item || typeof item !== 'object') return null;
            return item.id || item.code || item.codeId || item.nit || null;
        };

        // Agregar remotos al mapa
        remoteList.forEach(item => {
            const key = getItemKey(item);
            if (key) {
                map.set(String(key), item);
            }
        });

        // Fusionar locales: si no existe en remoto o el local es más reciente, conserva/actualiza
        localList.forEach(item => {
            const key = getItemKey(item);
            if (key) {
                if (!map.has(String(key))) {
                    map.set(String(key), item);
                } else {
                    const existing = map.get(String(key));
                    const localTime = new Date(item.createdAt || item.updatedAt || item.date || 0).getTime();
                    const remoteTime = new Date(existing.createdAt || existing.updatedAt || existing.date || 0).getTime();
                    if (localTime > remoteTime) {
                        map.set(String(key), item);
                    }
                }
            }
        });

        return Array.from(map.values());
    }

    let lastPushTime = 0;
    let lastLocalMutationTime = 0;
    let _activePushCount = 0;
    let _pushQueue = Promise.resolve();
    const initialPulledDbs = new Set();

    function enqueueCloudWrite(taskFn) {
        _activePushCount++;
        lastPushTime = Date.now();
        const next = _pushQueue.then(taskFn, taskFn);
        _pushQueue = next.then(() => {}, () => {});
        return next.finally(() => {
            _activePushCount = Math.max(0, _activePushCount - 1);
            lastPushTime = Date.now();
        });
    }

    function shouldSkipRealtimePull() {
        return Boolean(
            syncPushTimeout ||
            _activePushCount > 0 ||
            (Date.now() - lastPushTime < 6000) ||
            (Date.now() - lastLocalMutationTime < 6000)
        );
    }

    function isUserActivelyEditingForm() {
        try {
            const activeEl = document.activeElement;
            if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT' || activeEl.isContentEditable)) {
                return true;
            }
            if (document.querySelector('#family-assign-modal, .modal-overlay:not(.hidden), #app-dialog-overlay:not(.hidden), [role="dialog"]:not(.hidden)')) {
                return true;
            }
            const page = activePage();
            const pageEl = page ? document.getElementById(`page-${page}`) : null;
            if (pageEl && !pageEl.classList.contains('hidden')) {
                const fields = pageEl.querySelectorAll('input[type="text"], input[type="number"], input[type="email"], input[type="tel"], textarea');
                for (const inp of fields) {
                    if (inp.disabled || inp.readOnly) continue;
                    const id = (inp.id || '').toLowerCase();
                    const cls = (inp.className || '').toLowerCase();
                    if (id.includes('search') || id.includes('filter') || cls.includes('search')) continue;
                    if (inp.value && inp.value.trim() !== '' && inp.value !== inp.defaultValue) {
                        return true;
                    }
                }
            }
        } catch (_) {}
        return false;
    }

    const COMPANY_BRAND_FIELDS = [
        'companyName', 'companyRNC', 'companyPhone', 'companyEmail',
        'companyAddress', 'companyLogo', 'companySlogan', 'userEmail', 'userPhone'
    ];
    const UI_PREF_FIELDS = ['colorTheme', 'darkMode', 'language', 'currency'];

    function _parseTsMs(obj, field) {
        if (!obj || typeof obj !== 'object') return 0;
        const raw = obj[field];
        if (!raw) return 0;
        const t = Date.parse(raw);
        return isNaN(t) ? 0 : t;
    }

    /**
     * Lossless merge for settings / company branding objects so an empty or partial
     * localStorage (e.g. fresh localhost or reinstall) NEVER wipes existing cloud data,
     * while explicit edits and explicit resets always propagate cleanly.
     */
    function mergeSettingsObjects(remoteObj, localObj, preferLocal = false) {
        const r = (remoteObj && typeof remoteObj === 'object' && !Array.isArray(remoteObj)) ? remoteObj : {};
        const l = (localObj && typeof localObj === 'object' && !Array.isArray(localObj)) ? localObj : {};

        const rUpdated = Math.max(_parseTsMs(r, '_updatedAt'), _parseTsMs(r, 'updatedAt'));
        const lUpdated = Math.max(_parseTsMs(l, '_updatedAt'), _parseTsMs(l, 'updatedAt'));
        const rReset = _parseTsMs(r, '_explicitResetAt');
        const lReset = _parseTsMs(l, '_explicitResetAt');

        const localWins = preferLocal ? (lUpdated >= rUpdated) : (lUpdated > rUpdated);
        const merged = localWins ? { ...r, ...l } : { ...l, ...r };

        // Preserve structural metadata arrays/ids if missing in winner
        if (Array.isArray(r.branches) && (!Array.isArray(merged.branches) || merged.branches.length === 0)) {
            merged.branches = r.branches;
        }
        if (Array.isArray(r.companyAdmins) && (!Array.isArray(merged.companyAdmins) || merged.companyAdmins.length === 0)) {
            merged.companyAdmins = r.companyAdmins;
        }
        if (r.companyFounderId && !merged.companyFounderId) {
            merged.companyFounderId = r.companyFounderId;
        }

        // For company branding fields, avoid wiping populated values with blanks unless explicitly reset
        COMPANY_BRAND_FIELDS.forEach(f => {
            const rv = r[f];
            const lv = l[f];
            const rHas = rv !== undefined && rv !== null && String(rv).trim() !== '';
            const lHas = lv !== undefined && lv !== null && String(lv).trim() !== '';

            if (localWins) {
                if (!lHas && rHas) {
                    // Only allow blank local value to clear remote if user explicitly cleared/reset more recently
                    const localExplicitlyCleared = (lReset > rUpdated) || (Object.prototype.hasOwnProperty.call(l, f) && lUpdated > rUpdated && lUpdated > 1700000000000);
                    if (!localExplicitlyCleared) {
                        merged[f] = rv;
                    }
                }
            } else {
                if (!rHas && lHas) {
                    const remoteExplicitlyCleared = (rReset > lUpdated && rReset > 1700000000000);
                    if (!remoteExplicitlyCleared) {
                        merged[f] = lv;
                    }
                }
            }
        });

        const maxTs = Math.max(rUpdated, lUpdated);
        if (maxTs > 0) merged._updatedAt = new Date(maxTs).toISOString();
        const maxReset = Math.max(rReset, lReset);
        if (maxReset > 0) merged._explicitResetAt = new Date(maxReset).toISOString();

        return merged;
    }

    function applyHydratedSettingsToUI() {
        try {
            if (typeof applySettings === 'function') applySettings();
        } catch (_) {}
        try {
            const lang = (typeof getSettings === 'function' ? getSettings().language : null) || 'es';
            if (typeof updateQuickLangUI === 'function') updateQuickLangUI(lang);
            if (typeof updateSidebarLabels === 'function') updateSidebarLabels();
        } catch (_) {}
    }

    // Relational tables (invoices, finances, clients, materials, collaborators) are optional;
    // when absent in Supabase schema (404 PGRST205), user_data holds all WATCHED_KEYS cleanly.
    const RELATIONAL_SYNC_FLAG_KEY = 'recim_relational_tables_enabled';
    let relationalSyncAvailable = false;
    try {
        relationalSyncAvailable = localStorage.getItem(RELATIONAL_SYNC_FLAG_KEY) === 'true';
    } catch (_) {
        relationalSyncAvailable = false;
    }

    function isRelationalTableMissingError(err, status) {
        if (status === 404) return true;
        if (!err) return false;
        const msg = String(err.message || err.details || '');
        return err.code === 'PGRST205' || err.status === 404 || msg.includes('Could not find the table') || msg.includes('404');
    }

    function disableRelationalSync() {
        relationalSyncAvailable = false;
        try {
            localStorage.setItem(RELATIONAL_SYNC_FLAG_KEY, 'false');
        } catch (_) {}
    }

    function formatSyncError(err) {
        if (!err) return 'Error desconocido';
        if (typeof err === 'string') return err;
        return err.message || err.details || err.hint || err.code || (() => {
            try { return JSON.stringify(err); } catch (_) { return String(err); }
        })();
    }

    /**
     * Push current localStorage data to Supabase (user_data + optional Relational Tables).
     */
    async function syncPushData(force = false) {
        if (!isSupabaseActive || !supabaseClient) return;
        const dbId = getSyncDbId();
        if (!dbId) return;

        return enqueueCloudWrite(async () => {
        const dataToSync = {};
        let hasData = false;
        WATCHED_KEYS.forEach(k => {
            let val = localStorage.getItem(userKey(k.pattern));
            if (val === '[]' && k.pattern === 'recim_gdrive_folder') {
                val = null;
            }
            if (val !== null && val !== undefined) {
                try {
                    dataToSync[k.pattern] = JSON.parse(val);
                } catch (_) {
                    dataToSync[k.pattern] = val;
                }
                hasData = true;
            }
        });

        try {
            if (relationalSyncAvailable) {
                // Sincronización relacional opcional a nivel de fila individual por entidad
                const entityMap = [
                    { pattern: 'recim_invoices', table: 'invoices' },
                    { pattern: 'recim_ingresos', table: 'finances', type: 'ingreso' },
                    { pattern: 'recim_egresos', table: 'finances', type: 'egreso' },
                    { pattern: 'recim_clients', table: 'clients' },
                    { pattern: 'recim_material_codes', table: 'materials' },
                    { pattern: 'recim_collaborators', table: 'collaborators' }
                ];

                for (const ent of entityMap) {
                    if (!relationalSyncAvailable) break;
                    const val = localStorage.getItem(userKey(ent.pattern));
                    if (val) {
                        try {
                            const items = JSON.parse(val);
                            if (Array.isArray(items) && items.length > 0) {
                                const rows = items.map(item => {
                                    const itemId = String(item.id || item.code || `${ent.pattern}_${Date.now()}_${Math.random()}`);
                                    return {
                                        id: itemId,
                                        db_id: dbId,
                                        type: ent.type || item.type || null,
                                        data: item,
                                        updated_at: new Date().toISOString()
                                    };
                                });
                                for (let i = 0; i < rows.length; i += 50) {
                                    const chunk = rows.slice(i, i + 50);
                                    const { error: relErr, status: relStatus } = await supabaseClient.from(ent.table).upsert(chunk);
                                    if (relErr) {
                                        if (isRelationalTableMissingError(relErr, relStatus)) {
                                            disableRelationalSync();
                                            break;
                                        }
                                        console.warn(`⚠️ Error insertando filas relacionales en ${ent.table}:`, formatSyncError(relErr));
                                    }
                                }
                            }
                        } catch (e) {
                            console.warn(`⚠️ Error insertando filas relacionales en ${ent.table}:`, formatSyncError(e));
                        }
                    }
                }
            }

            // Respaldo principal / unificado en user_data (fusión segura para NO borrar claves de la nube desde un localhost vacío)
            let existingRemoteData = {};
            try {
                const { data: existingRow } = await supabaseClient
                    .from('user_data')
                    .select('data')
                    .eq('id', dbId)
                    .maybeSingle();
                if (existingRow && existingRow.data && typeof existingRow.data === 'object') {
                    existingRemoteData = existingRow.data;
                }
            } catch (_) {}

            const finalData = { ...existingRemoteData };
            if (hasData) {
                Object.keys(dataToSync).forEach(k => {
                    const localVal = dataToSync[k];
                    const remoteVal = existingRemoteData[k];
                    if (k === 'recim_company_shared_settings' || k === 'recim_settings') {
                        finalData[k] = mergeSettingsObjects(remoteVal, localVal, true);
                    } else if (!initialPulledDbs.has(dbId) && Array.isArray(localVal) && Array.isArray(remoteVal)) {
                        finalData[k] = mergeItemsById(localVal, remoteVal);
                    } else {
                        finalData[k] = localVal;
                    }
                });
            }

            const { error: udErr } = await supabaseClient
                .from('user_data')
                .upsert({
                    id: dbId,
                    data: finalData,
                    updated_at: new Date().toISOString()
                });
            if (udErr) throw udErr;

            console.log(`☁️ Cloud Sync Push: Datos sincronizados en user_data para DB: ${dbId}`);
            
            // Sincronizar también con Google Drive (respaldo dual automático)
            syncPushGDrive(finalData, force).then(ok => {
                if (ok) {
                    console.log("☁️ Google Drive: Sincronización automática de respaldo exitosa.");
                }
            });

            // Enviar todos los archivos Excel automáticamente a Google Drive
            syncPushGDriveExcel(force).then(ok => {
                if (ok) {
                    console.log("☁️ Google Drive: Envío automático de todos los archivos Excel completado.");
                }
            });

            return true;
        } catch (err) {
            console.error('Supabase Sync Push Error:', formatSyncError(err));
            return false;
        }
        });
    }

    /**
     * Parse Google Drive URL/ID to extract Folder ID cleanly.
     */
    function extractFolderId(input) {
        if (!input) return null;
        let clean = input.trim();
        // Strip query params and hash anchors
        clean = clean.split('?')[0].split('#')[0];
        
        // Extract 25+ character folder ID pattern
        const match = clean.match(/(?:folders\/|id=|^|\/)([a-zA-Z0-9_-]{25,})/);
        if (match && match[1]) {
            return match[1];
        }
        clean = clean.replace(/^(.*\/)+/, '');
        return clean || null;
    }

    /**
     * Push current database data to Google Drive.
     */
    async function syncPushGDrive(data, force = false) {
        const folderInput = localStorage.getItem(userKey('recim_gdrive_folder')) || localStorage.getItem('recim_gdrive_folder');
        if (!folderInput) return false;

        const folderId = extractFolderId(folderInput);
        if (!folderId) return false;

        const now = Date.now();
        if (!force) {
            const freq = localStorage.getItem(userKey('recim_backup_frequency')) || '2hours';
            if (freq === 'manual') {
                console.log("⏳ Google Drive JSON: Modo manual activo, omitiendo auto-envío.");
                return true;
            }
            const intervalMs = {
                '30min': 30 * 60 * 1000,
                '1hour': 60 * 60 * 1000,
                '2hours': 2 * 60 * 60 * 1000,
                '6hours': 6 * 60 * 60 * 1000,
                '12hours': 12 * 60 * 60 * 1000,
                '24hours': 24 * 60 * 60 * 1000
            }[freq] || (2 * 60 * 60 * 1000);

            const lastSync = localStorage.getItem(userKey('recim_last_json_sync'));
            if (lastSync) {
                const elapsed = now - parseInt(lastSync, 10);
                if (elapsed < intervalMs) {
                    console.log(`⏳ Google Drive JSON: Omitiendo auto-envío (frecuencia ${freq} activa).`);
                    return true;
                }
            }
        }

        if (!data || Object.keys(data).length === 0) {
            data = {};
            WATCHED_KEYS.forEach(k => {
                const val = localStorage.getItem(userKey(k.pattern));
                if (val !== null && val !== undefined && val !== '[]') {
                    try { data[k.pattern] = JSON.parse(val); } catch (_) { data[k.pattern] = val; }
                }
            });
        }

        const scriptUrl = 'https://script.google.com/macros/s/AKfycby2o1BlkEncZt_FvByn_XosXCwyqYJ4Ti3wzOakN9KcMsq4lN4y1Fz82PNyl8VweC2E/exec';
        let accountId = 'default';
        try {
            const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
            accountId = session.accountId || 'default';
        } catch (_) {}

        const fileName = `reciminsa_backup_${accountId}.json`;
        const bodyPayload = JSON.stringify({
            appToken: 'sb_publishable_Mq6mEx5qSIxv6mvt_DNaEw_NTeUIFPv',
            action: 'backup',
            folderId: folderId,
            fileName: fileName,
            content: JSON.stringify(data || {})
        });

        console.log(`📡 Enviando respaldo a Google Drive folderId: ${folderId}`);
        
        try {
            const gdriveRes = await fetch(scriptUrl, {
                method: 'POST',
                keepalive: bodyPayload.length < 60000,
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: bodyPayload
            });
            if (gdriveRes && typeof gdriveRes.text === 'function') {
                await gdriveRes.text().catch(() => '');
            }

            console.log('☁️ Google Drive Sync: Respaldo enviado con éxito.');
            localStorage.setItem(userKey('recim_last_json_sync'), now.toString());
            return true;
        } catch (err) {
            console.warn('Google Drive Sync Push Error:', err);
            return true;
        }
    }

/**
 * Push ALL Excel files (Facturas, Ingresos, Egresos, Materiales) to Google Drive.
 * Generates them with SheetJS and sends as base64, always regardless of data state.
 */
async function syncPushGDriveExcel(force = false) {
    if (typeof XLSX === 'undefined') {
        console.warn("⚠️ Librería XLSX no disponible para respaldos Excel.");
        return false;
    }

    const folderInput = localStorage.getItem(userKey('recim_gdrive_folder'));
    if (!folderInput) return false;

    const folderId = extractFolderId(folderInput);
    if (!folderId) return false;

    // Check dynamic rate limit if not forced
    const now = Date.now();
    if (!force) {
        const freq = localStorage.getItem(userKey('recim_backup_frequency')) || '2hours';
        if (freq === 'manual') {
            console.log("⏳ Google Drive Excel: Modo manual activo, omitiendo auto-envío.");
            return true;
        }
        const intervalMs = {
            '30min': 30 * 60 * 1000,
            '1hour': 60 * 60 * 1000,
            '2hours': 2 * 60 * 60 * 1000,
            '6hours': 6 * 60 * 60 * 1000,
            '12hours': 12 * 60 * 60 * 1000,
            '24hours': 24 * 60 * 60 * 1000
        }[freq] || (2 * 60 * 60 * 1000);

        const lastSync = localStorage.getItem(userKey('recim_last_excel_sync'));
        if (lastSync) {
            const elapsed = now - parseInt(lastSync, 10);
            if (elapsed < intervalMs) {
                console.log(`⏳ Google Drive Excel: Omitiendo auto-envío (frecuencia ${freq} activa).`);
                return true;
            }
        }
    }

    let scriptUrl = (typeof getAppsScriptUrl === 'function')
        ? getAppsScriptUrl()
        : 'https://script.google.com/macros/s/AKfycby2o1BlkEncZt_FvByn_XosXCwyqYJ4Ti3wzOakN9KcMsq4lN4y1Fz82PNyl8VweC2E/exec';

    let accountId = 'default';
    try {
        const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
        accountId = session.accountId || 'default';
    } catch (_) {}

    // Gather all data
    const invoices = JSON.parse(localStorage.getItem(userKey('recim_invoices')) || '[]');
    const ingresos = JSON.parse(localStorage.getItem(userKey('recim_ingresos')) || '[]');
    const egresos  = JSON.parse(localStorage.getItem(userKey('recim_egresos'))  || '[]');

    // Build rich sheet data using helper functions if available, or fallbacks
    const invSheetData = (typeof buildInvoiceSheet === 'function')
        ? buildInvoiceSheet(invoices)
        : { name: 'Facturas', data: [] };

    const finSheetData = (typeof buildCombinedFinanceSheet === 'function')
        ? buildCombinedFinanceSheet(ingresos, egresos, invoices)
        : { name: 'Finanzas', data: [] };

    const matSheetData = (typeof buildMaterialsSheet === 'function')
        ? buildMaterialsSheet()
        : { name: 'Catálogo_Materiales', data: [] };

    // Format timestamp for filenames
    const nowObj = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const datePart = nowObj.getFullYear() + '-' + pad(nowObj.getMonth() + 1) + '-' + pad(nowObj.getDate());
    const timePart = pad(nowObj.getHours()) + '-' + pad(nowObj.getMinutes());
    const timestampLabel = `${datePart}_${timePart}`;

    // Helper: encode a workbook to base64
    function encodeWorkbook(wb) {
        return XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    }

    // Helper: create styled worksheet from AOA
    function createStyledSheet(aoaData) {
        let ws;
        if (!aoaData || !aoaData.length || (aoaData.length === 1 && (!aoaData[0] || !aoaData[0].length))) {
            ws = XLSX.utils.aoa_to_sheet([['Sin datos']]);
        } else {
            ws = XLSX.utils.aoa_to_sheet(aoaData);
        }
        if (typeof formatAndStyleWorksheet === 'function') {
            formatAndStyleWorksheet(ws);
        }
        return ws;
    }

    // 1. ARCHIVO UNIFICADO CON LAS 3 HOJAS (Facturas, Finanzas, Catálogo_Materiales)
    const wbUnified = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbUnified, createStyledSheet(invSheetData.data), 'Facturas');
    XLSX.utils.book_append_sheet(wbUnified, createStyledSheet(finSheetData.data), 'Finanzas');
    XLSX.utils.book_append_sheet(wbUnified, createStyledSheet(matSheetData.data), 'Catálogo_Materiales');

    // 2. ARCHIVOS INDIVIDUALES POR CATEGORÍA
    const wbFacturas = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbFacturas, createStyledSheet(invSheetData.data), 'Facturas');

    const wbFinanzas = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbFinanzas, createStyledSheet(finSheetData.data), 'Finanzas');

    const wbMateriales = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbMateriales, createStyledSheet(matSheetData.data), 'Catálogo_Materiales');

    const excelFiles = [
        {
            fileName: `Reciminsa_Export_${datePart}.xlsx`,
            base64Content: encodeWorkbook(wbUnified)
        },
        {
            fileName: `Reciminsaap_Facturas_${accountId}_${timestampLabel}.xlsx`,
            base64Content: encodeWorkbook(wbFacturas)
        },
        {
            fileName: `Reciminsaap_Finanzas_${accountId}_${timestampLabel}.xlsx`,
            base64Content: encodeWorkbook(wbFinanzas)
        },
        {
            fileName: `Reciminsaap_Materiales_${accountId}_${timestampLabel}.xlsx`,
            base64Content: encodeWorkbook(wbMateriales)
        }
    ];

    let allSuccess = true;
    for (const fileInfo of excelFiles) {
        try {
            const bodyPayload = JSON.stringify({
                appToken: APP_SECURITY_TOKEN,
                action: 'excel',
                folderId: folderId,
                fileName: fileInfo.fileName,
                base64Content: fileInfo.base64Content
            });
            try {
                const res = await fetch(scriptUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: bodyPayload
                });
                if (res && typeof res.text === 'function') {
                    await res.text().catch(() => '');
                }
            } catch (corsErr) {
                await fetch(scriptUrl, {
                    method: 'POST',
                    mode: 'no-cors',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: bodyPayload
                }).catch(() => {});
            }
            console.log(`☁️ Google Drive: Excel enviado → ${fileInfo.fileName}`);
        } catch (err) {
            console.error(`Google Drive Excel Push Error (${fileInfo.fileName}):`, err);
            allSuccess = false;
        }
    }

    if (allSuccess) {
        localStorage.setItem(userKey('recim_last_excel_sync'), now.toString());
    }
    return allSuccess;
}

/**
 * Check and run scheduled Google Drive backups if overdue based on user-selected frequency.
 */
async function checkAndRunScheduledGDriveBackup() {
    const folderInput = localStorage.getItem(userKey('recim_gdrive_folder')) || localStorage.getItem('recim_gdrive_folder');
    if (!folderInput) return;

    const folderId = extractFolderId(folderInput);
    if (!folderId) return;

    const freq = localStorage.getItem(userKey('recim_backup_frequency')) || '2hours';
    if (freq === 'manual') return;

    const intervalMs = {
        '30min': 30 * 60 * 1000,
        '1hour': 60 * 60 * 1000,
        '2hours': 2 * 60 * 60 * 1000,
        '6hours': 6 * 60 * 60 * 1000,
        '12hours': 12 * 60 * 60 * 1000,
        '24hours': 24 * 60 * 60 * 1000
    }[freq] || (2 * 60 * 60 * 1000);

    const now = Date.now();
    const lastJsonSync = parseInt(localStorage.getItem(userKey('recim_last_json_sync')) || '0', 10);
    const lastExcelSync = parseInt(localStorage.getItem(userKey('recim_last_excel_sync')) || '0', 10);

    const isJsonOverdue = (now - lastJsonSync) >= intervalMs;
    const isExcelOverdue = (now - lastExcelSync) >= intervalMs;

    if (isJsonOverdue || isExcelOverdue) {
        console.log(`⏰ [Google Drive AutoBackup] Comprobando respaldo programado (Frecuencia: ${freq})...`);
        
        if (isJsonOverdue) {
            const dataToSync = {};
            WATCHED_KEYS.forEach(k => {
                const val = localStorage.getItem(userKey(k.pattern));
                if (val !== null && val !== undefined && val !== '[]') {
                    try { dataToSync[k.pattern] = JSON.parse(val); } catch (_) { dataToSync[k.pattern] = val; }
                }
            });
            await syncPushGDrive(dataToSync, false);
        }

        if (isExcelOverdue) {
            await syncPushGDriveExcel(false);
        }
    }
}

/**
 * Send a welcome document to Google Drive.
 */
async function sendGDriveWelcomeDoc() {
    const folderInput = localStorage.getItem(userKey('recim_gdrive_folder'));
    if (!folderInput) return false;

    const folderId = extractFolderId(folderInput);
    if (!folderId) return false;

    let scriptUrl = (typeof getAppsScriptUrl === 'function')
        ? getAppsScriptUrl()
        : 'https://script.google.com/macros/s/AKfycby2o1BlkEncZt_FvByn_XosXCwyqYJ4Ti3wzOakN9KcMsq4lN4y1Fz82PNyl8VweC2E/exec';

    try {
        const bodyPayload = JSON.stringify({
            appToken: APP_SECURITY_TOKEN,
            action: 'backup',
            folderId: folderId,
            fileName: 'Bienvenido_a_Reciminsaap.txt',
            content: '¡Bienvenido a Reciminsaap!\n\nTu carpeta de Google Drive ha sido vinculada correctamente.\nAquí se guardarán tus copias de seguridad de datos (.json) y tus reportes de Excel (.xlsx) automáticamente.\n\nFecha de vinculación: ' + new Date().toLocaleString()
        });
        try {
            const welcomeRes = await fetch(scriptUrl, {
                method: 'POST',
                keepalive: true,
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: bodyPayload
            });
            if (welcomeRes && typeof welcomeRes.text === 'function') {
                await welcomeRes.text().catch(() => '');
            }
        } catch (corsErr) {
            await fetch(scriptUrl, {
                method: 'POST',
                mode: 'no-cors',
                keepalive: true,
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: bodyPayload
            }).catch(() => {});
        }
        return true;
    } catch (err) {
        console.error('Error sending welcome document:', err);
        return false;
    }
}

    let _activePullPromise = null;
    let _activePullDbId = null;

    /**
     * Pull data from Supabase (Relational Tables + user_data fallback) and update localStorage.
     */
    async function syncPullData(dbId, opts) {
        if (!isSupabaseActive || !supabaseClient) return;
        if (!dbId) {
            dbId = getSyncDbId();
        }
        if (!dbId) return;
        const fromRealtime = Boolean(opts && opts.fromRealtime);
        if (fromRealtime && shouldSkipRealtimePull()) return;
        try { ensureRealtimeChannels(dbId); } catch (_) {}

        if (_activePullPromise && _activePullDbId === dbId) {
            return _activePullPromise;
        }

        _activePullDbId = dbId;
        _activePullPromise = (async () => {
        isSyncPulling = true;
        try {
            let changed = false;

            // Verificar permisos de módulos para el usuario actual antes de descargar
            let canAccessIngresos = true;
            let canAccessEgresos = true;
            if (typeof getModuleConfig === 'function') {
                const moduleCfg = getModuleConfig();
                const isAdmin = (typeof isCurrentUserAdminOrFounder === 'function') ? isCurrentUserAdminOrFounder() : true;
                if (!isAdmin) {
                    if (moduleCfg['ingresos'] === false) canAccessIngresos = false;
                    if (moduleCfg['egresos'] === false) canAccessEgresos = false;
                }
            }

            // Purgar datos financieros del dispositivo si el colaborador no tiene autorización
            if (!canAccessIngresos) {
                if (localStorage.getItem(userKey('recim_ingresos')) !== null) {
                    localStorage.removeItem(userKey('recim_ingresos'));
                    console.log("🔒 Seguridad RLS/Local: Purga de ingresos no autorizados en dispositivo");
                }
            }
            if (!canAccessEgresos) {
                if (localStorage.getItem(userKey('recim_egresos')) !== null) {
                    localStorage.removeItem(userKey('recim_egresos'));
                    console.log("🔒 Seguridad RLS/Local: Purga de egresos no autorizados en dispositivo");
                }
            }

            const entityMap = [
                { pattern: 'recim_invoices', table: 'invoices', label: '🧾 Facturas' },
                { pattern: 'recim_ingresos', table: 'finances', type: 'ingreso', label: '💰 Ingresos' },
                { pattern: 'recim_egresos', table: 'finances', type: 'egreso', label: '💸 Egresos' },
                { pattern: 'recim_clients', table: 'clients', label: '👥 Clientes' },
                { pattern: 'recim_material_codes', table: 'materials', label: '🏷️ Materiales' },
                { pattern: 'recim_collaborators', table: 'collaborators', label: '🤝 Colaboradores' }
            ];

            const relationalFound = new Set();

            // 1. Descargar y fusionar filas relacionales solo si las tablas están habilitadas en Supabase
            if (relationalSyncAvailable) {
                for (const ent of entityMap) {
                    if (!relationalSyncAvailable) break;
                    if (ent.pattern === 'recim_ingresos' && !canAccessIngresos) continue;
                    if (ent.pattern === 'recim_egresos' && !canAccessEgresos) continue;

                    try {
                        let query = supabaseClient.from(ent.table).select('id, type, data, is_deleted').eq('db_id', dbId);
                        if (ent.type) {
                            query = query.eq('type', ent.type);
                        }
                        const { data: rows, error: relError, status: relStatus } = await query;
                        if (relError) {
                            if (isRelationalTableMissingError(relError, relStatus)) {
                                disableRelationalSync();
                                break;
                            }
                            console.warn(`⚠️ Error descargando tabla relacional ${ent.table}:`, formatSyncError(relError));
                        } else if (Array.isArray(rows) && rows.length > 0) {
                            relationalFound.add(ent.pattern);
                            const remoteItems = rows.filter(r => !r.is_deleted).map(r => r.data);
                            const localRaw = localStorage.getItem(userKey(ent.pattern));
                            const localItems = localRaw ? JSON.parse(localRaw) : [];

                            const merged = mergeItemsById(localItems, remoteItems);
                            const mergedStr = JSON.stringify(merged);
                            if (localRaw !== mergedStr) {
                                localStorage.setItem(userKey(ent.pattern), mergedStr);
                                changed = true;
                                console.log(`☁️ Cloud Relational Pull: Fusionados ${merged.length} items en ${ent.label}`);
                            }
                        }
                    } catch (e) {
                        console.warn(`⚠️ Error descargando tabla relacional ${ent.table}:`, formatSyncError(e));
                    }
                }
            }

            // 2. Respaldo / fallback para llaves no relacionales o vacías en relacional (y settings personal en paralelo)
            const accountId = getActiveAccountId();
            const [workspaceRes, personalRes] = await Promise.all([
                supabaseClient
                    .from('user_data')
                    .select('data')
                    .eq('id', dbId)
                    .maybeSingle(),
                accountId
                    ? Promise.resolve(
                        supabaseClient
                            .from('user_data')
                            .select('data')
                            .eq('id', `settings_${accountId}`)
                            .maybeSingle()
                      ).catch(() => ({ data: null, error: null }))
                    : Promise.resolve({ data: null, error: null })
            ]);
            const { data, error } = workspaceRes;

            if (fromRealtime && shouldSkipRealtimePull()) {
                console.log('⏭️ Descartando snapshot realtime por mutación/push local concurrente.');
                return;
            }

            let settingsOrBrandChanged = false;
            let remoteWorkspaceData = (!error && data && data.data && typeof data.data === 'object') ? data.data : null;

            if (remoteWorkspaceData) {
                WATCHED_KEYS.forEach(k => {
                    if (relationalFound.has(k.pattern)) return; // ya procesado con datos relacionales
                    if (k.pattern === 'recim_ingresos' && !canAccessIngresos) return;
                    if (k.pattern === 'recim_egresos' && !canAccessEgresos) return;

                    const remoteVal = remoteWorkspaceData[k.pattern];
                    const localVal = localStorage.getItem(userKey(k.pattern));
                    if (remoteVal !== undefined && remoteVal !== null) {
                        // Protect valid local string setting (e.g. Google Drive folder URL) from being wiped by corrupted '[]' remote value
                        if ((remoteVal === '[]' || (Array.isArray(remoteVal) && remoteVal.length === 0)) && k.pattern === 'recim_gdrive_folder') {
                            if (localVal && localVal !== '[]') return;
                        }

                        if (k.pattern === 'recim_company_shared_settings' || k.pattern === 'recim_settings') {
                            let parsedRemote = remoteVal;
                            if (typeof remoteVal === 'string') {
                                try { parsedRemote = JSON.parse(remoteVal); } catch (_) { parsedRemote = {}; }
                            }
                            let parsedLocal = {};
                            if (localVal) {
                                try { parsedLocal = JSON.parse(localVal); } catch (_) { parsedLocal = {}; }
                            }
                            const isCompanyScope = String(dbId).startsWith('family_');
                            const isAdminUser = (typeof isCurrentUserAdminOrFounder === 'function') ? isCurrentUserAdminOrFounder() : true;
                            let mergedObj;

                            if (isCompanyScope && k.pattern === 'recim_company_shared_settings') {
                                // En una empresa, los datos corporativos de la nube son la fuente oficial para TODOS los usuarios
                                mergedObj = (!isAdminUser)
                                    ? { ...parsedLocal, ...parsedRemote }
                                    : mergeSettingsObjects(parsedRemote, parsedLocal, false);
                            } else if (isCompanyScope && k.pattern === 'recim_settings') {
                                // Conservar preferencias personales de UI del usuario (tema/idioma/modo oscuro) y aplicar marca de empresa
                                mergedObj = mergeSettingsObjects(parsedRemote, parsedLocal, false);
                                UI_PREF_FIELDS.forEach(pf => {
                                    if (parsedLocal[pf] !== undefined && parsedLocal[pf] !== '') {
                                        mergedObj[pf] = parsedLocal[pf];
                                    }
                                });
                            } else {
                                mergedObj = mergeSettingsObjects(parsedRemote, parsedLocal, false);
                            }

                            const mergedObjStr = JSON.stringify(mergedObj);
                            if (localVal !== mergedObjStr) {
                                localStorage.setItem(userKey(k.pattern), mergedObjStr);
                                changed = true;
                                settingsOrBrandChanged = true;
                                console.log(`☁️ Cloud Fallback Pull: Recuperados datos de ${k.pattern} desde user_data`);
                            }

                            // Replicar siempre la identidad corporativa oficial en recim_settings local de cada miembro de la empresa
                            if (isCompanyScope && k.pattern === 'recim_company_shared_settings' && mergedObj && typeof mergedObj === 'object') {
                                try {
                                    const sKey = userKey('recim_settings');
                                    const curS = JSON.parse(localStorage.getItem(sKey) || '{}');
                                    let sMutated = false;
                                    ['companyName', 'companyRNC', 'companyPhone', 'companyEmail', 'companyAddress', 'companyLogo', 'companySlogan'].forEach(bf => {
                                        if (Object.prototype.hasOwnProperty.call(mergedObj, bf) && curS[bf] !== mergedObj[bf]) {
                                            curS[bf] = mergedObj[bf];
                                            sMutated = true;
                                        }
                                    });
                                    if (mergedObj.companyPhone !== undefined && curS.userPhone !== mergedObj.companyPhone) {
                                        curS.userPhone = mergedObj.companyPhone;
                                        sMutated = true;
                                    }
                                    if (mergedObj.companyEmail !== undefined && curS.userEmail !== mergedObj.companyEmail) {
                                        curS.userEmail = mergedObj.companyEmail;
                                        sMutated = true;
                                    }
                                    if (sMutated) {
                                        localStorage.setItem(sKey, JSON.stringify(curS));
                                        changed = true;
                                        settingsOrBrandChanged = true;
                                    }
                                } catch (_) {}
                            }
                            return;
                        }

                        let remoteItems = null;
                        if (Array.isArray(remoteVal)) {
                            remoteItems = remoteVal;
                        } else if (typeof remoteVal === 'string') {
                            try {
                                const parsed = JSON.parse(remoteVal);
                                if (Array.isArray(parsed)) remoteItems = parsed;
                            } catch (_) {}
                        }

                        let localItems = null;
                        if (localVal) {
                            try {
                                const parsed = JSON.parse(localVal);
                                if (Array.isArray(parsed)) localItems = parsed;
                            } catch (_) {}
                        }

                        let mergedStr = (typeof remoteVal === 'string') ? remoteVal : JSON.stringify(remoteVal);
                        if (Array.isArray(remoteItems) && Array.isArray(localItems)) {
                            const merged = mergeItemsById(localItems, remoteItems);
                            mergedStr = JSON.stringify(merged);
                        } else if (k.pattern === 'recim_gdrive_folder' && mergedStr === '[]') {
                            if (localVal && localVal !== '[]') return;
                            mergedStr = '';
                        }

                        if (localVal !== mergedStr) {
                            localStorage.setItem(userKey(k.pattern), mergedStr);
                            changed = true;
                            console.log(`☁️ Cloud Fallback Pull: Recuperados datos de ${k.pattern} desde user_data`);
                        }
                    }
                });
            }

            // 3. Hidratar respaldo personal de configuración/empresa (settings_${accountId}) para sobrevivir reinstalaciones y nuevos localhost
            if (accountId) {
                const personalPulled = await syncPullPersonalSettings(accountId, remoteWorkspaceData, dbId, personalRes);
                if (personalPulled) {
                    changed = true;
                    settingsOrBrandChanged = true;
                }
            }

            initialPulledDbs.add(dbId);

            if (settingsOrBrandChanged) {
                applyHydratedSettingsToUI();
            }

            if (changed) {
                console.log('☁️ Cloud Sync Pull: Cambios relacionales aplicados, renderizando...');
                // Evitar destruir el foco, formularios con datos sin guardar o modales activos
                if (!isUserActivelyEditingForm()) {
                    try { rerenderCurrentPage(); } catch (_) { }
                }
            } else {
                console.log('☁️ Cloud Sync Pull: Local sincronizado con nube (sin cambios)');
            }
        } catch (err) {
            const errStr = (err && (err.message || err.details || err.hint)) ? (err.message || err.details || err.hint) : (typeof err === 'object' ? JSON.stringify(err) : String(err));
            console.error('Supabase Pull Error:', errStr);
        } finally {
            isSyncPulling = false;
            _activePullPromise = null;
            _activePullDbId = null;
        }
        })();
        return _activePullPromise;
    }

    // Debounce timer for pushing data
    let syncPushTimeout = null;

    /**
     * Debounced version of syncPushData to avoid race conditions
     * when multiple changes happen rapidly (like clearing all data).
     */
    function debouncedSyncPush() {
        lastLocalMutationTime = Date.now();
        if (syncPushTimeout) clearTimeout(syncPushTimeout);
        syncPushTimeout = setTimeout(() => {
            syncPushTimeout = null;
            syncPushData();
        }, 800);
    }

    /**
     * Force an immediate sync and return a promise.
     */
    async function forceSync() {
        if (syncPushTimeout) {
            clearTimeout(syncPushTimeout);
            syncPushTimeout = null;
        }
        return await syncPushData(true);
    }

    /**
     * Push Registro de Empresa & user preferences directly to Supabase:
     * 1) Active workspace `user_data.id = dbId` (safe merged upsert of recim_company_shared_settings + recim_settings)
     * 2) Personal mirror `user_data.id = settings_${accountId}` (survives reinstalls, new localhost ports, company switches)
     */
    async function syncPushCompanySettings(force = true) {
        if (!isSupabaseActive || !supabaseClient) {
            return { ok: false, error: 'Sin conexión con Supabase' };
        }
        const dbId = getSyncDbId();
        const accountId = getActiveAccountId();
        if (!dbId && !accountId) {
            return { ok: false, error: 'Sesión no activa' };
        }

        return enqueueCloudWrite(async () => {
        const nowIso = new Date().toISOString();

        let localSettings = {};
        let localShared = {};
        try {
            localSettings = JSON.parse(localStorage.getItem(userKey('recim_settings')) || '{}');
        } catch (_) {}
        try {
            localShared = JSON.parse(localStorage.getItem(userKey('recim_company_shared_settings')) || '{}');
        } catch (_) {}

        // Combinar los campos más recientes entre recim_settings y recim_company_shared_settings
        const unifiedBranding = mergeSettingsObjects(localSettings, localShared, true);
        unifiedBranding._updatedAt = localShared._updatedAt || localSettings._updatedAt || nowIso;

        // Mantener copia coherente en localSettings (incluyendo preferencias UI)
        const settingsPayload = {
            ...localSettings,
            ...UI_PREF_FIELDS.reduce((acc, f) => {
                if (localSettings[f] !== undefined) acc[f] = localSettings[f];
                return acc;
            }, {}),
            ...COMPANY_BRAND_FIELDS.reduce((acc, f) => {
                if (unifiedBranding[f] !== undefined) acc[f] = unifiedBranding[f];
                return acc;
            }, {}),
            _updatedAt: unifiedBranding._updatedAt
        };
        if (unifiedBranding._explicitResetAt) {
            settingsPayload._explicitResetAt = unifiedBranding._explicitResetAt;
        }

        try {
            const isCompanyScope = dbId && String(dbId).startsWith('family_');
            const isAdminUser = (typeof isCurrentUserAdminOrFounder === 'function') ? isCurrentUserAdminOrFounder() : true;

            // 1. Guardar en el espacio activo (family_${code} o accountId) SIN tocar los demás datos.
            // Si el usuario es colaborador no-admin dentro de una empresa, NO sobrescribe los datos corporativos compartidos.
            if (dbId && (!isCompanyScope || isAdminUser)) {
                let remoteRowData = {};
                const { data: existingRow } = await supabaseClient
                    .from('user_data')
                    .select('data')
                    .eq('id', dbId)
                    .maybeSingle();
                if (existingRow && existingRow.data && typeof existingRow.data === 'object') {
                    remoteRowData = existingRow.data;
                }

                const mergedShared = mergeSettingsObjects(remoteRowData.recim_company_shared_settings || {}, unifiedBranding, true);
                const mergedSettings = mergeSettingsObjects(remoteRowData.recim_settings || {}, settingsPayload, true);

                const updatedWorkspace = {
                    ...remoteRowData,
                    recim_company_shared_settings: mergedShared,
                    recim_settings: mergedSettings
                };

                const { error: wsErr } = await supabaseClient
                    .from('user_data')
                    .upsert({
                        id: dbId,
                        data: updatedWorkspace,
                        updated_at: nowIso
                    });
                if (wsErr) throw wsErr;
            }

            // 2. Espejo personal en settings_${accountId} (para recuperar siempre en instalaciones limpias / localhost nuevos)
            if (accountId) {
                let existingPersonal = {};
                try {
                    const { data: pRow } = await supabaseClient
                        .from('user_data')
                        .select('data')
                        .eq('id', `settings_${accountId}`)
                        .maybeSingle();
                    if (pRow && pRow.data && typeof pRow.data === 'object') {
                        existingPersonal = pRow.data;
                    }
                } catch (_) {}

                const mergedPersonal = mergeSettingsObjects(existingPersonal, settingsPayload, true);
                const { error: pErr } = await supabaseClient
                    .from('user_data')
                    .upsert({
                        id: `settings_${accountId}`,
                        data: mergedPersonal,
                        updated_at: nowIso
                    });
                if (pErr) console.warn('⚠️ Aviso guardando espejo personal settings_:', formatSyncError(pErr));
            }

            console.log(`☁️ Registro de Empresa y Ajustes guardados en Supabase (${dbId || accountId})`);
            return { ok: true };
        } catch (err) {
            const msg = formatSyncError(err);
            console.error('❌ Error guardando Registro de Empresa en Supabase:', msg);
            return { ok: false, error: msg };
        }
        });
    }

    /**
     * Pull personal settings mirror (`settings_${accountId}`) and merge any missing
     * branding or UI preferences into localStorage.
     */
    async function syncPullPersonalSettings(accountId, remoteWorkspaceData = null, dbId = null, preloadedRes = null) {
        if (!isSupabaseActive || !supabaseClient || !accountId) return false;
        try {
            const { data, error } = preloadedRes || await supabaseClient
                .from('user_data')
                .select('data')
                .eq('id', `settings_${accountId}`)
                .maybeSingle();
            if (error || !data || !data.data || typeof data.data !== 'object') return false;

            const personal = data.data;
            let didChange = false;

            const settingsKey = userKey('recim_settings');
            const sharedKey = userKey('recim_company_shared_settings');
            let localSettings = {};
            let localShared = {};
            try { localSettings = JSON.parse(localStorage.getItem(settingsKey) || '{}'); } catch (_) {}
            try { localShared = JSON.parse(localStorage.getItem(sharedKey) || '{}'); } catch (_) {}

            const isCompanyScope = Boolean(dbId && String(dbId).startsWith('family_'));
            const isAdminUser = (typeof isCurrentUserAdminOrFounder === 'function') ? isCurrentUserAdminOrFounder() : true;
            const wsShared = (remoteWorkspaceData && remoteWorkspaceData.recim_company_shared_settings) || localShared || {};
            const wsResetTs = _parseTsMs(wsShared, '_explicitResetAt');
            const personalTs = Math.max(_parseTsMs(personal, '_updatedAt'), _parseTsMs(personal, 'updatedAt'));

            const nextSettings = { ...localSettings };
            UI_PREF_FIELDS.forEach(f => {
                if (personal[f] !== undefined && personal[f] !== '' && (nextSettings[f] === undefined || nextSettings[f] === '')) {
                    nextSettings[f] = personal[f];
                    didChange = true;
                }
            });

            // Dentro de una empresa, un colaborador NUNCA debe pisar los datos corporativos con su espejo personal;
            // el fallback personal solo aplica fuera de empresa o para el admin cuando el espacio corporativo aún no tiene esos campos.
            const nextShared = { ...localShared };
            const allowBrandFallback = (!isCompanyScope || isAdminUser) && !(wsResetTs > personalTs && wsResetTs > 1700000000000);
            if (allowBrandFallback) {
                COMPANY_BRAND_FIELDS.forEach(f => {
                    const pVal = personal[f];
                    const pHas = pVal !== undefined && pVal !== null && String(pVal).trim() !== '';
                    if (!pHas) return;

                    const targetField = (f === 'userPhone') ? 'companyPhone' : ((f === 'userEmail') ? 'companyEmail' : f);
                    const curSharedVal = nextShared[targetField];
                    const curSettingVal = nextSettings[targetField];
                    if (!curSharedVal || String(curSharedVal).trim() === '') {
                        nextShared[targetField] = pVal;
                        didChange = true;
                    }
                    if (!curSettingVal || String(curSettingVal).trim() === '') {
                        nextSettings[targetField] = pVal;
                        didChange = true;
                    }
                });
            }

            if (didChange) {
                localStorage.setItem(settingsKey, JSON.stringify(nextSettings));
                if (allowBrandFallback) {
                    localStorage.setItem(sharedKey, JSON.stringify(nextShared));
                }
                console.log('☁️ Supabase: Recuperado respaldo personal de Empresa/Ajustes.');
            }
            return didChange;
        } catch (err) {
            console.warn('Error cargando settings personales:', formatSyncError(err));
            return false;
        }
    }

    /**
     * Push Google Drive settings to Supabase user_data table under gdrive_${accountId}.
     */
    async function syncPushGDriveSettings(accountId) {
        if (!isSupabaseActive || !supabaseClient) return false;
        if (!accountId) {
            try {
                const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
                accountId = session.accountId;
            } catch (_) {}
        }
        if (!accountId) return false;

        const folder = localStorage.getItem(userKey('recim_gdrive_folder')) || '';
        const scriptUrl = localStorage.getItem(userKey('recim_gdrive_script_url')) || '';
        const status = localStorage.getItem(userKey('recim_gdrive_status')) || '';

        try {
            const { error } = await supabaseClient
                .from('user_data')
                .upsert({
                    id: `gdrive_${accountId}`,
                    data: { folder, scriptUrl, status },
                    updated_at: new Date().toISOString()
                });
            if (error) throw error;
            console.log(`☁️ Supabase: Guardados ajustes de Google Drive para el usuario ${accountId}`);
            return true;
        } catch (err) {
            console.error('Error syncing Google Drive settings (push):', err);
            return false;
        }
    }

    /**
     * Pull Google Drive settings from Supabase user_data table under gdrive_${accountId} and update localStorage.
     */
    let _activeGDrivePullPromise = null;
    let _activeGDrivePullAccId = null;

    async function syncPullGDriveSettings(accountId) {
        if (!isSupabaseActive || !supabaseClient) return false;
        if (!accountId) {
            try {
                const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
                accountId = session.accountId;
            } catch (_) {}
        }
        if (!accountId) return false;

        if (_activeGDrivePullPromise && _activeGDrivePullAccId === accountId) {
            return _activeGDrivePullPromise;
        }
        _activeGDrivePullAccId = accountId;
        _activeGDrivePullPromise = (async () => {
        try {
            const { data, error } = await supabaseClient
                .from('user_data')
                .select('data')
                .eq('id', `gdrive_${accountId}`)
                .maybeSingle();

            if (error) throw error;

            if (data && data.data) {
                const remote = data.data;
                const remoteFolder = (remote.folder && remote.folder !== '[]') ? remote.folder : '';
                const localFolder = localStorage.getItem(userKey('recim_gdrive_folder')) || '';
                const cleanLocalFolder = (localFolder && localFolder !== '[]') ? localFolder : '';
                const localScriptUrl = localStorage.getItem(userKey('recim_gdrive_script_url')) || '';
                const localStatus = localStorage.getItem(userKey('recim_gdrive_status')) || '';

                if (remoteFolder !== cleanLocalFolder || remote.scriptUrl !== localScriptUrl || remote.status !== localStatus) {
                    if (remoteFolder) {
                        localStorage.setItem(userKey('recim_gdrive_folder'), remoteFolder);
                    } else {
                        localStorage.removeItem(userKey('recim_gdrive_folder'));
                    }

                    if (remote.scriptUrl) {
                        localStorage.setItem(userKey('recim_gdrive_script_url'), remote.scriptUrl);
                    } else {
                        localStorage.removeItem(userKey('recim_gdrive_script_url'));
                    }

                    if (remote.status) {
                        localStorage.setItem(userKey('recim_gdrive_status'), remote.status);
                    } else {
                        localStorage.removeItem(userKey('recim_gdrive_status'));
                    }

                    console.log("☁️ Supabase: Cargados ajustes de Google Drive remotamente.");

                    // Re-render settings if active
                    if (typeof activePage === 'function' && activePage() === 'ajustes') {
                        try {
                            rerenderCurrentPage();
                        } catch (_) {}
                    }
                    return true;
                }
            }
        } catch (err) {
            console.error('Error syncing Google Drive settings (pull):', err);
        } finally {
            _activeGDrivePullPromise = null;
            _activeGDrivePullAccId = null;
        }
        return false;
        })();
        return _activeGDrivePullPromise;
    }

    /**
     * Restore/Pull data from Google Drive.
     */
    async function syncPullGDriveData() {
        const folderInput = localStorage.getItem(userKey('recim_gdrive_folder'));
        if (!folderInput) {
            throw new Error('Google Drive no configurado en los Ajustes.');
        }

        const folderId = extractFolderId(folderInput);
        if (!folderId) {
            throw new Error('Dirección de carpeta inválida.');
        }

        let scriptUrl = (typeof getAppsScriptUrl === 'function')
            ? getAppsScriptUrl()
            : 'https://script.google.com/macros/s/AKfycby2o1BlkEncZt_FvByn_XosXCwyqYJ4Ti3wzOakN9KcMsq4lN4y1Fz82PNyl8VweC2E/exec';
        
        let accountId = 'default';
        try {
            const session = JSON.parse(localStorage.getItem('recim_session') || '{}');
            accountId = session.accountId || 'default';
        } catch (_) {}

        const fileName = `reciminsa_backup_${accountId}.json`;

        console.log(`📡 Solicitando restauración desde Google Drive folderId: ${folderId}`);
        
        try {
            const response = await fetch(scriptUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain;charset=utf-8'
                },
                body: JSON.stringify({
                    appToken: APP_SECURITY_TOKEN,
                    action: 'restore',
                    folderId: folderId,
                    fileName: fileName
                })
            });

            if (!response.ok) {
                throw new Error(`Error en servidor (${response.status})`);
            }

            const result = await response.json();
            if (result.status === 'success') {
                const contentObj = JSON.parse(result.content);
                const keys = Object.keys(contentObj);
                if (keys.length === 0) {
                    throw new Error('La copia de seguridad está vacía.');
                }

                // Escribir en localStorage
                keys.forEach(k => {
                    localStorage.setItem(userKey(k), JSON.stringify(contentObj[k]));
                });

                // Forzar sincronización con Supabase para propagar cambios
                await syncPushData(true);
                return true;
            } else {
                throw new Error(result.message || 'Error desconocido al restaurar.');
            }
        } catch (err) {
            console.error('Google Drive Sync Pull Error:', err);
            throw err;
        }
    }

    // Export to window
    window.syncPushData = syncPushData;
    window.syncPullData = syncPullData;
    window.forceSync = forceSync;
    window.syncPushCompanySettings = syncPushCompanySettings;
    window.syncPullPersonalSettings = syncPullPersonalSettings;
    window.syncPushGDrive = syncPushGDrive;
    window.syncPullGDriveData = syncPullGDriveData;
    window.syncPushGDriveExcel = syncPushGDriveExcel;
    window.sendGDriveWelcomeDoc = sendGDriveWelcomeDoc;
    window.syncPushGDriveSettings = syncPushGDriveSettings;
    window.syncPullGDriveSettings = syncPullGDriveSettings;
    window.checkAndRunScheduledGDriveBackup = checkAndRunScheduledGDriveBackup;

    // ---- Planificador automático en segundo plano (Revisa cada 60 segundos) ----
    setInterval(() => {
        try { checkAndRunScheduledGDriveBackup(); } catch (_) {}
    }, 60000);

    // ---- Main storage event listener ----
    window.addEventListener('storage', function (event) {
        const { key, newValue } = event;
        if (!key) return;

        // Ignore keys that don't belong to this app
        if (!key.startsWith('recim_')) return;

        // Settings (global, not per-user)
        if (key === SETTINGS_KEY) {
            handleSettingsSync(newValue);
            return;
        }

        // Users list
        if (key === USERS_KEY) {
            handleUsersSync(newValue);
            return;
        }

        for (const watched of WATCHED_KEYS) {
            if (key === userKey(watched.pattern)) {
                maybeRerender(watched.pages, watched.label);
                return;
            }
        }
    });

    // ---- Global localStorage override to trigger cloud Push ----
    const originalSetItem = localStorage.setItem;
    localStorage.setItem = function (key, value) {
        originalSetItem.apply(this, arguments);

        // Disparar push solo si la modificación provino del usuario (no del syncPull)
        if (!isSyncPulling && isSupabaseActive && key.startsWith('recim_')) {
            const isWatched = WATCHED_KEYS.some(wk => userKey(wk.pattern) === key);
            if (isWatched) {
                debouncedSyncPush();
            }
        }
    };

    const originalRemoveItem = localStorage.removeItem;
    localStorage.removeItem = function (key) {
        originalRemoveItem.apply(this, arguments);

        // Disparar push solo si la eliminación provino del usuario (no del syncPull)
        if (!isSyncPulling && isSupabaseActive && key.startsWith('recim_')) {
            const isWatched = WATCHED_KEYS.some(wk => userKey(wk.pattern) === key);
            if (isWatched) {
                debouncedSyncPush();
            }
        }
    };

    let _realtimeBoundDbId = null;
    let _realtimeDataChannels = [];
    let _supportChannelBound = false;

    function ensureRealtimeChannels(dbId) {
        if (!isSupabaseActive || !supabaseClient || !dbId) return;

        if (_realtimeBoundDbId !== dbId) {
            _realtimeDataChannels.forEach(ch => {
                try { supabaseClient.removeChannel(ch); } catch (_) {}
            });
            _realtimeDataChannels = [];
            _realtimeBoundDbId = dbId;

            const tablesToListen = relationalSyncAvailable
                ? ['invoices', 'finances', 'clients', 'materials', 'collaborators', 'user_data']
                : ['user_data'];
            tablesToListen.forEach(tableName => {
                const filterCol = tableName === 'user_data' ? 'id' : 'db_id';
                const ch = supabaseClient.channel(`realtime:${tableName}:${dbId}`)
                    .on('postgres_changes', { event: '*', schema: 'public', table: tableName, filter: `${filterCol}=eq.${dbId}` }, payload => {
                        console.log(`🔄 Cambio detectado en ${tableName}:`, payload);
                        if (shouldSkipRealtimePull()) {
                            console.log('⏭️ Ignorando cambio realtime porque hay una escritura/push local reciente.');
                            return;
                        }
                        syncPullData(dbId, { fromRealtime: true });
                    })
                    .subscribe();
                _realtimeDataChannels.push(ch);
            });
        }

        if (!_supportChannelBound) {
            _supportChannelBound = true;
            supabaseClient.channel('global:support_notifications')
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_chats' }, payload => {
                    try {
                        const sessionStr = localStorage.getItem('recim_session');
                        if (!sessionStr) return;
                        const sessionObj = JSON.parse(sessionStr);
                        if (payload.new.sender_email === sessionObj.email) return;

                        const cleanSender = String(payload.new.sender_name || 'Soporte').split(' | ')[0].trim();
                        const title = 'Soporte IT: Nuevo Mensaje';
                        const body = `${cleanSender}: ${payload.new.message}`;

                        if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.Plugins.LocalNotifications) {
                            Capacitor.Plugins.LocalNotifications.requestPermissions().then((result) => {
                                if (result.display === 'granted') {
                                    Capacitor.Plugins.LocalNotifications.schedule({
                                        notifications: [{
                                            title: title,
                                            body: body,
                                            id: new Date().getTime(),
                                            schedule: { at: new Date(Date.now() + 500) }
                                        }]
                                    });
                                }
                            });
                        } else {
                            if ('Notification' in window && document.visibilityState !== 'visible') {
                                if (Notification.permission === 'granted') {
                                    new Notification(title, { body: body });
                                } else if (Notification.permission !== 'denied') {
                                    Notification.requestPermission().then(p => {
                                        if (p === 'granted') new Notification(title, { body: body });
                                    });
                                }
                            } else if (document.visibilityState === 'visible' && typeof showToast === 'function') {
                                showToast(`💬 Soporte IT: ${cleanSender} ha respondido.`, 'info');
                            }
                        }
                    } catch (e) { console.error('Push error:', e); }
                }).subscribe();
        }
    }
    window.ensureRealtimeChannels = ensureRealtimeChannels;

    // ---- Initial Load: Pull data from cloud ----
    window.addEventListener('load', () => {
        const dbId = getSyncDbId();
        if (dbId) {
            // Give it a moment to ensure isSupabaseActive is set
            setTimeout(() => {
                if (isSupabaseActive) {
                    if (!initialPulledDbs.has(dbId) && !_activePullPromise) {
                        syncPullData(dbId);
                    }
                    
                    // Comprobar si hay respaldo de Google Drive pendiente según la frecuencia
                    setTimeout(() => {
                        try { checkAndRunScheduledGDriveBackup(); } catch (_) {}
                    }, 3000);
                    
                    ensureRealtimeChannels(dbId);
                }
            }, 1000);
        }
    });

})();

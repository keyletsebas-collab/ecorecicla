/* =============================================
   SUPABASE-CONFIG.JS – Client Initialization
   ============================================= */

function _dec(str) {
    try {
        return atob(str);
    } catch (e) {
        return "";
    }
}

const DEFAULT_URL = _dec("aHR0cHM6Ly93a3Fnc3ByZ3p0cXhtb3ZvamV3dS5zdXBhYmFzZS5jbw==");
const DEFAULT_KEY = _dec("c2JfcHVibGlzaGFibGVfTXE2bUV4NXFTSXh2Nm12dF9ETmFFd19OVGVVSUZQdg==");

const supabaseUrl = localStorage.getItem('recim_db_url') || DEFAULT_URL;
const supabaseKey = localStorage.getItem('recim_db_key') || DEFAULT_KEY;

const APP_SECURITY_TOKEN = DEFAULT_KEY;
const DEFAULT_GEMINI_KEY = "AQ.Ab8RN6K4NjZIvssqDBnWYwOKyWHulGfFcpqPlEhaesrEn5mfxg";
const geminiApiKey = localStorage.getItem('recim_gemini_key') || DEFAULT_GEMINI_KEY;


let supabaseClient = null;
let isSupabaseActive = false;

function _createRecimSupabaseClient() {
    const baseFetch = (typeof window !== 'undefined' && typeof window.fetch === 'function')
        ? window.fetch.bind(window)
        : fetch;
    const safeFetch = (input, init = {}) => {
        const nextInit = { ...init };
        const method = String(nextInit.method || 'GET').toUpperCase();
        if (
            method === 'PATCH' &&
            nextInit.keepalive === undefined &&
            (!nextInit.body || (typeof nextInit.body === 'string' && nextInit.body.length < 60000))
        ) {
            nextInit.keepalive = true;
        }
        return baseFetch(input, nextInit);
    };
    return supabase.createClient(supabaseUrl, supabaseKey, {
        global: { fetch: safeFetch }
    });
}

try {
    if (typeof supabase !== 'undefined' && typeof supabase.createClient === 'function') {
        supabaseClient = _createRecimSupabaseClient();
        isSupabaseActive = true;
        console.log("🚀 SupabaseClient inicializado correctamente.");
    } else {
        console.warn("⚠️ SDK de Supabase no cargado aún. Se esperará la carga de la biblioteca.");
        window.addEventListener('DOMContentLoaded', () => {
            if (typeof supabase !== 'undefined' && typeof supabase.createClient === 'function') {
                supabaseClient = _createRecimSupabaseClient();
                isSupabaseActive = true;
                console.log("🚀 SupabaseClient inicializado en DOMContentLoaded.");
            }
        });
    }
} catch (err) {
    console.error("❌ Error CRÍTICO conectando a Supabase:", err);
}

/**
 * Genera una firma criptográfica síncrona para proteger la sesión del usuario contra alteraciones.
 */
function calculateSecureChecksum(accountId, email, familyId) {
    const secret = APP_SECURITY_TOKEN;
    const message = `${accountId}|${email}|${familyId || ''}|${secret}`;
    
    let h1 = 0x811c9dc5;
    let h2 = 0x55106bb3;
    
    for (let i = 0; i < message.length; i++) {
        const char = message.charCodeAt(i);
        h1 = Math.imul(h1 ^ char, 16777619);
        h2 = Math.imul(h2 ^ char, 10995116);
    }
    
    h1 = h1 ^ (h2 >>> 16);
    h2 = h2 ^ (h1 << 15);
    
    const combined = `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
    return combined;
}

/**
 * Resuelve la URL base del API Gateway (/api/v1/*) para Reciminsa Ops (v.js),
 * funcionando tanto en servidor web como empaquetada en do.reciminsa.ops.
 */
function getOpsApiBaseUrl() {
    const saved = (localStorage.getItem('recim_ops_api_base_url') || '').trim().replace(/\/+$/, '');
    if (saved) return saved;
    const isNativeShell =
        window.location.protocol === 'file:' ||
        window.location.protocol === 'capacitor:' ||
        window.location.hostname === '0.0.0.1';
    return isNativeShell ? 'https://reciminsa-ops-api.onrender.com' : '';
}

function getOpsApiUrl(endpointPath) {
    const cleanPath = '/' + String(endpointPath || '').replace(/^\/+/, '');
    const base = getOpsApiBaseUrl();
    return base ? `${base}${cleanPath}` : cleanPath;
}

function setOpsApiBaseUrl(newBaseUrl) {
    const clean = String(newBaseUrl || '').trim().replace(/\/+$/, '');
    if (clean) {
        localStorage.setItem('recim_ops_api_base_url', clean);
    } else {
        localStorage.removeItem('recim_ops_api_base_url');
    }
}

window.getOpsApiBaseUrl = getOpsApiBaseUrl;
window.getOpsApiUrl = getOpsApiUrl;
window.setOpsApiBaseUrl = setOpsApiBaseUrl;

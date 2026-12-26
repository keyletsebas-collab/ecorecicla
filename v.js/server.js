/* ============================================================================
   RECIMINSA OPS & API GATEWAY SERVER (Versión v.js)
   - Sirve Reciminsa Ops (Consola Administrativa conectada a Supabase) en `/`
   - Expone la API RESTful `/api/v1/*` hacia Reciminsa Field
   - Sirve el cliente móvil Reciminsa Field (CERO conexión a Supabase) en `/field`
   ============================================================================ */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { handleApiV1Request, initCloudStore, flushCloudStore } = require('./api/v1');
const { lookupCompanyFullInfo, geocodeAddressDR } = require('./api/company-lookup');

const PORT = process.env.PORT || 3040;
const ROOT = path.resolve(__dirname);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf'
};

function parseJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return resolve({});
        }
        resolve(parsed);
      } catch (_) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Token, X-Android-Id, X-Api-Key'
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // 1. Endpoints RESTful API v1 (/api/v1/*)
  if (parsedUrl.pathname.startsWith('/api/v1/')) {
    const body = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
      ? await parseJsonBody(req)
      : {};
    await handleApiV1Request(req, res, parsedUrl, body);
    return;
  }

  // 2.a Enriquecimiento completo de empresas RD (DGII + OpenStreetMap: Nombre, Dirección, Teléfono, Correo, GPS)
  if (parsedUrl.pathname === '/api/company-lookup') {
    const q = String(parsedUrl.searchParams.get('rnc') || parsedUrl.searchParams.get('q') || parsedUrl.searchParams.get('buscar') || '').trim();
    if (!q) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, found: false, error: 'Parámetro rnc o q requerido' }));
      return;
    }
    const result = await lookupCompanyFullInfo(q);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
    return;
  }

  if (parsedUrl.pathname === '/api/geocode') {
    const q = String(parsedUrl.searchParams.get('q') || '').trim();
    const results = q.length >= 3 ? await geocodeAddressDR(q) : [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, results }));
    return;
  }

  // 2. Proxy DGII Megaplus para Reciminsa Ops
  if (parsedUrl.pathname.startsWith('/api/dgii-megaplus')) {
    const rnc = parsedUrl.searchParams.get('rnc');
    const buscar = parsedUrl.searchParams.get('buscar');
    const mode = parsedUrl.searchParams.get('mode') || (buscar ? 'nombres' : 'consulta');

    let targetUrl = '';
    if (rnc) {
      targetUrl = `https://rnc.megaplus.com.do/api/consulta?rnc=${encodeURIComponent(rnc)}`;
    } else if (buscar) {
      targetUrl = `https://rnc.megaplus.com.do/api/consulta/${mode === 'nombre' ? 'nombre' : 'nombres'}?buscar=${encodeURIComponent(buscar)}`;
    } else {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: true, mensaje: 'Parámetro rnc o buscar faltante' }));
      return;
    }

    https.get(targetUrl, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      });
      proxyRes.pipe(res);
    }).on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: true, mensaje: err.message }));
    });
    return;
  }

  // 2.b Endpoint local ReciBot (/api/chat) para Reciminsa Ops
  if (parsedUrl.pathname === '/api/chat') {
    const body = req.method === 'POST' ? await parseJsonBody(req) : {};
    const safeBody = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};
    const rawMsg = String(safeBody.message || parsedUrl.searchParams.get('message') || '').trim();
    const extracted = rawMsg.includes('Consulta del usuario:')
      ? rawMsg.split('Consulta del usuario:').pop().trim()
      : rawMsg;
    const lower = extracted.toLowerCase();

    let reply = '';
    if (!extracted || /^(hola|buenas|saludos|hey|hi|hello)\b/.test(lower)) {
      reply = '¡Hola! Soy **ReciBot** 🤖 en Reciminsa Ops. Puedo ayudarte con bitácoras, monitoreo GPS de flota, pairing de dispositivos, balances y auditoría de materiales.';
    } else if (lower.includes('ayuda') || lower.includes('help') || lower.includes('que puedes hacer')) {
      reply = '**Ayuda de Reciminsa Ops (ReciBot)** 🤖<br><br>' +
        '• **Bitácoras & Bandeja Field**: Revisa, edita o aprueba recogidas de campo.<br>' +
        '• **Monitoreo GPS (Flota)**: Consulta unidades en ruta, desconectadas o fuera de turno.<br>' +
        '• **Colaboradores & Pairing**: Emite códigos OTP `REC-XXXXXX` (15 min) o revoca terminales.<br>' +
        '• **Cálculos y Auditoría**: Escribe por ejemplo `500 kg a 12` o `Auditar materiales`.';
    } else if (lower.includes('telemetria') || lower.includes('telemetría') || lower.includes('gps') || lower.includes('flota')) {
      reply = 'En **🛰️ Monitoreo GPS (Flota)** puedes ver en tiempo real las unidades conectadas (🟢 <=60s), desconectadas (🔴 >60s) y fuera de turno (🔵), además de alertas de Mock GPS o sensor apagado.';
    } else if (lower.includes('pairing') || lower.includes('vincular') || lower.includes('field')) {
      reply = 'Para vincular **Reciminsa Field**, ve a **🤝 Colaboradores & Pairing**, pulsa **🔑 Pairing** en el operador activo y usa el código `REC-XXXXXX` antes de 15 minutos.';
    }

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify({ ok: true, reply }));
    return;
  }

  // 3. Enrutamiento estático para Reciminsa Ops y Reciminsa Field
  let reqPath = decodeURI(parsedUrl.pathname);
  if (reqPath === '/field' || reqPath === '/reciminsa-field') {
    const locationTarget = reqPath + '/' + (parsedUrl.search || '');
    res.writeHead(302, {
      'Location': locationTarget,
      'Cache-Control': 'no-cache'
    });
    res.end();
    return;
  }
  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  } else if (reqPath === '/field/' || reqPath === '/reciminsa-field/') {
    reqPath = '/reciminsa-field/index.html';
  } else if (reqPath.startsWith('/field/')) {
    reqPath = '/reciminsa-field/' + reqPath.slice('/field/'.length);
  }

  const filePath = path.join(ROOT, reqPath);
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Access Denied');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*'
    });

    fs.createReadStream(filePath).pipe(res);
  });
});

if (require.main === module) {
  initCloudStore()
    .catch((err) => console.warn('[Reciminsa Ops] Advertencia initCloudStore:', err && err.message ? err.message : err))
    .finally(() => {
      server.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 [Reciminsa Ops v.js] Consola & API Gateway activa en http://localhost:${PORT}`);
        console.log(`📱 [Reciminsa Field] Cliente móvil de campo en http://localhost:${PORT}/field`);
        console.log(`🔌 [API REST v1] Endpoints activos en http://localhost:${PORT}/api/v1/*`);
      });
    });

  const gracefulShutdown = async (signal) => {
    console.log(`[Reciminsa Ops] Señal ${signal} recibida, sincronizando estado en la nube...`);
    try {
      await flushCloudStore();
    } catch (_) {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

module.exports = server;


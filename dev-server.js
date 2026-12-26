const http = require('http');
const fs = require('fs');
const path = require('path');
const { lookupCompanyFullInfo, geocodeAddressDR } = require('./v.js/api/company-lookup');

const PORT = process.env.PORT || 3000;
const ROOT = path.resolve(__dirname);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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

const server = http.createServer((req, res) => {
  // Manejador CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': '*'
    });
    res.end();
    return;
  }

  // Enriquecimiento multi-fuente de empresas RD (DGII + OpenStreetMap: Nombre, Dirección, Teléfono, Correo, GPS)
  if (req.url.startsWith('/api/company-lookup')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    const q = String(parsedUrl.searchParams.get('rnc') || parsedUrl.searchParams.get('q') || parsedUrl.searchParams.get('buscar') || '').trim();
    if (!q) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, found: false, error: 'Parámetro rnc o q requerido' }));
      return;
    }
    lookupCompanyFullInfo(q)
      .then((result) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      })
      .catch((err) => {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, found: false, error: err.message }));
      });
    return;
  }

  if (req.url.startsWith('/api/geocode')) {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    const q = String(parsedUrl.searchParams.get('q') || '').trim();
    (q.length >= 3 ? geocodeAddressDR(q) : Promise.resolve([]))
      .then((results) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, results }));
      })
      .catch((err) => {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, results: [], error: err.message }));
      });
    return;
  }

  // Proxy para la API de Megaplus DGII (evita bloqueo de CORS en navegadores)
  if (req.url.startsWith('/api/dgii-megaplus')) {
    const https = require('https');
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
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
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': '*'
      });
      proxyRes.pipe(res);
    }).on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: true, mensaje: err.message }));
    });
    return;
  }

  // Endpoint local para ReciBot (/api/chat)
  const reqPathname = (req.url || '/').split('?')[0];
  if (reqPathname === '/api/chat') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
      return;
    }

    let rawBody = '';
    let aborted = false;
    req.on('data', (chunk) => {
      rawBody += chunk;
      if (rawBody.length > 1024 * 1024) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (aborted) return;
      let payload = {};
      try {
        payload = rawBody ? JSON.parse(rawBody) : {};
      } catch (_) {
        payload = {};
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        payload = {};
      }

      const fullMsg = (typeof payload.message === 'string' ? payload.message : '').trim();
      const userMatch = fullMsg.match(/Consulta del usuario:\s*([\s\S]*)$/i);
      const userQuery = (userMatch ? userMatch[1] : fullMsg).trim();
      const norm = userQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

      let reply = '';
      if (!norm || /^(hola|buenas|buenos dias|buenas tardes|buenas noches|saludos|hi|hello)\b/.test(norm)) {
        reply = '¡Hola! Soy **ReciBot** 🤖. ¿En qué puedo ayudarte hoy?<br><br>Puedes consultarme sobre **Bitácoras**, **Facturación / NCF**, **Manejo DGII (606/607/608)**, **Materiales**, **Precios**, **Balance financiero**, **Impacto medioambiental** o **Soporte IT**.';
      } else if (norm.includes('ayuda') || norm.includes('help') || norm.includes('que puedes hacer') || norm.includes('comandos') || norm.includes('menu')) {
        reply = '**Guía rápida de ReciBot** 🤖:<br><br>' +
          '- **Navegación**: Escribe *"Ir a bitácoras"*, *"Abrir ingresos"*, *"Ir a clientes"* o *"Ir a ajustes"*.<br>' +
          '- **Cálculos**: *"500 kg a 12"*, *"5000 lbs a kg"* o *"margen compra 10 venta 18"*.<br>' +
          '- **Estado en vivo**: *"Auditar materiales"*, *"¿Cuál es mi balance?"* o *"Salud de la app"*.<br>' +
          '- **Soporte**: Si necesitas asistencia técnica, ve a **Ajustes ➡️ Soporte IT**.';
      } else if (norm.includes('dgii') || norm.includes('606') || norm.includes('607') || norm.includes('608') || norm.includes('ncf')) {
        reply = '**Manejo DGII y Comprobantes NCF** 🏛️:<br><br>' +
          'En **Facturación & Finanzas ➡️ Manejo DGII** puedes generar y exportar los formatos oficiales **606 (Compras)**, **607 (Ventas)** y **608 (Anulados)** en `.txt` y Excel. En **Facturación ➡️ Parametrizaciones** configuras tus secuencias `B01`, `B02`, `B03`, `B04`, `B14` y `B15`.';
      } else if (norm.includes('soporte') || norm.includes('ticket') || norm.includes('error') || norm.includes('problema')) {
        reply = 'Para reportar una incidencia o chatear con Soporte Técnico TI, abre **Ajustes ➡️ Soporte IT** o accede directamente a `/soporte-it/index.html`.';
      }

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(JSON.stringify({ ok: true, reply, source: 'local-dev-server' }));
    });
    return;
  }

  let reqPath = decodeURI(req.url.split('?')[0]);
  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const filePath = path.join(ROOT, reqPath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Access Denied');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    const serveFile = (targetPath) => {
      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*'
      });

      const stream = fs.createReadStream(targetPath);
      stream.pipe(res);
    };

    if (!err && stats.isDirectory()) {
      const indexFile = path.join(filePath, 'index.html');
      fs.stat(indexFile, (idxErr, idxStats) => {
        if (idxErr || !idxStats.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('404 Not Found');
          return;
        }
        serveFile(indexFile);
      });
      return;
    }

    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    serveFile(filePath);
  });
});

server.listen(PORT, () => {
  console.log(`🚀 Servidor local activo en http://localhost:${PORT}`);
});

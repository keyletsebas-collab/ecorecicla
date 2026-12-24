/* ============================================================================
   SERVICE-WORKER.JS – Resiliencia Offline-First para Reciminsa Field (v.js)
   Permite abrir el cliente móvil y capturar pesajes en zonas sin cobertura celular.
   ============================================================================ */

const FIELD_CACHE_NAME = 'reciminsa-field-vjs-v2';
const FIELD_ASSETS = [
  './',
  './index.html',
  './css/field.css',
  './js/field-app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(FIELD_CACHE_NAME).then((cache) => cache.addAll(FIELD_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('reciminsa-field-vjs-') && k !== FIELD_CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Nunca interceptar peticiones API RESTful (/api/v1/*): la cola Offline-First se gestiona en field-app.js
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(FIELD_CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
      )
  );
});


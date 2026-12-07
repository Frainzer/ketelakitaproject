const CACHE_NAME = 'ketela-kita-pwa-v2';
const APP_SHELL = [
  '/css/theme.css',
  '/js/common.js',
  '/js/home.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/images/ketela-original.jpg',
  '/images/ketela-pedas.jpg',
  '/images/paket-hemat.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache dynamic API or healthcheck responses
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  // HTML page navigations: always require live server; show clear notice if server is stopped/offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(
          '<!DOCTYPE html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Server Tidak Aktif — KETELA KITA</title><body style="font-family:sans-serif;padding:2.5rem 1.5rem;text-align:center;background:#FFFDF7;color:#5C3317;max-width:460px;margin:0 auto"><h2>Server Tidak Aktif / Sedang Offline</h2><p style="line-height:1.6;color:#6B4F3B">Tidak dapat terhubung ke server KETELA KITA. Pastikan server sudah dijalankan (<code>jalankan-website.bat</code> atau <code>npm start</code>) atau periksa koneksi internet Anda.</p><button onclick="location.reload()" style="margin-top:1rem;padding:.7rem 1.5rem;border:none;border-radius:999px;background:#EA580C;color:#fff;font-weight:700;cursor:pointer">Muat Ulang</button></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      )
    );
    return;
  }

  // Static local assets (CSS/JS/images/icons): stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

// Service worker: pré-cache atômico + cache-first. Nova versão só ativa quando o usuário aceita (evita mistura de módulos).
const VERSION = 'prosperity-e8b-1';
const ASSETS = [
  './install.js', './sync.js', './auth.js', './account.js', './supabase-js-2.47.10.umd.js',
  './', './index.html', './manifest.webmanifest',
  './app.css', './tokens.css', './lottie_light.min.js', './splash.lottie.json',
  './main.js', './db.js', './settings.js', './util.js', './views.js', './ui.js', './forms.js', './forms2.js', './forms3.js', './forms4.js', './io.js', './lock.js', './health.js', './confetti.js', './calc.js',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './apple-touch-icon-180.png', './favicon-32.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k.startsWith('prosperity-')) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;            // Supabase e demais origens: rede direta
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); }
    catch (err) {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});

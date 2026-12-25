const CACHE = 'leil-v107';
const SHELL = ['./','./index.html','./app.css','./manifest.webmanifest',
  './icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon.png',
  './js/skills.js?v=107','./js/catalog.js?v=107','./js/skills-extra.js?v=107','./js/providers.js?v=107',
  './js/local-gpu.js?v=107','./js/cpu.js?v=107','./js/local.js?v=107','./js/check.js?v=107',
  './js/learn.js?v=107','./js/why.js?v=107','./js/files.js?v=107','./js/security.js?v=107','./js/custom.js?v=107','./js/wllama-run.js?v=107','./js/models.js?v=107','./js/store.js?v=107','./vendor/pdf.min.js','./js/app.js?v=107'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /\.zip$/.test(url.pathname)) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(r => {
      const copy = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => {
      const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

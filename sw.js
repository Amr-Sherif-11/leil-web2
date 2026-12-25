/* كاش الـPWA: رقم النسخة بيتاخد من اللي في index.html وقت التسجيل — مش مكتوب بإيد هنا */
const V = (new URL(self.location.href).searchParams.get('v') || '1');
const CACHE = 'leil-v' + V;
const SHELL = ['./', './index.html', './app.css?v=' + V, './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './js/skills.js?v=' + V, './js/catalog.js?v=' + V, './js/skills-extra.js?v=' + V, './js/providers.js?v=' + V,
  './js/local-gpu.js?v=' + V, './js/cpu.js?v=' + V, './js/local.js?v=' + V, './js/check.js?v=' + V,
  './js/learn.js?v=' + V, './js/why.js?v=' + V, './js/files.js?v=' + V, './js/security.js?v=' + V, './js/custom.js?v=' + V, './js/wllama-run.js?v=' + V, './js/models.js?v=' + V, './js/store.js?v=' + V, './vendor/pdf.min.js', './js/app.js?v=' + V];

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

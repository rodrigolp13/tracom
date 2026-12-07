// Saves the whole app for offline use. Change VERSION on every release so people get the update.
const VERSION = '1.5.1';
const CACHE = 'travelcompanion-' + VERSION;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/cloud.js', 'js/core.js', 'js/files.js', 'js/guide.js', 'js/i18n.js', 'js/logo.js', 'js/map.js', 'js/merge.js', 'js/money.js', 'js/nav.js', 'js/home.js', 'js/overview.js', 'js/photos.js', 'js/plan.js', 'js/sample.js', 'js/seal.js', 'js/share.js', 'js/sharing.js', 'js/state.js', 'js/store.js', 'js/tabs.js', 'js/theme.js', 'js/transfer.js', 'js/ui.js',
  'icons/icon.svg', 'icons/logo.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-180.png',
  'vendor/fflate/fflate.js', 'vendor/fflate/LICENSE', 'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs', 'vendor/maplibre/maplibre-gl.css', 'vendor/maplibre/LICENSE.txt',
];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('travelcompanion-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Map tiles come from another site and are never stored.
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(async c => await c.match(e.request, { ignoreSearch: true }) ?? fetch(e.request)));
});

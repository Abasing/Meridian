// MERIDIAN - public/sw.js
// Offline-first service worker. No network dependency after first load:
// - navigation requests: NETWORK-FIRST (fresh HTML when available offline
//   later; falls back to cache when the network is genuinely gone) — this keeps
//   new deployments from being shadowed by a cached shell
// - hashed build assets & images: cache-first (immutable content)
// - everything else GET: stale-while-revalidate
// The game itself never calls the network at runtime (IndexedDB saves).

const CACHE = 'meridian-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest'])).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // fully local game

  const isNav = req.mode === 'navigate';
  const isAsset = /\.(?:js|mjs|css|woff2?|png|jpg|jpeg|svg|webp|ktx2|glb|gltf|wasm|json|webmanifest)$/.test(url.pathname);

  if (isNav) {
    // network-first: prefer fresh HTML, fall back to the cached shell offline
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          // keep the './' shell entry fresh too
          caches.open(CACHE).then((c) => c.put('./', res.clone()));
          return res;
        }
        return caches.match(req, { ignoreSearch: true }).then((h) => h || Response.error());
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((h) => h || caches.match('./index.html')).then((h) => h || Response.error())),
    );
    return;
  }

  if (isAsset) {
    // cache-first: hashed, immutable content
    e.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        });
      }),
    );
    return;
  }
  // stale-while-revalidate for other same-origin GETs
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    }),
  );
});

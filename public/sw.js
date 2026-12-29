// MERIDIAN - public/sw.js
// Offline-first service worker. No network dependency after first load:
// - navigation requests: cache-first ('/' shell), network fallback + cache update
// - hashed build assets & images: cache-first (immutable content)
// - everything else GET: stale-while-revalidate
// The game itself never calls the network at runtime (IndexedDB saves).

const CACHE = 'meridian-v1';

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

  if (isNav || isAsset) {
    // cache-first
    e.respondWith(
      caches.match(req, { ignoreSearch: isNav }).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }).catch(() => isNav ? caches.match('./index.html') : Response.error());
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

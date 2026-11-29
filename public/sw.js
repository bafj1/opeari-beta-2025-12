// Opeari service worker — deliberately conservative.
//
// Strategy:
// - Documents / navigations: NETWORK-FIRST. A fresh deploy always wins;
//   the cached shell is only an offline fallback. This worker must never
//   be the reason someone sees a stale build.
// - Hashed build assets (/assets/*) and the small precache set below:
//   cache-first — Vite fingerprints those filenames per build.
// - Everything else (API calls, Supabase, images): straight to network,
//   never cached.
//
// CACHE_VERSION is stamped per build by the Vite plugin in
// vite.config.ts (the __BUILD_VERSION__ placeholder below is replaced
// in dist/sw.js with a unique build id). Every deploy therefore ships
// a byte-different worker with a fresh cache namespace: the browser
// installs it, activate deletes every older cache, and the offline
// fallback can only ever serve the CURRENT build's shell — never a
// previous deploy's.
const CACHE_VERSION = 'opeari-__BUILD_VERSION__';
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => !key.startsWith(CACHE_VERSION)).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Documents: network-first, cached shell only when offline.
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Fingerprinted assets + precache set: cache-first.
  if (url.pathname.startsWith('/assets/') || PRECACHE_URLS.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      }))
    );
  }
  // Everything else falls through to the network, uncached.
});

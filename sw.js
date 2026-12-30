const CACHE_NAME = 'waypulse-v16';
const RUNTIME_CACHE = 'waypulse-runtime-v16';

const APP_SHELL = [
  '/',
  '/index.html',
  '/css/styles.css?v=14',
  '/js/utils.js?v=12',
  '/js/routing.js?v=13',
  '/js/storage.js?v=13',
  '/js/speedometer.js?v=9',
  '/js/map.js?v=16',
  '/js/tracker.js?v=14',
  '/js/app.js?v=14',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([CACHE_NAME, RUNTIME_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !validCaches.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function isCdnLibrary(url) {
  return (
    url.hostname === 'unpkg.com' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache API calls, OSRM routing responses, or dynamic map tiles
  if (
    url.pathname.startsWith('/api/') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('tile.openstreetmap.fr') ||
    url.hostname.includes('basemaps.cartocdn.com') ||
    url.hostname.includes('project-osrm.org')
  ) {
    return;
  }

  // Navigation requests (HTML): network-first, fall back to cached app shell offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')))
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate for instant loads
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
    return;
  }

  // Third-party static libraries (Leaflet, Google Fonts): cache-first with background refresh
  // Note: server CSP connect-src must explicitly allow these origins for SW fetch() to succeed.
  if (isCdnLibrary(url)) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          fetch(request)
            .then((response) => {
              if (response && (response.ok || response.type === 'opaque')) {
                cache.put(request, response.clone());
              }
            })
            .catch(() => {});
          return cached;
        }
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});

// Handle lock-screen / notification shade controls (Pause / Resume / Stop)
self.addEventListener('notificationclick', (event) => {
  const action = event.action || 'open';
  event.notification.close();

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const target = clients.find((c) => 'focus' in c) || null;
      if (target) {
        if (action === 'pause' || action === 'resume' || action === 'stop') {
          target.postMessage({ type: 'wp-trip-action', action });
        }
        return target.focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});

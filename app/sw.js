// Service worker: makes the app shell and local data available offline.
// - App files: served from cache straight away, refreshed in the background (next launch gets the update).
// - OSM tiles: only tiles the user has already viewed are kept, capped, and refreshed after 7 days.
//   No area is ever downloaded in advance (OSM tile usage policy).
// - Routing requests and dev/ fixtures are never cached.

// The deploy workflow replaces this value with the commit id, so every deploy installs a new
// worker with a fresh cache. Locally it stays 'v1' (bump by hand to force a refresh).
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const TILES = 'tiles-v1';
const TILE_HOST = 'tile.openstreetmap.org';
const TILE_LIMIT = 400;
const TILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Everything needed for a first offline launch. Files missing from this list are still
// cached the first time they are used, so forgetting one only affects the very first offline run.
const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/tokens.css',
  'css/app.css',
  'js/app.js',
  'js/store.js',
  'js/data.js',
  'js/geo.js',
  'js/components.js',
  'js/map.js',
  'js/routing.js',
  'js/screens/home.js',
  'js/screens/nearby.js',
  'js/screens/favorites.js',
  'data/places.json',
  'data/categories.json',
  'data/trip.json',
  'vendor/leaflet/leaflet.js',
  'vendor/leaflet/leaflet.css',
  'vendor/locatecontrol/L.Control.Locate.min.js',
  'vendor/locatecontrol/L.Control.Locate.min.css',
  'vendor/markercluster/leaflet.markercluster-global.js',
  'vendor/bottom-sheet/browser.min.js',
  'vendor/fonts/baloo2-latin.woff2',
  'vendor/fonts/baloo2-latin-ext.woff2',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never precaches stale files.
  const fresh = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

/** Cache first, refresh in the background. Query strings (?dev) share one cache entry. */
async function fromShell(event) {
  const cache = await caches.open(SHELL);
  const key = event.request.url.split(/[?#]/)[0];
  const cached = await cache.match(key);
  const refresh = fetch(event.request).then((res) => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  if (!cached) return refresh;
  event.waitUntil(refresh.catch(() => {})); // offline: keep serving the cached copy
  return cached;
}

async function trimTiles(cache) {
  const keys = await cache.keys(); // oldest first
  await Promise.all(keys.slice(0, Math.max(0, keys.length - TILE_LIMIT)).map((k) => cache.delete(k)));
}

/** Viewed tiles: cached copy while it is under 7 days old, otherwise network; stale copy if offline. */
async function fromTiles(event) {
  const cache = await caches.open(TILES);
  const cached = await cache.match(event.request.url);
  if (cached && Date.now() - Number(cached.headers.get('x-cached-at')) < TILE_MAX_AGE_MS) return cached;
  try {
    const res = await fetch(event.request);
    if (res.ok) { // opaque (non-CORS) responses are not ok, so they are never stored
      const stamped = new Response(await res.clone().blob(), {
        headers: { 'content-type': res.headers.get('content-type') || 'image/png', 'x-cached-at': String(Date.now()) },
      });
      event.waitUntil(cache.put(event.request.url, stamped).then(() => trimTiles(cache)));
    }
    return res;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.hostname === TILE_HOST) return event.respondWith(fromTiles(event));
  if (url.origin !== self.location.origin) return; // routing services etc. go straight to the network
  if (url.pathname.includes('/dev/')) return; // test fixtures are never cached
  event.respondWith(fromShell(event));
});

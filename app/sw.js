// Service worker: makes the app shell and local data available offline.
// - App files: served from cache straight away, refreshed in the background (next launch gets the update).
// - Map tiles and label fonts (OpenFreeMap): only what the user has already viewed is kept,
//   capped, and refreshed after 7 days. No area is ever downloaded in advance.
// - Place photos (photos/) and welcome photos (welcome/): kept once viewed, capped, refreshed in the background. Never precached.
//   Photo files are immutable: a replaced photo gets a new file name, so an old copy is never pinned.
// - Menus (data/menus/), shop directories (data/shops/) and visitor info (data/visit.json): fetched only when opened,
//   then kept (capped) and refreshed in the background, so one viewed once also works offline. Never precached.
// - Detailed Streets (MapTiler, api.maptiler.com) is never cached here: MapTiler's terms allow only the browser's own
//   cache, so it works online only and the app falls back to Classic without a connection (basemap.js).
// - Routing requests, dev/ fixtures and the local-only private/ photo preview are never cached.

// The deploy workflow replaces this value with the commit id, so every deploy installs a new
// worker with a fresh cache. Locally it stays 'v1' (bump by hand to force a refresh).
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const TILES = 'tiles-v2';
const TILE_HOST = 'tiles.openfreemap.org';
const TILE_LIMIT = 600;
const TILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PHOTOS = 'photos-v1';
const PHOTO_LIMIT = 300;
const EXTRAS = 'extras-v1';
const EXTRAS_LIMIT = 80;
// Boarding passes unlocked on the phone (js/flights.js). Written and read only by the page, never fetched;
// listed here so a deploy never deletes them. (data/flights.enc itself is encrypted and cached like any app file.)
const FLIGHT_DOCS = 'flight-docs';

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
  'js/gps.js',
  'js/map.js',
  'js/map-style.js',
  'js/basemap.js',
  'js/sheet.js',
  'js/gallery.js',
  'js/routing.js',
  'js/hours.js',
  'js/plan.js',
  'js/stay.js',
  'js/flights.js',
  'js/filters.js',
  'js/screens/home.js',
  'js/screens/nearby.js',
  'js/screens/plan.js',
  'js/screens/saved.js',
  'js/screens/search.js',
  'js/screens/routes.js',
  'js/itineraries.js',
  'js/welcome.js',
  'js/events.js',
  'js/menu.js',
  'js/shops.js',
  'js/visit.js',
  'data/places.json',
  'data/events.json',
  'data/categories.json',
  'data/trip.json',
  'data/itineraries.json',
  'data/itinerary-routes.json',
  'vendor/maplibre/maplibre-gl.js',
  'vendor/maplibre/maplibre-gl.css',
  'vendor/fonts/baloo2-latin.woff2',
  'vendor/fonts/baloo2-latin-ext.woff2',
  'vendor/fonts/figtree-latin.woff2',
  'vendor/fonts/figtree-latin-ext.woff2',
  'icons/icon-192.png',
  'icons/apple-touch-icon.png',
  'icons/basemap-classic.webp',
  'icons/basemap-detailed.webp',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never precaches stale files.
  const fresh = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, TILES, PHOTOS, EXTRAS, FLIGHT_DOCS].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

/** Cache first, refresh in the background. Query strings (?dev) share one cache entry. */
async function staleWhileRevalidate(event, cacheName, limit = 0) {
  const cache = await caches.open(cacheName);
  const key = event.request.url.split(/[?#]/)[0];
  const cached = await cache.match(key);
  const refresh = fetch(event.request).then((res) => {
    if (res.ok) cache.put(key, res.clone()).then(() => limit && trim(cache, limit));
    return res;
  });
  if (!cached) return refresh;
  event.waitUntil(refresh.catch(() => {})); // offline: keep serving the cached copy
  return cached;
}

async function trim(cache, limit) {
  const keys = await cache.keys(); // oldest first
  await Promise.all(keys.slice(0, Math.max(0, keys.length - limit)).map((k) => cache.delete(k)));
}

/** Viewed tiles, fonts and the tile index: cached copy while under 7 days old, otherwise network; stale copy if offline. */
async function fromTiles(event) {
  const cache = await caches.open(TILES);
  const cached = await cache.match(event.request.url);
  if (cached && Date.now() - Number(cached.headers.get('x-cached-at')) < TILE_MAX_AGE_MS) return cached;
  try {
    const res = await fetch(event.request);
    if (res.ok) { // opaque (non-CORS) responses are not ok, so they are never stored
      const stamped = new Response(await res.clone().blob(), {
        headers: { 'content-type': res.headers.get('content-type') || 'application/octet-stream', 'x-cached-at': String(Date.now()) },
      });
      event.waitUntil(cache.put(event.request.url, stamped).then(() => trim(cache, TILE_LIMIT)));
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
  if (url.pathname.includes('/dev/') || url.pathname.includes('/private/')) return; // test fixtures and the local preview are never cached
  // Welcome photos are immutable too (content-hashed names), so they share the photo cache and survive deploys.
  if (url.pathname.includes('/photos/') || url.pathname.includes('/welcome/')) return event.respondWith(staleWhileRevalidate(event, PHOTOS, PHOTO_LIMIT));
  if (url.pathname.includes('/data/menus/') || url.pathname.includes('/data/shops/') || url.pathname.endsWith('/data/visit.json')) return event.respondWith(staleWhileRevalidate(event, EXTRAS, EXTRAS_LIMIT));
  event.respondWith(staleWhileRevalidate(event, SHELL));
});

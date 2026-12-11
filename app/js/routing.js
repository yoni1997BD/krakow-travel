// Walking routes: FOSSGIS routed-foot (OSRM) with FOSSGIS Valhalla as fallback, both keyless.
// A route is only ever requested for one destination the user asked for, never in bulk.
// Terms: https://fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (max 1 request per second).

/* global L */
import { on, gps } from './store.js';
import { distance, fmtDistance, fmtDuration, decodePolyline6, pathProgress, appleMapsUrl } from './geo.js';
import { getMap, startLocate, stopFollowing } from './map.js';
import { el, icon, toast } from './components.js';

const OSRM = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const MIN_GAP_MS = 1100; // between any two requests (service limit: 1 per second)
const REROUTE_GAP_MS = 15000; // between automatic re-routes
const OFF_ROUTE_M = 40;
const ARRIVED_M = 25;

// ---------- Service calls ----------

let queue = Promise.resolve();
let lastRequestAt = 0;

/** Serialises requests and keeps them at least MIN_GAP_MS apart. */
function request(url) {
  const run = async () => {
    const wait = lastRequestAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

async function osrmRoute(from, to) {
  const data = await request(`${OSRM}${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`);
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route) throw new Error(`routed-foot: ${data.code ?? 'no route'}`);
  return { coords: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]), metres: route.distance, seconds: route.duration };
}

async function valhallaRoute(from, to) {
  const query = {
    locations: [{ lat: from.lat, lon: from.lng }, { lat: to.lat, lon: to.lng }],
    costing: 'pedestrian',
    units: 'kilometers',
  };
  const data = await request(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(query))}`);
  const leg = data.trip?.legs?.[0];
  if (!leg?.shape) throw new Error('valhalla: no route');
  return { coords: decodePolyline6(leg.shape), metres: data.trip.summary.length * 1000, seconds: data.trip.summary.time };
}

async function fetchRoute(from, to) {
  try {
    return await osrmRoute(from, to);
  } catch (err) {
    console.warn('routed-foot failed, trying Valhalla:', err.message);
    return valhallaRoute(from, to);
  }
}

// ---------- Active route ----------

// { place, status: 'locating' | 'loading' | 'ok' | 'error', coords, metres, seconds, pathLength, requestedAt, busy, layer }
let route = null;

const bar = () => document.getElementById('route-bar');

/** Remaining distance and time: the service's figures scaled by how much of the path is still ahead. */
function progressText() {
  const left = gps.position ? Math.min(1, pathProgress(gps.position, route.coords).remaining / route.pathLength) : 1;
  return `🚶 ${fmtDistance(route.metres * left)} · ${fmtDuration(route.seconds * left)}`;
}

function renderBar() {
  const node = bar();
  node.hidden = !route;
  if (!route) return node.replaceChildren();

  const { place, status } = route;
  let title = 'Finding a walking route…';
  let subtitle = `to ${place.name}`;
  if (status === 'locating') title = 'Finding your location…';
  if (status === 'error') {
    title = gps.position ? 'No route available' : 'Location needed';
    subtitle = gps.position ? 'Try again, or use Apple Maps.' : 'Turn on location, or use Apple Maps.';
  }
  if (status === 'ok') {
    title = progressText();
    subtitle = `Walking to ${place.name}`;
  }

  node.classList.toggle('route-bar--error', status === 'error');
  node.replaceChildren(...[
    el('div', { class: 'route-bar__text' },
      el('strong', { class: 'route-bar__title' }, title),
      el('span', { class: 'route-bar__sub' }, subtitle)),
    status === 'error' && el('button', { class: 'btn btn--small', type: 'button', onclick: () => walkTo(place) }, 'Retry'),
    el('a', { class: 'btn btn--small', href: appleMapsUrl(place), target: '_blank', rel: 'noopener', 'aria-label': 'Open in Apple Maps' },
      el('span', { html: icon('external') }), 'Maps'),
    el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancel route', onclick: cancelRoute, html: icon('close') }),
  ].filter(Boolean));
}

function draw(isFirst) {
  const map = getMap();
  route.layer?.remove();
  const line = L.polyline(route.coords, { className: 'route-line', interactive: false });
  route.layer = L.layerGroup([
    L.polyline(route.coords, { className: 'route-casing', interactive: false }),
    line,
    L.circleMarker([route.place.lat, route.place.lng], { className: 'route-end', radius: 6, interactive: false }),
  ]).addTo(map);
  if (isFirst) {
    stopFollowing(); // otherwise the GPS control would pull the view back to the blue dot
    map.fitBounds(line.getBounds(), { paddingTopLeft: [40, 190], paddingBottomRight: [40, 130] });
  }
}

async function calculate() {
  const current = route;
  const isFirst = !current.coords;
  if (isFirst) current.status = 'loading';
  current.busy = true;
  current.requestedAt = Date.now();
  renderBar();
  try {
    const result = await fetchRoute(gps.position, current.place);
    if (route !== current) return; // cancelled or replaced while waiting
    Object.assign(current, result, { status: 'ok' });
    const [lat, lng] = result.coords[0];
    current.pathLength = pathProgress({ lat, lng }, result.coords).remaining || 1;
    draw(isFirst);
  } catch (err) {
    console.warn('Walking route failed:', err.message);
    if (route === current && isFirst) current.status = 'error'; // a failed re-route keeps the old line
  } finally {
    current.busy = false;
    if (route === current) renderBar();
  }
}

/** Starts (or replaces) the walking route to a place. Asks for GPS first if there is no position yet. */
export function walkTo(place) {
  cancelRoute();
  route = { place, status: 'locating' };
  if (gps.position) calculate();
  else {
    renderBar();
    startLocate();
  }
}

export function cancelRoute() {
  route?.layer?.remove();
  route = null;
  renderBar();
}

on('gps', () => {
  if (!route) return;
  const pos = gps.position;
  if (route.status === 'locating') {
    if (pos) calculate();
    else if (gps.error && gps.error !== 'timeout') {
      route.status = 'error';
      renderBar();
    }
    return;
  }
  if (route.status !== 'ok' || !pos) return;

  if (distance(pos, route.place) < ARRIVED_M && pos.accuracy < 2 * ARRIVED_M) {
    toast(`You've arrived at ${route.place.name}`);
    return cancelRoute();
  }
  const { off } = pathProgress(pos, route.coords);
  const canReroute = !route.busy && Date.now() - route.requestedAt >= REROUTE_GAP_MS;
  if (off > Math.max(OFF_ROUTE_M, pos.accuracy) && canReroute) calculate();
  // Update the text in place: rebuilding the bar every GPS tick could swallow a tap on Cancel.
  else bar().querySelector('.route-bar__title').textContent = progressText();
});

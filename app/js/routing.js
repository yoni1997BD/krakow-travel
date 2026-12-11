// Map state 2, "Active walking navigation": requests a walking route, draws it, tracks progress,
// re-routes when you stray, and detects arrival.
// Routes come from FOSSGIS routed-foot (OSRM) with FOSSGIS Valhalla as fallback, both keyless.
// A route is only ever requested for one destination the user asked for, never in bulk.
// Terms: https://fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (max 1 request per second).

import { on, emit, gps, isVisited } from './store.js';
import { getCategory } from './data.js';
import { distance, fmtDistance, fmtClock, decodePolyline6, pathProgress, appleMapsUrl } from './geo.js';
import { getMapRoot, setRouteLine, setBottomInset, frame } from './map.js';
import { el, icon, categoryBadge, toggleVisit } from './components.js';
import { startGps } from './gps.js';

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

// { place, status: 'locating' | 'loading' | 'ok' | 'error' | 'arrived', coords, metres, seconds, pathLength, requestedAt, busy }
let route = null;
let panel;
let walkbar;
let live = {}; // nodes updated in place on every GPS tick
let panelAllowed = true; // false while the sheet of another place covers the map

export const getRoute = () => route;

/** app.js hides the panel while a place sheet is open on top of an active route. */
export function setPanelAllowed(allowed) {
  panelAllowed = allowed;
  renderPanel();
}

/** What is left of the walk: the service's figures scaled by how much of the path is still ahead. */
function remaining() {
  const left = gps.position ? Math.min(1, pathProgress(gps.position, route.coords).remaining / route.pathLength) : 1;
  const minutes = Math.max(1, Math.round((route.seconds * left) / 60));
  return { left, minutes, metres: route.metres * left, arrival: new Date(Date.now() + route.seconds * left * 1000) };
}

function renderPanel() {
  const shown = Boolean(route) && panelAllowed;
  panel.classList.toggle('is-on', shown);
  if (!route) return panel.replaceChildren();
  const { place, status } = route;
  const maps = el('a', { class: 'text-link', href: appleMapsUrl(place), target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), 'Open in Apple Maps');
  const header = (label) => el('div', { class: 'route__top' },
    categoryBadge(getCategory(place.category)),
    el('span', { class: 'route__to' }, el('span', {}, label), el('b', {}, place.name)),
    el('button', { class: 'end', type: 'button', onclick: () => endRoute('cancel') }, 'End'));
  live = {};

  if (status === 'arrived') {
    const visited = isVisited(place.id);
    panel.replaceChildren(
      el('div', { class: 'arrived' },
        el('span', { class: 'kicker' }, el('span', { html: icon('flag', 'i i--sm') }), "You've arrived"),
        el('h3', {}, place.name)),
      el('div', { class: 'route__actions' },
        !visited && el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { toggleVisit(place); endRoute('done'); } }, el('span', { html: icon('check') }), 'Mark as visited'),
        el('button', { class: visited ? 'btn btn--primary' : 'btn', type: 'button', onclick: () => endRoute('done') }, 'Done')));
  } else if (status === 'ok') {
    const now = remaining();
    live.minutes = document.createTextNode(String(now.minutes));
    live.metres = el('b', { class: 'num' }, fmtDistance(now.metres));
    live.arrival = el('b', { class: 'num' }, fmtClock(now.arrival));
    live.bar = el('i', { style: `transform:scaleX(${1 - now.left})` });
    panel.replaceChildren(
      header('Walking to'),
      el('div', { class: 'route__eta' },
        el('span', { class: 'big num' }, live.minutes, el('small', {}, 'min')),
        el('span', { class: 'rest' }, el('span', {}, live.metres, ' left'), el('span', {}, 'arrive ', live.arrival))),
      el('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Route progress' }, live.bar),
      maps);
  } else {
    const message = {
      locating: ['Finding your location…', 'Allow location if your phone asks.'],
      loading: ['Finding a walking route…', ''],
      error: gps.position
        ? ['No route available', 'Check your connection and try again, or use Apple Maps.']
        : ['Location needed', 'Turn on location, or let Apple Maps guide you.'],
    }[status];
    panel.replaceChildren(
      header(status === 'error' ? 'Route to' : 'Walking to'),
      el('div', { class: 'route__status' }, el('b', {}, message[0]), message[1] && el('span', {}, message[1])),
      el('div', { class: 'route__links' },
        status === 'error' && el('button', { class: 'btn btn--small', type: 'button', onclick: () => walkTo(place) }, 'Try again'),
        maps));
  }
  // The panel sits just above the nav; tell the map how much of its bottom is covered.
  if (shown) setBottomInset(getMapRoot().clientHeight - panel.offsetTop);
}

/** The "Walking to …" bar shown on the other tabs. */
function renderWalkbar() {
  walkbar.classList.toggle('is-on', Boolean(route));
  if (!route) return;
  const arrived = route.status === 'arrived';
  walkbar.replaceChildren(
    el('span', { html: icon(arrived ? 'flag' : 'walk') }),
    el('span', { class: 'grow' }, `${arrived ? 'Arrived at' : 'Walking to'} ${route.place.name}`),
    route.status === 'ok' && el('b', { class: 'num' }, `${remaining().minutes} min`),
    el('span', { html: icon('chev') }));
}

/** Tells the rest of the app that the route started, changed state or ended. */
function changed(detail) {
  renderPanel();
  renderWalkbar();
  emit('route', detail);
}

async function calculate() {
  const current = route;
  const isFirst = !current.coords;
  if (isFirst) current.status = 'loading';
  current.busy = true;
  current.requestedAt = Date.now();
  if (isFirst) changed();
  try {
    const result = await fetchRoute(gps.position, current.place);
    if (route !== current) return; // cancelled or replaced while waiting
    Object.assign(current, result, { status: 'ok' });
    const [lat, lng] = result.coords[0];
    current.pathLength = pathProgress({ lat, lng }, result.coords).remaining || 1;
    setRouteLine(current.coords);
    changed();
    if (isFirst) frame([gps.position, current.place, ...current.coords.map(([la, ln]) => ({ lat: la, lng: ln }))]);
  } catch (err) {
    console.warn('Walking route failed:', err.message);
    if (route === current && isFirst) { // a failed re-route keeps the old line
      current.status = 'error';
      changed();
    }
  } finally {
    current.busy = false;
  }
}

/** Starts (or replaces) the walking route to a place. Asks for GPS first if there is no position yet. */
export function walkTo(place) {
  setRouteLine(null);
  route = { place, status: 'locating' };
  if (gps.position) calculate();
  else {
    changed();
    startGps();
  }
}

/** Ends navigation. reason: 'cancel' (the End button) or 'done' (after arriving). */
export function endRoute(reason = 'cancel') {
  if (!route) return;
  const { place } = route;
  route = null;
  setRouteLine(null);
  changed({ ended: place, reason });
}

function onGps() {
  if (!route) return;
  const pos = gps.position;
  if (route.status === 'locating') {
    if (pos) calculate();
    else if (gps.error === 'denied') {
      route.status = 'error';
      changed();
    }
    return;
  }
  if (route.status !== 'ok' || !pos) return;

  if (distance(pos, route.place) < ARRIVED_M && pos.accuracy < 2 * ARRIVED_M) {
    route.status = 'arrived';
    setRouteLine(null);
    changed();
    return frame([route.place]);
  }
  const { off } = pathProgress(pos, route.coords);
  const canReroute = !route.busy && Date.now() - route.requestedAt >= REROUTE_GAP_MS;
  if (off > Math.max(OFF_ROUTE_M, pos.accuracy) && canReroute) return calculate();

  // Update the figures in place: rebuilding the panel every GPS tick could swallow a tap on End.
  const now = remaining();
  live.minutes.nodeValue = String(now.minutes);
  live.metres.textContent = fmtDistance(now.metres);
  live.arrival.textContent = fmtClock(now.arrival);
  live.bar.style.transform = `scaleX(${1 - now.left})`;
  renderWalkbar();
}

export function initRouting() {
  panel = el('section', { class: 'route', 'aria-label': 'Walking route' });
  getMapRoot().append(panel);
  walkbar = document.getElementById('walkbar');
  walkbar.addEventListener('click', () => emit('go', 'map'));
  on('gps', onGps);
  on('change', () => route?.status === 'arrived' && renderPanel()); // visited state on the arrival panel
}

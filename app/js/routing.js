// Map state 2, "Active walking navigation": requests a walking route, draws it, tracks progress,
// re-routes when you stray, and detects arrival.
// Routes come from FOSSGIS routed-foot (OSRM) with FOSSGIS Valhalla as fallback, both keyless (routed-car only for a taxi estimate).
// A route is only ever requested for one destination the user asked for, never in bulk, and only from a position
// in the trip area: from anywhere else the panel says navigation is unavailable and nothing is requested.
// Terms: https://fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (max 1 request per second).

import { on, emit, gps, isVisited } from './store.js';
import { getCategory, getPlace, inTripArea } from './data.js';
import { distance, fmtDistance, fmtClock, decodePolyline6, pathProgress, appleMapsUrl, walkMinutes } from './geo.js';
import { getMapRoot, setRouteLine, setBottomInset, frame, followAfterMove } from './map.js';
import { el, icon, categoryBadge, toggleVisit } from './components.js';
import { startGps } from './gps.js';

const OSRM = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const OSRM_TABLE = 'https://routing.openstreetmap.de/routed-foot/table/v1/foot/';
const MIN_GAP_MS = 1100; // between any two requests (service limit: 1 per second)
const REROUTE_GAP_MS = 15000; // between automatic re-routes
// Decisions (arrival, re-route) need consecutive agreeing fixes, so one GPS jump never triggers them.
const OFF_ROUTE_M = 40; // metres from the line (or the GPS accuracy, whichever is larger)
const OFF_ROUTE_FIXES = 3;
const ARRIVED_M = 35;
const ARRIVED_FIXES = 2;
const ARRIVED_ACC_M = 50; // arrival needs at least this accuracy
const DECISION_ACC_M = 100; // worse than this and a fix only updates the figures
const HERE_M = 150; // within this, "I'm here" lets you arrive by hand when GPS is too poor to notice it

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

/** Walking route between two { lat, lng } points (plan.js uses it for the legs between planned stops). */
export async function fetchRoute(from, to) {
  try {
    return await osrmRoute(from, to);
  } catch (err) {
    console.warn('routed-foot failed, trying Valhalla:', err.message);
    return valhallaRoute(from, to);
  }
}

const OSRM_CAR = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';

/** A car route's length and time (the taxi home at the end of some itineraries): { metres, seconds }. */
export async function fetchDrive(from, to) {
  const data = await request(`${OSRM_CAR}${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`);
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route) throw new Error(`routed-car: ${data.code ?? 'no route'}`);
  return { metres: route.distance, seconds: route.duration };
}

/**
 * Walking seconds and metres between every pair of { lat, lng } points, in one request (the route optimizer in plan.js).
 * When the service cannot answer, the figures are straight-line estimates and `estimated` is true.
 */
export async function fetchMatrix(points) {
  try {
    const data = await request(`${OSRM_TABLE}${points.map((p) => `${p.lng},${p.lat}`).join(';')}?annotations=duration,distance`);
    const ok = (m) => Array.isArray(m) && m.length === points.length && m.every((row) => row.every(Number.isFinite));
    if (data.code !== 'Ok' || !ok(data.durations) || !ok(data.distances)) throw new Error(`table: ${data.code ?? 'incomplete'}`);
    return { seconds: data.durations, metres: data.distances, estimated: false };
  } catch (err) {
    console.warn('Walking table failed, using straight-line estimates:', err.message);
    const straight = points.map((a) => points.map((b) => distance(a, b)));
    return { seconds: straight.map((row) => row.map((m) => (m ? walkMinutes(m) * 60 : 0))), metres: straight.map((row) => row.map((m) => m * 1.25)), estimated: true };
  }
}

// ---------- Active route ----------

// { place, stopId?, status: 'locating' | 'loading' | 'ok' | 'error' | 'far' | 'arrived', coords, metres, seconds, pathLength,
//   requestedAt, busy, rerouting, rerouteFailed, offCount, nearCount }
// `place` may be a pseudo-place (the accommodation, see stay.js); `stopId` ties the walk to a planned stop.
let route = null;
let panel;
let walkbar;
let live = {}; // nodes updated in place on every GPS tick
let panelAllowed = true; // false while the sheet of another place covers the map
let seq = 0; // request sequence: a late answer to an older request is dropped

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
    const isPlace = Boolean(getPlace(place.id)); // not the accommodation
    const actions = route.stopId
      ? [ // a planned stop: completing moves the plan on (plan.js listens)
        el('button', { class: 'btn btn--primary', type: 'button', onclick: () => emit('stop-done', route.stopId) }, el('span', { html: icon('check') }), 'Complete stop'),
        el('button', { class: 'btn', type: 'button', onclick: () => emit('stop-skip', route.stopId) }, 'Skip')]
      : [
        isPlace && !visited && el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { toggleVisit(place); endRoute('done'); } }, el('span', { html: icon('check') }), 'Mark as visited'),
        el('button', { class: visited || !isPlace ? 'btn btn--primary' : 'btn', type: 'button', onclick: () => endRoute('done') }, 'Done')];
    panel.replaceChildren(
      el('div', { class: 'arrived' },
        el('span', { class: 'kicker' }, el('span', { html: icon('flag', 'i i--sm') }), "You've arrived"),
        el('h3', {}, place.name)),
      el('div', { class: 'route__actions' }, actions));
  } else if (status === 'ok') {
    const now = remaining();
    live.minutes = document.createTextNode(String(now.minutes));
    live.metres = el('b', { class: 'num' }, fmtDistance(now.metres));
    live.arrival = el('b', { class: 'num' }, fmtClock(now.arrival));
    live.bar = el('i', { style: `transform:scaleX(${1 - now.left})` });
    live.note = el('span', { class: 'route__note', hidden: true });
    // Between tall facades GPS can stay 50 m off: once close, you can say you have arrived yourself.
    live.here = el('button', { class: 'text-link', type: 'button', hidden: now.metres > HERE_M, onclick: arrive }, el('span', { html: icon('flag', 'i i--sm') }), "I'm here");
    panel.replaceChildren(
      header('Walking to'),
      el('div', { class: 'route__eta' },
        el('span', { class: 'big num' }, live.minutes, el('small', {}, 'min')),
        el('span', { class: 'rest' }, el('span', {}, live.metres, ' left'), el('span', {}, 'arrive ', live.arrival))),
      el('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Route progress' }, live.bar),
      el('div', { class: 'route__links' }, maps,
        // A planned stop can be skipped on the way; it stays in the plan (plan.js listens).
        route.stopId ? el('button', { class: 'text-link', type: 'button', onclick: () => emit('stop-skip', route.stopId) }, el('span', { html: icon('skip', 'i i--sm') }), 'Skip stop') : '',
        live.here),
      live.note);
    updateNote();
  } else if (status === 'far') {
    // Planning from home: the itinerary stays a preview, and no route across countries is ever requested.
    panel.replaceChildren(
      header('Route to'),
      el('div', { class: 'route__status' }, el('b', {}, 'Outside the trip area'),
        el('span', {}, 'You are currently outside the trip area. You can preview your planned itinerary, but walking navigation is unavailable.')));
  } else {
    const message = {
      locating: ['Finding your location…', 'Allow location if your phone asks.'],
      loading: ['Finding a walking route…', ''],
      error: gps.position
        ? ['No route available', `${place.name} is ≈ ${fmtDistance(distance(gps.position, place))} away in a straight line. Check your connection and try again, or use Apple Maps.`]
        : ['Location needed', 'Turn on location, or let Apple Maps guide you.'],
    }[status];
    panel.replaceChildren(
      header(status === 'error' ? 'Route to' : 'Walking to'),
      el('div', { class: 'route__status' }, el('b', {}, message[0]), message[1] && el('span', {}, message[1])),
      el('div', { class: 'route__links' },
        status === 'error' && el('button', { class: 'btn btn--small', type: 'button', onclick: () => walkTo(place, { stopId: route.stopId }) }, 'Try again'),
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
    route.status === 'ok' ? el('b', { class: 'num' }, `${remaining().minutes} min`) : '',
    el('span', { html: icon('chev') }));
}

/** Tells the rest of the app that the route started, changed state or ended. */
function changed(detail) {
  renderPanel();
  renderWalkbar();
  emit('route', detail);
}

/** "Rerouting…" / "Rerouting unavailable" under the figures; the previous route stays on the map meanwhile. */
function updateNote() {
  if (!live.note || !route) return;
  const text = route.rerouting ? 'Rerouting…' : route.rerouteFailed ? `Rerouting unavailable${navigator.onLine ? '' : ' · offline'} · showing the last route` : '';
  live.note.textContent = text;
  live.note.hidden = !text;
}

/** The first position is known: route from it, unless it is nowhere near the trip. */
function begin() {
  if (inTripArea(gps.position)) return calculate();
  route.status = 'far';
  changed();
}

async function calculate() {
  const current = route;
  const mine = ++seq;
  const isFirst = !current.coords;
  if (isFirst) current.status = 'loading';
  current.busy = true;
  current.rerouting = !isFirst;
  current.rerouteFailed = false;
  current.requestedAt = Date.now();
  if (isFirst) changed();
  else updateNote();
  try {
    const result = await fetchRoute(gps.position, current.place);
    if (route !== current || mine !== seq) return; // cancelled, replaced or superseded while waiting
    Object.assign(current, result, { status: 'ok', rerouting: false, offCount: 0 });
    const [lat, lng] = result.coords[0];
    current.pathLength = pathProgress({ lat, lng }, result.coords).remaining || 1;
    setRouteLine(current.coords);
    changed();
    if (isFirst) {
      // The whole route first; once you set off, the map follows you (until you move it by hand).
      frame([gps.position, current.place, ...current.coords.map(([la, ln]) => ({ lat: la, lng: ln }))]);
      followAfterMove();
    }
  } catch (err) {
    console.warn('Walking route failed:', err.message);
    if (route !== current || mine !== seq) return;
    current.rerouting = false;
    if (isFirst) {
      current.status = 'error';
      changed();
    } else { // a failed re-route keeps the old line and says so
      current.rerouteFailed = true;
      updateNote();
    }
  } finally {
    current.busy = false;
  }
}

/**
 * Starts (or replaces) the walking route to a place (or the accommodation pseudo-place). Asks for GPS first
 * if there is no position yet. `stopId` marks the walk as part of the daily plan (plan.js).
 */
export function walkTo(place, { stopId = null } = {}) {
  setRouteLine(null);
  route = { place, stopId, status: 'locating', offCount: 0, nearCount: 0 };
  if (gps.position) begin();
  else {
    changed();
    startGps();
  }
}

/** You are there: by GPS (onGps) or by your own say-so ("I'm here"). */
function arrive() {
  if (route?.status !== 'ok') return;
  route.status = 'arrived';
  setRouteLine(null);
  changed();
  frame([route.place]);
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
  if (route.status === 'locating' || route.status === 'far') {
    if (pos && route.status === 'far') return inTripArea(pos) && calculate(); // arrived in the trip area with the panel open
    if (pos) begin();
    else if (gps.error === 'denied') {
      route.status = 'error';
      changed();
    }
    return;
  }
  if (route.status !== 'ok' || !pos) return;

  if (pos.accuracy <= DECISION_ACC_M) {
    // Arrival: close enough, accurate enough, on consecutive fixes.
    route.nearCount = distance(pos, route.place) < ARRIVED_M && pos.accuracy < ARRIVED_ACC_M ? route.nearCount + 1 : 0;
    if (route.nearCount >= ARRIVED_FIXES) return arrive();
    // Off route: clearly beside the line on consecutive fixes, and not more often than REROUTE_GAP_MS.
    const { off } = pathProgress(pos, route.coords);
    route.offCount = off > Math.max(OFF_ROUTE_M, pos.accuracy) ? route.offCount + 1 : 0;
    const canReroute = !route.busy && Date.now() - route.requestedAt >= REROUTE_GAP_MS;
    if (route.offCount >= OFF_ROUTE_FIXES && canReroute) {
      route.offCount = 0;
      calculate(); // the current line and figures stay until the new route arrives
    }
  }

  // Update the figures in place: rebuilding the panel every GPS tick could swallow a tap on End.
  const now = remaining();
  live.minutes.nodeValue = String(now.minutes);
  live.metres.textContent = fmtDistance(now.metres);
  live.arrival.textContent = fmtClock(now.arrival);
  live.bar.style.transform = `scaleX(${1 - now.left})`;
  live.here.hidden = now.metres > HERE_M;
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

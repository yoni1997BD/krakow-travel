// The map view: a flat 2D MapLibre map (it rotates, it never tilts) with the user's position, the home marker
// (the stay), the imported places (clustered when close together), one destination pin, one walking route and,
// while a day's plan is on the map, its route, numbered stops and nothing else unless All places is on.
// sheet.js and routing.js put their panels on top of it and tell it what to show.
// The base map underneath is Classic or Detailed Streets (basemap.js); switching it keeps everything else.

/* global maplibregl */
import { on, emit, gps, isFav, getPref, setPref } from './store.js';
import { getTrip, getCategory, getCategories, getPlaces, getPlace, isDev } from './data.js';
import { distance } from './geo.js';
import { el, icon, categoryBadge, ICONS, toast, toolButton } from './components.js';
import { carryOverlays } from './map-style.js';
import { BASEMAPS, basemapStyle, openBasemaps, isMapTilerError, redact } from './basemap.js';
import { startGps } from './gps.js';
import { placeVisible, getFilters } from './filters.js';
import { stayPlace } from './stay.js';

const LOW_ACCURACY_M = 100;
const FRAME_BOTH_WITHIN_M = 15000; // further apart than this, the map shows the place only
const REFILTER_AFTER_M = 15; // a distance filter follows you, but only after a real move
const EMPTY = { type: 'FeatureCollection', features: [] };

let root;
let mapEl;
let floatEl;
let tools;
let recenterButton;
let compassButton;
let notice;
let probe;
let attrib;
let logo;
let map = null;
let loaded = false;
let meMarker = null;
let destMarker = null;
let destination = null;
// From plan.js: { allPlaces, stops: [{ n, id, placeId, status, optional, next, sel, lat, lng }],
//   legs: [{ key, coords: [[lat, lng], ...], mid: [lat, lng], label, state }], ends: [{ kind: 'start' | 'finish', name, placeId, lat, lng }] }
let planOverlay = null;
let stayMarker = null;
let endMarkers = [];
let bottomInset = 0;
let following = false;
let frameOnFirstFix = null;
let followFrom = null; // a walk just started here: once you have moved away from it, the map starts following you
let filteredAt = null; // the position the place markers were last filtered for
const FOLLOW_AFTER_M = 40;

let resolveReady;
/** Resolves once the map exists and its style has loaded. The map is created the first time the screen is shown. */
const ready = new Promise((resolve) => { resolveReady = resolve; });

const lngLat = (p) => [p.lng, p.lat];

function mount(node) {
  root = node;
  root.classList.add('screen--map');
  mapEl = el('div', { id: 'map' });
  notice = el('div', { class: 'map-notice', role: 'status', hidden: true });
  recenterButton = el('button', { class: 'round', type: 'button', 'aria-label': 'Center on my location', 'aria-pressed': 'false', onclick: recenter, html: icon('locate') });
  compassButton = el('button', { class: 'round round--compass', type: 'button', 'aria-label': 'Reset map to north', hidden: true, onclick: () => map.easeTo({ bearing: 0, duration: 400 }), html: icon('compass') });
  // The toolbar: Locate at the bottom, Compass above it (only while rotated), then the buttons app.js adds (addMapTool).
  tools = el('div', { class: 'map-tools' }, recenterButton, compassButton);
  attrib = el('span', { class: 'attrib' });
  logo = el('a', { class: 'map-logo', target: '_blank', rel: 'noopener', hidden: true });
  floatEl = el('div', { class: 'map-float' }, logo, attrib, tools);
  probe = el('div', { class: 'top-probe' });
  root.append(mapEl, el('div', { class: 'map-fade' }), notice, floatEl, probe);

  on('gps', onGps);
  on('heading', updateHeading);
  on('change', () => destination && setDestination(destination)); // favorite badge on the pin, saved/visited filters
  on('change', () => ready.then(showStay)); // the stay was set up, moved or removed
  on('filters', () => ready.then(() => { showPlaces(); updateRadius(); }));
  window.addEventListener('online', updateNotice);
  window.addEventListener('offline', updateNotice);
}

/** Adds a button to the map toolbar, above the ones already there. */
export const addMapTool = (button) => tools.append(button);

function createMap() {
  const trip = getTrip();
  map = new maplibregl.Map({
    container: mapEl, // the style comes from setBasemap below
    center: [trip.center[1], trip.center[0]],
    zoom: trip.zoom,
    minZoom: 2,
    maxZoom: 19,
    // Strictly 2D: two fingers rotate, but the map never tilts.
    maxPitch: 0,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: false, // shown by our own element, which stays clear of the bottom panel
  });
  map.on('rotate', updateCompass);
  map.on('click', onMapTap);
  map.on('dragstart', (e) => {
    if (!e.originalEvent) return; // only a real finger, not our own camera moves
    setFollowing(false);
    frameOnFirstFix = null;
    followFrom = null;
  });
  map.on('error', onMapError);
  map.on('styleimagemissing', (e) => badges.has(e.id) && map.addImage(e.id, badges.get(e.id), { pixelRatio: BADGE_RATIO })); // after a full style rebuild
  if (isDev) window.krakowMap = map; // for the browser tests only (?dev)
  map.once('load', async () => {
    loaded = true;
    await Promise.all([addPlaces(), document.fonts.load(STOP_FONT).catch(() => {})]); // the stop numbers are drawn with the display font
    addArrow();
    showStay();
    resolveReady();
    onGps();
  });
  setBasemap(getPref('basemap', 'classic'));
}

// ---------- Base map (Classic or Detailed Streets, basemap.js) ----------

let basemap = null; // the one on screen
let switching = 0; // the latest request wins when picks overlap
let failures = 0; // Detailed Streets request errors since it was switched on

/**
 * Replaces only the base map; the camera, markers, places, plan, route and position stay exactly as they are.
 * If Detailed Streets cannot load, the map falls back to Classic once (the saved choice stays, so the next
 * launch tries again, and the user can retry from the picker).
 */
async function setBasemap(id) {
  if (!Object.hasOwn(BASEMAPS, id)) id = 'classic'; // a saved choice this version does not know
  const request = ++switching;
  let style;
  try {
    style = await basemapStyle(id);
  } catch (err) {
    if (request !== switching) return;
    console.warn('Base map:', redact(err.message ?? err));
    return fallBack();
  }
  if (request !== switching) return;
  basemap = id;
  failures = 0;
  map.setStyle(style, { transformStyle: carryOverlays });
  const b = BASEMAPS[id];
  attrib.replaceChildren(...b.attribution.flatMap(([text, href], i) => [i ? ' ' : '', el('a', { href, target: '_blank', rel: 'noopener' }, text)]));
  logo.hidden = !b.logo;
  if (b.logo && !logo.firstChild) { // the logo image loads only once Detailed Streets is used
    logo.href = b.logo.href;
    logo.append(el('img', { src: b.logo.src, alt: 'MapTiler', width: 67, height: 20 }));
  }
}

function fallBack() {
  toast('Detailed Streets is temporarily unavailable. Switched to Classic Map.');
  if (basemap !== 'classic') setBasemap('classic');
}

function onMapError(e) {
  console.warn('Map:', redact(e.error?.message ?? e));
  // Three failed MapTiler requests (offline, quota used up, key refused): fall back once rather than show gaps.
  if (basemap === 'detailed' && isMapTilerError(e) && ++failures === 3) fallBack();
}

/** The Layers button: the map style picker. It stays available while a place sheet is open. */
export function layersButton() {
  const button = toolButton('layers', 'Layers', () => ready.then(() => openBasemaps(basemap, (id) => {
    setPref('basemap', id);
    setBasemap(id);
  })));
  button.classList.add('round--layers');
  return button;
}

// ---------- Compass ----------

/** Shown only while the map is turned away from north; the needle keeps pointing north. */
function updateCompass() {
  const bearing = map.getBearing();
  compassButton.hidden = Math.abs(bearing) < 1;
  compassButton.firstChild.style.transform = `rotate(${-bearing}deg)`;
}

// ---------- Imported places ----------

const BADGE_PX = 30; // on-screen size of a place marker
const BADGE_RATIO = 2;
const badges = new Map(); // image id → pixels, kept so a base map switch can re-add them

/** A small category badge (Design V4: colour, ink border, line icon) drawn once per category for the map. */
function badgeImage(category) {
  const ratio = BADGE_RATIO;
  const size = BADGE_PX * ratio;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#1F1D1B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[category.icon] ?? ICONS.pin}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return img.decode().then(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = category.color;
    ctx.strokeStyle = '#1F1D1B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(1.5, 1.5, size - 3, size - 3, 9 * ratio);
    ctx.fill();
    ctx.stroke();
    const inner = size * 0.56;
    ctx.drawImage(img, (size - inner) / 2, (size - inner) / 2, inner, inner);
    const id = `badge-${category.id}`;
    badges.set(id, ctx.getImageData(0, 0, size, size));
    if (!map.hasImage(id)) map.addImage(id, badges.get(id), { pixelRatio: ratio });
  });
}

async function addPlaces() {
  await Promise.all([...getCategories(), getCategory(null)].map((c) => badgeImage(c).catch((err) => console.warn('Marker icon:', err))));
  showPlaces();
}

/**
 * The imported places that pass the map filters, except the current destination (its big pin replaces the marker)
 * and the active day's planned stops and end points (they have their own markers). Filters never touch those.
 * While a day's plan is on the map only its route shows (Route only); with All places the other places come back
 * dimmed, so the numbered stops stay the most prominent thing on the map.
 */
function showPlaces() {
  filteredAt = gps.position;
  const plan = planOverlay;
  const hidden = new Set([destination?.id, ...(plan ? [...plan.stops, ...plan.ends].map((s) => s.placeId) : [])]);
  map.getSource('places').setData({
    type: 'FeatureCollection',
    features: plan && !plan.allPlaces ? [] : getPlaces().filter((p) => !hidden.has(p.id) && placeVisible(p)).map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: lngLat(p) },
      properties: { id: p.id, badge: `badge-${getCategory(p.category).id}`, dim: Boolean(plan) },
    })),
  });
}

// ---------- The home marker (the stay) ----------

/** Always on the map once the stay is set up: never filtered, clustered or numbered. Walking home shows the big pin instead. */
function showStay() {
  const stay = stayPlace();
  if (!stay || destination?.id === stay.id) {
    stayMarker?.remove();
    stayMarker = null;
    return;
  }
  if (!stayMarker) {
    const pin = el('button', { class: 'home-pin', type: 'button', html: icon('home'), onclick: (e) => { e.stopPropagation(); emit('open-stay'); } });
    stayMarker = new maplibregl.Marker({ element: pin }).setLngLat(lngLat(stay)).addTo(map);
  }
  stayMarker.getElement().setAttribute('aria-label', `${stay.name}: your stay`);
  stayMarker.setLngLat(lngLat(stay));
}

// ---------- The daily plan on the map ----------

const STOP_PX = 30; // a numbered stop's marker, before the next / selected stop is scaled up
const STOP_FONT = '800 15px "Baloo 2"';

/** Draws an image for the map once and keeps its pixels, so a base map switch can add it again (styleimagemissing). */
function drawImage(id, px, draw) {
  if (!badges.has(id)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px * BADGE_RATIO;
    const ctx = canvas.getContext('2d');
    ctx.scale(BADGE_RATIO, BADGE_RATIO);
    ctx.lineJoin = ctx.lineCap = 'round';
    draw(ctx);
    badges.set(id, ctx.getImageData(0, 0, canvas.width, canvas.height));
  }
  if (!map.hasImage(id)) map.addImage(id, badges.get(id), { pixelRatio: BADGE_RATIO });
  return id;
}

/**
 * A planned stop's marker: a cobalt circle with its number in white, or the green check of a done stop. An optional
 * stop (itineraries) is white with a cobalt number and a dashed ring, so it never reads as a must-see.
 */
const stopImage = (n, done, optional = false) => drawImage(done ? 'stop-done' : `stop-${optional ? 'o' : ''}${n}`, STOP_PX, (ctx) => {
  const c = STOP_PX / 2;
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, 2 * Math.PI);
  ctx.fillStyle = done ? '#1F7A57' : optional ? '#FFFFFF' : '#2F45D8';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = optional && !done ? '#2F45D8' : '#1F1D1B';
  if (optional && !done) ctx.setLineDash([3.2, 2.4]);
  ctx.stroke();
  ctx.setLineDash([]);
  if (done) {
    ctx.beginPath();
    ctx.moveTo(c - 5.5, c + 0.5);
    ctx.lineTo(c - 1.5, c + 4.5);
    ctx.lineTo(c + 5.5, c - 4);
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = '#fff';
    return ctx.stroke();
  }
  ctx.font = `${n > 9 ? STOP_FONT.replace('15px', '13.5px') : STOP_FONT}, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = optional ? '#2F45D8' : '#fff';
  ctx.fillText(String(n), c, c + 1);
});

/** The arrowhead repeated along the planned legs. It points along the line, which runs in walking order. */
const addArrow = () => drawImage('plan-arrow', 13, (ctx) => {
  ctx.beginPath();
  ctx.moveTo(3.5, 2.5);
  ctx.lineTo(10.5, 6.5);
  ctx.lineTo(3.5, 10.5);
  ctx.closePath();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.fillStyle = '#1F1D1B';
  ctx.fill();
});

/** The distance filter's circle around you (straight-line radius, so it is drawn as one). */
function updateRadius() {
  const { radius } = getFilters();
  map.getSource('radius').setData(radius && gps.position ? circlePolygon({ ...gps.position, accuracy: radius }) : EMPTY);
}

const collection = (features) => ({ type: 'FeatureCollection', features });

/**
 * The day's numbered stops, one line per planned leg with its label, and the markers of a custom start or finish.
 * The stop being walked to shows as the big pin instead. Everything is replaced as a whole, so nothing from the
 * previous day or order can stay behind.
 */
function refreshPlan() {
  const plan = planOverlay;
  const stops = (plan?.stops ?? []).filter((s) => s.placeId !== destination?.id);
  const rank = (s) => (s.sel ? 3000 : s.next ? 2000 : s.status === 'pending' || s.status === 'arrived' ? 1000 : 0) - s.n; // drawn last = on top
  map.getSource('plan-stops').setData(collection(stops.map((s) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
    properties: { id: s.id, placeId: s.placeId, status: s.status, next: s.next, sel: s.sel, img: stopImage(s.n, s.status === 'done', s.optional), rank: rank(s) },
  }))));
  const legs = plan?.legs ?? [];
  map.getSource('plan-route').setData(collection(legs.map((leg) => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: leg.coords.map(([lat, lng]) => [lng, lat]) },
    properties: { key: leg.key, state: leg.state },
  }))));
  map.getSource('plan-labels').setData(collection(legs.map((leg) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [leg.mid[1], leg.mid[0]] },
    properties: { key: leg.key, state: leg.state, label: leg.label },
  }))));
  for (const marker of endMarkers) marker.remove();
  endMarkers = (plan?.ends ?? []).filter((e) => e.placeId !== destination?.id).map((e) => {
    const finish = e.kind === 'finish';
    const pin = el('button', { class: `end-pin${finish ? ' end-pin--finish' : ''}`, type: 'button', 'aria-label': `${finish ? 'Finish' : 'Start'}: ${e.name}`, html: icon(finish ? 'flag' : 'walk', 'i i--sm'),
      onclick: (ev) => { ev.stopPropagation(); emit('open-place', getPlace(e.placeId)); } });
    return new maplibregl.Marker({ element: pin }).setLngLat([e.lng, e.lat]).addTo(map);
  });
}

/**
 * A tap within 22 px of a marker counts (44 px target). Planned stops come first: one is selected (plan.js);
 * a pile of overlapping stops zooms in until they separate, and at street level, where zooming no longer helps,
 * plan.js lists them. A cluster zooms in and a place opens its sheet. Otherwise a tap on a planned leg selects it,
 * and a tap on the empty map clears the selection.
 * ponytail: piles are resolved by zooming in or by the list; spread overlapping markers apart on screen
 * (with connector lines) if piles at street level turn out to be common.
 */
function onMapTap(e) {
  const { x, y } = e.point;
  const around = (r) => [[x - r, y - r], [x + r, y + r]];
  const stops = new Map(map.queryRenderedFeatures(around(22), { layers: ['plan-stop-num'] }).map((f) => [f.properties.id, f]));
  if (stops.size > 1) {
    const bounds = [...stops.values()].reduce((b, f) => b.extend(f.geometry.coordinates), new maplibregl.LngLatBounds());
    const spread = bounds.getSouthWest().distanceTo(bounds.getNorthEast());
    if (map.getZoom() < 17.5 && spread > 12) return map.fitBounds(bounds, { padding: cameraPadding(), bearing: map.getBearing(), maxZoom: 18.5, duration: 500 });
    return emit('plan-tap', { pile: [...stops.keys()] });
  }
  if (stops.size) return emit('plan-tap', { stop: [...stops.keys()][0] });

  const hits = map.queryRenderedFeatures(around(22), { layers: ['place-cluster', 'place-badge'] });
  if (hits.length) {
    const at = (f) => map.project(f.geometry.coordinates);
    const hit = hits.reduce((best, f) => (at(f).dist(e.point) < at(best).dist(e.point) ? f : best));
    if (hit.properties.cluster) {
      return map.getSource('places').getClusterExpansionZoom(hit.properties.cluster_id)
        .then((zoom) => map.easeTo({ center: hit.geometry.coordinates, zoom: zoom + 0.5, offset: cameraOffset() }));
    }
    const place = getPlace(hit.properties.id);
    return place && emit('open-place', place);
  }
  const legs = map.queryRenderedFeatures(around(12), { layers: ['plan-route-sel-line', 'plan-route-line'] });
  emit('plan-tap', legs.length ? { leg: legs[0].properties.key } : null);
}

// ---------- Position marker ----------

function circlePolygon({ lat, lng, accuracy }) {
  const ky = accuracy / 110540;
  const kx = accuracy / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring = Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return [lng + kx * Math.cos(a), lat + ky * Math.sin(a)];
  });
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] } };
}

function onGps() {
  updateNotice();
  if (!loaded) return;
  const pos = gps.position;
  map.getSource('accuracy')?.setData(pos ? circlePolygon(pos) : EMPTY);
  if (getFilters().radius && (Boolean(pos) !== Boolean(filteredAt) || (pos && filteredAt && distance(pos, filteredAt) > REFILTER_AFTER_M))) {
    showPlaces(); // the distance filter follows you, but not on every GPS tick
    updateRadius();
  }
  if (!pos) {
    meMarker?.remove();
    meMarker = null;
    return setFollowing(false);
  }
  if (!meMarker) {
    const dot = el('div', { class: 'me', role: 'img', 'aria-label': 'Your location' }, el('span', { class: 'me__cone', hidden: true }), el('span', { class: 'me__dot' }));
    meMarker = new maplibregl.Marker({ element: dot, rotationAlignment: 'map' }).setLngLat(lngLat(pos)).addTo(map);
    updateHeading();
  } else meMarker.setLngLat(lngLat(pos));

  if (frameOnFirstFix) {
    frameOnFirstFix();
    frameOnFirstFix = null;
  } else if (followFrom && distance(pos, followFrom) > FOLLOW_AFTER_M) {
    followFrom = null;
    recenter(); // you set off on the walk: follow from now on
  } else if (following) map.easeTo({ center: lngLat(pos), duration: 700, offset: cameraOffset() });
}

function updateHeading() {
  const cone = meMarker?.getElement().querySelector('.me__cone');
  if (!cone) return;
  cone.hidden = gps.heading == null;
  if (gps.heading != null) cone.style.transform = `rotate(${gps.heading}deg)`;
}

function updateNotice() {
  const accuracy = gps.position?.accuracy;
  const text = !navigator.onLine ? 'Offline · some map areas may be missing'
    : gps.error === 'searching' ? 'Searching for GPS…'
    : gps.error === 'denied' ? 'Location is off'
    : accuracy > LOW_ACCURACY_M ? `Low GPS accuracy · ±${Math.round(accuracy)} m`
    : '';
  notice.textContent = text;
  notice.hidden = !text;
}

// ---------- Camera ----------

/** Room kept clear when framing: the status bar (and, with a day on the map, the Route only / All places switch), the bottom panel and the toolbar on the right. */
function cameraPadding() {
  return { top: probe.offsetHeight + (planOverlay ? 112 : 56), bottom: bottomInset + 36, left: 44, right: 76 };
}

/** Centre-only moves use an offset, never `padding`: MapLibre keeps easeTo padding on the map and
 *  fitBounds would then count it twice (the route came out tiny, or "cannot fit"). */
function cameraOffset() {
  const p = cameraPadding();
  return [(p.left - p.right) / 2, (p.top - p.bottom) / 2];
}

function setFollowing(value) {
  following = value;
  recenterButton.setAttribute('aria-pressed', String(value));
}

/** The location button: centre on me and keep following until I move the map by hand. */
function recenter() {
  startGps(); // also shows the permission prompt the first time (must happen inside a tap)
  if (!gps.position || !map) return;
  frameOnFirstFix = null;
  setFollowing(true);
  map.easeTo({ center: lngLat(gps.position), zoom: Math.max(map.getZoom(), 16), duration: 600, offset: cameraOffset() });
}

/** A walk started (routing.js): the route is framed now; the map follows you once you have moved FOLLOW_AFTER_M from here. */
export function followAfterMove() {
  followFrom = gps.position;
}

/** The Map tab: start GPS and centre on the user now, or on the first fix if none yet. */
export function centerOnMe() {
  startGps();
  ready.then(() => {
    if (gps.position) recenter();
    else frameOnFirstFix = recenter;
  });
}

/** Fits the given { lat, lng } points into the part of the map that no panel covers. */
export function frame(points, { animate = true } = {}) {
  ready.then(() => {
    setFollowing(false);
    const duration = animate ? 700 : 0;
    if (points.length === 1) return map.easeTo({ center: lngLat(points[0]), zoom: Math.max(map.getZoom(), 16), duration, offset: cameraOffset() });
    const bounds = points.reduce((b, p) => b.extend(lngLat(p)), new maplibregl.LngLatBounds());
    // bearing: keep the user's rotation (fitBounds would otherwise turn the map back to north).
    map.fitBounds(bounds, { padding: cameraPadding(), duration, bearing: map.getBearing(), maxZoom: 17 });
  });
}

/** Brings a point into the part of the map that no panel covers, without changing the zoom. Does nothing if it is already there. */
export function reveal(point) {
  ready.then(() => {
    const at = map.project(lngLat(point));
    const pad = cameraPadding();
    const inView = at.x > pad.left && at.x < mapEl.clientWidth - pad.right && at.y > pad.top && at.y < mapEl.clientHeight - pad.bottom;
    if (!inView) map.easeTo({ center: lngLat(point), duration: 500, offset: cameraOffset() });
  });
}

/** Shows a place together with the user's position (when it is known and reasonably close). */
export function framePlace(place, options) {
  const both = () => gps.position && distance(gps.position, place) < FRAME_BOTH_WITHIN_M;
  frame(both() ? [place, gps.position] : [place], options);
  // No position yet: re-frame once when the first one arrives, unless the user has moved the map since.
  frameOnFirstFix = gps.position ? null : () => both() && frame([place, gps.position]);
}

/** Height in px covered by the bottom panel. The location button and attribution ride just above it. */
export function setBottomInset(px, { animate = true } = {}) {
  bottomInset = px;
  floatEl.style.transition = animate ? '' : 'none';
  floatEl.style.transform = `translateY(${-px}px)`;
}

// ---------- Destination pin and route line ----------

export function setDestination(place) {
  destination = place;
  ready.then(() => {
    destMarker?.remove();
    destMarker = null;
    showPlaces();
    refreshPlan();
    showStay();
    if (!destination) return;
    const pin = el('div', { class: 'pin-anchor' },
      el('div', { class: `pin${isFav(destination.id) ? ' is-fav' : ''}` },
        el('span', { class: 'pin__label' }, destination.name),
        categoryBadge(getCategory(destination.category))));
    destMarker = new maplibregl.Marker({ element: pin, anchor: 'bottom' }).setLngLat(lngLat(destination)).addTo(map);
  });
}

/** Shows a day's plan (its route, numbered stops and end points; other places only with `allPlaces`) or clears it with null. See plan.js. */
export function setPlanOverlay(data) {
  planOverlay = data;
  ready.then(() => {
    refreshPlan();
    showPlaces();
  });
}

/** Draws the walking route from [[lat, lng], ...], or clears it with null. */
export function setRouteLine(coords) {
  ready.then(() => map.getSource('route').setData(coords
    ? { type: 'Feature', geometry: { type: 'LineString', coordinates: coords.map(([lat, lng]) => [lng, lat]) } }
    : EMPTY));
}

export const getMapRoot = () => root;

export const screen = {
  id: 'map',
  label: 'Map',
  icon: 'map',
  tab: true,
  mount,
  render() {
    if (!map) createMap();
    else map.resize(); // the container may have been hidden since the last frame
  },
};

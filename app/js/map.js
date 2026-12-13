// The map view: a flat 2D MapLibre map (it rotates, it never tilts) with the user's position,
// the imported places (clustered when close together), one destination pin and one walking route.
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
let planOverlay = null; // { stops: [{ n, id, placeId, status, next, lat, lng }], legs: [[[lat, lng], ...]] } from plan.js
let bottomInset = 0;
let following = false;
let frameOnFirstFix = null;
let filteredAt = null; // the position the place markers were last filtered for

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
  });
  map.on('error', onMapError);
  map.on('styleimagemissing', (e) => badges.has(e.id) && map.addImage(e.id, badges.get(e.id), { pixelRatio: BADGE_RATIO })); // after a full style rebuild
  if (isDev) window.krakowMap = map; // for the browser tests only (?dev)
  map.once('load', async () => {
    loaded = true;
    await addPlaces();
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
 * and the active day's planned stops (they have numbered markers). Filters never touch those two.
 */
function showPlaces() {
  filteredAt = gps.position;
  const hidden = new Set([destination?.id, ...(planOverlay?.stops.map((s) => s.placeId) ?? [])]);
  map.getSource('places').setData({
    type: 'FeatureCollection',
    features: getPlaces().filter((p) => !hidden.has(p.id) && placeVisible(p)).map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: lngLat(p) },
      properties: { id: p.id, badge: `badge-${getCategory(p.category).id}` },
    })),
  });
}

/** The distance filter's circle around you (straight-line radius, so it is drawn as one). */
function updateRadius() {
  const { radius } = getFilters();
  map.getSource('radius').setData(radius && gps.position ? circlePolygon({ ...gps.position, accuracy: radius }) : EMPTY);
}

/** Numbered stop markers and the dashed planned legs. The stop being walked to shows as the big pin instead. */
function refreshPlan() {
  const stops = (planOverlay?.stops ?? []).filter((s) => s.placeId !== destination?.id);
  map.getSource('plan-stops').setData({
    type: 'FeatureCollection',
    features: stops.map((s) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { n: String(s.n), placeId: s.placeId, status: s.status, next: s.next } })),
  });
  const legs = planOverlay?.legs ?? [];
  map.getSource('plan-route').setData(legs.length
    ? { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: legs.map((leg) => leg.map(([lat, lng]) => [lng, lat])) } }
    : EMPTY);
}

/** A tap within 22 px of a marker counts (44 px target). A cluster zooms in; a place or planned stop opens its sheet. */
function onMapTap(e) {
  const { x, y } = e.point;
  const hits = map.queryRenderedFeatures([[x - 22, y - 22], [x + 22, y + 22]], { layers: ['plan-stop-circle', 'place-cluster', 'place-badge'] });
  if (!hits.length) return;
  const at = (f) => map.project(f.geometry.coordinates);
  const hit = hits.reduce((best, f) => (at(f).dist(e.point) < at(best).dist(e.point) ? f : best));
  if (hit.properties.cluster) {
    map.getSource('places').getClusterExpansionZoom(hit.properties.cluster_id)
      .then((zoom) => map.easeTo({ center: hit.geometry.coordinates, zoom: zoom + 0.5, offset: cameraOffset() }));
  } else {
    const place = getPlace(hit.properties.placeId ?? hit.properties.id);
    if (place) emit('open-place', place);
  }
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

function cameraPadding() {
  return { top: probe.offsetHeight + 56, bottom: bottomInset + 36, left: 48, right: 48 };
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
    if (!destination) return;
    const pin = el('div', { class: 'pin-anchor' },
      el('div', { class: `pin${isFav(destination.id) ? ' is-fav' : ''}` },
        el('span', { class: 'pin__label' }, destination.name),
        categoryBadge(getCategory(destination.category))));
    destMarker = new maplibregl.Marker({ element: pin, anchor: 'bottom' }).setLngLat(lngLat(destination)).addTo(map);
  });
}

/** Shows a day's plan (numbered stops and the planned legs between them) or clears it with null. See plan.js. */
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

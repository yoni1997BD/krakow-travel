// The map view: a flat 2D MapLibre map with the user's position, one destination pin and
// one walking route. It has no place list of its own; sheet.js and routing.js put their
// panels on top of it and tell it what to show.

/* global maplibregl */
import { on, gps, isFav } from './store.js';
import { getTrip, getCategory } from './data.js';
import { distance } from './geo.js';
import { el, icon, categoryBadge } from './components.js';
import { mapStyle, MAP_ATTRIBUTION } from './map-style.js';
import { startGps } from './gps.js';

const LOW_ACCURACY_M = 100;
const FRAME_BOTH_WITHIN_M = 15000; // further apart than this, the map shows the place only
const EMPTY = { type: 'FeatureCollection', features: [] };

let root;
let mapEl;
let floatEl;
let recenterButton;
let notice;
let probe;
let map = null;
let loaded = false;
let meMarker = null;
let destMarker = null;
let destination = null;
let bottomInset = 0;
let following = false;
let frameOnFirstFix = null;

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
  floatEl = el('div', { class: 'map-float' },
    el('span', { class: 'attrib' }, MAP_ATTRIBUTION.flatMap(([text, href], i) => [i ? ' ' : null, el('a', { href, target: '_blank', rel: 'noopener' }, text)])),
    recenterButton);
  probe = el('div', { class: 'top-probe' });
  root.append(mapEl, el('div', { class: 'map-fade' }), notice, floatEl, probe);

  on('gps', onGps);
  on('heading', updateHeading);
  on('change', () => destination && setDestination(destination)); // favorite badge on the pin
  window.addEventListener('online', updateNotice);
  window.addEventListener('offline', updateNotice);
}

function createMap() {
  const trip = getTrip();
  map = new maplibregl.Map({
    container: mapEl,
    style: mapStyle(),
    center: [trip.center[1], trip.center[0]],
    zoom: trip.zoom,
    minZoom: 2,
    maxZoom: 19,
    // Strictly 2D: no tilt, no rotation.
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: false, // shown by our own element, which stays clear of the bottom panel
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('dragstart', (e) => {
    if (!e.originalEvent) return; // only a real finger, not our own camera moves
    setFollowing(false);
    frameOnFirstFix = null;
  });
  map.on('error', (e) => console.warn('Map:', e.error?.message ?? e));
  map.once('load', () => {
    loaded = true;
    resolveReady();
    onGps();
  });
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
  if (!pos) {
    meMarker?.remove();
    meMarker = null;
    return setFollowing(false);
  }
  if (!meMarker) {
    const dot = el('div', { class: 'me', role: 'img', 'aria-label': 'Your location' }, el('span', { class: 'me__cone', hidden: true }), el('span', { class: 'me__dot' }));
    meMarker = new maplibregl.Marker({ element: dot }).setLngLat(lngLat(pos)).addTo(map);
    updateHeading();
  } else meMarker.setLngLat(lngLat(pos));

  if (frameOnFirstFix) {
    frameOnFirstFix();
    frameOnFirstFix = null;
  } else if (following) map.easeTo({ center: lngLat(pos), duration: 700, padding: cameraPadding() });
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
  map.easeTo({ center: lngLat(gps.position), zoom: Math.max(map.getZoom(), 16), duration: 600, padding: cameraPadding() });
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
    const options = { padding: cameraPadding(), duration: animate ? 700 : 0 };
    if (points.length === 1) return map.easeTo({ ...options, center: lngLat(points[0]), zoom: Math.max(map.getZoom(), 16) });
    const bounds = points.reduce((b, p) => b.extend(lngLat(p)), new maplibregl.LngLatBounds());
    map.fitBounds(bounds, { ...options, maxZoom: 17 });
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
    if (!destination) return;
    const pin = el('div', { class: 'pin-anchor' },
      el('div', { class: `pin${isFav(destination.id) ? ' is-fav' : ''}` },
        el('span', { class: 'pin__label' }, destination.name),
        categoryBadge(getCategory(destination.category))));
    destMarker = new maplibregl.Marker({ element: pin, anchor: 'bottom' }).setLngLat(lngLat(destination)).addTo(map);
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

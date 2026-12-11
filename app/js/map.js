// Map screen: Leaflet map, category markers, clustering and GPS (Leaflet.Locate).
// GPS state is published through store.js (`gps`), so other screens never touch Leaflet.

/* global L */
import { on, gps, setGps, isFav } from './store.js';
import { getPlaces, getCategory, getTrip } from './data.js';
import { el, categoryBadge, categoryChips, matchesFilter, openPlace, toast } from './components.js';

const LOW_ACCURACY_M = 100;
const MAX_GPS_RETRIES = 5;
const GPS_RETRY_MS = 3000;
const GPS_HELP = {
  denied: 'Location is blocked. Allow it for this site in your browser settings, then tap the location button again.',
  unavailable: "Can't get a GPS position right now. Try again outdoors or check that Location Services are on.",
};

let map;
let cluster;
let locate;
let notice;
let retries = 0;
let wasFollowing = true;

function pinIcon(place) {
  const pin = el('div', { class: `pin${isFav(place.id) ? ' pin--fav' : ''}` }, categoryBadge(getCategory(place.category)));
  return L.divIcon({ className: 'pin-wrap', html: pin, iconSize: [44, 52], iconAnchor: [22, 52] });
}

/** Rebuilds markers from the places dataset and the active category filter. */
function syncMarkers() {
  cluster.clearLayers();
  cluster.addLayers(getPlaces().filter(matchesFilter).map((place) =>
    L.marker([place.lat, place.lng], { icon: pinIcon(place), title: place.name, alt: place.name })
      .on('click', () => openPlace(place.id))));
}

function updateNotice() {
  const accuracy = gps.position?.accuracy;
  const text = !navigator.onLine ? 'Offline · map tiles may be missing'
    : gps.error === 'timeout' ? 'Still searching for GPS…'
    : accuracy > LOW_ACCURACY_M ? `Low GPS accuracy · ±${Math.round(accuracy)} m`
    : '';
  notice.textContent = text;
  notice.hidden = !text;
}

function mount(root) {
  root.classList.add('screen--map');
  const mapEl = el('div', { id: 'map' });
  notice = el('div', { class: 'sticker map-notice', role: 'status', hidden: true });
  root.append(mapEl, el('div', { class: 'map-top' },
    categoryChips(), el('div', { id: 'route-bar', class: 'route-bar', hidden: true }), notice));

  const trip = getTrip();
  map = L.map(mapEl, { center: trip.center, zoom: trip.zoom, zoomControl: false });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    crossOrigin: true, // lets the service worker keep already-viewed tiles
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(map);

  cluster = L.markerClusterGroup({
    disableClusteringAtZoom: 16,
    maxClusterRadius: 50,
    showCoverageOnHover: false,
    iconCreateFunction: (c) => L.divIcon({ className: 'pin-wrap', html: el('div', { class: 'cluster' }, String(c.getChildCount())), iconSize: [46, 46] }),
  }).addTo(map);

  locate = L.control.locate({
    position: 'bottomright',
    setView: 'untilPanOrZoom', // follow me until I move the map by hand
    keepCurrentZoomLevel: true,
    initialZoomLevel: 16,
    showPopup: false,
    // The button always means "centre on me and follow"; it never switches tracking off.
    clickBehavior: { inView: 'setView', outOfView: 'setView', inViewNotFollowing: 'setView' },
    strings: { title: 'Show my location' },
    locateOptions: { enableHighAccuracy: true, watch: true, maximumAge: 5000, timeout: 20000 },
    onLocationError(err) {
      // The control has already switched itself off at this point.
      console.warn('GPS error:', err.code, err.message);
      if (err.code !== 1 && retries < MAX_GPS_RETRIES) {
        // "Position unavailable" is usually momentary (indoors, between buildings):
        // keep the last known position and quietly switch tracking back on.
        retries++;
        setGps({ error: 'timeout' });
        setTimeout(() => {
          if (gps.active) return;
          locate.start();
          if (!wasFollowing) locate.stopFollowing(); // don't yank the view back to the blue dot
        }, GPS_RETRY_MS);
        return;
      }
      const error = err.code === 1 ? 'denied' : 'unavailable';
      setGps({ position: null, active: false, error });
      toast(GPS_HELP[error]);
    },
    onLocationOutsideMapBounds() {},
  }).addTo(map);

  map.on('locateactivate', () => setGps({ active: true, error: gps.error === 'timeout' ? 'timeout' : null }));
  map.on('locatedeactivate', () => {
    wasFollowing = locate.getContainer().classList.contains('following');
    setGps({ active: false });
  });
  map.on('locationfound', (e) => {
    retries = 0;
    setGps({ active: true, error: null, position: { lat: e.latlng.lat, lng: e.latlng.lng, accuracy: e.accuracy } });
  });
  map.on('locationtimeout', (e) => e.count >= 2 && !gps.position && setGps({ error: 'timeout' }));

  syncMarkers();
  on('change', syncMarkers);
  on('gps', updateNotice);
  window.addEventListener('online', updateNotice);
  window.addEventListener('offline', updateNotice);
  updateNotice();
}

export const screen = {
  id: 'map',
  label: 'Map',
  icon: 'map',
  mount,
  render() {
    map.invalidateSize(); // the map was laid out while hidden
  },
};

export const getMap = () => map;

/** Starts GPS tracking. Call from a tap: iOS only shows the permission prompt reliably that way. */
export function startLocate() {
  retries = 0;
  if (!gps.active) locate.start();
}

export function stopFollowing() {
  locate.stopFollowing();
}

export function focusPlace(place) {
  stopFollowing();
  map.setView([place.lat, place.lng], Math.max(map.getZoom(), 17));
}

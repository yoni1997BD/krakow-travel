// Base maps: Classic (OpenFreeMap, the default, works offline for viewed areas) and Detailed Streets
// (MapTiler Streets v4, optional, online only). A switch replaces only the base map: map.js carries the app's
// own layers (places, plan, route, position) over with their data. See README → "Map styles".

import { el, icon, sheetDialog } from './components.js';
import { mapStyle, withOverlays, flatStreets, MAP_ATTRIBUTION } from './map-style.js';

// MapTiler frontend key. It is public by design (every browser sees it) and locked in MapTiler Cloud → API keys
// to the site's origin, so it only works from there. Empty turns Detailed Streets off (the app keeps Classic).
const MAPTILER_KEY = 'dA5GHhDBjlzbtBI9m0CO';
const STREETS_V4 = 'https://api.maptiler.com/maps/streets-v4/style.json?key=';
const LOAD_TIMEOUT_MS = 6000;

export const BASEMAPS = {
  classic: {
    label: 'Classic',
    text: 'The familiar calm walking map',
    thumb: 'icons/basemap-classic.webp',
    attribution: MAP_ATTRIBUTION,
  },
  detailed: {
    label: 'Detailed Streets',
    text: 'Powered by MapTiler: paths, buildings, house numbers',
    thumb: 'icons/basemap-detailed.webp',
    // The free MapTiler plan also requires its logo on the map (map.js shows it).
    attribution: [['© MapTiler', 'https://www.maptiler.com/copyright/'], ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright']],
    logo: { src: 'https://api.maptiler.com/resources/logo.svg', href: 'https://www.maptiler.com/' },
  },
};

/** True for a map error caused by a Detailed Streets request (tiles, sprites, fonts). */
export const isMapTilerError = (e) => e.sourceId === 'maptiler_planet_v4' || String(e.error?.url ?? e.error?.message ?? '').includes('api.maptiler.com');

/** Hides the key in anything logged. */
export const redact = (text) => String(text).replace(/key=[^&\s)]+/g, 'key=…');

/** The full style (base map plus the app's layers) for a base map id. Detailed Streets rejects when it cannot load. */
export async function basemapStyle(id) {
  if (id !== 'detailed') return mapStyle();
  if (!MAPTILER_KEY) throw new Error('No MapTiler key configured');
  const res = await fetch(STREETS_V4 + MAPTILER_KEY, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`MapTiler style: HTTP ${res.status}`);
  return withOverlays(flatStreets(await res.json()));
}

/** The map style picker: one tap opens it, one tap switches (and closes it). */
export function openBasemaps(current, onPick) {
  const option = (id) => {
    const b = BASEMAPS[id];
    return el('button', { class: 'basemap', type: 'button', 'aria-pressed': String(id === current), onclick: () => dialog.close(id) },
      el('img', { src: b.thumb, alt: '', width: 320, height: 220, decoding: 'async' }),
      el('span', { class: 'basemap__tick', html: icon('check') }),
      el('b', {}, b.label),
      el('small', {}, b.text));
  };
  const body = el('div', { class: 'basemaps-wrap' },
    el('div', { class: 'basemaps', role: 'group', 'aria-label': 'Map style' }, option('classic'), option('detailed')),
    el('p', { class: 'hint' }, 'Detailed Streets loads online from MapTiler. Without a connection the map uses Classic.'));
  const dialog = sheetDialog({ title: 'Map style', body, onclose: (id) => BASEMAPS[id] && id !== current && onPick(id) });
}

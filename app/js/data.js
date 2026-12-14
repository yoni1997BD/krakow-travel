// Loads destination data (data/*.json) and exposes it to the rest of the app.
// Nothing here knows about specific places or categories: add records to the JSON files instead.

import { distance } from './geo.js';

/** `?dev` in the URL swaps the (empty) production dataset for labelled test fixtures. */
export const isDev = new URLSearchParams(location.search).has('dev');
/** `?private` (local only) adds the reference-only research photos from the git-ignored private/ folder (content/tools/withheld.py). */
const isPrivate = new URLSearchParams(location.search).has('private');

const FALLBACK_CATEGORY = { id: 'other', label: 'Other', one: 'Place', icon: 'pin', color: '#D9D4CA' };
// Categories that exist for the UI but never appear in chips, tiles or filters (no places have them).
const HIDDEN_CATEGORIES = { stay: { id: 'stay', label: 'Stay', one: 'Accommodation', icon: 'home', color: '#6CC79C' } }; // home green, like its map marker
const FALLBACK_TRIP = { name: 'Kraków', center: [50.0617, 19.9373], zoom: 14 };

let places = [];
let events = [];
let categories = [];
let trip = FALLBACK_TRIP;
let placeById = new Map();
let categoryById = new Map();

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** Keeps only usable records and warns about the rest, so one bad line never breaks the app. */
function validPlaces(records) {
  const seen = new Set();
  return records.filter((p) => {
    const ok =
      p && typeof p.id === 'string' && p.id && !seen.has(p.id) &&
      typeof p.name === 'string' && p.name &&
      Number.isFinite(p.lat) && Number.isFinite(p.lng);
    if (ok) seen.add(p.id);
    else console.warn('Skipped invalid place record (needs unique id, name, lat, lng):', p);
    return ok;
  });
}

const objects = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** Gives every record the same shape (see content/SCHEMA.md), so the UI never trips over a malformed field. */
const normalize = (p) => ({
  ...p,
  links: p.links && typeof p.links === 'object' ? p.links : {},
  photos: objects(p.photos).filter((ph) => typeof ph.src === 'string' && ph.src),
  items: objects(p.items).filter((item) => typeof item.name === 'string' && item.name),
  sources: objects(p.sources).filter((src) => typeof src.url === 'string'),
  also: Array.isArray(p.also) ? p.also.filter((c) => typeof c === 'string') : [],
});

/** Appends a place's preview photos after its own and links its items to them ({ id: { photos, items: { name: src } } }). */
const withPreviewPhotos = (list, extra) => list.map((p) => {
  const x = extra[p.id];
  if (!x) return p;
  const photos = [...p.photos, ...objects(x.photos).filter((ph) => typeof ph.src === 'string')];
  return { ...p, photos, items: p.items.map((item) => (!item.photo && x.items?.[item.name] ? { ...item, photo: x.items[item.name] } : item)) };
});

/** Returns false if something could not be loaded (the app still starts, with what it has). */
export async function loadData() {
  const results = await Promise.allSettled([
    getJson('data/categories.json'),
    getJson(isDev ? 'dev/test-places.json' : 'data/places.json'),
    getJson('data/trip.json'),
    getJson(isDev ? 'dev/test-events.json' : 'data/events.json'),
  ]);
  const [cats, recs, tripInfo, evs] = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
  categories = Array.isArray(cats) ? cats.filter((c) => c && c.id && c.label) : [];
  places = Array.isArray(recs) ? validPlaces(recs).map(normalize) : [];
  if (isPrivate) places = withPreviewPhotos(places, await getJson('private/photos.json').catch(() => ({})));
  trip ={ ...FALLBACK_TRIP, ...tripInfo };
  placeById = new Map(places.map((p) => [p.id, p]));
  categoryById = new Map(categories.map((c) => [c.id, c]));
  // Events (content/SCHEMA.md → Events) belong to a place; one whose place is missing is dropped.
  events = (Array.isArray(evs) ? evs : []).filter((e) => e && e.name && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && placeById.has(e.placeId));
  results.forEach((r) => r.status === 'rejected' && console.warn('Data failed to load:', r.reason));
  return results.every((r) => r.status === 'fulfilled');
}

export const getPlaces = () => places;
export const getEvents = () => events;
export const eventsAt = (placeId) => events.filter((e) => e.placeId === placeId);
export const getPlace = (id) => placeById.get(id);
export const getCategories = () => categories;
export const getCategory = (id) => categoryById.get(id) ?? HIDDEN_CATEGORIES[id] ?? FALLBACK_CATEGORY;
export const getTrip = () => trip;

// Walking navigation and "my location" as a planned start only make sense near the destination. 150 km around the
// trip's centre covers every day trip in the data (Wieliczka, Zakopane) and nothing you could plan from home.
const TRIP_RADIUS_M = 150000;
/** Whether a { lat, lng } position is in the trip area. Planning never needs one; live navigation does. */
export const inTripArea = (pos) => Boolean(pos) && distance(pos, { lat: trip.center[0], lng: trip.center[1] }) <= TRIP_RADIUS_M;
/** The place's subcategory from its category's "subcategories" list, or null. */
export const getSubcategory = (place) =>
  getCategory(place.category).subcategories?.find((s) => s.id === place.subcategory) ?? null;

/**
 * Every classification of a place: its primary category/subcategory first, then its `also` list
 * ("breakfast/brunch" or "christmas"). One record, one map pin, listed under each of them.
 */
export const classesOf = (place) => [
  place.subcategory ? `${place.category}/${place.subcategory}` : place.category,
  ...place.also,
];

/** Whether the place is listed under the category (and, when given, the subcategory), primary or `also`. */
export function inCategory(place, category, subcategory = '') {
  if (!category) return true;
  return classesOf(place).some((c) => {
    const [cat, sub] = c.split('/');
    return cat === category && (!subcategory || sub === subcategory);
  });
}

/** The extra classifications as labels ("Breakfast", "Romantic Evenings"), without the primary one. */
export const alsoLabels = (place) => place.also.map((c) => {
  const [cat, sub] = c.split('/');
  const category = categoryById.get(cat);
  return category?.subcategories?.find((s) => s.id === sub)?.label ?? category?.label;
}).filter(Boolean);

// ---------- Loaded on demand: menus and visitor information (never at startup) ----------

const cache = new Map();
const lazy = (url) => {
  if (!cache.has(url)) cache.set(url, getJson(url).catch((err) => { cache.delete(url); throw err; }));
  return cache.get(url);
};

/** The structured menu `data/menus/<key>.json` (the place's `menu` field). */
export const loadMenu = (key) => lazy(`data/menus/${encodeURIComponent(key)}.json`);

/** The store directory of a shopping centre with `shops` (data/shops/<place id>.json, content/SCHEMA.md). */
export const loadShops = (id) => lazy(`data/shops/${encodeURIComponent(id)}.json`);

/** The romantic winter itineraries (data/itineraries.json, itineraries.js): loaded when Home first shows them. */
export const loadItineraryData = () => lazy('data/itineraries.json');
/** Their stop-to-stop walking routes (data/itinerary-routes.json): loaded when an itinerary is opened. */
export const loadItineraryRoutes = () => lazy('data/itinerary-routes.json');

/** Visitor information for a place with `"visit": true`, from data/visit.json; null if it has none. */
export const loadVisit = (id) => lazy(isDev ? 'dev/test-visit.json' : 'data/visit.json').then((v) => v?.places?.[id] ?? null);

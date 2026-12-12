// Loads destination data (data/*.json) and exposes it to the rest of the app.
// Nothing here knows about specific places or categories: add records to the JSON files instead.

/** `?dev` in the URL swaps the (empty) production dataset for labelled test fixtures. */
export const isDev = new URLSearchParams(location.search).has('dev');

const FALLBACK_CATEGORY = { id: 'other', label: 'Other', one: 'Place', icon: 'pin', color: '#D9D4CA' };
// Categories that exist for the UI but never appear in chips, tiles or filters (no places have them).
const HIDDEN_CATEGORIES = { stay: { id: 'stay', label: 'Stay', one: 'Accommodation', icon: 'bed', color: '#B9A7FF' } };
const FALLBACK_TRIP = { name: 'Kraków', center: [50.0617, 19.9373], zoom: 14 };

let places = [];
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
});

/** Returns false if something could not be loaded (the app still starts, with what it has). */
export async function loadData() {
  const results = await Promise.allSettled([
    getJson('data/categories.json'),
    getJson(isDev ? 'dev/test-places.json' : 'data/places.json'),
    getJson('data/trip.json'),
  ]);
  const [cats, recs, tripInfo] = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
  categories = Array.isArray(cats) ? cats.filter((c) => c && c.id && c.label) : [];
  places = Array.isArray(recs) ? validPlaces(recs).map(normalize) : [];
  trip = { ...FALLBACK_TRIP, ...tripInfo };
  placeById = new Map(places.map((p) => [p.id, p]));
  categoryById = new Map(categories.map((c) => [c.id, c]));
  results.forEach((r) => r.status === 'rejected' && console.warn('Data failed to load:', r.reason));
  return results.every((r) => r.status === 'fulfilled');
}

export const getPlaces = () => places;
export const getPlace = (id) => placeById.get(id);
export const getCategories = () => categories;
export const getCategory = (id) => categoryById.get(id) ?? HIDDEN_CATEGORIES[id] ?? FALLBACK_CATEGORY;
export const getTrip = () => trip;
/** The place's subcategory from its category's "subcategories" list, or null. */
export const getSubcategory = (place) =>
  getCategory(place.category).subcategories?.find((s) => s.id === place.subcategory) ?? null;

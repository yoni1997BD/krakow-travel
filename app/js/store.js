// Application state.
// Persisted in localStorage: favorites, visited, recently viewed, preferences
// (ids only, so the places dataset can change freely).
// Runtime only: GPS state. A tiny event bus tells the UI when either changes.

const KEY = 'krakow-travel:v1';
const RECENT_MAX = 5;
const bus = new EventTarget();

/** Subscribes; returns a function that unsubscribes. */
export function on(type, fn) {
  const handler = (e) => fn(e.detail);
  bus.addEventListener(type, handler);
  return () => bus.removeEventListener(type, handler);
}
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    // unreadable or blocked storage: start clean
  }
  const list = (v) => (Array.isArray(v) ? v.filter((id) => typeof id === 'string') : []);
  return { favs: list(saved.favs), visited: list(saved.visited), recent: list(saved.recent), prefs: { ...saved.prefs }, plan: planOf(saved.plan) };
}

// Daily plan: { days: { 'YYYY-MM-DD': [{ id, placeId, time: 'HH:MM' | null, status }] } }.
// `id` is the stop's own id (a place can be planned twice); `placeId` is the permanent place id.
export const STOP_STATUSES = ['pending', 'arrived', 'done', 'skipped'];
function planOf(saved) {
  const days = {};
  for (const [date, stops] of Object.entries(saved?.days ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(stops)) continue;
    days[date] = stops
      .filter((s) => s && typeof s.id === 'string' && typeof s.placeId === 'string')
      .map((s) => ({ id: s.id, placeId: s.placeId, time: typeof s.time === 'string' ? s.time : null, status: STOP_STATUSES.includes(s.status) ? s.status : 'pending' }));
  }
  return { days };
}

const state = load();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or blocked: the session still works, it just won't persist
  }
  emit('change');
}

function toggle(list, id) {
  const i = list.indexOf(id);
  if (i < 0) list.push(id);
  else list.splice(i, 1);
  save();
}

export const isFav = (id) => state.favs.includes(id);
export const isVisited = (id) => state.visited.includes(id);
export const toggleFav = (id) => toggle(state.favs, id);
export const toggleVisited = (id) => toggle(state.visited, id);

/** Ids of the places opened most recently, newest first. */
export const getRecent = () => state.recent;
export function addRecent(id) {
  if (state.recent[0] === id) return;
  state.recent = [id, ...state.recent.filter((r) => r !== id)].slice(0, RECENT_MAX);
  save();
}

export const getPref = (key, fallback) => state.prefs[key] ?? fallback;
export function setPref(key, value) {
  state.prefs[key] = value;
  save();
}

/** The daily plan (see planOf). Change it through updatePlan so it is saved and the UI hears about it. */
export const getPlan = () => state.plan;
export function updatePlan(fn) {
  fn(state.plan);
  save();
}

// GPS: position is { lat, lng, accuracy } or null; heading is degrees from north or null;
// error is null | 'denied' | 'searching' (still watching, but the last attempt failed).
export const gps = { position: null, heading: null, error: null, active: false };
export function setGps(patch) {
  Object.assign(gps, patch);
  emit('gps');
}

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

// Daily plan: { days: { 'YYYY-MM-DD': [{ id, placeId, time: 'HH:MM' | null, status, locked? }] }, opts: { 'YYYY-MM-DD': { start?, end?, undo? } } }.
// `id` is the stop's own id (a place can be planned twice); `placeId` is the permanent place id; `locked` keeps the stop's
// position when the route is optimized. `opts` holds each day's own settings (plan.js): where it starts ('home' | 'gps' |
// 'first' | 'place:<id>') and ends ('home' | 'last' | 'place:<id>'), and the stop order from before an optimization.
// Plans saved before `opts` and `locked` existed load unchanged and get the defaults.
// A day loaded from a romantic itinerary (itineraries.js) also has `opts.itin` (its id, e.g. "R20") and, when the route
// ends with a taxi home, `opts.taxi`; its stops may be `optional` and may carry `ride` (reached by tram, not on foot).
// `stash` keeps stop lists that were swapped out: an itinerary's own progress under its id, a day's own stops under
// "day:<date>", so switching itineraries or removing one never loses anything.
export const STOP_STATUSES = ['pending', 'arrived', 'done', 'skipped'];
const isDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date);
const pointOpt = (v, fixed) => (typeof v === 'string' && (fixed.includes(v) || /^place:./.test(v)) ? v : undefined);
const stopsOf = (stops) => (Array.isArray(stops) ? stops : [])
  .filter((s) => s && typeof s.id === 'string' && typeof s.placeId === 'string')
  .map((s) => ({ id: s.id, placeId: s.placeId, time: typeof s.time === 'string' ? s.time : null, status: STOP_STATUSES.includes(s.status) ? s.status : 'pending',
    ...(s.locked === true && { locked: true }), ...(s.optional === true && { optional: true }), ...(typeof s.ride === 'string' && s.ride && { ride: s.ride.slice(0, 160) }) }));
function planOf(saved) {
  const days = {};
  for (const [date, stops] of Object.entries(saved?.days ?? {})) {
    if (isDate(date) && Array.isArray(stops)) days[date] = stopsOf(stops);
  }
  const opts = {};
  for (const [date, o] of Object.entries(saved?.opts ?? {})) {
    if (!isDate(date) || !o || typeof o !== 'object') continue;
    opts[date] = { start: pointOpt(o.start, ['home', 'gps', 'first']), end: pointOpt(o.end, ['home', 'last']), undo: Array.isArray(o.undo) ? o.undo.filter((id) => typeof id === 'string') : undefined,
      ...(typeof o.itin === 'string' && /^R\d{2}$/.test(o.itin) && { itin: o.itin }), ...(o.taxi === true && { taxi: true }) };
  }
  const stash = {};
  for (const [key, stops] of Object.entries(saved?.stash ?? {})) {
    if (/^(R\d{2}|day:\d{4}-\d{2}-\d{2})$/.test(key) && Array.isArray(stops)) stash[key] = stopsOf(stops);
  }
  return { days, opts, stash };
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

// Application state.
// Persisted in localStorage: favorites, visited, preferences (ids only, so the places dataset can change freely).
// Runtime only: GPS state. A tiny event bus tells the UI when either changes.

const KEY = 'krakow-travel:v1';
const bus = new EventTarget();

export const on = (type, fn) => bus.addEventListener(type, (e) => fn(e.detail));
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    // unreadable or blocked storage: start clean
  }
  const list = (v) => (Array.isArray(v) ? v.filter((id) => typeof id === 'string') : []);
  return { favs: list(saved.favs), visited: list(saved.visited), prefs: { ...saved.prefs } };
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

export const getPref = (key, fallback) => state.prefs[key] ?? fallback;
export function setPref(key, value) {
  state.prefs[key] = value;
  save();
}

// GPS: position is { lat, lng, accuracy } or null; error is null | 'denied' | 'unavailable' | 'timeout'.
export const gps = { position: null, error: null, active: false };
export function setGps(patch) {
  Object.assign(gps, patch);
  emit('gps');
}

// Romantic winter itineraries: 20 ready-made days for the couple (data/itineraries.json, from the Dec 2026 research).
// An itinerary is not a separate map mode: opening one loads its stops, in order and with their planned arrival
// times, into a trip day's plan, so the plan's map (numbered stops, real walking legs, Start Exploring, arrival,
// Complete stop) works for it unchanged. Its stop-to-stop walking routes ship with the app (data/itinerary-routes.json,
// OSRM checked against Valhalla) and are seeded into the plan's leg cache; the walks from and back to the stay are
// worked out on the phone, because the stay's address never leaves it.
//
// Switching never loses anything: the stops a day held before (its own plan, or another itinerary with its progress)
// go to the plan's `stash` and come back when that itinerary is opened again or the route is removed from the day.

import { getPlan, updatePlan, setPref, emit } from './store.js';
import { getPlace, loadItineraryData, loadItineraryRoutes } from './data.js';
import { decodePolyline6 } from './geo.js';
import { toast } from './components.js';
import { tripDays, dayLabel, getStops, setPlanDay, seedLegs, setItinLabel, nextStop, navigateTo, fitDay } from './plan.js';
import { stayPlace } from './stay.js';
import { fetchMatrix, fetchDrive } from './routing.js';

const HOME_KEY = 'krakow-travel:itin-home:v1'; // walking times between the stay and each route's first and last stop (on the phone only)

let data = null;
let loading = null;

/** Loads the itineraries once; resolves to the data (or null when it cannot be loaded). */
export function loadItineraries() {
  loading ??= loadItineraryData().then((d) => {
    data = d && Array.isArray(d.itineraries) ? d : null;
    return data;
  }).catch((err) => {
    console.warn('Itineraries failed to load:', err.message);
    loading = null;
    return null;
  });
  return loading;
}

export const itineraryData = () => data;
export const getItineraries = () => data?.itineraries ?? [];
export const getItinerary = (id) => getItineraries().find((it) => it.id === id) ?? null;
export const routeTitle = (it) => `Route ${it.n}`;

setItinLabel((id) => {
  const it = id && getItinerary(id);
  return it ? `${routeTitle(it)} · ${it.name}` : id ? `Route ${Number(id.slice(1))}` : null;
});

/** The day a route goes on by default: today during the trip, otherwise the day it was planned for (Thu 17 Dec). */
export function itineraryDay() {
  const days = tripDays();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (days.includes(today)) return today;
  return days.includes(data?.date) ? data.date : days[0];
}

/** The trip day an itinerary is currently loaded on, or null. */
export const activeDay = (id) => tripDays().find((d) => getPlan().opts[d]?.itin === id) ?? null;

/** { done, total } of an itinerary's stops, on its day or from its saved progress. */
export function progress(id) {
  const day = activeDay(id);
  const stops = day ? getStops(day) : getPlan().stash?.[id] ?? [];
  return { done: stops.filter((s) => s.status === 'done').length, total: stops.length, day };
}

const newStops = (it) => it.stops.map((s) => ({
  id: crypto.randomUUID(), placeId: s.placeId, time: s.time ?? null, status: 'pending',
  ...(s.optional && { optional: true }), ...(s.ride && { ride: s.ride }),
}));

/** The day's settings for a route: from the stay, back to the stay or (taxi routes) ending at the last stop. */
const optsFor = (it) => ({ start: 'home', end: it.finish === 'taxi' ? 'last' : 'home', itin: it.id, ...(it.finish === 'taxi' && { taxi: true }) });

/** Puts the route on `date`, keeping what was there; with an itinerary already on another day, that day is shown instead. */
function load(it, date) {
  const elsewhere = activeDay(it.id);
  if (elsewhere) return elsewhere;
  let kept = 0;
  updatePlan((p) => {
    p.stash ??= {};
    const current = p.days[date] ?? [];
    const was = p.opts[date]?.itin;
    if (current.length) {
      p.stash[was ?? `day:${date}`] = current;
      if (!was) kept = current.length;
    }
    p.days[date] = p.stash[it.id] ?? newStops(it); // an itinerary opened before comes back with its progress
    delete p.stash[it.id];
    p.opts[date] = optsFor(it);
  });
  toast(kept ? `${routeTitle(it)} is on ${dayLabel(date)} · your ${kept} ${kept === 1 ? 'stop is' : 'stops are'} kept` : `${routeTitle(it)} is on ${dayLabel(date)}`,
    kept ? { undo: () => removeItinerary(date) } : undefined);
  return date;
}

/** Takes the route off its day (its progress is kept) and brings back the day's own stops, if it had any. */
export function removeItinerary(date) {
  const id = getPlan().opts[date]?.itin;
  if (!id) return;
  updatePlan((p) => {
    p.stash ??= {};
    if (p.days[date]?.length) p.stash[id] = p.days[date];
    p.days[date] = p.stash[`day:${date}`] ?? [];
    delete p.stash[`day:${date}`];
    p.opts[date] = {};
  });
  toast(`Removed ${routeTitle(getItinerary(id) ?? { n: Number(id.slice(1)) })} from ${dayLabel(date)}`);
}

let routes = null;

/** Seeds the route's walking legs (shipped with the app) into the plan's cache, so they show at once and offline. */
async function seedRoutes(it) {
  routes ??= await loadItineraryRoutes().catch(() => null);
  const wanted = new Set(it.legs ?? []);
  const legs = (routes?.legs ?? []).filter((l) => wanted.has(l.key));
  if (legs.length) seedLegs(legs.map((l) => ({ a: l.a, b: l.b, metres: l.metres, seconds: l.seconds, coords: decodePolyline6(l.poly) })));
}

/** Puts the route on a trip day's plan (default: itineraryDay()) without opening the map; resolves to the day it is on. */
export async function putItinerary(it, date = itineraryDay()) {
  const day = load(it, date);
  await seedRoutes(it);
  setPref('planView', day); // the Plan tab shows the same day
  return day;
}

/** Opens the route on the map, on `date` (default: itineraryDay()); with `walk`, also starts walking to its next stop. */
export async function startItinerary(it, { date = itineraryDay(), walk = false } = {}) {
  const day = await putItinerary(it, date);
  setPlanDay(day);
  emit('go', 'map');
  const next = nextStop(day);
  if (walk && next) return navigateTo(next);
  // Frame once the map and the itinerary sheet have their final size (the sheet grows with a tram note, for example).
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 60)));
  fitDay(day);
}

// ---------- Figures that need the stay (worked out on the phone) ----------

const round4 = (n) => n.toFixed(4);

/**
 * Walking from the stay to each route's first stop and back from its last, in one table request, kept on the phone.
 * Resolves to { [placeId]: { to: {metres, seconds}, from: {metres, seconds} }, estimated } or null without a stay.
 */
let homeCache = null;
export async function homeLegs() {
  const stay = stayPlace();
  if (!stay || !data) return null;
  const tag = `${round4(stay.lat)},${round4(stay.lng)}`;
  if (homeCache?.tag === tag) return homeCache;
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_KEY));
    if (saved?.tag === tag && saved.v === data.version) return (homeCache = saved);
  } catch { /* unreadable: ask again */ }
  const ids = [...new Set(getItineraries().flatMap((it) => [it.stops[0].placeId, it.stops.at(-1).placeId]))].filter(getPlace);
  const m = await fetchMatrix([stay, ...ids.map(getPlace)]);
  const legs = {};
  ids.forEach((id, i) => {
    legs[id] = { to: { metres: m.metres[0][i + 1], seconds: m.seconds[0][i + 1] }, from: { metres: m.metres[i + 1][0], seconds: m.seconds[i + 1][0] } };
  });
  homeCache = { tag, v: data.version, legs, estimated: m.estimated };
  if (!m.estimated) try { localStorage.setItem(HOME_KEY, JSON.stringify(homeCache)); } catch { /* full: memory only */ }
  return homeCache;
}

/**
 * The route's whole day on foot: between its stops, plus the walk from the stay (unless its first stop is reached by
 * tram) and back to it (unless it ends with a taxi). { metres, seconds, withHome, estimated }.
 */
export function walkTotals(it, home = homeCache) {
  const first = home?.legs[it.stops[0].placeId];
  const last = home?.legs[it.stops.at(-1).placeId];
  if (!first || !last) return { metres: it.walk.metres, seconds: it.walk.seconds, withHome: false };
  const out = it.stops[0].ride ? { metres: 0, seconds: 0 } : first.to;
  const back = it.finish === 'taxi' ? { metres: 0, seconds: 0 } : last.from;
  return { metres: it.walk.metres + out.metres + back.metres, seconds: it.walk.seconds + out.seconds + back.seconds, withHome: true, estimated: home.estimated, out, back };
}

const taxis = new Map();
/** The taxi home from a route's last stop: { metres, seconds } by car, or null (no stay, offline). */
export function taxiEstimate(it) {
  const stay = stayPlace();
  const last = getPlace(it.stops.at(-1).placeId);
  if (!stay || !last) return Promise.resolve(null);
  const key = `${it.id}|${round4(stay.lat)},${round4(stay.lng)}`;
  if (!taxis.has(key)) taxis.set(key, fetchDrive(last, stay).catch(() => { taxis.delete(key); return null; }));
  return taxis.get(key);
}

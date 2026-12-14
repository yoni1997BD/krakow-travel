// The daily plan: one ordered list of stops per trip day, kept in store.js and never reordered by the app
// (Optimize route only proposes an order; applying it is your tap).
// This module owns the stop model, each day's own start and end point, the walking legs (real routes, cached),
// the plan's map mode (the route, numbered stops, the sheet with the itinerary) and the glue between a walk and
// its planned stop: arrival marks the stop arrived, completing it moves the walk on to the next unfinished stop.
//
// Planning and live navigation are separate. Everything a plan shows (legs, totals, the map's framing) comes from the
// day's configured start, its stops and its end; the GPS position plays no part unless the day is set to start at
// "my current location". GPS is used only by a walk you start (routing.js) and to notice that you reached a stop.

import { on, emit, gps, getPlan, updatePlan, getPref, setPref, isVisited, toggleVisited } from './store.js';
import { getPlace, getTrip, inTripArea } from './data.js';
import { distance, fmtDistance, fmtDuration, walkMinutes, pathMidpoint, optimizeOrder, tourCost } from './geo.js';
import { thumbUrl, photoUrl } from './gallery.js';
import { el, icon, toast, sheetDialog, toolButton, kindLabel } from './components.js';
import { fetchRoute, fetchMatrix, walkTo, getRoute, endRoute } from './routing.js';
import { getMapRoot, setPlanOverlay, setBottomInset, frame, reveal } from './map.js';
import { stayPlace } from './stay.js';

// Arrival at the next planned stop while no walk is active (an active walk detects arrival in routing.js).
const ARRIVE_M = 40; // ponytail: one fixed radius; make it a setting if 40 m proves wrong between tall Old Town facades
const ARRIVE_ACC_M = 50;
const ARRIVE_FIXES = 2;
const LEG_KEY = 'krakow-travel:legs:v1';
const LEG_MAX = 150;
const LEG_DEBOUNCE_MS = 300; // a burst of reordering asks for routes once, for the order it ends on

// ---------- Days ----------

const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The trip's days from data/trip.json as 'YYYY-MM-DD', first to last. */
export function tripDays() {
  const { start, end } = getTrip();
  const from = new Date(`${start}T00:00`);
  const to = new Date(`${end}T00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [isoDate(new Date())];
  const days = [];
  for (const d = new Date(from); d <= to && days.length < 14; d.setDate(d.getDate() + 1)) days.push(isoDate(d));
  return days;
}

/** "Tue 15", or with `long` "Tuesday, December 15". */
export function dayLabel(date, long = false) {
  const d = new Date(`${date}T12:00`);
  if (long) return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(d);
  const part = (type) => new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric' }).formatToParts(d).find((p) => p.type === type).value;
  return `${part('weekday')} ${part('day')}`;
}

/** Today while the trip is on, otherwise its first day. */
export function defaultDay() {
  const today = isoDate(new Date());
  const days = tripDays();
  return days.includes(today) ? today : days[0];
}

// ---------- Stops ----------

export const getStops = (date) => getPlan().days[date] ?? [];
const stopsOf = (plan, date) => (plan.days[date] ??= []);
const edit = (date, id, fn) => updatePlan((p) => { const s = stopsOf(p, date).find((x) => x.id === id); if (s) fn(s); });
/** A change to the order by hand: the order from before an optimization is no longer something to go back to. */
const forgetUndo = (plan, date) => { if (plan.opts[date]) delete plan.opts[date].undo; };

export function addStop(date, placeId) {
  const id = crypto.randomUUID();
  updatePlan((p) => { stopsOf(p, date).push({ id, placeId, time: null, status: 'pending' }); forgetUndo(p, date); });
  return id;
}

/** Removes a stop and returns { stop, index } so it can be put back (insertStop) from the toast's Undo. */
export function removeStop(date, id) {
  let removed = null;
  updatePlan((p) => {
    const list = stopsOf(p, date);
    const index = list.findIndex((s) => s.id === id);
    if (index >= 0) removed = { stop: list.splice(index, 1)[0], index };
    forgetUndo(p, date);
  });
  return removed;
}

export const insertStop = (date, stop, index) => updatePlan((p) => { stopsOf(p, date).splice(index, 0, stop); forgetUndo(p, date); });

/** Removes a stop and offers Undo. */
export function removeWithUndo(date, stop) {
  const removed = removeStop(date, stop.id);
  toast(`Removed ${getPlace(stop.placeId)?.name ?? 'stop'}`, { undo: () => removed && insertStop(date, removed.stop, removed.index) });
}

export function moveStop(date, id, toIndex) {
  updatePlan((p) => {
    const list = stopsOf(p, date);
    const from = list.findIndex((s) => s.id === id);
    if (from < 0) return;
    const [stop] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, stop);
    forgetUndo(p, date);
  });
}

/**
 * Clears one day completely: its stops, its start and end, the itinerary it held and its stashed own stops. No other
 * day (and no other itinerary's saved progress) is touched. Returns a snapshot for Undo (restoreDay).
 */
export function resetDay(date) {
  const plan = getPlan();
  const snapshot = { stops: plan.days[date] ?? [], opts: plan.opts[date] ?? null, stash: plan.stash?.[`day:${date}`] ?? null };
  updatePlan((p) => {
    delete p.days[date];
    delete p.opts[date];
    if (p.stash) delete p.stash[`day:${date}`];
  });
  return snapshot;
}

export const restoreDay = (date, { stops, opts, stash }) => updatePlan((p) => {
  if (stops.length) p.days[date] = stops;
  if (opts) p.opts[date] = opts;
  if (stash) (p.stash ??= {})[`day:${date}`] = stash;
});

export const setStopTime = (date, id, time) => edit(date, id, (s) => { s.time = time || null; });
export const setStopStatus = (date, id, status) => edit(date, id, (s) => { s.status = status; });

/** { date, stop, index } for a stop id, on whichever day it is. */
export function findStop(id) {
  for (const [date, stops] of Object.entries(getPlan().days)) {
    const index = stops.findIndex((s) => s.id === id);
    if (index >= 0) return { date, stop: stops[index], index };
  }
  return null;
}

/** The first stop in list order that is still to do (pending or arrived) and whose place still exists. */
export const nextStop = (date) => getStops(date).find((s) => (s.status === 'pending' || s.status === 'arrived') && getPlace(s.placeId));

// ---------- Where a day starts and ends (each day has its own setting) ----------

/**
 * { start: 'home' | 'gps' | 'first' | 'place:<id>', end: 'home' | 'last' | 'place:<id>', undo, itin, taxi }. Home is the
 * default for both. `itin` is the romantic itinerary the day was loaded from (itineraries.js); `taxi` means that route
 * ends at its last stop and recommends a taxi home, so the day's walk stops there.
 */
export function dayOpts(date) {
  const o = getPlan().opts[date] ?? {};
  return { start: o.start ?? 'home', end: o.end ?? 'home', undo: o.undo ?? null, itin: o.itin ?? null, taxi: Boolean(o.taxi) };
}

export const setDayOpt = (date, key, value) => updatePlan((p) => { (p.opts[date] ??= {})[key] = value; });

const round3 = (n) => Math.round(n * 1000) / 1000; // ~100 m: "my location" as a start asks for a new route only after a real move

/**
 * The point a day starts ('start') or ends ('end') at: { id, name, lat, lng, kind: 'home' | 'gps' | 'place', placeId? }.
 * null when the day simply starts at its first stop or ends at its last one, and also when the chosen point cannot be
 * used: no stay set up yet, or "my location" unknown or outside the trip area (a plan never reaches across countries).
 */
export function endpoint(date, which) {
  const value = dayOpts(date)[which];
  if (value === 'home') {
    const stay = stayPlace();
    return stay && { id: stay.id, name: stay.name, lat: stay.lat, lng: stay.lng, kind: 'home' };
  }
  if (value === 'gps') {
    return inTripArea(gps.position) ? { id: 'gps', name: 'My location', lat: round3(gps.position.lat), lng: round3(gps.position.lng), kind: 'gps' } : null;
  }
  const place = value.startsWith('place:') ? getPlace(value.slice(6)) : null;
  return place ? { id: place.id, name: place.name, lat: place.lat, lng: place.lng, kind: 'place', placeId: place.id } : null;
}

/** The day's end point as something to walk to (the stay or the custom finish), or null. */
function endPlace(date) {
  const end = endpoint(date, 'end');
  return end?.kind === 'home' ? stayPlace() : end ? getPlace(end.placeId) : null;
}

// ---------- Legs: real walking routes between consecutive points of the day, cached by point pair ----------

let cache = loadLegs();
const pending = new Set();
const failed = new Set(); // this session's failed requests (offline): shown as estimates until the network is back

function loadLegs() {
  try {
    const saved = JSON.parse(localStorage.getItem(LEG_KEY));
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function saveLegs() {
  const keys = Object.keys(cache).sort((a, b) => cache[a].at - cache[b].at);
  while (keys.length > LEG_MAX) delete cache[keys.shift()];
  try {
    localStorage.setItem(LEG_KEY, JSON.stringify(cache));
  } catch {
    // storage full: the legs still live in memory for this session
  }
}

// Keyed by point and rounded coordinates, so a leg survives reordering and other days, and a corrected coordinate invalidates it.
const at4 = (p) => `${p.id}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;

/**
 * The day's walk as segments: start → stop 1 → … → last stop → end, over the stops that are not skipped and whose
 * places exist. Each is { a, b, from, to, key, route, failed, metres, seconds, exact }: `a` / `b` are the two points,
 * `from` / `to` their stops (null for the start and end point), `route` the cached walking route or null, and the
 * figures are the route's (`exact`) or, until it is known, a straight-line estimate (never drawn on the map).
 */
export function legsOf(date) {
  const points = getStops(date).filter((s) => s.status !== 'skipped' && getPlace(s.placeId)).map((stop) => {
    const p = getPlace(stop.placeId);
    return { id: p.id, name: p.name, lat: p.lat, lng: p.lng, stop };
  });
  if (!points.length) return [];
  const start = endpoint(date, 'start');
  const end = endpoint(date, 'end');
  if (start) points.unshift(start);
  if (end) points.push(end);
  const legs = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (at4(a) === at4(b)) continue; // the same spot twice in a row: no walk
    const key = `${at4(a)}>${at4(b)}`;
    const ride = b.stop?.ride ?? null; // reached by tram (an itinerary says how): no walk, so no route, line or walking time
    const route = ride ? null : cache[key] ?? null;
    const straight = distance(a, b);
    legs.push({ a, b, from: a.stop ?? null, to: b.stop ?? null, key, route, ride, failed: !ride && failed.has(key), exact: Boolean(route || ride),
      metres: ride ? 0 : route ? route.metres : straight * 1.25, seconds: ride ? 0 : route ? route.seconds : walkMinutes(straight) * 60 });
  }
  return legs;
}

/** "8 min · 600 m", with "≈" while it is still an estimate; a tram leg says how to ride it instead. */
export const legText = (leg) => (leg.ride ? leg.ride : `${leg.exact ? '' : '≈ '}${fmtDuration(leg.seconds)} · ${fmtDistance(leg.metres)}`);

/**
 * Walking routes known in advance (an itinerary ships its stop-to-stop routes, checked against two routing services):
 * `[{ a, b, coords, metres, seconds }]` with `a` / `b` as { id, lat, lng }. They go into the same cache a requested
 * leg would, so they are never requested again; a leg whose place has moved since gets a different key and is
 * requested as usual.
 */
export function seedLegs(entries) {
  const now = Date.now();
  for (const { a, b, coords, metres, seconds } of entries) cache[`${at4(a)}>${at4(b)}`] = { coords, metres, seconds, at: now };
  saveLegs();
  legsChanged();
}

/** Tells the plan's views that a leg arrived. While a stop is being dragged the lists must not be rebuilt under the finger: the drag's release redraws them. */
const legsChanged = () => { if (!document.querySelector('.is-reordering')) emit('plan-legs'); };

const legTimers = new Map();
const running = new Set();

/**
 * Requests the day's legs that are not cached yet, one at a time through routing's rate-limited queue.
 * Unchanged legs are never requested again, and the day is read again before every request, so a route is only
 * ever asked for a pair that is still in the plan (reordering quickly never fetches the orders in between).
 */
export function ensureLegs(date) {
  clearTimeout(legTimers.get(date));
  legTimers.set(date, setTimeout(() => runLegs(date), LEG_DEBOUNCE_MS));
}

async function runLegs(date) {
  if (running.has(date)) return; // the running loop picks the change up
  running.add(date);
  try {
    for (;;) {
      const leg = legsOf(date).find((l) => !l.route && !l.ride && !l.failed && !pending.has(l.key));
      if (!leg) break;
      pending.add(leg.key);
      try {
        const r = await fetchRoute(leg.a, leg.b);
        cache[leg.key] = { coords: r.coords, metres: r.metres, seconds: r.seconds, at: Date.now() };
        saveLegs();
      } catch (err) {
        console.warn('Plan leg failed:', err.message);
        failed.add(leg.key);
      } finally {
        pending.delete(leg.key);
        legsChanged(); // keyed by point pair, so an answer that arrives after a day switch can only fill the cache
      }
    }
  } finally {
    running.delete(date);
  }
}

/**
 * The day's planned walk, summed over its own segments only: metres, seconds, `complete` (false while some segments
 * are still estimates) and `returnsHome`. The GPS position, other days and failed requests never add to it.
 */
export function dayTotals(date) {
  const legs = legsOf(date);
  return {
    metres: legs.reduce((sum, leg) => sum + leg.metres, 0),
    seconds: legs.reduce((sum, leg) => sum + leg.seconds, 0),
    complete: legs.every((leg) => leg.exact),
    returnsHome: legs.length > 0 && endpoint(date, 'end')?.kind === 'home',
    taxi: legs.length > 0 && dayOpts(date).taxi && dayOpts(date).end === 'last',
  };
}

// ---------- Map mode: the day shown on the map ----------

let selected = null; // { stop: id } or { leg: key }: highlighted on the map and shown in the sheet
let allPlaces = false; // Route only (the default) or All places
let fitted = null; // the day the map was last framed for

/** The day shown on the map (its route and numbered stops), or null for the normal map. Kept as a preference, so it survives an app update. */
export function activePlanDay() {
  const date = getPref('planDay', null);
  return tripDays().includes(date) ? date : null;
}

/** Puts a day on the map (or takes it off with null): only that day's route, framed, in Route only view. */
export function setPlanDay(date) {
  selected = null;
  allPlaces = false;
  listH = 0;
  fitted = null;
  setPref('planDay', date);
  if (date) ensureLegs(date);
  emit('plan'); // app.js re-syncs the map state
  if (date && !getRoute()) fitDay(date);
}

/**
 * Fit route: frames the day's start, stops, end and route in the part of the map no panel covers.
 * The GPS position is never part of it, so planning from home never zooms out to another country.
 */
export function fitDay(date = activePlanDay()) {
  if (!date) return;
  fitted = date;
  const points = [
    ...getStops(date).map((s) => getPlace(s.placeId)),
    endpoint(date, 'start'), endpoint(date, 'end'),
    ...legsOf(date).flatMap((leg) => leg.route?.coords.map(([lat, lng]) => ({ lat, lng })) ?? []),
  ].filter(Boolean);
  const home = stayPlace();
  if (points.length) frame(points);
  else if (home) frame([home]); // an empty day: show where it would start
}

/** Frames the day once when the map opens with a day already on it; after that the map stays where you left it. */
export const fitDayOnce = () => { if (activePlanDay() && fitted !== activePlanDay() && !getRoute()) fitDay(); };

/**
 * Selects a stop ({ stop: id }) or a leg ({ leg: key }) on the map and in the sheet, or clears the selection with null.
 * A selected stop is always kept in view (the sheet grows when one is selected); `show` also frames a selected leg.
 */
export function select(next, { show = false } = {}) {
  if (!next && !selected) return;
  selected = next;
  refresh();
  const date = activePlanDay();
  if (!next || !date) return;
  const place = next.stop && getPlace(findStop(next.stop)?.stop.placeId);
  const leg = show && next.leg && legsOf(date).find((l) => l.key === next.leg);
  if (place) reveal(place);
  if (leg) frame([leg.a, leg.b, ...(leg.route?.coords.map(([lat, lng]) => ({ lat, lng })) ?? [])]);
}

export const selectedStop = () => selected?.stop ?? null;
export const selectedLeg = () => selected?.leg ?? null;

function refreshOverlay() {
  const date = activePlanDay();
  if (!date) return setPlanOverlay(null);
  const stops = getStops(date);
  const legs = legsOf(date);
  if ((selected?.stop && !stops.some((s) => s.id === selected.stop)) || (selected?.leg && !legs.some((l) => l.key === selected.leg))) selected = null;
  const next = nextStop(date);
  const started = Boolean(getRoute()?.stopId) || stops.some((s) => s.status === 'done' || s.status === 'arrived');
  const isSel = (leg) => (selected?.leg ? leg.key === selected.leg : Boolean(selected) && (leg.from?.id === selected.stop || leg.to?.id === selected.stop));
  const state = (leg) => (isSel(leg) ? 'sel' : selected ? 'dim' : leg.to?.status === 'done' ? 'done' : started && leg.to && leg.to === next ? 'next' : '');
  setPlanOverlay({
    allPlaces,
    stops: stops.map((s, i) => {
      const p = getPlace(s.placeId);
      return p && { n: i + 1, id: s.id, placeId: s.placeId, status: s.status, optional: Boolean(s.optional), next: s === next, sel: selected?.stop === s.id, lat: p.lat, lng: p.lng };
    }).filter(Boolean),
    // Only real routes are drawn: a leg that is still loading or failed has no line (the timeline says so).
    legs: legs.filter((leg) => leg.route).map((leg) => ({ key: leg.key, coords: leg.route.coords, mid: pathMidpoint(leg.route.coords), label: legText(leg), state: state(leg) })),
    // A custom start or finish gets its own marker; home has the permanent home marker and "my location" the blue dot.
    ends: ['start', 'end'].map((which) => {
      const e = endpoint(date, which);
      return e?.kind === 'place' && { kind: which === 'end' ? 'finish' : 'start', name: e.name, placeId: e.placeId, lat: e.lat, lng: e.lng };
    }).filter(Boolean),
  });
}

/** Start exploring / walk to a planned stop: live navigation from your GPS position; the walk remembers the stop so arriving and completing move the plan on. */
export function navigateTo(stop) {
  const place = getPlace(stop.placeId);
  if (!place) return;
  emit('go', 'map'); // first, so the route panel is measured on a visible map
  // A stop reached by tram: public transport directions in Apple Maps; arriving there still marks it (onGps).
  if (stop.ride) {
    toast(stop.ride);
    return void window.open(transitUrl(place), '_blank', 'noopener');
  }
  walkTo(place, { stopId: stop.id });
}

/** Apple Maps directions from where you are, by public transport or by car (a taxi home). */
export const transitUrl = (p) => `https://maps.apple.com/directions?destination=${p.lat},${p.lng}&mode=transit`;
export const driveUrl = (p) => `https://maps.apple.com/directions?destination=${p.lat},${p.lng}&mode=driving`;

// The romantic itinerary a day was loaded from, as "Route 20 · Its name" for the sheet's header (registered by itineraries.js, which imports this module).
let itinLabel = () => null;
export const setItinLabel = (fn) => { itinLabel = fn; };

/** A sheet with one chip per trip day; resolves to the chosen day or null. */
export function askDay(selectedDay) {
  return new Promise((resolve) => {
    let picked = null;
    const dialog = sheetDialog({
      title: 'Which day?',
      body: el('div', { class: 'day-grid' }, tripDays().map((d) => {
        const n = getStops(d).length;
        return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(d === selectedDay), onclick: () => { picked = d; dialog.close(); } },
          dayLabel(d), n ? el('span', { class: 'chip__count num' }, String(n)) : null);
      })),
      onclose: () => resolve(picked),
    });
  });
}

/** The toolbar button: pick the day to show on the map. Navigation only ever starts from Start Exploring or a Walk button. */
export function planButton() {
  return toolButton('plan', 'Plan', () => {
    askDay(activePlanDay() ?? defaultDay()).then((date) => {
      if (!date) return;
      setPlanDay(date);
      emit('go', 'map');
    });
  });
}

// ---------- Stop progress ----------

function afterStop(date, id) {
  if (getRoute()?.stopId !== id) return; // not walking to it: the plan just updates
  const next = nextStop(date);
  const end = endPlace(date);
  if (next) navigateTo(next);
  else if (end) walkTo(end); // the day's last leg: back home, or to its custom finish
  else {
    endRoute('done');
    if (dayOpts(date).taxi) toast('Day complete · a taxi home is recommended from here');
  }
}

export function completeStop(id) {
  const found = findStop(id);
  if (!found) return;
  const { date, stop } = found;
  const markVisited = !isVisited(stop.placeId); // keep the Visited list consistent; visited alone never completes a stop
  setStopStatus(date, id, 'done');
  if (markVisited) toggleVisited(stop.placeId);
  toast(`Completed · ${getPlace(stop.placeId)?.name ?? 'stop'}`, { undo: () => { setStopStatus(date, id, 'pending'); if (markVisited) toggleVisited(stop.placeId); } });
  afterStop(date, id);
}

export function skipStop(id) {
  const found = findStop(id);
  if (!found) return;
  const { date, stop } = found;
  setStopStatus(date, id, 'skipped');
  toast(`Skipped · ${getPlace(stop.placeId)?.name ?? 'stop'}`, { undo: () => setStopStatus(date, id, 'pending') });
  afterStop(date, id);
}

// ---------- Optimize route ----------

/** Whether Optimize keeps the stop where it is: locked by hand, tied to a planned time, or already reached. */
export const isFixed = (stop) => Boolean(stop.locked || stop.time || stop.status === 'done' || stop.status === 'arrived');

/** Puts back the order from before the last optimization. */
export function undoOptimize(date) {
  const { undo } = dayOpts(date);
  if (!undo) return;
  updatePlan((p) => {
    stopsOf(p, date).sort((a, b) => undo.indexOf(a.id) - undo.indexOf(b.id));
    forgetUndo(p, date);
  });
}

/**
 * Optimize route: proposes a shorter order for the day and shows it next to the current one. Nothing changes until
 * Apply. The start and end stay, no stop is dropped, and stops that are locked, have a planned time or are already
 * reached keep their position. One request fetches every walking time between the day's points (routing.js);
 * if it fails the comparison uses straight-line estimates and says so.
 */
export async function openOptimize(date) {
  const stops = getStops(date).filter((s) => s.status !== 'skipped' && getPlace(s.placeId));
  if (stops.length < 2) return toast('Add at least two stops to optimize the route');
  const start = endpoint(date, 'start');
  const end = endpoint(date, 'end');
  const points = [...stops.map((s) => getPlace(s.placeId)), start, end].filter(Boolean);
  const startAt = start ? stops.length : null;
  const endAt = end ? points.length - 1 : null;
  const current = stops.map((_, i) => i);

  const body = el('div', { class: 'optimize' }, el('p', { class: 'hint' }, 'Calculating walking times…'));
  const apply = el('button', { class: 'btn btn--primary btn--wide', type: 'button', disabled: true }, 'Apply optimized route');
  const keep = el('button', { class: 'btn btn--wide', type: 'button', onclick: () => dialog.close() }, 'Keep original route');
  const dialog = sheetDialog({ title: 'Optimize route', body, actions: [keep, apply] });
  const matrix = await fetchMatrix(points);
  if (!dialog.isConnected) return; // closed while calculating
  let best = current;

  const render = () => {
    // Without a separate start or end point the first or last stop is the day's start or end, so it stays.
    const locked = current.filter((i) => isFixed(stops[i]) || (i === 0 && !start) || (i === stops.length - 1 && !end));
    best = optimizeOrder(matrix.seconds, current, { start: startAt, end: endAt, locked });
    const cost = (m, order) => tourCost(m, order, startAt, endAt);
    const [m0, m1, s0, s1] = [cost(matrix.metres, current), cost(matrix.metres, best), cost(matrix.seconds, current), cost(matrix.seconds, best)];
    const better = best.some((stop, i) => stop !== current[i]);
    const approx = matrix.estimated ? '≈ ' : '';
    const row = (label, a, b) => el('tr', {}, el('th', { scope: 'row' }, label), el('td', { class: 'num' }, a), el('td', { class: 'num' }, b));
    apply.disabled = !better;
    body.replaceChildren(...[
      el('table', { class: 'compare' },
        el('thead', {}, el('tr', {}, el('td', {}), el('th', { scope: 'col' }, 'Current route'), el('th', { scope: 'col' }, 'Optimized route'))),
        el('tbody', {},
          row('Total distance', approx + fmtDistance(m0), approx + fmtDistance(m1)),
          row('Walking time', approx + fmtDuration(s0), approx + fmtDuration(s1)),
          row('Stops', String(stops.length), String(best.length)))),
      el('p', { class: `optimize__saving${better ? ' is-better' : ''}` }, better
        ? `Saves ${approx}${fmtDistance(Math.max(0, m0 - m1))} and ${fmtDuration(Math.max(0, s0 - s1))} of walking`
        : 'This is already the shortest order we found.'),
      better && el('ol', { class: 'optimize__order' }, best.map((i) => el('li', { class: i === current[best.indexOf(i)] ? '' : 'is-moved' }, getPlace(stops[i].placeId).name))),
      matrix.estimated && el('p', { class: 'hint' }, 'The routing service did not answer, so these are straight-line estimates.'),
      el('h3', {}, 'Keep in place', el('small', {}, 'stops with a planned time always stay')),
      el('div', { class: 'chip-row chip-row--in', role: 'group', 'aria-label': 'Stops that keep their position' }, stops.map((s, i) => {
        const auto = isFixed({ ...s, locked: false });
        return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(isFixed(s)), disabled: auto,
          onclick: () => { edit(date, s.id, (x) => { if (x.locked) delete x.locked; else x.locked = true; }); render(); } },
        (s.locked || auto) && el('span', { html: icon('lock', 'i i--xs') }), `${i + 1} · ${getPlace(s.placeId).name}`);
      })),
    ].filter(Boolean));
  };
  render();

  apply.addEventListener('click', () => {
    const before = getStops(date).map((s) => s.id);
    updatePlan((p) => {
      const list = stopsOf(p, date);
      const slots = list.map((s, i) => (stops.includes(s) ? i : -1)).filter((i) => i >= 0); // skipped stops keep their rows
      const arranged = best.map((i) => stops[i]);
      slots.forEach((pos, k) => { list[pos] = arranged[k]; });
      (p.opts[date] ??= {}).undo = before;
    });
    dialog.close();
    toast('Route optimized', { undo: () => undoOptimize(date) });
  });
}

// ---------- The itinerary sheet on the map ----------

let panel;
let viewToggle;
let timeline = () => null; // the day's ordered list, shared with the Plan tab (screens/plan.js)
let panelOn = false;
let nearCount = 0;
let gpsStart = ''; // the position a "my location" start was last drawn for
let listH = 0; // px of the timeline showing in the sheet: 0 (collapsed), about a third of the map, or nearly all of it

/** app.js shows the sheet in the map's "plan" state (a day on the map, no place sheet, no walk). */
export function setPlanPanelVisible(show) {
  panelOn = show;
  renderPanel();
}

const midDay = (date) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'long', day: 'numeric' }).format(new Date(`${date}T12:00`));
const stopCount = (n) => `${n} ${n === 1 ? 'stop' : 'stops'}`;

/** The selected stop: where it sits in the day, the stops before and after with the walk to each, and what you can do with it. */
function stopCard(date, stops, legs, stop) {
  const place = getPlace(stop.placeId);
  const index = stops.indexOf(stop);
  const neighbour = (leg, forward) => {
    if (!leg) return el('span', { class: 'plan-nb is-empty' }, forward ? 'Last stop' : 'First stop');
    const other = forward ? leg.b : leg.a;
    return el('button', { class: `plan-nb${forward ? ' plan-nb--next' : ''}`, type: 'button', disabled: !other.stop,
      'aria-label': `${forward ? 'Next' : 'Previous'}: ${other.name}, ${legText(leg)}`, onclick: () => select({ stop: other.stop.id }, { show: true }) },
    el('span', { html: icon(forward ? 'chev' : 'back', 'i i--xs') }),
    el('span', { class: 'plan-nb__text' }, el('b', {}, other.name), el('small', { class: 'num' }, legText(leg))));
  };
  const cover = photoUrl(place?.photos[0]?.src);
  return [
    el('div', { class: 'plan-panel__next' },
      el('span', { class: `stop__n num${stop.status === 'done' ? ' is-done' : ''}${stop.optional ? ' is-optional' : ''}` }, stop.status === 'done' ? el('span', { html: icon('check', 'i i--xs') }) : String(index + 1)),
      el('span', { class: 'route__to' },
        el('span', {}, [`Stop ${index + 1} of ${stops.length}`, stop.optional && 'optional', stop.time && `arrive ${stop.time}`, stop.status !== 'pending' && stop.status].filter(Boolean).join(' · ')),
        el('b', {}, place?.name ?? 'Place no longer in the app')),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Clear selection', onclick: () => select(null), html: icon('close', 'i i--sm') })),
    place && el('button', { class: 'plan-stop-info', type: 'button', 'aria-label': `${place.name}: details and photos`, onclick: () => emit('open-place', place) },
      cover && el('img', { src: thumbUrl(cover), alt: '', width: 72, height: 54, loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }),
      el('span', {}, el('small', {}, kindLabel(place)), place.desc && el('span', { class: 'plan-stop-info__desc' }, place.desc))),
    stop.ride && el('p', { class: 'plan-ride' }, el('span', { html: icon('route', 'i i--sm') }), stop.ride),
    el('div', { class: 'plan-nbs' }, neighbour(legs.find((l) => l.to === stop), false), neighbour(legs.find((l) => l.from === stop), true)),
    el('div', { class: 'route__actions plan-panel__actions' },
      place && el('button', { class: 'btn btn--primary', type: 'button', onclick: () => navigateTo(stop) }, el('span', { html: icon(stop.ride ? 'route' : 'walk') }), stop.ride ? 'Directions' : 'Walk there'),
      place && el('button', { class: 'btn', type: 'button', onclick: () => emit('open-place', place) }, 'Details'),
      el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': 'Remove from plan', onclick: () => removeWithUndo(date, stop), html: icon('close', 'i i--sm') })),
  ];
}

/** The selected leg: which two points it joins and what the walk between them is. */
function legCard(legs, leg) {
  const note = leg.exact ? 'Walking route' : leg.failed ? 'Estimate · the walking route is unavailable right now' : 'Estimate · calculating the walking route…';
  return [
    el('div', { class: 'plan-panel__next' },
      el('span', { class: 'plan-panel__icon', html: icon('walk') }),
      el('span', { class: 'route__to' }, el('span', {}, `Walk ${legs.indexOf(leg) + 1} of ${legs.length} · ${note}`), el('b', {}, `${leg.a.name} → ${leg.b.name}`)),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Clear selection', onclick: () => select(null), html: icon('close', 'i i--sm') })),
    el('p', { class: 'plan-panel__leg num' }, legText(leg)),
  ];
}

/** Nothing selected: the next stop with the planned walk to it, Start Exploring and Optimize. */
function dayCard(date, stops, legs, next) {
  const openPlan = el('button', { class: 'btn', type: 'button', onclick: () => emit('go', 'plan') }, 'Open Plan');
  if (!stops.length) {
    return [el('div', { class: 'route__status' }, el('b', {}, 'Nothing planned yet'), el('span', {}, 'Add places to this day on the Plan tab.')),
      el('div', { class: 'route__actions' }, openPlan)];
  }
  const done = stops.filter((s) => s.status === 'done').length;
  if (!next) {
    const end = endPlace(date);
    const home = dayOpts(date).taxi && stayPlace();
    return [el('div', { class: 'arrived' },
      el('span', { class: 'kicker' }, el('span', { html: icon('flag', 'i i--sm') }), 'Day complete'),
      el('h3', {}, `${done} of ${stopCount(stops.length)} done`),
      home && el('p', { class: 'hint' }, 'This route ends here: a taxi home is recommended.')),
    el('div', { class: 'route__actions' },
      end && el('button', { class: 'btn btn--primary', type: 'button', onclick: () => emit('walk', end) }, el('span', { html: icon('walk') }), end.id === 'stay' ? 'Walk home' : `Walk to ${end.name}`),
      home && el('a', { class: 'btn btn--primary', href: driveUrl(home), target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), 'Taxi home'),
      openPlan)];
  }
  const place = getPlace(next.placeId);
  const arrived = next.status === 'arrived';
  const started = done > 0 || next !== stops[0];
  const leg = legs.find((l) => l.to === next);
  const from = leg && !leg.from ? `Starts at ${leg.a.name}` : 'First stop';
  return [
    el('button', { class: 'plan-panel__next plan-panel__pick', type: 'button', onclick: () => select({ stop: next.id }, { show: true }) },
      el('span', { class: 'stop__n is-next num' }, String(stops.indexOf(next) + 1)),
      el('span', { class: 'route__to' },
        el('span', {}, [arrived ? 'You are at' : started ? `Next stop · ${done} of ${stops.length} done` : from, !arrived && next.time && `arrive ${next.time}`].filter(Boolean).join(' · ')),
        el('b', {}, place.name)),
      leg && !arrived && !leg.ride && el('span', { class: 'plan-panel__dist num' }, `${leg.exact ? '' : '≈ '}${fmtDuration(leg.seconds)}`, el('small', {}, fmtDistance(leg.metres)))),
    leg?.ride && !arrived && el('p', { class: 'plan-ride' }, el('span', { html: icon('route', 'i i--sm') }), leg.ride),
    el('div', { class: 'route__actions plan-panel__actions' },
      arrived
        ? el('button', { class: 'btn btn--primary', type: 'button', onclick: () => completeStop(next.id) }, el('span', { html: icon('check') }), 'Complete stop')
        : el('button', { class: 'btn btn--primary', type: 'button', onclick: () => navigateTo(next) }, el('span', { html: icon(next.ride ? 'route' : 'walk') }), next.ride ? 'Directions' : started ? 'Walk to next stop' : 'Start Exploring'),
      arrived
        ? el('button', { class: 'btn', type: 'button', onclick: () => skipStop(next.id) }, 'Skip')
        : el('button', { class: 'btn', type: 'button', onclick: () => openOptimize(date) }, el('span', { html: icon('swap', 'i i--sm') }), 'Optimize')),
  ];
}

function renderPanel() {
  const date = activePlanDay();
  const shown = panelOn && Boolean(date);
  panel.classList.toggle('is-on', shown);
  viewToggle.hidden = !shown;
  if (!shown) return panel.replaceChildren();
  for (const button of viewToggle.children) button.setAttribute('aria-pressed', String((button.dataset.view === 'all') === allPlaces));

  const stops = getStops(date);
  const legs = legsOf(date);
  const totals = dayTotals(date);
  const stop = stops.find((s) => s.id === selected?.stop);
  const leg = legs.find((l) => l.key === selected?.leg);
  const stats = [stopCount(stops.length), legs.length && `${totals.complete ? '' : '≈ '}${fmtDistance(totals.metres)}`, legs.length && `${fmtDuration(totals.seconds)} walk`, totals.returnsHome && 'returns home', totals.taxi && 'taxi home'].filter(Boolean).join(' · ');
  const itin = itinLabel(dayOpts(date).itin);
  const scroll = panel.querySelector('.plan-panel__list')?.scrollTop ?? 0;
  const list = el('div', { class: 'plan-panel__list', style: `height:${listH}px` }, stops.length ? timeline(date, { compact: true }) : null);

  panel.replaceChildren(
    el('span', { class: 'grabber', role: 'button', tabindex: '0', 'aria-label': listH ? 'Hide the itinerary' : 'Show the itinerary', 'aria-expanded': String(listH > 0), onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && setListH(listH ? 0 : detents()[1]) }),
    el('div', { class: 'route__top' },
      el('button', { class: 'route__to plan-panel__day', type: 'button', onclick: () => askDay(date).then((d) => d && setPlanDay(d)) },
        el('span', {}, itin ? midDay(date) : 'Daily Plan'),
        el('b', {}, itin ?? midDay(date), el('span', { html: icon('chev', 'i i--xs') }))),
      el('button', { class: 'plan-panel__fit', type: 'button', 'aria-label': 'Fit route', onclick: () => fitDay(date), html: icon('fit') }),
      el('button', { class: 'end', type: 'button', onclick: () => setPlanDay(null) }, 'Exit')),
    el('p', { class: 'plan-panel__stats num' }, stats),
    ...(stop ? stopCard(date, stops, legs, stop) : leg ? legCard(legs, leg) : dayCard(date, stops, legs, nextStop(date))).filter(Boolean),
    list);
  list.scrollTop = scroll;
  measure();
}

/** Tells the map how much of its bottom the sheet covers. Above about half the screen the toolbar stops rising with it. */
function measure(extra = 0, animate = true) {
  const root = getMapRoot();
  setBottomInset(Math.min(root.clientHeight - panel.offsetTop + extra, root.clientHeight * 0.55), { animate });
}

/** The timeline's resting heights: hidden, the sheet at about 60% of the map, and up to the top safe area. */
function detents() {
  const root = getMapRoot();
  const list = panel.querySelector('.plan-panel__list');
  const rest = panel.offsetHeight - list.offsetHeight; // everything in the sheet but the timeline
  const max = Math.max(0, Math.min(list.scrollHeight, panel.offsetTop + list.offsetHeight - root.querySelector('.top-probe').offsetHeight - 12));
  return [0, Math.min(max, Math.max(140, Math.round(root.clientHeight * 0.6) - rest)), max];
}

function setListH(height, animate = true) {
  const list = panel.querySelector('.plan-panel__list');
  if (!list) return;
  const grow = height - list.offsetHeight;
  listH = height;
  list.style.transition = animate ? '' : 'none';
  list.style.height = `${height}px`;
  panel.querySelector('.grabber').setAttribute('aria-expanded', String(height > 0));
  measure(grow, animate); // the height may still be animating, so the target is worked out rather than measured
}

/** Drag the sheet by anything that is not a control or the list: it follows the finger and settles on the nearest height. A tap on the handle toggles it. */
function enableSheetDrag() {
  let start = null;
  panel.addEventListener('pointerdown', (e) => {
    if (start || !listOpenable() || e.target.closest('button, a, input, .plan-panel__list')) return;
    start = { y: e.clientY, h: listH, t: e.timeStamp, moved: false, max: detents()[2], onHandle: Boolean(e.target.closest('.grabber')) };
    panel.setPointerCapture(e.pointerId);
  });
  panel.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > 5) start.moved = true;
    if (start.moved) setListH(Math.max(0, Math.min(start.max, start.h - dy)), false);
  });
  const finish = (e) => {
    if (!start) return;
    const { y, t, moved, onHandle } = start;
    start = null;
    const stopsAt = detents();
    if (!moved) return onHandle && setListH(listH ? 0 : stopsAt[1]);
    const velocity = (e.clientY - y) / Math.max(1, e.timeStamp - t); // px per ms, + is downward
    const projected = listH - velocity * 160; // a flick counts, not just distance
    setListH(stopsAt.reduce((best, d) => (Math.abs(d - projected) < Math.abs(best - projected) ? d : best)));
  };
  panel.addEventListener('pointerup', finish);
  panel.addEventListener('pointercancel', finish);
}

const listOpenable = () => Boolean(panel.querySelector('.plan-panel__list')?.firstChild);

/** Several stops under one tap at street level: pick one from a short list. */
function pickFromPile(date, ids, then) {
  const stops = getStops(date);
  const dialog = sheetDialog({
    title: 'Stops here',
    body: el('div', { class: 'list' }, ids.map((id) => stops.find((s) => s.id === id)).filter(Boolean).map((stop) =>
      el('button', { class: 'item item__main', type: 'button', onclick: () => { dialog.close(); then(stop); } },
        el('span', { class: 'stop__n num' }, String(stops.indexOf(stop) + 1)),
        el('span', { class: 'item__body' }, el('span', { class: 'item__name' }, el('span', {}, getPlace(stop.placeId)?.name ?? 'Stop')))))),
  });
}

/** A tap on the map (map.js): a planned stop, a pile of them, a leg, or nothing. */
function onMapTap(hit) {
  const date = activePlanDay();
  if (!date) return;
  const openPlace = (stop) => { const place = getPlace(stop?.placeId); if (place) emit('open-place', place); };
  if (hit?.pile) return pickFromPile(date, hit.pile, (stop) => (panelOn ? select({ stop: stop.id }) : openPlace(stop)));
  // A place sheet or a walk owns the bottom of the map: there a stop opens its place, like any marker.
  if (!panelOn) return hit?.stop && openPlace(findStop(hit.stop)?.stop);
  select(hit);
}

function onGps() {
  const date = activePlanDay();
  const pos = gps.position;
  // Standing at the next stop (without walking there through the app) marks it arrived, after two accurate fixes.
  const next = date && !getRoute() ? nextStop(date) : null;
  if (next?.status === 'pending' && pos) {
    const place = getPlace(next.placeId);
    nearCount = pos.accuracy < ARRIVE_ACC_M && distance(pos, place) < ARRIVE_M ? nearCount + 1 : 0;
    if (nearCount >= ARRIVE_FIXES) {
      nearCount = 0;
      setStopStatus(date, next.id, 'arrived');
      toast(`You're at ${place.name}`);
    }
  } else nearCount = 0;
  // A day that starts at "my location": its first leg follows you, in steps of about 100 m (endpoint rounds the position).
  const here = inTripArea(pos) ? `${round3(pos.lat)},${round3(pos.lng)}` : pos ? 'far' : '';
  if (here !== gpsStart && Object.values(getPlan().opts).some((o) => o.start === 'gps')) {
    emit('plan-legs');
    if (date) ensureLegs(date);
  }
  gpsStart = here;
}

function refresh() {
  refreshOverlay();
  renderPanel();
}

/** `timelineOf(date, { compact })` builds the day's ordered list (screens/plan.js), also shown inside the map sheet. */
export function initPlan(timelineOf) {
  timeline = timelineOf;
  panel = el('section', { class: 'route plan-panel', 'aria-label': 'Daily plan' });
  const view = (id, label) => el('button', { type: 'button', 'data-view': id, onclick: () => { allPlaces = id === 'all'; refresh(); } }, label);
  viewToggle = el('div', { class: 'segment plan-view', role: 'group', 'aria-label': 'Places on the map', hidden: true }, view('route', 'Route only'), view('all', 'All places'));
  getMapRoot().append(viewToggle, panel);
  enableSheetDrag();
  on('change', () => { refresh(); if (activePlanDay()) ensureLegs(activePlanDay()); });
  on('plan-legs', refresh);
  on('plan-tap', onMapTap);
  on('gps', onGps);
  on('route', () => {
    const r = getRoute();
    refreshOverlay(); // the leg into the stop being walked to is emphasised
    if (r?.status !== 'arrived' || !r.stopId) return; // arriving on a walk to a planned stop marks the stop arrived
    const found = findStop(r.stopId);
    if (found?.stop.status === 'pending') setStopStatus(found.date, r.stopId, 'arrived');
  });
  on('stop-done', completeStop);
  on('stop-skip', skipStop);
  window.addEventListener('online', () => { failed.clear(); if (activePlanDay()) ensureLegs(activePlanDay()); });
  window.addEventListener('resize', () => { if (panel.classList.contains('is-on')) setListH(Math.min(listH, detents()[2]), false); });
  refreshOverlay();
  if (activePlanDay()) ensureLegs(activePlanDay()); // a day left on the map from the last session
}

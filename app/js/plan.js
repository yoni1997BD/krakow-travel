// The daily plan: one ordered list of stops per trip day, kept in store.js and never reordered by the app.
// This module owns the stop model, the walking legs between stops (real routes, cached), the plan's map mode
// (numbered stops, dashed legs, the panel with the next stop) and the glue between a walk and its planned stop:
// arrival marks the stop arrived, completing it moves the walk on to the next unfinished stop.
// The itinerary and the active walk are independent: you can walk anywhere in between and resume later.

import { on, emit, gps, getPlan, updatePlan, getPref, setPref, isVisited, toggleVisited } from './store.js';
import { getPlace, getTrip } from './data.js';
import { distance, fmtDistance, walkMinutes } from './geo.js';
import { el, icon, toast, sheetDialog, toolButton } from './components.js';
import { fetchRoute, walkTo, getRoute, endRoute } from './routing.js';
import { getMapRoot, setPlanOverlay, setBottomInset, frame } from './map.js';

// Arrival at the next planned stop while no walk is active (an active walk detects arrival in routing.js).
const ARRIVE_M = 40; // ponytail: one fixed radius; make it a setting if 40 m proves wrong between tall Old Town facades
const ARRIVE_ACC_M = 50;
const ARRIVE_FIXES = 2;
const PANEL_MOVE_M = 15; // the panel's distance figure updates after a real move, not every tick
const LEG_KEY = 'krakow-travel:legs:v1';
const LEG_MAX = 60;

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

export function addStop(date, placeId) {
  const id = crypto.randomUUID();
  updatePlan((p) => stopsOf(p, date).push({ id, placeId, time: null, status: 'pending' }));
  return id;
}

/** Removes a stop and returns { stop, index } so it can be put back (insertStop) from the toast's Undo. */
export function removeStop(date, id) {
  let removed = null;
  updatePlan((p) => {
    const list = stopsOf(p, date);
    const index = list.findIndex((s) => s.id === id);
    if (index >= 0) removed = { stop: list.splice(index, 1)[0], index };
  });
  return removed;
}

export const insertStop = (date, stop, index) => updatePlan((p) => stopsOf(p, date).splice(index, 0, stop));

export function moveStop(date, id, toIndex) {
  updatePlan((p) => {
    const list = stopsOf(p, date);
    const from = list.findIndex((s) => s.id === id);
    if (from < 0) return;
    const [stop] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, stop);
  });
}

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

// ---------- Legs: real walking routes between consecutive stops, cached by place pair ----------

let legs = loadLegs();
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
  const keys = Object.keys(legs).sort((a, b) => legs[a].at - legs[b].at);
  while (keys.length > LEG_MAX) delete legs[keys.shift()];
  try {
    localStorage.setItem(LEG_KEY, JSON.stringify(legs));
  } catch {
    // storage full: the legs still live in memory for this session
  }
}

// Keyed by place and rounded coordinates, so a leg survives reordering and other days, and a corrected coordinate invalidates it.
const at4 = (p) => `${p.id}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
const legKey = (a, b) => `${at4(a)}>${at4(b)}`;

/** Consecutive pairs of the day's stops that are not skipped and whose places exist: { from, to, key, route | null, failed }. */
export function legsOf(date) {
  const stops = getStops(date).filter((s) => s.status !== 'skipped' && getPlace(s.placeId));
  return stops.slice(1).map((to, i) => {
    const from = stops[i];
    const key = legKey(getPlace(from.placeId), getPlace(to.placeId));
    return { from, to, key, route: legs[key] ?? null, failed: failed.has(key) };
  });
}

/** Requests the legs that are not cached yet, one at a time through routing's rate-limited queue. Unchanged legs are never requested again. */
export async function ensureLegs(date) {
  for (const leg of legsOf(date)) {
    if (leg.route || pending.has(leg.key) || failed.has(leg.key)) continue;
    pending.add(leg.key);
    try {
      const r = await fetchRoute(getPlace(leg.from.placeId), getPlace(leg.to.placeId));
      legs[leg.key] = { coords: r.coords, metres: r.metres, seconds: r.seconds, at: Date.now() };
      saveLegs();
    } catch (err) {
      console.warn('Plan leg failed:', err.message);
      failed.add(leg.key);
    } finally {
      pending.delete(leg.key);
      emit('plan-legs');
    }
  }
}

/** Distance and time of the day's planned legs. `complete` is false while some legs are still estimates (straight line × 1.25). */
export function dayTotals(date) {
  let metres = 0;
  let seconds = 0;
  let complete = true;
  for (const leg of legsOf(date)) {
    if (leg.route) {
      metres += leg.route.metres;
      seconds += leg.route.seconds;
    } else {
      complete = false;
      const m = distance(getPlace(leg.from.placeId), getPlace(leg.to.placeId));
      metres += m * 1.25;
      seconds += walkMinutes(m) * 60;
    }
  }
  return { metres, seconds, complete };
}

// ---------- Map mode: the day shown on the map ----------

/** The day shown on the map (numbered stops and legs), or null for the normal map. Kept as a preference, so it survives an app update. */
export function activePlanDay() {
  const date = getPref('planDay', null);
  return tripDays().includes(date) ? date : null;
}

export function setPlanDay(date) {
  setPref('planDay', date);
  if (date) ensureLegs(date);
  emit('plan'); // app.js re-syncs the map state
  if (!date || getRoute()) return;
  const points = getStops(date).map((s) => getPlace(s.placeId)).filter(Boolean);
  if (gps.position) points.push(gps.position);
  if (points.length) frame(points); // the whole day at a glance
}

function refreshOverlay() {
  const date = activePlanDay();
  if (!date) return setPlanOverlay(null);
  const next = nextStop(date);
  setPlanOverlay({
    stops: getStops(date).map((s, i) => {
      const p = getPlace(s.placeId);
      return p && { n: i + 1, id: s.id, placeId: s.placeId, status: s.status, next: s === next, lat: p.lat, lng: p.lng };
    }).filter(Boolean),
    legs: legsOf(date).map((leg) => leg.route?.coords).filter(Boolean),
  });
}

/** Walks to a planned stop; the walk remembers the stop so arriving and completing move the plan on. */
export function navigateTo(stop) {
  const place = getPlace(stop.placeId);
  if (!place) return;
  emit('go', 'map'); // first, so the route panel is measured on a visible map
  walkTo(place, { stopId: stop.id });
}

/**
 * Daily Plan: continue the day from wherever you are now, to the next unfinished stop.
 * The route starts at the current GPS position; the remaining stops keep their order and cached legs.
 */
export function resumePlan(date = activePlanDay() ?? defaultDay()) {
  if (!getStops(date).length) {
    emit('go', 'plan');
    return toast(`Nothing planned for ${dayLabel(date)} yet`);
  }
  if (activePlanDay() !== date) setPlanDay(date);
  const next = nextStop(date);
  emit('go', 'map');
  if (!next) return emit('plan'); // the completed-day panel
  if (getRoute()?.stopId !== next.id) navigateTo(next);
}

/** A sheet with one chip per trip day; resolves to the chosen day or null. */
export function askDay(selected) {
  return new Promise((resolve) => {
    let picked = null;
    const dialog = sheetDialog({
      title: 'Which day?',
      body: el('div', { class: 'day-grid' }, tripDays().map((d) => {
        const n = getStops(d).length;
        return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(d === selected), onclick: () => { picked = d; dialog.close(); } },
          dayLabel(d), n ? el('span', { class: 'chip__count num' }, String(n)) : null);
      })),
      onclose: () => resolve(picked),
    });
  });
}

/** The toolbar button. With a day already on the map it resumes that day; otherwise it asks which day to show. */
export function planButton() {
  return toolButton('plan', 'Plan', () => {
    const active = activePlanDay();
    if (active) return resumePlan(active);
    askDay(defaultDay()).then((date) => {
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
  if (next) navigateTo(next);
  else endRoute('done');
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

// ---------- The plan panel on the map ----------

let panel;
let panelOn = false;
let panelPos = null;
let nearCount = 0;

/** app.js shows the panel in the map's "plan" state (a day on the map, no place sheet, no walk). */
export function setPlanPanelVisible(show) {
  panelOn = show;
  renderPanel();
}

function renderPanel() {
  const date = activePlanDay();
  const shown = panelOn && Boolean(date);
  panel.classList.toggle('is-on', shown);
  if (!shown) return panel.replaceChildren();
  panelPos = gps.position;
  const stops = getStops(date);
  const next = nextStop(date);
  const done = stops.filter((s) => s.status === 'done').length;
  const header = el('div', { class: 'route__top' },
    el('span', { class: 'plan-panel__icon', html: icon('plan') }),
    el('button', { class: 'route__to plan-panel__day', type: 'button', onclick: () => askDay(date).then((d) => d && setPlanDay(d)) },
      el('span', {}, 'Daily Plan'),
      el('b', {}, dayLabel(date, true), el('span', { html: icon('chev', 'i i--xs') }))),
    el('button', { class: 'end', type: 'button', onclick: () => setPlanDay(null) }, 'Exit'));
  const openPlan = el('button', { class: 'btn', type: 'button', onclick: () => emit('go', 'plan') }, 'Open Plan');

  let body;
  if (!stops.length) {
    body = [el('div', { class: 'route__status' }, el('b', {}, 'Nothing planned yet'), el('span', {}, 'Add places to this day on the Plan tab.')),
      el('div', { class: 'route__actions' }, openPlan)];
  } else if (!next) {
    body = [el('div', { class: 'arrived' },
      el('span', { class: 'kicker' }, el('span', { html: icon('flag', 'i i--sm') }), 'Day complete'),
      el('h3', {}, `${done} of ${stops.length} ${stops.length === 1 ? 'stop' : 'stops'} done`)),
    el('div', { class: 'route__actions' }, openPlan)];
  } else {
    const place = getPlace(next.placeId);
    const metres = gps.position ? distance(gps.position, place) : null;
    const arrived = next.status === 'arrived';
    body = [
      el('div', { class: 'plan-panel__next' },
        el('span', { class: 'stop__n is-next num' }, String(stops.indexOf(next) + 1)),
        el('span', { class: 'route__to' },
          el('span', {}, arrived ? 'You are at' : `Next stop · ${done} of ${stops.length} done`),
          el('b', {}, place.name)),
        metres != null && !arrived && el('span', { class: 'plan-panel__dist num' }, `≈ ${fmtDistance(metres)}`, el('small', {}, `${walkMinutes(metres)} min`))),
      el('div', { class: 'route__actions' },
        arrived
          ? el('button', { class: 'btn btn--primary', type: 'button', onclick: () => completeStop(next.id) }, el('span', { html: icon('check') }), 'Complete stop')
          : el('button', { class: 'btn btn--primary', type: 'button', onclick: () => navigateTo(next) }, el('span', { html: icon('walk') }), done || next !== stops[0] ? 'Walk to next stop' : 'Start route'),
        el('button', { class: 'btn', type: 'button', onclick: () => skipStop(next.id) }, 'Skip')),
    ];
  }
  panel.replaceChildren(header, ...body);
  setBottomInset(getMapRoot().clientHeight - panel.offsetTop);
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
  if (panel.classList.contains('is-on') && (Boolean(pos) !== Boolean(panelPos) || (pos && panelPos && distance(pos, panelPos) > PANEL_MOVE_M))) renderPanel();
}

export function initPlan() {
  panel = el('section', { class: 'route plan-panel', 'aria-label': 'Daily plan' });
  getMapRoot().append(panel);
  const refresh = () => { refreshOverlay(); renderPanel(); };
  on('change', refresh);
  on('plan-legs', refresh);
  on('gps', onGps);
  on('route', () => { // arriving on a walk to a planned stop marks the stop arrived
    const r = getRoute();
    if (r?.status !== 'arrived' || !r.stopId) return;
    const found = findStop(r.stopId);
    if (found?.stop.status === 'pending') setStopStatus(found.date, r.stopId, 'arrived');
  });
  on('stop-done', completeStop);
  on('stop-skip', skipStop);
  window.addEventListener('online', () => { failed.clear(); if (activePlanDay()) ensureLegs(activePlanDay()); });
  refreshOverlay();
}

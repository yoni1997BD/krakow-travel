// Map filters: which imported places the map shows. Categories and subcategories come from data/categories.json,
// distance is straight-line from the GPS position (never a routing request per place), opening status comes from
// hours.js in Kraków time. Filters touch only the place markers: never the route, the destination, the stay or the plan.

import { on, emit, gps, isFav, isVisited } from './store.js';
import { getPlaces, getCategories, getCategory, inCategory } from './data.js';
import { distance } from './geo.js';
import { hoursStatus } from './hours.js';
import { el, icon, sheetDialog, toolButton } from './components.js';
import { startGps } from './gps.js';

const RADII = [[250, '250 m'], [500, '500 m'], [1000, '1 km'], [2000, '2 km'], [0, 'All']];
const HOURS = [['any', 'Any'], ['open', 'Open now'], ['soon', 'Opening soon'], ['openOrSoon', 'Open or soon']];
const SOON = [30, 60, 90];
const DEFAULTS = { cats: [], subs: [], radius: 0, hours: 'any', soonMin: 60, savedOnly: false, hideVisited: false };

const clean = (f) => ({
  cats: Array.isArray(f?.cats) ? f.cats.filter((c) => typeof c === 'string') : [],
  subs: Array.isArray(f?.subs) ? f.subs.filter((s) => typeof s === 'string') : [], // "category/subcategory"
  radius: RADII.some(([m]) => m === f?.radius) ? f.radius : 0,
  hours: HOURS.some(([id]) => id === f?.hours) ? f.hours : 'any',
  soonMin: SOON.includes(f?.soonMin) ? f.soonMin : 60,
  savedOnly: Boolean(f?.savedOnly),
  hideVisited: Boolean(f?.hideVisited),
});

// Every launch starts with all places on the map; a filter you pick lasts until the app is closed. Restoring it on the
// next launch made the map look empty of everything but, say, cafés with no obvious reason.
let filters = clean(DEFAULTS);

export const getFilters = () => filters;
export const filtersActive = (f = filters) => Boolean(f.cats.length || f.subs.length || f.radius || f.hours !== 'any' || f.savedOnly || f.hideVisited);

/** Whether the map shows this place under the given filters. The radius needs a GPS position; without one it is not applied. */
export function placeVisible(place, f = filters, now = new Date()) {
  // A place passes if it is listed under any chosen category (primary or `also`); chosen subcategories narrow only their own category.
  if (f.cats.length && !f.cats.some((cat) => {
    const subs = f.subs.filter((key) => key.startsWith(`${cat}/`)).map((key) => key.slice(cat.length + 1));
    return subs.length ? subs.some((sub) => inCategory(place, cat, sub)) : inCategory(place, cat);
  })) return false;
  if (f.radius && gps.position && distance(gps.position, place) > f.radius) return false;
  if (f.hours !== 'any') {
    const s = hoursStatus(place.hours, now);
    if (s.state === 'unknown') return false; // unknown hours never pass a strict filter
    const soon = s.state === 'closed' && s.opensIn != null && s.opensIn <= f.soonMin;
    if (f.hours === 'open' ? s.state !== 'open' : f.hours === 'soon' ? !soon : !(s.state === 'open' || soon)) return false;
  }
  if (f.savedOnly && !isFav(place.id)) return false;
  if (f.hideVisited && isVisited(place.id)) return false;
  return true;
}

export const matchCount = (f = filters) => getPlaces().filter((p) => placeVisible(p, f)).length;

function apply(next) {
  filters = clean(next);
  emit('filters');
}

// ---------- The filter sheet ----------

const chip = (label, pressed, onclick, color) =>
  el('button', { class: 'chip', type: 'button', 'aria-pressed': String(pressed), onclick }, color && el('span', { class: 'dot', style: `--c:${color}` }), label);

const segment = (options, value, onpick, label) =>
  el('div', { class: 'segment segment--wrap', role: 'group', 'aria-label': label },
    options.map(([id, text]) => el('button', { type: 'button', 'aria-pressed': String(id === value), onclick: () => onpick(id) }, text)));

const checkRow = (pressed, title, text, onclick) =>
  el('button', { class: 'check-row', type: 'button', 'aria-pressed': String(pressed), onclick },
    el('span', { class: 'box', html: icon('check') }),
    el('span', {}, el('b', {}, title), el('small', {}, text)));

export function openFilters() {
  const draft = clean(filters);
  const body = el('div', { class: 'filters' });
  const count = el('span', { class: 'num' });
  const applyButton = el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { apply(draft); dialog.close(); } }, 'Show ', count);
  const resetButton = el('button', { class: 'btn', type: 'button', onclick: () => { Object.assign(draft, clean(DEFAULTS)); render(); } }, 'Reset');
  const toggle = (list, value) => { const i = list.indexOf(value); if (i < 0) list.push(value); else list.splice(i, 1); render(); };

  function render() {
    const n = matchCount(draft);
    count.textContent = `${n} ${n === 1 ? 'place' : 'places'}`;
    const subRows = draft.cats.flatMap((id) => {
      const subs = (getCategory(id).subcategories ?? []).filter((s) => getPlaces().some((p) => inCategory(p, id, s.id))); // empty ones stay hidden
      return subs.length ? [el('div', { class: 'chip-row chip-row--sub chip-row--in', role: 'group', 'aria-label': `${getCategory(id).label} subcategories` },
        subs.map((s) => chip(s.label, draft.subs.includes(`${id}/${s.id}`), () => toggle(draft.subs, `${id}/${s.id}`))))] : [];
    });
    const needsGps = Boolean(draft.radius) && !gps.position;
    body.replaceChildren(...[
      el('h3', {}, 'Categories'),
      el('div', { class: 'chip-row chip-row--in', role: 'group', 'aria-label': 'Categories' },
        chip('All', !draft.cats.length, () => { draft.cats = []; draft.subs = []; render(); }),
        getCategories().map((c) => chip(c.label, draft.cats.includes(c.id), () => toggle(draft.cats, c.id), c.color))),
      ...subRows,
      el('h3', {}, 'Distance from you', el('small', {}, 'straight line, not the walking route')),
      segment(RADII, draft.radius, (v) => { draft.radius = v; render(); }, 'Distance'),
      needsGps && el('div', { class: 'banner' }, 'Distance filtering needs your location.',
        gps.error !== 'denied' && !gps.active && el('button', { class: 'btn btn--small', type: 'button', onclick: () => { startGps(); render(); } }, 'Turn on')),
      el('h3', {}, 'Opening hours', el('small', {}, 'by published hours, Kraków time')),
      segment(HOURS, draft.hours, (v) => { draft.hours = v; render(); }, 'Opening status'),
      draft.hours !== 'any' && draft.hours !== 'open' && el('div', { class: 'form__row form__row--inline' }, el('span', { class: 'hint' }, 'Opening within'),
        segment(SOON.map((m) => [m, `${m} min`]), draft.soonMin, (v) => { draft.soonMin = v; render(); }, 'Opening within')),
      el('h3', {}, 'More'),
      checkRow(draft.savedOnly, 'Saved places only', 'Your favorites', () => { draft.savedOnly = !draft.savedOnly; render(); }),
      checkRow(draft.hideVisited, 'Hide visited places', 'Places in your Visited list', () => { draft.hideVisited = !draft.hideVisited; render(); }),
    ].filter(Boolean));
  }
  render();
  const dialog = sheetDialog({ title: 'Filter the map', body, actions: [resetButton, applyButton] });
  const offGps = on('gps', render); // the count follows the position while the sheet is open
  dialog.addEventListener('close', offGps, { once: true });
}

export function filterButton() {
  const button = toolButton('filter', 'Filter', openFilters);
  const sync = () => button.setAttribute('aria-pressed', String(filtersActive()));
  on('filters', sync);
  sync();
  return button;
}

// Opening status changes with the clock: re-evaluate once a minute while an hours filter is on.
setInterval(() => filters.hours !== 'any' && emit('filters'), 60000);

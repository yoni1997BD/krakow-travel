// Search: find places by name, dish, street or description, narrowed by category and subcategory.
// Categories and subcategories come from data/categories.json, so new ones show up here without code changes.
// A place appears under every category it is classified in (primary or `also`), still as one row.
// When the chosen category has events (data/events.json), a Places / Events switch shows them by trip day.
// Opened from Home (the search bar, the category tiles and What's on); it has no tab of its own.

import { on, emit, gps } from '../store.js';
import { getPlaces, getPlace, getEvents, getCategories, getCategory, inCategory, alsoLabels, eventsAt } from '../data.js';
import { distance } from '../geo.js';
import { el, icon, placeItem, sortPlaces, emptyState } from '../components.js';
import { eventCard, sortEvents } from '../events.js';
import { eventState, warsawNow } from '../hours.js';
import { tripDays, dayLabel } from '../plan.js';

const RERENDER_AFTER_M = 15;
const NIGHT_ENDS_H = 6; // until 6:00 the current night still counts as the previous day (club nights end after midnight)
const warsawToday = () => warsawNow(new Date(Date.now() - NIGHT_ENDS_H * 3600000)).date;

let root;
let input;
let catRow;
let subRow;
let count;
let list;
let cat = '';
let sub = '';
let lastPosition = null;
let pick = null; // picker mode (the Plan tab adds stops): { fn(place), label }
let titleEl;
let pickBar;
let pickText;
let viewRow;
let dayRow;
let view = 'places'; // or 'events'
let day = ''; // '' = every day

/** Lower case without accents, so "krakow" finds "Kraków" and "lodz" finds "Łódź". */
const fold = (text) => String(text ?? '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');

const haystacks = new WeakMap();
function haystack(place) {
  if (!haystacks.has(place)) {
    const words = [place.name, place.address, place.desc, getCategory(place.category).label, ...alsoLabels(place),
      ...(getCategory(place.category).subcategories ?? []).filter((s) => s.id === place.subcategory).map((s) => s.label),
      ...place.items.map((item) => item.name), ...eventsAt(place.id).map((e) => `${e.name} ${e.type ?? ''}`)];
    haystacks.set(place, fold(words.join(' ')));
  }
  return haystacks.get(place);
}

function results() {
  const words = fold(input.value).split(/\s+/).filter(Boolean);
  return sortPlaces(getPlaces().filter((p) => inCategory(p, cat, sub) && words.every((w) => haystack(p).includes(w))));
}

/** Events at places in the chosen category, matching the search words; `onDay` narrows to one trip day. */
function eventResults(onDay = day) {
  const words = fold(input.value).split(/\s+/).filter(Boolean);
  return sortEvents(getEvents().filter((e) => {
    const place = getPlace(e.placeId);
    const text = fold(`${e.name} ${e.type ?? ''} ${e.desc ?? ''} ${place.name}`);
    return inCategory(place, cat, sub) && (!onDay || e.date === onDay) && words.every((w) => text.includes(w));
  }));
}

const chip = (label, onclick, attrs = {}, color, n) =>
  el('button', { class: 'chip', type: 'button', onclick, ...attrs }, color && el('span', { class: 'dot', style: `--c:${color}` }), label,
    n > 0 && el('span', { class: 'chip__count num' }, String(n)));

/** Tapping the active chip again clears it. */
function choose(category, subcategory = '') {
  if (category !== cat) subRow.scrollLeft = 0;
  cat = category;
  sub = subcategory;
  render();
}

function renderChips() {
  for (const button of catRow.children) button.setAttribute('aria-pressed', String(button.dataset.cat === cat));
  const subs = cat ? (getCategory(cat).subcategories ?? []).filter((s) => getPlaces().some((p) => inCategory(p, cat, s.id))) : []; // empty ones stay hidden
  subRow.hidden = !subs.length;
  subRow.replaceChildren(...subs.map((s) =>
    chip(s.label, () => choose(cat, s.id === sub ? '' : s.id), { 'aria-pressed': String(s.id === sub) })));
}

const seg = (id, label) => el('button', { type: 'button', 'aria-pressed': String(view === id), onclick: () => { view = id; render(); } }, label);

function renderEvents() {
  const all = eventResults('');
  const days = tripDays();
  dayRow.hidden = false;
  dayRow.replaceChildren(
    chip('All days', () => { day = ''; render(); }, { 'aria-pressed': String(!day) }),
    ...days.map((d) => {
      const n = all.filter((e) => e.date === d && eventState(e) !== 'ended').length;
      return chip(dayLabel(d), () => { day = d === day ? '' : d; render(); }, { 'aria-pressed': String(d === day) }, null, n);
    }));
  const events = eventResults();
  const upcoming = events.filter((e) => eventState(e) !== 'ended').length;
  count.textContent = `${upcoming} upcoming ${upcoming === 1 ? 'event' : 'events'}`;
  list.replaceChildren(...(events.length ? events.map((e) => eventCard(e, { withPlace: true }))
    : [emptyState({ kind: 'pin', title: 'No events', text: day ? `Nothing listed for ${dayLabel(day)} in this category.` : 'Nothing listed in this category.' })]));
}

function render() {
  lastPosition = gps.position;
  renderChips();
  pickBar.hidden = !pick;
  const hasEvents = !pick && eventResults('').length > 0;
  if (!hasEvents) view = 'places';
  titleEl.textContent = pick ? pick.label : view === 'events' ? "What's on" : 'Search';
  viewRow.hidden = !hasEvents;
  viewRow.replaceChildren(seg('places', 'Places'), seg('events', 'Events'));
  dayRow.hidden = true;
  if (view === 'events') return renderEvents();
  const places = results();
  count.textContent = getPlaces().length ? `${places.length} ${places.length === 1 ? 'place' : 'places'} · ${gps.position ? 'nearest first' : 'A–Z'}` : '';
  list.replaceChildren(...(
    !getPlaces().length ? [emptyState({ kind: 'pin', title: 'No places yet', text: 'Once places are added, you can search them here.' })]
    : !places.length ? [emptyState({ kind: 'pin', title: 'No matches', text: 'Try another word or category.',
      action: { label: 'Clear search', onclick: () => { input.value = ''; choose(''); } } })]
    : places.map((place) => placeItem(place, { pick: pick?.fn }))));
}

function mount(node) {
  root = node;
  input = el('input', { type: 'search', placeholder: 'Places, dishes, streets', 'aria-label': 'Search places',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', oninput: render });
  // Return on the keyboard just hides it; results already update while typing.
  const form = el('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); } },
    el('span', { html: icon('search') }), input);
  catRow = el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Category' },
    chip('All', () => choose(''), { 'data-cat': '' }),
    getCategories().map((c) => chip(c.label, () => choose(c.id === cat ? '' : c.id), { 'data-cat': c.id }, c.color)));
  subRow = el('div', { class: 'chip-row chip-row--sub', role: 'group', 'aria-label': 'Subcategory' });
  viewRow = el('div', { class: 'segment', role: 'group', 'aria-label': 'Show places or events', hidden: true });
  dayRow = el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Day', hidden: true });
  count = el('span', { class: 'hint num' });
  list = el('div', { class: 'list' });
  titleEl = el('h1', { class: 'title' }, 'Search');
  // Picker mode: tap a row (or its +) to add the place; Done returns to the Plan tab.
  pickText = el('span');
  pickBar = el('div', { class: 'banner', hidden: true }, pickText,
    el('button', { class: 'btn btn--small', type: 'button', onclick: () => { pick = null; emit('go', 'plan'); } }, 'Done'));
  root.append(el('div', { class: 'title-row' }, titleEl, count), pickBar, form, catRow, subRow, viewRow, dayRow, list);

  on('gps', () => {
    if (root.hidden) return;
    const moved = gps.position && lastPosition ? distance(gps.position, lastPosition) : Infinity;
    if (view === 'places' && (Boolean(gps.position) !== Boolean(lastPosition) || moved > RERENDER_AFTER_M)) render();
  });
}

/**
 * Opens Search fresh, optionally on one category. `focus` brings up the keyboard, so call it inside the tap.
 * With `pick(place)` the screen is a picker (used by the Plan tab) titled `pickLabel` and explained by `pickHint`; rows call pick instead of opening the place.
 */
export function openSearch({ category = '', focus = false, pick: fn = null, pickLabel = '', pickHint = 'Tap a place to add it to the day.', events = false } = {}) {
  input.value = '';
  cat = category;
  sub = '';
  view = events ? 'events' : 'places';
  day = events && tripDays().includes(warsawToday()) ? warsawToday() : '';
  pick = fn ? { fn, label: pickLabel } : null;
  pickText.textContent = pickHint;
  emit('go', 'search');
  if (focus) input.focus();
}

// `under: 'home'` keeps the Home tab highlighted, since Search is reached from Home (the picker keeps Plan highlighted).
const screen = { id: 'search', label: 'Search', icon: 'search', under: 'home', mount, render };
Object.defineProperty(screen, 'under', { get: () => (pick ? 'plan' : 'home') });
export default screen;

// Search: find places by name, dish, street or description, narrowed by category and subcategory.
// Categories and subcategories come from data/categories.json, so new ones show up here without code changes.
// Opened from Home (the search bar and the category tiles); it has no tab of its own.

import { on, emit, gps } from '../store.js';
import { getPlaces, getCategories, getCategory, getSubcategory } from '../data.js';
import { distance } from '../geo.js';
import { el, icon, placeItem, sortPlaces, emptyState } from '../components.js';

const RERENDER_AFTER_M = 15;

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

/** Lower case without accents, so "krakow" finds "Kraków" and "lodz" finds "Łódź". */
const fold = (text) => String(text ?? '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');

const haystacks = new WeakMap();
function haystack(place) {
  if (!haystacks.has(place)) {
    const words = [place.name, place.address, place.desc, getCategory(place.category).label, getSubcategory(place)?.label,
      ...place.items.map((item) => item.name)];
    haystacks.set(place, fold(words.join(' ')));
  }
  return haystacks.get(place);
}

function results() {
  const words = fold(input.value).split(/\s+/).filter(Boolean);
  return sortPlaces(getPlaces().filter((p) =>
    (!cat || p.category === cat) && (!sub || p.subcategory === sub) && words.every((w) => haystack(p).includes(w))));
}

const chip = (label, onclick, attrs = {}, color) =>
  el('button', { class: 'chip', type: 'button', onclick, ...attrs }, color && el('span', { class: 'dot', style: `--c:${color}` }), label);

/** Tapping the active chip again clears it. */
function choose(category, subcategory = '') {
  if (category !== cat) subRow.scrollLeft = 0;
  cat = category;
  sub = subcategory;
  render();
}

function renderChips() {
  for (const button of catRow.children) button.setAttribute('aria-pressed', String(button.dataset.cat === cat));
  const subs = cat ? getCategory(cat).subcategories ?? [] : [];
  subRow.hidden = !subs.length;
  subRow.replaceChildren(...subs.map((s) =>
    chip(s.label, () => choose(cat, s.id === sub ? '' : s.id), { 'aria-pressed': String(s.id === sub) })));
}

function render() {
  lastPosition = gps.position;
  renderChips();
  const places = results();
  titleEl.textContent = pick ? pick.label : 'Search';
  pickBar.hidden = !pick;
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
  count = el('span', { class: 'hint num' });
  list = el('div', { class: 'list' });
  titleEl = el('h1', { class: 'title' }, 'Search');
  // Picker mode: tap a row (or its +) to add the place; Done returns to the Plan tab.
  pickBar = el('div', { class: 'banner', hidden: true }, 'Tap a place to add it to the day.',
    el('button', { class: 'btn btn--small', type: 'button', onclick: () => { pick = null; emit('go', 'plan'); } }, 'Done'));
  root.append(el('div', { class: 'title-row' }, titleEl, count), pickBar, form, catRow, subRow, list);

  on('gps', () => {
    if (root.hidden) return;
    const moved = gps.position && lastPosition ? distance(gps.position, lastPosition) : Infinity;
    if (Boolean(gps.position) !== Boolean(lastPosition) || moved > RERENDER_AFTER_M) render();
  });
}

/**
 * Opens Search fresh, optionally on one category. `focus` brings up the keyboard, so call it inside the tap.
 * With `pick(place)` the screen is a picker (used by the Plan tab) titled `pickLabel`; rows call pick instead of opening the place.
 */
export function openSearch({ category = '', focus = false, pick: fn = null, pickLabel = '' } = {}) {
  input.value = '';
  cat = category;
  sub = '';
  pick = fn ? { fn, label: pickLabel } : null;
  emit('go', 'search');
  if (focus) input.focus();
}

// `under: 'home'` keeps the Home tab highlighted, since Search is reached from Home (the picker keeps Plan highlighted).
const screen = { id: 'search', label: 'Search', icon: 'search', under: 'home', mount, render };
Object.defineProperty(screen, 'under', { get: () => (pick ? 'plan' : 'home') });
export default screen;

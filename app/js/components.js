// Reusable UI pieces shared by every screen (Design V4): element helper, icons, category badge,
// category filter chips, place rows, empty state and the toast. No screen-specific logic here.

import { on, emit, gps, isFav, isVisited, toggleFav, toggleVisited, getPref, setPref } from './store.js';
import { getCategory, getCategories, getSubcategory, inCategory } from './data.js';
import { distance, fmtDistance, walkMinutes } from './geo.js';

/** el('button', { class, onclick, ... }, ...children). Strings become text nodes, never HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value; // trusted markup only (the icons below)
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

// 24 x 24 line icons. Category icons are referenced by name from data/categories.json ("icon").
export const ICONS = {
  home: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
  near: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5"/>',
  map: '<path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="M10 21l2-6 3 3v3M8.5 11.5 11 8.5l3 1 1.5 3.5 2.5 1M11 8.5l-1 5 2 1.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  back: '<path d="m14.5 6-6 6 6 6"/>',
  ext: '<path d="M14 5h5v5M19 5l-8 8M11 6H6.5A1.5 1.5 0 0 0 5 7.5v10A1.5 1.5 0 0 0 6.5 19h10a1.5 1.5 0 0 0 1.5-1.5V13"/>',
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  locate: '<path d="M20 4 4 10.5l7 2.5 2.5 7z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  compass: '<path d="M12 3.5 15 12H9z"/><path d="M9 12h6l-3 8.5z"/>',
  instagram: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><circle cx="12" cy="12" r="3.6"/><circle cx="16.8" cy="7.2" r="0.5"/>',
  price: '<path d="M4 12.5V5a1 1 0 0 1 1-1h7.5l7.5 7.5-8 8z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
  star: '<path d="m12 4 2.4 5 5.4.7-4 3.8 1 5.5-4.8-2.7L7.2 19l1-5.5-4-3.8 5.4-.7z"/>',
  // Categories
  food: '<path d="M7 3.5v7a2 2 0 0 0 2 2v8M11 3.5v7a2 2 0 0 1-2 2M9 3.5v6M16.5 20.5V3.5c-2 1-3 3.5-3 7h3"/>',
  cafe: '<path d="M4.5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M16.5 10.5h1.5a2.5 2.5 0 0 1 0 5h-2M8.5 3.5c-.8 1 .8 2 0 3M12.5 3.5c-.8 1 .8 2 0 3"/>',
  sight: '<path d="M4 20.5h16M5.5 20.5v-9h4v9M14.5 20.5v-9h4v9M9.5 14h5M5.5 11.5 7.5 7l2 4.5M14.5 11.5 16.5 4l2 7.5"/>',
  shop: '<path d="M5 8h14l-1 12H6z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
  bar: '<path d="M5 4h14l-7 8zM12 12v8M8 20h8"/>',
  museum: '<path d="M4 9.5 12 4l8 5.5M5 20h14M6.5 9.5V17M10 9.5V17M14 9.5V17M17.5 9.5V17"/>',
  park: '<path d="M12 21v-6M12 15a5 5 0 0 1-4.5-7.2A4.5 4.5 0 0 1 12 3a4.5 4.5 0 0 1 4.5 4.8A5 5 0 0 1 12 15z"/>',
  bakery: '<path d="M5 11.5a7 4.5 0 0 1 14 0V18a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="m9 9.5-1 3M12.5 9l-1 3.5M16 9.5l-1 3"/>',
  breakfast: '<path d="M8.5 5.5c2.5-2 6-1.5 8 .5 2.3 2.3 1.5 4.6 2.6 6.7 1.3 2.6-.3 6.3-4.1 6.8-2.6.4-3.6-1.5-6.4-1-3.2.6-5.4-2.6-4.4-5.6.9-2.8 1.8-5.5 4.3-7.4z"/><circle cx="12" cy="11.5" r="2.8"/>',
  tree: '<path d="M12 3 7 9.5h2.5L6 14.5h3L5 19.5h14l-4-5h3l-3.5-5H17z"/><path d="M12 19.5V22"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  bed: '<path d="M3.5 18.5V6M3.5 15h17v3.5M20.5 15v-2.5a3 3 0 0 0-3-3H10V15M6.8 12.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z"/>',
  // Planner, toolbar and filters
  plan: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4M9 15.5l2 2 4-4"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.5"/>',
  filter: '<path d="M4 7h16M7.5 12h9M10.5 17h3"/>',
  layers: '<path d="M12 3.5 20.5 8 12 12.5 3.5 8z"/><path d="m3.5 12 8.5 4.5 8.5-4.5"/><path d="m3.5 16 8.5 4.5 8.5-4.5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  drag: '<path d="M8 8h8M8 12h8M8 16h8"/>',
  up: '<path d="m6 14.5 6-6 6 6"/>',
  down: '<path d="m6 9.5 6 6 6-6"/>',
  skip: '<path d="M6 5.5v13l9-6.5zM18 5.5v13"/>',
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  swap: '<path d="M7.5 19.5v-15M7.5 4.5 4 8M7.5 4.5 11 8M16.5 4.5v15M16.5 19.5 13 16M16.5 19.5 20 16"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  // Menus, tickets, events
  menu: '<path d="M6 3.5h10.5a1.5 1.5 0 0 1 1.5 1.5v14.5a1 1 0 0 1-1 1H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5z"/><path d="M8.5 8h6M8.5 11.5h6M8.5 15h4"/>',
  ticket: '<path d="M4 8a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4z"/><path d="M14.5 7v10" stroke-dasharray="1.5 2"/>',
  plane: '<path d="M21 15.5v-2l-8-5V4a1.5 1.5 0 0 0-3 0v4.5l-8 5v2l8-2.5V18l-2.5 1.5V21l4-1 4 1v-1.5L13 18v-5z"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  event: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/><path d="m12 12.6.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z"/>',
};

export const icon = (name, cls = 'i') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ICONS.pin}</svg>`;

/** Rounded-square badge in the category colour with the category icon. Used by rows, tiles, the sheet and the map pin. */
export const categoryBadge = (category, extraClass = '') =>
  el('span', { class: `badge ${extraClass}`, style: `--c:${category.color}`, html: icon(category.icon), 'aria-hidden': 'true' });

/** "Coffee shop": the subcategory if the place has one, else the category ("Café"). */
export const kindLabel = (place) => {
  const kind = getSubcategory(place) ?? getCategory(place.category);
  return kind.one ?? kind.label;
};

/** "Coffee shop · ul. Floriańska" */
export const placeMeta = (place) => [kindLabel(place), place.address].filter(Boolean).join(' · ');

/** Straight-line metres from the current GPS position, or null without a position. */
export const metresTo = (place) => (gps.position ? distance(gps.position, place) : null);

/** Places sorted nearest first, or A–Z without a GPS position. */
export function sortPlaces(places) {
  return gps.position
    ? [...places].sort((a, b) => distance(gps.position, a) - distance(gps.position, b))
    : [...places].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Category filter: single-select, shared by Home tiles and Nearby ----------

/** Active category id, or '' for all. An id no longer in the config counts as all. */
export function activeCategory() {
  const id = getPref('cat', '');
  return getCategories().some((c) => c.id === id) ? id : '';
}

export const setCategory = (id) => setPref('cat', id);
export const matchesFilter = (place) => inCategory(place, activeCategory());

export function categoryChips() {
  // Tapping the active category again returns to All.
  const pick = (id) => setCategory(id && id === activeCategory() ? '' : id);
  const chip = (id, label, color) =>
    el('button', { class: 'chip', type: 'button', 'data-cat': id, onclick: () => pick(id) },
      color && el('span', { class: 'dot', style: `--c:${color}` }), label);
  const row = el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Filter by category' },
    chip('', 'All'), getCategories().map((c) => chip(c.id, c.label, c.color)));
  const sync = () => {
    for (const button of row.children) button.setAttribute('aria-pressed', String(button.dataset.cat === activeCategory()));
  };
  on('change', sync);
  sync();
  return row;
}

// ---------- Place rows ----------

function flags(place, { fav = true } = {}) {
  return [
    fav && isFav(place.id) && el('span', { class: 'flag-fav', role: 'img', 'aria-label': 'Favorite', html: icon('heart') }),
    isVisited(place.id) && el('span', { class: 'flag-vis', role: 'img', 'aria-label': 'Visited', html: icon('check') }),
  ];
}

/**
 * One place row. Tapping it opens the place on the map; `walk` adds a one-tap Walk button.
 * With `pick`, the row is a picker instead: tapping it (or its + button) calls pick(place).
 */
export function placeItem(place, { walk = false, showFav = true, pick = null } = {}) {
  const metres = metresTo(place);
  const meta = walk && metres != null
    ? `${getCategory(place.category).one ?? getCategory(place.category).label} · ${fmtDistance(metres)} · ${walkMinutes(metres)} min`
    : placeMeta(place);
  const main = () => (pick ? pick(place) : emit('open-place', place));
  return el('div', { class: 'item' },
    el('button', { class: 'item__main', type: 'button', onclick: main },
      categoryBadge(getCategory(place.category)),
      el('span', { class: 'item__body' },
        el('span', { class: 'item__name' }, el('span', {}, place.name), flags(place, { fav: showFav })),
        el('span', { class: 'item__meta num' }, meta)),
      !walk && !pick && metres != null && el('span', { class: 'item__side' },
        el('span', { class: 'dist num' }, fmtDistance(metres)),
        el('span', { class: 'mins num' }, `${walkMinutes(metres)} min`))),
    walk && el('button', { class: 'item__walk', type: 'button', 'aria-label': `Walk to ${place.name}`, onclick: () => emit('walk', place), html: icon('walk') }),
    pick && el('button', { class: 'item__walk', type: 'button', 'aria-label': `Add ${place.name}`, onclick: main, html: icon('plus') }));
}

/** The closest result: larger card with its own Walk button. */
export function leadCard(place) {
  const metres = metresTo(place);
  return el('article', { class: 'lead' },
    el('span', { class: 'sticker' }, 'closest'),
    el('button', { class: 'lead__top', type: 'button', onclick: () => emit('open-place', place) },
      categoryBadge(getCategory(place.category)),
      el('span', { class: 'item__body' },
        el('span', { class: 'lead__name' }, place.name),
        el('span', { class: 'item__meta' }, placeMeta(place)))),
    el('div', { class: 'lead__foot' },
      el('span', { class: 'dist num' }, fmtDistance(metres)),
      el('span', { class: 'mins num' }, `${walkMinutes(metres)} min walk`),
      el('button', { class: 'btn btn--primary btn--small', type: 'button', onclick: () => emit('walk', place) },
        el('span', { html: icon('walk', 'i i--sm') }), 'Walk')));
}

// ---------- Empty state with the passport stamp ----------

const STAMP_CENTRES = {
  heart: '<path d="M60 76s-14-8.6-14-18.6A7.8 7.8 0 0 1 60 52.6a7.8 7.8 0 0 1 14 4.8C74 67.4 60 76 60 76z" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/>',
  check: '<path d="M48 60l8 8 16-16" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>',
  pin: '<path d="M60 78s-11-10.4-11-18.6a11 11 0 0 1 22 0C71 67.6 60 78 60 78z" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/><circle cx="60" cy="59" r="3.6" fill="currentColor"/>',
};

function stamp(kind, label) {
  return `<svg class="stamp" viewBox="0 0 120 120" aria-hidden="true">
    <circle cx="60" cy="60" r="54" fill="none" stroke="currentColor" stroke-width="3"/>
    <circle cx="60" cy="60" r="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 4"/>
    <path id="arc-${kind}" d="M24 60a36 36 0 0 1 72 0" fill="none"/>
    <text font-family="Baloo 2, sans-serif" font-weight="800" font-size="15" fill="currentColor" letter-spacing="3"><textPath href="#arc-${kind}" startOffset="50%" text-anchor="middle">KRAKÓW</textPath></text>
    <text x="60" y="94" font-family="Figtree, sans-serif" font-weight="700" font-size="11" fill="currentColor" text-anchor="middle" letter-spacing="1">${label}</text>
    ${STAMP_CENTRES[kind]}
  </svg>`;
}

export function emptyState({ kind = 'pin', stampLabel = 'DEC 2026', title, text, action }) {
  return el('div', { class: 'empty' },
    el('span', { html: stamp(kind, stampLabel) }),
    el('h2', {}, title),
    text && el('p', {}, text),
    action && el('button', { class: 'btn btn--primary', type: 'button', onclick: action.onclick }, action.label));
}

// ---------- Map toolbar button: a round button with a short label under it ----------

export function toolButton(name, label, onclick) {
  return el('button', { class: 'round round--tool', type: 'button', 'aria-label': label, onclick },
    el('span', { class: 'round__icon', html: icon(name) }),
    el('span', { class: 'round__label' }, label));
}

// ---------- Bottom sheet dialog for a short task (filters, picking a day, Stay setup) ----------

/**
 * Opens a modal bottom sheet and returns the <dialog>. It closes on the scrim, the Close button or dialog.close(value);
 * `onclose(returnValue)` runs afterwards and the element is removed. Nothing else on the map moves for it.
 */
export function sheetDialog({ title, body, actions = [], onclose }) {
  const dialog = el('dialog', { class: 'fsheet', 'aria-label': title },
    el('div', { class: 'fsheet__panel' },
      el('div', { class: 'fsheet__head' },
        el('h2', {}, title),
        el('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close(), html: icon('close', 'i i--sm') })),
      el('div', { class: 'fsheet__body' }, body),
      actions.length ? el('div', { class: 'fsheet__foot' }, actions) : null));
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close()); // a tap on the scrim
  dialog.addEventListener('close', () => {
    onclose?.(dialog.returnValue);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

// ---------- Toast (optionally with Undo) ----------

let toastTimer;
let undoAction = null;

export function toast(message, { undo } = {}) {
  const node = document.getElementById('toast');
  const button = document.getElementById('toast-undo');
  document.getElementById('toast-text').textContent = message;
  undoAction = undo ?? null;
  button.hidden = !undo;
  node.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 5000 : 4500);
}

function hideToast() {
  document.getElementById('toast').classList.remove('is-on');
  undoAction = null;
}

document.getElementById('toast-undo').addEventListener('click', () => {
  undoAction?.();
  hideToast();
});

// ---------- Favorite / visited actions with confirmation and Undo ----------

export function toggleFavorite(place) {
  toggleFav(place.id);
  toast(isFav(place.id) ? 'Saved to favorites' : 'Removed from favorites', { undo: () => toggleFav(place.id) });
}

export function toggleVisit(place) {
  toggleVisited(place.id);
  toast(isVisited(place.id) ? 'Marked as visited' : 'Removed from visited', { undo: () => toggleVisited(place.id) });
}

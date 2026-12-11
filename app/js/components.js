// Reusable UI pieces shared by every screen: element helper, icons, place card,
// category chips, empty state, place sheet and toast. No screen-specific logic here.

import { on, emit, gps, isFav, isVisited, toggleFav, toggleVisited, getPref, setPref } from './store.js';
import { getPlace, getCategory, getCategories } from './data.js';
import { distance, fmtDistance, appleMapsUrl } from './geo.js';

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

const ICONS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  near: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  walk: '<path d="M12 3l7 17-7-4-7 4z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 5h5v5M19 5l-8 8M11 7H6a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-5"/>',
  pin: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
};

export const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** Round emoji badge in the category colour. Used by cards, tiles, the sheet and map pins. */
export const categoryBadge = (category, extraClass = '') =>
  el('span', { class: `badge ${extraClass}`, style: `--c:${category.color}`, 'aria-hidden': 'true' }, category.icon);

// ---------- Category filter (shared by Map and Nearby) ----------

/** Active category ids; an empty list means "all". Ids no longer in the config are ignored. */
export function activeCategories() {
  const known = new Set(getCategories().map((c) => c.id));
  return getPref('cats', []).filter((id) => known.has(id));
}

export function matchesFilter(place) {
  const active = activeCategories();
  return !active.length || active.includes(place.category);
}

export function setCategoryFilter(ids) {
  setPref('cats', ids);
}

export function categoryChips() {
  const chip = (id, label, emoji) =>
    el('button', { class: 'chip', type: 'button', 'data-cat': id, onclick: () => toggleCategory(id) },
      emoji && el('span', { 'aria-hidden': 'true' }, emoji), label);
  const row = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by category' },
    chip('', 'All'), getCategories().map((c) => chip(c.id, c.label, c.icon)));
  const sync = () => {
    const active = activeCategories();
    for (const button of row.children) {
      const id = button.dataset.cat;
      button.setAttribute('aria-pressed', id ? active.includes(id) : !active.length);
    }
  };
  on('change', sync);
  sync();
  return row;
}

function toggleCategory(id) {
  const active = activeCategories();
  setCategoryFilter(!id ? [] : active.includes(id) ? active.filter((c) => c !== id) : [...active, id]);
}

// ---------- Place card ----------

export function placeCard(place) {
  const category = getCategory(place.category);
  const metres = gps.position ? distance(gps.position, place) : null;
  return el('button', { class: 'card place-card', type: 'button', onclick: () => openPlace(place.id) },
    categoryBadge(category),
    el('span', { class: 'place-card__body' },
      el('span', { class: 'place-card__name' }, place.name),
      el('span', { class: 'place-card__meta' }, [category.label, place.address].filter(Boolean).join(' · '))),
    el('span', { class: 'place-card__side' },
      metres != null && el('span', { class: 'place-card__dist' }, `≈ ${fmtDistance(metres)}`),
      isVisited(place.id) && el('span', { class: 'tag tag--ok' }, 'visited'),
      isFav(place.id) && el('span', { class: 'place-card__fav', html: icon('heart'), role: 'img', 'aria-label': 'Favorite' })));
}

// ---------- Empty state ----------

export function emptyState({ emoji, title, text, sticker, action }) {
  return el('div', { class: 'card empty' },
    sticker && el('span', { class: 'sticker empty__sticker' }, sticker),
    el('div', { class: 'empty__emoji', 'aria-hidden': 'true' }, emoji),
    el('h2', { class: 'empty__title' }, title),
    text && el('p', { class: 'empty__text' }, text),
    action && el('button', { class: 'btn btn--primary', type: 'button', onclick: action.onclick }, action.label));
}

// ---------- Toast ----------

let toastTimer;
export function toast(message) {
  const node = document.getElementById('toast');
  node.textContent = message;
  node.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('is-visible'), 4500);
}

// ---------- Place sheet ----------

const dialog = () => document.getElementById('sheet-dialog');
let openId = null;
let distanceLine = null;

const safeUrl = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);
const instagramUrl = (value) =>
  !value ? null : safeUrl(value) ?? `https://www.instagram.com/${encodeURIComponent(String(value).replace(/^@/, ''))}/`;

const distanceText = (place) =>
  gps.position ? `≈ ${fmtDistance(distance(gps.position, place))} straight-line` : '';

const linkButton = (href, label, iconName) =>
  el('a', { class: 'btn', href, target: '_blank', rel: 'noopener' }, el('span', { html: icon(iconName) }), label);

function toggleButton(label, iconName, pressed, onclick) {
  return el('button', { class: 'btn btn--toggle', type: 'button', 'aria-pressed': String(pressed), onclick },
    el('span', { html: icon(iconName) }), label);
}

function renderSheet() {
  const place = getPlace(openId);
  if (!place) return closeSheet();
  const category = getCategory(place.category);
  const website = safeUrl(place.url);
  const instagram = instagramUrl(place.instagram);
  distanceLine = el('p', { class: 'sheet__distance' }, distanceText(place));

  document.getElementById('sheet-body').replaceChildren(
    el('div', { class: 'sheet__head' },
      categoryBadge(category, 'badge--lg'),
      el('div', { class: 'sheet__titles' },
        el('h2', { class: 'sheet__name' }, place.name),
        el('p', { class: 'sheet__meta' }, [category.label, place.address].filter(Boolean).join(' · '))),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: closeSheet, html: icon('close') })),
    place.desc && el('p', { class: 'sheet__desc' }, place.desc),
    distanceLine,
    el('div', { class: 'sheet__row' },
      toggleButton('Favorite', 'heart', isFav(place.id), () => toggleFav(place.id)),
      toggleButton('Visited', 'check', isVisited(place.id), () => toggleVisited(place.id))),
    el('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => { closeSheet(); emit('walk', place); } },
      el('span', { html: icon('walk') }), 'Walk there'),
    el('div', { class: 'sheet__row sheet__row--wrap' },
      linkButton(appleMapsUrl(place), 'Apple Maps', 'external'),
      el('button', { class: 'btn', type: 'button', onclick: () => { closeSheet(); emit('show-on-map', place); } },
        el('span', { html: icon('map') }), 'Show on map'),
      website && linkButton(website, 'Website', 'external'),
      instagram && linkButton(instagram, 'Instagram', 'external')));
}

export function openPlace(id) {
  if (!getPlace(id)) return;
  openId = id;
  renderSheet();
  if (!dialog().open) dialog().show(); // non-modal: the map behind stays usable
}

export function closeSheet() {
  if (dialog().open) dialog().close();
  openId = null;
}

dialog().addEventListener('close', () => { openId = null; }); // also fires on swipe-to-dismiss
on('change', () => openId && renderSheet());
on('gps', () => {
  const place = openId && getPlace(openId);
  if (place && distanceLine) distanceLine.textContent = distanceText(place);
});

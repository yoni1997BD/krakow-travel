// Nearby: every place, nearest first, with one category filter.
// Distances are straight-line; the real walking route is only requested when a walk starts (routing.js).

import { on, gps } from '../store.js';
import { getPlaces, getCategory } from '../data.js';
import { distance } from '../geo.js';
import { el, categoryChips, activeCategory, matchesFilter, setCategory, sortPlaces, placeItem, leadCard, emptyState } from '../components.js';
import { startGps } from '../gps.js';

const RERENDER_AFTER_M = 15;

let root;
let title;
let sub;
let list;
let lastKey = '';
let lastPosition = null;

const stateKey = () => `${gps.active}|${gps.error}|${Boolean(gps.position)}`;

function mount(node) {
  root = node;
  title = el('h1', { class: 'title' });
  sub = el('span', { class: 'hint num' });
  list = el('div', { class: 'list' });
  root.append(el('div', { class: 'title-row' }, title, sub), categoryChips(), list);

  on('gps', () => {
    if (root.hidden) return;
    const moved = gps.position && lastPosition ? distance(gps.position, lastPosition) : Infinity;
    if (stateKey() !== lastKey || moved > RERENDER_AFTER_M) render();
  });
}

function content(places) {
  if (!getPlaces().length) {
    return [emptyState({ kind: 'pin', title: 'No places yet', text: 'Once places are added, they are listed here, closest first.' })];
  }
  if (!places.length) {
    return [emptyState({ kind: 'pin', title: 'Nothing in this category', text: 'Try another category, or see everything.', action: { label: 'Show all', onclick: () => setCategory('') } })];
  }
  if (!gps.position) {
    const blocked = gps.error === 'denied';
    const banner = el('div', { class: 'banner' },
      blocked ? 'Location is blocked. Allow it in your browser settings.' : gps.active ? 'Finding your location…' : 'Turn on location to sort by distance.',
      !gps.active && el('button', { class: 'btn btn--small', type: 'button', onclick: startGps }, blocked ? 'Try again' : 'Turn on'));
    return [banner, ...places.map((place) => placeItem(place))];
  }
  const [first, ...rest] = places;
  return [
    gps.position.accuracy > 100 && el('p', { class: 'hint' }, `Low GPS accuracy (±${Math.round(gps.position.accuracy)} m): distances are rough.`),
    leadCard(first),
    ...rest.map((place) => placeItem(place)),
  ];
}

function render() {
  lastKey = stateKey();
  lastPosition = gps.position;
  const places = sortPlaces(getPlaces().filter(matchesFilter));
  title.textContent = activeCategory() ? getCategory(activeCategory()).label : 'Nearby';
  sub.textContent = places.length ? `${places.length} ${places.length === 1 ? 'place' : 'places'} · ${gps.position ? 'nearest first' : 'A–Z'}` : '';
  list.replaceChildren(...content(places).filter(Boolean));
}

export default { id: 'nearby', label: 'Nearby', icon: 'near', tab: true, mount, render };

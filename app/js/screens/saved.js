// Saved: favorites and visited places, nearest first, each with a one-tap Walk.

import { on, emit, gps, isFav, isVisited, getPref, setPref } from '../store.js';
import { getPlaces } from '../data.js';
import { distance } from '../geo.js';
import { el, sortPlaces, placeItem, emptyState } from '../components.js';

const RERENDER_AFTER_M = 15;

const VIEWS = {
  favs: {
    label: 'Favorites',
    test: isFav,
    empty: { kind: 'heart', title: 'No favorites yet', text: 'Tap the heart on any place to keep it here, sorted by distance.' },
  },
  visited: {
    label: 'Visited',
    test: isVisited,
    empty: { kind: 'check', title: 'Nothing visited yet', text: "When you arrive somewhere, mark it visited and it's stamped here." },
  },
};

let root;
let lastPosition = null;

function render() {
  lastPosition = gps.position;
  const viewId = getPref('savedView', 'favs') in VIEWS ? getPref('savedView', 'favs') : 'favs';
  const view = VIEWS[viewId];
  const places = sortPlaces(getPlaces().filter((p) => view.test(p.id)));
  const count = (id) => getPlaces().filter((p) => VIEWS[id].test(p.id)).length;

  root.replaceChildren(...[
    el('h1', { class: 'title' }, 'Saved'),
    el('div', { class: 'segment', role: 'group', 'aria-label': 'List' },
      Object.entries(VIEWS).map(([id, v]) =>
        el('button', { type: 'button', 'aria-pressed': String(id === viewId), onclick: () => setPref('savedView', id) }, v.label, el('span', { class: 'num' }, String(count(id)))))),
    places.length && gps.position && el('p', { class: 'hint hint--tight' }, 'Nearest first'),
    places.length
      ? el('div', { class: 'list' }, places.map((place) => placeItem(place, { walk: true, showFav: viewId !== 'favs' })))
      : emptyState({ ...view.empty, action: { label: 'See nearby places', onclick: () => emit('go', 'nearby') } }),
  ].filter(Boolean));
}

function mount(node) {
  root = node;
  on('gps', () => {
    if (root.hidden) return;
    const moved = gps.position && lastPosition ? distance(gps.position, lastPosition) : Infinity;
    if (Boolean(gps.position) !== Boolean(lastPosition) || moved > RERENDER_AFTER_M) render();
  });
}

export default { id: 'saved', label: 'Saved', icon: 'heart', tab: true, mount, render };

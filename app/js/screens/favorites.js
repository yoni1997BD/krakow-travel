// Favorites screen: saved places, with a switch to the visited list.

import { emit, isFav, isVisited, getPref, setPref } from '../store.js';
import { getPlaces } from '../data.js';
import { el, placeCard, emptyState } from '../components.js';

const VIEWS = {
  favs: {
    label: 'Favorites',
    test: isFav,
    empty: { emoji: '💛', title: 'No favorites yet', text: 'Tap the heart on any place to keep it here.' },
  },
  visited: {
    label: 'Visited',
    test: isVisited,
    empty: { emoji: '✅', title: 'Nothing visited yet', text: 'Mark a place as visited and it lands here.' },
  },
};

function render(root) {
  const viewId = getPref('savedView', 'favs') in VIEWS ? getPref('savedView', 'favs') : 'favs';
  const view = VIEWS[viewId];
  const places = getPlaces().filter((p) => view.test(p.id));

  root.replaceChildren(
    el('h1', { class: 'hero hero--small' }, view.label, places.length ? el('span', { class: 'hero__count' }, ` ${places.length}`) : null),
    el('div', { class: 'segment', role: 'group', 'aria-label': 'List' },
      Object.entries(VIEWS).map(([id, v]) =>
        el('button', { type: 'button', 'aria-pressed': String(id === viewId), onclick: () => setPref('savedView', id) }, v.label))),
    el('div', { class: 'list' },
      places.length
        ? places.map(placeCard)
        : emptyState({ ...view.empty, action: { label: 'Open the map', onclick: () => emit('go', 'map') } })));
}

export default { id: 'favorites', label: 'Favorites', icon: 'heart', render };

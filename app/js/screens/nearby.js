// Nearby screen: places sorted by straight-line distance from the current GPS position.
// Real walking distance is only calculated when a route is requested (see routing.js).

import { on, gps, getPref, setPref } from '../store.js';
import { getPlaces } from '../data.js';
import { distance } from '../geo.js';
import { el, categoryChips, matchesFilter, placeCard, emptyState } from '../components.js';
import { startLocate } from '../map.js';

const RADII = [{ value: 500, label: '500 m' }, { value: 1000, label: '1 km' }, { value: 0, label: 'Any distance' }];
const RERENDER_AFTER_M = 15;

let root;
let radiusRow;
let list;
let lastKey = '';
let lastPosition = null;

function mount(node) {
  root = node;
  radiusRow = el('div', { class: 'segment', role: 'group', 'aria-label': 'Search radius' },
    RADII.map((r) => el('button', { type: 'button', 'data-radius': r.value, onclick: () => setPref('radius', r.value) }, r.label)));
  list = el('div', { class: 'list' });
  root.append(
    el('h1', { class: 'hero hero--small' }, 'Nearby'),
    radiusRow,
    categoryChips(),
    list);

  on('gps', () => {
    if (root.hidden) return;
    const key = `${gps.active}|${gps.error}|${Boolean(gps.position)}`;
    const moved = gps.position && lastPosition ? distance(gps.position, lastPosition) : Infinity;
    if (key !== lastKey || moved > RERENDER_AFTER_M) render();
  });
}

function content() {
  const places = getPlaces();
  if (!places.length) {
    return emptyState({ emoji: '🧭', title: 'No places yet', text: 'Once places are added, the closest ones show up here.' });
  }
  if (!gps.position) {
    if (gps.error === 'denied') {
      return emptyState({
        emoji: '🚫',
        title: 'Location is blocked',
        text: 'Allow location for this site in your browser settings, then try again.',
        action: { label: 'Try again', onclick: startLocate },
      });
    }
    if (gps.error) {
      return emptyState({
        emoji: '📡',
        title: 'No GPS signal',
        text: 'Still looking for your position. It usually works better outdoors.',
        action: gps.active ? null : { label: 'Try again', onclick: startLocate },
      });
    }
    if (gps.active) return emptyState({ emoji: '📡', title: 'Finding you…', text: 'Waiting for a GPS position.' });
    return emptyState({
      emoji: '📍',
      title: 'Where are you?',
      text: 'Turn on location to see what is closest to you.',
      action: { label: 'Use my location', onclick: startLocate },
    });
  }

  const radius = getPref('radius', 0);
  const filtered = places.filter(matchesFilter).map((place) => ({ place, metres: distance(gps.position, place) }));
  const inRange = filtered.filter((p) => !radius || p.metres <= radius).sort((a, b) => a.metres - b.metres);
  if (!inRange.length) {
    return emptyState({
      emoji: '🔍',
      title: radius ? `Nothing within ${RADII.find((r) => r.value === radius)?.label}` : 'Nothing matches',
      text: filtered.length ? 'Try a wider radius.' : 'Try another category.',
      action: filtered.length ? { label: 'Any distance', onclick: () => setPref('radius', 0) } : null,
    });
  }
  return [
    gps.position.accuracy > 100 && el('p', { class: 'hint' }, `Low GPS accuracy (±${Math.round(gps.position.accuracy)} m): distances are rough.`),
    el('p', { class: 'hint' }, 'Straight-line distance. Open a place for the walking route.'),
    ...inRange.map(({ place }) => placeCard(place)),
  ];
}

function render() {
  lastKey = `${gps.active}|${gps.error}|${Boolean(gps.position)}`;
  lastPosition = gps.position;
  const radius = getPref('radius', 0);
  for (const button of radiusRow.children) button.setAttribute('aria-pressed', String(Number(button.dataset.radius) === radius));
  list.replaceChildren(...[content()].flat().filter(Boolean));
}

export default { id: 'nearby', label: 'Nearby', icon: 'near', mount, render };

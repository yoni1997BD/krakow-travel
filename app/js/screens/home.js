// Home screen: greeting, shortcuts, saved-state counters and category tiles.

import { emit, isFav, isVisited } from '../store.js';
import { getPlaces, getCategories, getTrip, isDev } from '../data.js';
import { el, icon, categoryBadge, emptyState, setCategoryFilter } from '../components.js';

const DAY_MS = 86400000;
const go = (screenId) => emit('go', screenId);

/** "4 days to go" before the trip, "Day 2 / 5" during it, the date range otherwise. */
function tripChip({ start, end }) {
  const from = new Date(`${start}T00:00`);
  const to = new Date(`${end}T00:00`);
  const today = new Date().setHours(0, 0, 0, 0);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  const total = Math.round((to - from) / DAY_MS) + 1;
  const daysAway = Math.round((from - today) / DAY_MS);
  if (daysAway > 0) return [el('b', {}, String(daysAway)), daysAway === 1 ? ' day to go' : ' days to go'];
  if (today <= to) return [el('b', {}, `Day ${1 - daysAway}`), ` / ${total}`];
  const fmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
  return [fmt.formatRange(from, to)];
}

function render(root) {
  const places = getPlaces();
  const trip = getTrip();
  const chip = tripChip(trip);
  const stat = (value, label) => el('div', { class: 'stat' }, el('b', {}, String(value)), el('span', {}, label));

  root.replaceChildren(
    el('header', { class: 'topbar' },
      el('div', { class: 'brand' }, el('span', { class: 'brand__mark', html: icon('pin') }), trip.name.toLowerCase()),
      chip && el('span', { class: 'pill' }, chip)),

    el('h1', { class: 'hero' }, `${trip.name},`, el('br'), el('span', { class: 'hero__accent' }, "what's the plan?")),

    el('section', { class: 'card card--ink explore' },
      isDev && el('span', { class: 'sticker explore__sticker' }, 'TEST DATA'),
      el('div', { class: 'overline' }, el('span', {}, 'Explore'), el('span', {}, 'On foot')),
      el('p', { class: 'explore__text' }, "What's around me right now?"),
      el('div', { class: 'explore__actions' },
        el('button', { class: 'chip chip--dark', type: 'button', onclick: () => go('nearby') }, 'Near me'),
        el('button', { class: 'chip chip--dark', type: 'button', onclick: () => go('map') }, 'Open map'),
        el('button', { class: 'round-btn', type: 'button', 'aria-label': 'See nearby places', onclick: () => go('nearby'), html: icon('arrow') }))),

    el('div', { class: 'stats' },
      stat(places.length, 'places'),
      stat(places.filter((p) => isFav(p.id)).length, 'favorites'),
      stat(places.filter((p) => isVisited(p.id)).length, 'visited')),

    el('h2', { class: 'section-title' }, 'Categories'),
    el('div', { class: 'tiles' }, getCategories().map((category) => {
      const count = places.filter((p) => p.category === category.id).length;
      return el('button', { class: 'card tile', type: 'button', onclick: () => { setCategoryFilter([category.id]); go('map'); } },
        categoryBadge(category),
        el('span', { class: 'tile__label' }, category.label),
        el('span', { class: 'tile__count' }, count === 1 ? '1 place' : `${count} places`));
    })),

    !places.length && emptyState({
      emoji: '🗺️',
      sticker: 'coming soon',
      title: 'No places yet',
      text: 'Your spots will appear here once they are added. The map, GPS and walking routes already work.',
      action: { label: 'Open the map', onclick: () => go('map') },
    }),

    // Attribution and (once set in data/trip.json) the contact the routing service's terms ask for.
    el('p', { class: 'hint footnote' },
      'Map data © OpenStreetMap contributors · walking routes by FOSSGIS',
      trip.contact && ` · contact: ${trip.contact}`));
}

export default { id: 'home', label: 'Home', icon: 'home', render };

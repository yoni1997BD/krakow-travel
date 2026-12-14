// Home: what is closest right now, the way into Search (search bar and category tiles) and recently viewed places.

import { on, emit, gps, getRecent } from '../store.js';
import { getPlaces, getPlace, getCategories, getTrip, getEvents, inCategory, isDev } from '../data.js';
import { eventState } from '../hours.js';
import { distance, walkMinutes } from '../geo.js';
import { el, icon, categoryBadge, placeItem, placeMeta, sortPlaces, setCategory } from '../components.js';
import { startGps } from '../gps.js';
import { openSearch } from './search.js';
import { openFlights, nextFlight, flightLine } from '../flights.js';
import { loadItineraries, itineraryData, getItinerary, getItineraries, activeDay } from '../itineraries.js';
import { openRoutes, routeCard } from './routes.js';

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
  if (daysAway > 0) return [el('b', { class: 'num' }, String(daysAway)), daysAway === 1 ? ' day to go' : ' days to go'];
  if (today <= to) return [el('b', { class: 'num' }, `Day ${1 - daysAway}`), ` / ${total}`];
  return [new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).formatRange(from, to)];
}

/** The dark card: the closest place with a one-tap walk, or the reason there isn't one yet. */
function nowCard(places) {
  const card = (label, name, meta, actions, sticker) =>
    el('section', { class: 'now' },
      sticker && el('span', { class: 'sticker num' }, sticker),
      el('span', { class: 'now__label' }, label),
      name,
      meta && el('span', { class: 'now__meta' }, meta),
      actions && el('div', { class: 'now__actions' }, actions));
  const title = (text) => el('span', { class: 'now__name' }, text);

  if (!places.length) {
    return card('Explore on foot', title('No places yet'), 'Places you add will show up here, closest first.', null, isDev ? null : 'coming soon');
  }
  if (!gps.position) {
    const blocked = gps.error === 'denied';
    return card('Explore on foot',
      title(blocked ? 'Location is blocked' : gps.active ? 'Finding you…' : 'Where are you?'),
      blocked ? 'Allow location for this site in your browser settings, then try again.' : "Turn on location to see what's closest and how far it is.",
      !gps.active && el('button', { class: 'btn btn--marigold', type: 'button', onclick: startGps }, el('span', { html: icon('locate') }), blocked ? 'Try again' : 'Use my location'));
  }
  const nearest = sortPlaces(places)[0];
  return card('Closest to you right now',
    el('button', { class: 'now__place', type: 'button', onclick: () => emit('open-place', nearest) }, title(nearest.name), el('span', { class: 'now__meta' }, placeMeta(nearest))),
    null,
    [
      el('button', { class: 'btn btn--marigold', type: 'button', onclick: () => emit('walk', nearest) }, el('span', { html: icon('walk') }), 'Walk there'),
      el('button', { class: 'btn btn--dark', type: 'button', onclick: () => { setCategory(''); go('nearby'); } }, 'All nearby'),
    ],
    `${walkMinutes(distance(gps.position, nearest))} min away`);
}

/**
 * Romantic Winter Itineraries: a route already on the plan first, then the recommended route and the bad-weather
 * alternative, and the way to all 20. Nothing shows until the itineraries file has loaded (it loads with Home).
 */
function itinerarySection() {
  const data = itineraryData();
  if (!data) {
    loadItineraries().then((d) => d && !root.hidden && render());
    return [];
  }
  const planned = getItineraries().filter((it) => activeDay(it.id));
  const featured = [...new Set([...planned.map((it) => it.id), data.recommended, data.badWeather])].map(getItinerary).filter(Boolean);
  return [
    el('div', { class: 'section-head' }, el('h2', {}, 'Romantic Winter Itineraries'),
      el('button', { class: 'text-link', type: 'button', onclick: () => openRoutes() }, `All ${getItineraries().length}`)),
    el('div', { class: 'rlist rlist--home' }, featured.map((it) => routeCard(it, { compact: true }))),
    el('button', { class: 'tile tile--wide', type: 'button', onclick: () => openRoutes() },
      el('span', { class: 'badge', style: '--c:var(--marigold-tint)', html: icon('route') }),
      el('span', {}, el('b', {}, `See all ${getItineraries().length} itineraries`),
        el('span', { class: 'tile__count' }, 'Old Town, Wawel, Kazimierz, the river · each with its route on the map')),
      el('span', { class: 'tile__chev', html: icon('chev', 'i i--sm') })),
  ];
}

let root;
let lastKey = '';

/** Changes only when something Home shows would change, so GPS ticks don't rebuild the screen. */
const viewKey = () => {
  const nearest = gps.position && getPlaces().length ? sortPlaces(getPlaces())[0] : null;
  return [gps.active, gps.error, nearest?.id, nearest && walkMinutes(distance(gps.position, nearest))].join('|');
};

function render() {
  const places = getPlaces();
  const trip = getTrip();
  const chip = tripChip(trip);
  const recent = getRecent().map(getPlace).filter(Boolean).slice(0, 3);
  const upcoming = getEvents().filter((e) => eventState(e) !== 'ended').length;
  const flight = nextFlight();
  lastKey = viewKey();

  root.replaceChildren(...[
    el('header', { class: 'topbar' },
      el('div', { class: 'brand' }, el('span', { class: 'brand-mark', html: icon('pin') }), trip.name.toLowerCase()),
      isDev ? el('span', { class: 'pill pill--test' }, 'TEST DATA') : chip && el('span', { class: 'pill' }, chip)),

    el('h1', { class: 'hero' }, `${trip.name},`, el('br'), el('span', {}, "what's the plan?")),

    nowCard(places),

    el('button', { class: 'tile tile--wide', type: 'button', onclick: openFlights },
      el('span', { class: 'badge', style: '--c:var(--cobalt-tint)', html: icon('plane') }),
      el('span', {}, el('b', {}, 'Flights & boarding passes'),
        el('span', { class: 'tile__count num' }, flight ? flightLine(flight) : 'Enter your trip code once to unlock')),
      el('span', { class: 'tile__chev', html: icon('chev', 'i i--sm') })),

    ...itinerarySection(),

    el('button', { class: 'searchbar', type: 'button', onclick: () => openSearch({ focus: true }) },
      el('span', { html: icon('search') }), 'Search places, dishes, streets'),
    el('div', { class: 'tiles' }, getCategories().map((category) => {
      const count = places.filter((p) => inCategory(p, category.id)).length;
      return el('button', { class: 'tile', type: 'button', onclick: () => openSearch({ category: category.id }) },
        categoryBadge(category),
        el('span', {}, el('b', {}, category.label), el('span', { class: 'tile__count num' }, count === 1 ? '1 place' : `${count} places`)));
    })),

    upcoming > 0 && el('button', { class: 'tile tile--wide', type: 'button', onclick: () => openSearch({ events: true }) },
      el('span', { class: 'badge', style: '--c:var(--marigold)', html: icon('event') }),
      el('span', {}, el('b', {}, "What's on"), el('span', { class: 'tile__count num' }, `${upcoming} upcoming ${upcoming === 1 ? 'event' : 'events'} · concerts, parties, fairs`)),
      el('span', { class: 'tile__chev', html: icon('chev', 'i i--sm') })),

    recent.length && el('div', { class: 'section-head' }, el('h2', {}, 'Recently viewed')),
    recent.length && el('div', { class: 'list' }, recent.map((place) => placeItem(place))),

    // Attribution and the contact the routing service's terms ask for (data/trip.json).
    el('p', { class: 'footnote' },
      'Map by OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors · walking routes by FOSSGIS',
      trip.contact && ` · contact: ${trip.contact}`),
  ].filter(Boolean));
}

function mount(node) {
  root = node;
  on('gps', () => !root.hidden && viewKey() !== lastKey && render());
}

export default { id: 'home', label: 'Home', icon: 'home', tab: true, mount, render };

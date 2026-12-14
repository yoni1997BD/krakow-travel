// Romantic Winter Itineraries: the list of all 20 routes and one route's page (its day, stops, walks, return home).
// Opened from Home; it has no tab. "Show on map" / "Start Exploring" load the route into a trip day's plan
// (itineraries.js), so everything after that is the plan's own map, timeline and navigation.

import { on, emit } from '../store.js';
import { getPlace } from '../data.js';
import { fmtDistance, fmtDuration } from '../geo.js';
import { el, icon } from '../components.js';
import { thumbUrl, photoUrl } from '../gallery.js';
import { tripDays, dayLabel } from '../plan.js';
import { stayPlace, setupStay } from '../stay.js';
import { loadItineraries, itineraryData, getItineraries, getItinerary, routeTitle, itineraryDay, activeDay, progress,
  startItinerary, putItinerary, removeItinerary, homeLegs, walkTotals, taxiEstimate } from '../itineraries.js';

let root;
let current = null; // the route shown, or null for the list
let sort = 'best';
let day = null; // the day chosen on a route's page (default: itineraryDay())
let forPlan = false; // opened from a day's page on the Plan tab: adding a route returns there instead of opening the map

/** Opens the list, or one route's page. From the Plan tab, `day` is the day being planned and `toPlan` sends the route back there. */
export function openRoutes(id = null, { day: chosen = null, toPlan = false } = {}) {
  current = id;
  day = chosen;
  forPlan = toPlan;
  emit('go', 'routes');
  root.scrollTop = 0;
}

const photoOf = (it) => {
  const place = [it.photo, ...it.stops.map((s) => s.placeId)].map(getPlace).find((p) => photoUrl(p?.photos[0]?.src));
  return place ? thumbUrl(place.photos[0].src) : null;
};

const hm = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** "About 11 h" from the first planned time to the walk home (or the taxi) at the end. */
function span(it, totals) {
  const back = it.finish === 'taxi' ? 0 : (totals.back?.seconds ?? 0) / 60;
  const end = mins(it.endsAt) + back;
  return { end: hm(end), hours: Math.round(((end - mins(it.start)) / 60) * 2) / 2 };
}

const badges = (it) => {
  const data = itineraryData();
  const p = progress(it.id);
  return [
    it.id === data.recommended && el('span', { class: 'rtag rtag--best' }, el('span', { html: icon('star', 'i i--xs') }), 'Recommended'),
    it.id === data.badWeather && el('span', { class: 'rtag rtag--rain' }, 'Bad-weather pick'),
    p.day && el('span', { class: 'rtag rtag--on' }, `On ${dayLabel(p.day)}${p.done ? ` · ${p.done}/${p.total} done` : ''}`),
  ].filter(Boolean);
};

/** One route as a card: photo, number, name, the short description and its key figures. */
export function routeCard(it, { compact = false } = {}) {
  const totals = walkTotals(it);
  const src = photoOf(it);
  const required = it.stops.filter((s) => !s.optional).length;
  return el('button', { class: `rcard${compact ? ' rcard--compact' : ''}`, type: 'button', onclick: () => (compact ? openRoutes(it.id) : openRoutes(it.id, { day, toPlan: forPlan })), 'aria-label': `${routeTitle(it)}: ${it.name}` },
    el('span', { class: 'rcard__img' },
      src && el('img', { src, alt: '', loading: 'lazy', decoding: 'async', width: 720, height: 540, onerror: (e) => e.target.remove() }),
      el('span', { class: 'rcard__n num' }, String(it.n))),
    el('span', { class: 'rcard__body' },
      el('span', { class: 'rcard__tags' }, badges(it)),
      el('b', { class: 'rcard__name' }, it.name),
      !compact && el('span', { class: 'rcard__short' }, it.short),
      el('span', { class: 'rcard__facts num' },
        el('span', { class: 'rcard__score' }, `${it.score}/100`),
        [`#${it.rank} of 20`, `${fmtDistance(totals.metres)}${totals.withHome ? '' : ' between stops'}`, `~${span(it, totals).hours} h`,
          `${required}${it.stops.length > required ? ` + ${it.stops.length - required} optional` : ''} stops`, `from ${it.start}`].map((t) => el('span', {}, t)))));
}

const SORTS = {
  best: ['Best overall', (a, b) => a.rank - b.rank],
  romantic: ['Most romantic', (a, b) => b.scores.romance - a.scores.romance || a.rank - b.rank],
  christmas: ['Christmas', (a, b) => b.scores.christmas - a.scores.christmas || a.rank - b.rank],
  cold: ['Cold weather', (a, b) => b.scores.comfort - a.scores.comfort || a.rank - b.rank],
  relaxed: ['Least walking', (a, b) => a.walk.metres - b.walk.metres],
  number: ['Route number', (a, b) => a.n - b.n],
};

function backBar(label, onclick) {
  return el('button', { class: 'backbar', type: 'button', onclick }, el('span', { html: icon('back', 'i i--sm') }), label);
}

function renderList() {
  const data = itineraryData();
  const list = [...getItineraries()].sort(SORTS[sort][1]);
  root.replaceChildren(
    forPlan ? backBar(`Plan · ${dayLabel(day)}`, () => emit('go', 'plan')) : backBar('Home', () => emit('go', 'home')),
    el('div', { class: 'title-row' }, el('h1', { class: 'title' }, 'Romantic Winter Itineraries')),
    el('p', { class: 'hint hint--tight' }, forPlan ? `${list.length} ready-made days, each from your stay and back. Pick one to put it on ${dayLabel(day, true)}; you can change its stops afterwards.`
      : `${list.length} romantic days for ${dayLabel(data.date, true)}, each from your stay and back. Pick one to see it on the map and start.`),
    el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Sort' }, Object.entries(SORTS).map(([id, [label]]) =>
      el('button', { class: 'chip', type: 'button', 'aria-pressed': String(id === sort), onclick: () => { sort = id; render(); } }, label))),
    el('div', { class: 'rlist' }, list.map((it) => routeCard(it))),
    el('p', { class: 'footnote' }, `Scores are the research's own assessment (out of 100), not measurements. Walking routes: OSRM, checked with Valhalla · verified ${data.verified}.`));
}

/** One walk between two stops, as the route's page lists it. */
const walkLine = (w) => w && el('div', { class: 'rwalk num' }, el('span', { html: icon('walk', 'i i--sm') }), `${fmtDuration(w.seconds)} · ${fmtDistance(w.metres)}`);

function scheduleRows(it, totals, taxi) {
  const rows = [];
  for (const item of it.schedule) {
    if (item.kind === 'meal') {
      rows.push(el('div', { class: 'rrow rrow--meal' }, el('span', { class: 'rrow__t num' }, item.t),
        el('span', { class: 'rrow__body' }, el('b', {}, item.label), el('span', {}, item.text))));
      continue;
    }
    const stops = item.stops.map((i) => it.stops[i]);
    rows.push(el('div', { class: `rrow${item.optional ? ' is-optional' : ''}` },
      el('span', { class: 'rrow__t num' }, item.t),
      el('span', { class: 'rrow__body' },
        el('span', { class: 'rrow__head' }, el('span', { class: 'rrow__n num' }, String(item.n)), el('b', {}, item.title), item.optional && el('span', { class: 'rtag' }, 'Optional')),
        item.via && el('span', { class: 'rrow__via' }, el('span', { html: icon('route', 'i i--xs') }), item.via),
        el('span', { class: 'rrow__text' }, item.text),
        el('span', { class: 'rrow__places' }, stops.map((s) => {
          const place = getPlace(s.placeId);
          return place && el('button', { class: 'rplace', type: 'button', onclick: () => emit('open-place', place) },
            el('span', { class: 'num' }, s.time), place.name, el('span', { html: icon('chev', 'i i--xs') }));
        })),
        ...stops.map((s) => walkLine(s.walk)).filter(Boolean).slice(-1))));
  }
  const last = getPlace(it.stops.at(-1).placeId);
  rows.push(it.finish === 'taxi'
    ? el('div', { class: 'rrow rrow--end' }, el('span', { class: 'rrow__t num' }, it.endsAt),
      el('span', { class: 'rrow__body' }, el('b', {}, 'Taxi home'), el('span', {}, `Pickup: ${last?.name ?? 'the last stop'}${last?.address ? `, ${last.address}` : ''}.`),
        taxi, el('span', { class: 'hint' }, 'Not part of the walk: the route ends here because walking back would retrace it.')))
    : el('div', { class: 'rrow rrow--end' }, el('span', { class: 'rrow__t num' }, it.endsAt),
      el('span', { class: 'rrow__body' }, el('b', {}, 'Walk home'),
        el('span', {}, totals.back ? `${fmtDuration(totals.back.seconds)} · ${fmtDistance(totals.back.metres)} from ${last?.name ?? 'the last stop'}${totals.estimated ? ' (estimate)' : ''}` : stayPlace() ? 'Calculating…' : 'Set up your stay to see the walk home.'))));
  return rows;
}

function renderRoute(it) {
  const data = itineraryData();
  const totals = walkTotals(it);
  const { end, hours } = span(it, totals);
  const chosen = day ?? activeDay(it.id) ?? itineraryDay();
  const on = activeDay(it.id);
  const p = progress(it.id);
  const src = photoOf(it);
  const required = it.stops.filter((s) => !s.optional).length;
  const taxiText = el('span', { class: 'num' }, stayPlace() ? 'Estimating the taxi ride…' : 'Set up your stay to estimate the taxi ride.');
  if (it.finish === 'taxi') taxiEstimate(it).then((t) => { taxiText.textContent = t ? `≈ ${fmtDistance(t.metres)} · ${fmtDuration(t.seconds)} by car` : 'Taxi estimate unavailable right now.'; });
  const fact = (value, caption) => el('div', {}, el('b', { class: 'num' }, value), el('span', {}, caption));
  const bar = (key, label) => {
    const max = data.scoring[key];
    return el('div', { class: 'rbar' }, el('span', {}, label), el('span', { class: 'rbar__track' }, el('i', { style: `width:${(100 * it.scores[key]) / max}%` })), el('b', { class: 'num' }, `${it.scores[key]}/${max}`));
  };

  root.replaceChildren(...[
    backBar('All itineraries', () => { current = null; render(); root.scrollTop = 0; }),
    el('figure', { class: 'rhero' }, src && el('img', { src, alt: '', decoding: 'async', onerror: (e) => e.target.remove() }), el('span', { class: 'rhero__n num' }, String(it.n))),
    el('div', { class: 'rhead' },
      el('span', { class: 'kicker' }, `${routeTitle(it)} · ${it.theme}`),
      el('h1', { class: 'title' }, it.name),
      el('span', { class: 'rcard__tags' }, badges(it), el('span', { class: 'rtag rtag--score num' }, `${it.score}/100 · #${it.rank} of 20`))),
    el('p', { class: 'rlead' }, it.short),
    el('div', { class: 'callout' }, el('b', {}, 'Why couples love it: '), it.special),
    el('div', { class: 'facts rfacts' },
      fact(`${totals.withHome ? '' : '+'}${fmtDistance(totals.metres)}`, totals.withHome ? 'walking, from and to your stay' : 'walking between stops'),
      fact(fmtDuration(totals.seconds), 'on foot'),
      fact(`${required}${it.stops.length > required ? ` + ${it.stops.length - required}` : ''}`, it.stops.length > required ? 'stops + optional' : 'stops'),
      fact(`${it.start}–${end}`, `about ${hours} h`)),
    !stayPlace() && el('button', { class: 'banner', type: 'button', onclick: setupStay }, 'Set up your stay to add the walks from and back to it.'),
    el('div', { class: 'rday' },
      el('span', { class: 'hint' }, on ? `On your plan for ${dayLabel(on, true)}${p.total ? ` · ${p.done} of ${p.total} done` : ''}` : 'Put it on'),
      !on && el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Day' }, tripDays().map((d) =>
        el('button', { class: 'chip', type: 'button', 'aria-pressed': String(d === chosen), onclick: () => { day = d; render(); } }, dayLabel(d))))),
    el('div', { class: 'ractions' },
      // From a day's page the route goes onto that day and you are back on the Plan tab; from Home it opens on the map.
      forPlan && !on
        ? el('button', { class: 'btn btn--primary', type: 'button', onclick: () => putItinerary(it, chosen).then(() => emit('go', 'plan')) }, el('span', { html: icon('plan') }), `Add to ${dayLabel(chosen)}`)
        : el('button', { class: 'btn btn--primary', type: 'button', onclick: () => startItinerary(it, { date: chosen }) }, el('span', { html: icon('map') }), on ? 'Open on the map' : 'Show on map'),
      el('button', { class: 'btn', type: 'button', onclick: () => startItinerary(it, { date: chosen, walk: true }) }, el('span', { html: icon('walk') }), p.done ? 'Continue' : 'Start Exploring')),
    on && el('button', { class: 'text-link', type: 'button', onclick: () => { removeItinerary(on); render(); } }, el('span', { html: icon('close', 'i i--sm') }), `Remove from ${dayLabel(on)} (progress is kept)`),
    el('div', { class: 'section-head' }, el('h2', {}, 'Highlights')),
    el('ul', { class: 'rhigh' }, it.highlights.map((h) => el('li', {}, h))),
    el('div', { class: 'section-head' }, el('h2', {}, 'The day'), el('span', { class: 'hint' }, 'arrival times · walks')),
    el('div', { class: 'rsched' }, scheduleRows(it, totals, taxiText)),
    el('div', { class: 'callout callout--rain' }, el('b', {}, 'If the weather turns: '), it.weather),
    el('div', { class: 'callout' }, el('b', {}, 'Tickets: '), it.cost),
    el('div', { class: 'section-head' }, el('h2', {}, 'Score'), el('span', { class: 'hint num' }, `${it.score}/100`)),
    el('div', { class: 'rbars' }, Object.entries(data.scoringLabels).map(([key, label]) => bar(key, label))),
    el('p', { class: 'footnote' }, `${it.basis} Hours checked for ${dayLabel(data.date, true)}; small shops can change theirs, so call ahead when it matters.`),
  ].filter(Boolean));
}

function render() {
  if (!root || root.hidden) return;
  const data = itineraryData();
  if (!data) {
    root.replaceChildren(backBar('Home', () => emit('go', 'home')), el('p', { class: 'hint' }, 'Loading itineraries…'));
    loadItineraries().then((d) => (d ? render() : root.replaceChildren(backBar('Home', () => emit('go', 'home')),
      el('p', { class: 'hint' }, "The itineraries couldn't be loaded. Check your connection and try again."))));
    return;
  }
  // The walks from and back to the stay are worked out once per stay on the phone; the page updates when they arrive.
  const stay = stayPlace();
  const tag = stay ? `${stay.lat},${stay.lng}` : '';
  if (tag && tag !== askedFor) {
    askedFor = tag;
    homeLegs().then((h) => h && !root.hidden && render()).catch(() => {});
  }
  const it = current && getItinerary(current);
  if (it) renderRoute(it);
  else renderList();
}

let askedFor = '';
function mount(node) {
  root = node;
  on('plan', () => !root.hidden && render());
}

export default { id: 'routes', label: 'Itineraries', icon: 'route', under: 'home', mount, render };

// Plan: one itinerary per trip day. Pick a day, choose where it starts and ends (home by default), add places from
// Search, order them (drag, or Optimize route), give them a time, see the real walking legs between them, and start
// exploring. Progress (arrived, done, skipped) is kept per stop. The ordered list (`timeline`) is also what the
// itinerary sheet on the map shows, in a compact form.

import { emit, gps, getPref, setPref } from '../store.js';
import { getPlace, getCategory } from '../data.js';
import { fmtDistance, fmtDuration } from '../geo.js';
import { el, icon, categoryBadge, kindLabel, emptyState, toast, sheetDialog } from '../components.js';
import { openSearch } from './search.js';
import { tripDays, dayLabel, defaultDay, getStops, addStop, removeWithUndo, moveStop, setStopTime, setStopStatus, nextStop, legsOf, ensureLegs, dayTotals, setPlanDay, navigateTo, completeStop, skipStop,
  dayOpts, setDayOpt, endpoint, select, selectedStop, selectedLeg, openOptimize, undoOptimize, resetDay, restoreDay } from '../plan.js';
import { getStay, setupStay, openStay } from '../stay.js';
import { startGps } from '../gps.js';
import { getItinerary, routeTitle, removeItinerary } from '../itineraries.js';
import { openRoutes } from './routes.js';

let root;

const currentDay = () => (tripDays().includes(getPref('planView')) ? getPref('planView') : defaultDay());

function addPlace(date) {
  openSearch({ pick: (place) => { addStop(date, place.id); toast(`Added to ${dayLabel(date)}`); }, pickLabel: `Add to ${dayLabel(date)}` });
}

const iconButton = (name, label, onclick, { disabled = false, pressed = null } = {}) =>
  el('button', { class: 'stop__btn', type: 'button', 'aria-label': label, disabled, 'aria-pressed': pressed == null ? null : String(pressed), onclick, html: icon(name, 'i i--sm') });

/** One walking segment: the real route once it is known, an estimate (said so) while it isn't. In the map sheet a tap selects it on the map. */
function legRow(leg, compact) {
  if (leg.ride) return el('div', { class: 'leg leg--ride' }, el('span', { html: icon('route', 'i i--sm') }), leg.ride);
  const text = leg.exact ? `${fmtDistance(leg.metres)} · ${fmtDuration(leg.seconds)} walk`
    : leg.failed ? `≈ ${fmtDistance(leg.metres)} · walking route unavailable`
    : 'Calculating walking route…';
  const content = [el('span', { html: icon('walk', 'i i--sm') }), text];
  return compact
    ? el('button', { class: 'leg num', type: 'button', 'aria-pressed': String(selectedLeg() === leg.key), onclick: () => select({ leg: leg.key }, { show: true }) }, content)
    : el('div', { class: 'leg num' }, content);
}

/** Where the day starts or ends. A tap changes it for this day only. */
function endRow(date, which) {
  const isStart = which === 'start';
  const value = dayOpts(date)[which];
  const point = endpoint(date, which);
  const [iconName, title, note] = value === 'home' ? ['home', point?.name ?? 'Home', point ? (isStart ? 'Start · home' : 'Return home') : 'Set up your stay to plan from home']
    : value === 'gps' ? ['locate', 'My current location', point ? 'Start' : gps.position ? 'Outside the trip area · planned from the first stop' : 'Start · waiting for your location']
    : value === 'first' ? ['walk', 'Starts at the first stop', 'No walk from home']
    : value === 'last' && !isStart && dayOpts(date).taxi ? ['flag', 'Taxi home from the last stop', 'Recommended by this route · not part of the walk']
    : value === 'last' ? ['flag', 'Ends at the last stop', 'No walk back']
    : [isStart ? 'walk' : 'flag', point?.name ?? 'Place no longer in the app', isStart ? 'Start' : 'Finish'];
  return el('button', { class: `item plan-end plan-end--${which}${point?.kind === 'home' ? ' is-home' : ''}`, type: 'button', 'aria-label': `${isStart ? 'Start' : 'End'} of the day: ${title}. Change`, onclick: () => choosePoint(date, which) },
    el('span', { class: 'plan-end__icon', html: icon(iconName) }),
    el('span', { class: 'item__body' },
      el('span', { class: 'item__name' }, el('span', {}, title)),
      el('span', { class: 'item__meta' }, note)),
    el('span', { class: 'plan-end__go', html: icon('chev', 'i i--sm') }));
}

/** The sheet that sets one day's start or end: home (the default), my location, the first / last stop, or any place in the app. */
function choosePoint(date, which) {
  const isStart = which === 'start';
  const stay = getStay();
  const current = dayOpts(date)[which];
  const home = stay?.name || 'your stay';
  const options = isStart
    ? [['home', `Home · ${home}`, stay ? stay.address : 'Not set up yet: tap to add your stay'], ['gps', 'My current location', 'Where you are when you look at the plan'], ['first', 'First planned stop', 'The day begins at stop 1'], ['place', 'Custom location', 'Any place in the app']]
    : [['home', `Return home · ${home}`, stay ? stay.address : 'Not set up yet: tap to add your stay'], ['last', 'End at the last planned stop', 'No walk back'], ['place', 'Custom location', 'Any place in the app']];
  const pick = (id) => {
    dialog.close();
    if (id === 'place') {
      return openSearch({
        pick: (place) => { setDayOpt(date, which, `place:${place.id}`); toast(`${dayLabel(date)} ${isStart ? 'starts' : 'ends'} at ${place.name}`); emit('go', 'plan'); },
        pickLabel: isStart ? 'Pick the start' : 'Pick the finish',
        pickHint: `Tap the place where ${dayLabel(date)} ${isStart ? 'starts' : 'ends'}.`,
      });
    }
    setDayOpt(date, which, id);
    if (id === 'home' && !stay) setupStay();
    if (id === 'gps') startGps(); // inside the tap, so the phone can ask for permission
  };
  const dialog = sheetDialog({
    title: isStart ? `Start of ${dayLabel(date)}` : `End of ${dayLabel(date)}`,
    body: el('div', { class: 'list' }, options.map(([id, title, text]) =>
      el('button', { class: 'check-row', type: 'button', 'aria-pressed': String(id === 'place' ? current.startsWith('place:') : current === id), onclick: () => pick(id) },
        el('span', { class: 'box', html: icon('check') }),
        el('span', {}, el('b', {}, title), el('small', {}, text))))),
  });
}

/** One stop. Plan tab: the row opens the place and has its own actions. Map sheet (`compact`): the row selects the stop on the map. */
function stopRow(date, stop, index, next, compact) {
  const place = getPlace(stop.placeId);
  const isSelected = compact && selectedStop() === stop.id;
  const row = el('div', { class: `item stop is-${stop.status}${stop === next ? ' is-next' : ''}${isSelected ? ' is-selected' : ''}${stop.optional ? ' is-optional' : ''}`, 'data-id': stop.id });
  if (!place) { // the place left the dataset; the stop stays visible so nothing silently disappears
    row.append(el('div', { class: 'item__main' }, el('span', { class: 'stop__n num' }, String(index + 1)),
      el('span', { class: 'item__body' }, el('span', { class: 'item__name' }, el('span', {}, 'Place no longer in the app')))),
    iconButton('close', 'Remove', () => removeWithUndo(date, stop)));
    return row;
  }
  const meta = [stop.optional && 'Optional', kindLabel(place), stop.time && `planned ${stop.time}`, stop.locked && 'kept in place', stop.status === 'arrived' && 'arrived', stop.status === 'skipped' && 'skipped'].filter(Boolean).join(' · ');
  const done = stop.status === 'done';
  const skipped = stop.status === 'skipped';
  // Reordering without dragging: focus the handle and use the arrow keys.
  const nudge = (e) => {
    const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : null;
    if (to == null) return;
    e.preventDefault();
    moveStop(date, stop.id, to);
    [...document.querySelectorAll(`.stop[data-id="${stop.id}"] .stop__drag`)].find((handle) => handle.offsetParent)?.focus(); // the list was rebuilt
  };
  row.append(...[
    el('button', { class: 'item__main', type: 'button', 'aria-pressed': compact ? String(isSelected) : null, onclick: () => (compact ? select({ stop: stop.id }, { show: true }) : emit('open-place', place)) },
      el('span', { class: 'stop__n num' }, done ? el('span', { html: icon('check', 'i i--xs') }) : String(index + 1)),
      !compact && categoryBadge(getCategory(place.category)),
      el('span', { class: 'item__body' },
        el('span', { class: 'item__name' }, el('span', {}, place.name)),
        el('span', { class: 'item__meta num' }, meta))),
    el('button', { class: 'stop__drag', type: 'button', 'aria-label': `Reorder ${place.name}: drag, or use the arrow keys`, onkeydown: nudge, html: icon('drag') }),
    !compact && el('div', { class: 'stop__actions' },
      el('input', { type: 'time', class: 'stop__time num', value: stop.time ?? '', 'aria-label': 'Planned arrival time', onchange: (e) => setStopTime(date, stop.id, e.target.value) }),
      iconButton('walk', 'Walk to this stop', () => { setPlanDay(date); navigateTo(stop); }),
      iconButton('check', done ? 'Mark as not done' : 'Complete stop', () => (done ? setStopStatus(date, stop.id, 'pending') : completeStop(stop.id)), { pressed: done }),
      iconButton('skip', skipped ? 'Unskip' : 'Skip stop', () => (skipped ? setStopStatus(date, stop.id, 'pending') : skipStop(stop.id)), { pressed: skipped }),
      iconButton('close', 'Remove from plan', () => removeWithUndo(date, stop))),
  ].filter(Boolean));
  return row;
}

/**
 * Drag a stop by its handle. Legs hide while reordering; the new order is saved once, on release, and everything that
 * shows it (numbers, the route, its arrows and labels, the totals) follows from that one change.
 * ponytail: the list does not scroll by itself while you drag near its edge; add that if days outgrow the screen.
 */
function enableDrag(list, date) {
  let dragging = null;
  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.stop__drag');
    if (!handle || dragging) return;
    dragging = handle.closest('.stop');
    dragging.classList.add('is-dragging');
    list.classList.add('is-reordering');
    list.setPointerCapture(e.pointerId); // on the list, not the handle: the row is re-inserted as it moves, which would drop a mouse's capture
    e.preventDefault();
  });
  list.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rows = [...list.querySelectorAll('.stop')];
    const after = rows.find((r) => { const b = r.getBoundingClientRect(); return r !== dragging && e.clientY < b.top + b.height / 2; });
    const before = after ?? list.querySelector('.plan-end--end'); // past the last stop: just above the day's end
    const current = rows[rows.indexOf(dragging) + 1] ?? list.querySelector('.plan-end--end');
    if (before !== current) list.insertBefore(dragging, before);
  });
  const finish = () => {
    if (!dragging) return;
    const row = dragging;
    dragging = null;
    row.classList.remove('is-dragging');
    list.classList.remove('is-reordering');
    const index = [...list.querySelectorAll('.stop')].indexOf(row);
    const before = getStops(date).findIndex((s) => s.id === row.dataset.id);
    if (index !== before) moveStop(date, row.dataset.id, index); // saves and re-renders (legs come back in the new order)
    else emit('plan-legs'); // nothing moved: redraw anything that waited for the drag to end
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
  list.addEventListener('lostpointercapture', finish);
}

/**
 * The day as one ordered timeline: start, walk, stop 1, walk, stop 2, …, walk, end. A skipped stop keeps its row but
 * the walk passes it by. `compact` is the form the itinerary sheet on the map uses.
 */
export function timeline(date, { compact = false } = {}) {
  const stops = getStops(date);
  const next = nextStop(date);
  const legs = legsOf(date);
  const walkFrom = (stop) => { const leg = legs.find((l) => l.from === stop); return leg && legRow(leg, compact); };
  const first = legs.find((l) => !l.from);
  const list = el('div', { class: `list list--plan${compact ? ' list--compact' : ''}` },
    endRow(date, 'start'),
    first && legRow(first, compact),
    stops.flatMap((stop, i) => [stopRow(date, stop, i, next, compact), walkFrom(stop)]),
    endRow(date, 'end'));
  enableDrag(list, date);
  return list;
}

function fact(value, caption) {
  return el('div', {}, el('b', { class: 'num' }, value), el('span', {}, caption));
}

function summary(date, stops, next) {
  const totals = dayTotals(date);
  const done = stops.filter((s) => s.status === 'done').length;
  const started = done > 0 || next !== stops[0];
  return el('section', { class: 'plan-sum' },
    el('div', { class: 'facts' },
      fact(`${totals.complete ? '' : '≈ '}${fmtDistance(totals.metres)}`, 'walking'),
      fact(fmtDuration(totals.seconds), totals.complete ? 'on foot' : 'estimated'),
      fact(`${done}/${stops.length}`, 'done')),
    el('div', { class: 'plan-sum__actions' },
      next && el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { setPlanDay(date); navigateTo(next); } }, el('span', { html: icon('walk') }), started ? 'Walk to next stop' : 'Start Exploring'),
      el('button', { class: 'btn', type: 'button', onclick: () => { setPlanDay(date); emit('go', 'map'); } }, el('span', { html: icon('route', 'i i--sm') }), 'View route'),
      el('button', { class: 'btn', type: 'button', onclick: () => openOptimize(date) }, el('span', { html: icon('swap', 'i i--sm') }), 'Optimize route')),
    dayOpts(date).undo && el('button', { class: 'text-link plan-sum__undo', type: 'button', onclick: () => undoOptimize(date) }, 'Undo optimization'));
}

/** A day loaded from a romantic itinerary says so, links back to the route's page and can take it off again. */
function itinBanner(date) {
  const id = dayOpts(date).itin;
  if (!id) return null;
  const it = getItinerary(id);
  return el('div', { class: 'banner banner--route' },
    el('span', {}, el('b', {}, it ? routeTitle(it) : 'Romantic itinerary'), it ? ` · ${it.name}` : ''),
    el('button', { class: 'btn btn--small', type: 'button', onclick: () => openRoutes(id) }, 'Details'),
    el('button', { class: 'btn btn--small', type: 'button', onclick: () => removeItinerary(date) }, 'Remove'));
}

/** Reset this day: asks first, then clears the day's stops, settings and itinerary, with Undo. Other days are never touched. */
function confirmReset(date) {
  const stops = getStops(date);
  const itin = dayOpts(date).itin && getItinerary(dayOpts(date).itin);
  const what = [stops.length && `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}`, itin && `${routeTitle(itin)} (its progress)`, 'the start and end settings'].filter(Boolean);
  const reset = el('button', { class: 'btn btn--primary btn--danger', type: 'button', onclick: () => {
    dialog.close();
    const snapshot = resetDay(date);
    toast(`${dayLabel(date)} reset`, { undo: () => restoreDay(date, snapshot) });
  } }, 'Reset day');
  const dialog = sheetDialog({
    title: `Reset ${dayLabel(date)}?`,
    body: el('p', { class: 'hint' }, `This removes ${what.join(', ')} from ${dayLabel(date, true)}. Other days are not affected. You can undo for a few seconds afterwards.`),
    actions: [el('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Cancel'), reset],
  });
}

function stayRow() {
  const stay = getStay();
  return el('div', { class: 'item stay-row' },
    el('button', { class: 'item__main', type: 'button', onclick: stay ? openStay : setupStay },
      categoryBadge(getCategory('stay')),
      el('span', { class: 'item__body' },
        el('span', { class: 'item__name' }, el('span', {}, stay ? stay.name || 'Your stay' : 'Set up your stay')),
        el('span', { class: 'item__meta' }, stay ? stay.address : 'Your accommodation, saved on this phone only'))),
    stay && el('button', { class: 'item__walk', type: 'button', 'aria-label': 'Edit your stay', onclick: setupStay, html: icon('chev') }));
}

function render() {
  const date = currentDay();
  const stops = getStops(date);
  const next = nextStop(date);
  ensureLegs(date);
  const hint = [stops.length && `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}`, dayTotals(date).returnsHome && 'returns home'].filter(Boolean).join(' · ');
  const pickRoute = () => openRoutes(null, { day: date, toPlan: true });
  const hasOwn = stops.length > 0 || dayOpts(date).itin || dayOpts(date).start !== 'home' || dayOpts(date).end !== 'home';

  root.replaceChildren(...[
    el('h1', { class: 'title' }, 'Plan'),
    el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Day' }, tripDays().map((d) => {
      const n = getStops(d).length;
      return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(d === date), onclick: () => setPref('planView', d) },
        dayLabel(d), n ? el('span', { class: 'chip__count num' }, String(n)) : null);
    })),
    // Each day is its own page: everything below is this day only.
    el('div', { class: 'section-head plan-day' }, el('h2', {}, dayLabel(date, true)), el('span', { class: 'hint num' }, hint)),
    itinBanner(date),
    stops.length ? summary(date, stops, next) : emptyState({
      kind: 'pin',
      stampLabel: dayLabel(date).toUpperCase(),
      title: 'Nothing planned yet',
      text: 'Add places in the order you want to visit them, or start from a ready-made romantic itinerary.',
      action: { label: 'Add a place', onclick: () => addPlace(date) },
    }),
    !stops.length && el('button', { class: 'btn add-stop add-stop--route', type: 'button', onclick: pickRoute }, el('span', { html: icon('route', 'i i--sm') }), 'Use a romantic itinerary'),
    stops.length && timeline(date),
    stops.length && el('div', { class: 'plan-add' },
      el('button', { class: 'btn add-stop', type: 'button', onclick: () => addPlace(date) }, el('span', { html: icon('plus') }), 'Add a place'),
      !dayOpts(date).itin && el('button', { class: 'btn add-stop', type: 'button', onclick: pickRoute }, el('span', { html: icon('route', 'i i--sm') }), 'Romantic itinerary')),
    hasOwn && el('button', { class: 'text-link text-link--danger plan-reset', type: 'button', onclick: () => confirmReset(date) }, el('span', { html: icon('close', 'i i--sm') }), `Reset ${dayLabel(date)}`),
    el('div', { class: 'section-head' }, el('h2', {}, 'Stay')),
    stayRow(),
  ].filter(Boolean));
}

function mount(node) {
  root = node;
}

export default { id: 'plan', label: 'Plan', icon: 'plan', tab: true, mount, render };

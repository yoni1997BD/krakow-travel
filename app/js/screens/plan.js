// Plan: one itinerary per trip day. Pick a day, add places from Search, order them (drag or arrows), give them a time,
// see the real walking legs between them, and start walking. Progress (arrived, done, skipped) is kept per stop.

import { emit, getPref, setPref } from '../store.js';
import { getPlace, getCategory } from '../data.js';
import { distance, fmtDistance, fmtDuration } from '../geo.js';
import { el, icon, categoryBadge, kindLabel, emptyState, toast } from '../components.js';
import { openSearch } from './search.js';
import { tripDays, dayLabel, defaultDay, getStops, addStop, removeStop, insertStop, moveStop, setStopTime, setStopStatus, nextStop, legsOf, ensureLegs, dayTotals, setPlanDay, navigateTo, completeStop, skipStop } from '../plan.js';
import { getStay, setupStay, goStay } from '../stay.js';

let root;

const currentDay = () => (tripDays().includes(getPref('planView')) ? getPref('planView') : defaultDay());

function addPlace(date) {
  openSearch({ pick: (place) => { addStop(date, place.id); toast(`Added to ${dayLabel(date)}`); }, pickLabel: `Add to ${dayLabel(date)}` });
}

const iconButton = (name, label, onclick, { disabled = false, pressed = null } = {}) =>
  el('button', { class: 'stop__btn', type: 'button', 'aria-label': label, disabled, 'aria-pressed': pressed == null ? null : String(pressed), onclick, html: icon(name, 'i i--sm') });

/** The walking leg to the next stop: the real route once it is known, an estimate (said so) while it isn't. */
function legRow(leg) {
  const { route } = leg;
  const straight = () => fmtDistance(distance(getPlace(leg.from.placeId), getPlace(leg.to.placeId)) * 1.25);
  const text = route ? `${fmtDistance(route.metres)} · ${fmtDuration(route.seconds)} walk`
    : leg.failed ? `≈ ${straight()} · walking route unavailable`
    : 'Calculating walking route…';
  return el('div', { class: 'leg num' }, el('span', { html: icon('walk', 'i i--sm') }), text);
}

function stopRow(date, stop, index, count, next) {
  const place = getPlace(stop.placeId);
  const row = el('div', { class: `item stop is-${stop.status}${stop === next ? ' is-next' : ''}`, 'data-id': stop.id });
  const remove = () => {
    const removed = removeStop(date, stop.id);
    toast(`Removed ${place?.name ?? 'stop'}`, { undo: () => removed && insertStop(date, removed.stop, removed.index) });
  };
  if (!place) { // the place left the dataset; the stop stays visible so nothing silently disappears
    row.append(el('div', { class: 'item__main' }, el('span', { class: 'stop__n num' }, String(index + 1)),
      el('span', { class: 'item__body' }, el('span', { class: 'item__name' }, el('span', {}, 'Place no longer in the app')))),
    iconButton('close', 'Remove', remove));
    return row;
  }
  const meta = [kindLabel(place), stop.time && `planned ${stop.time}`, stop.status === 'arrived' && 'arrived', stop.status === 'skipped' && 'skipped'].filter(Boolean).join(' · ');
  const done = stop.status === 'done';
  const skipped = stop.status === 'skipped';
  row.append(
    el('button', { class: 'item__main', type: 'button', onclick: () => emit('open-place', place) },
      el('span', { class: 'stop__n num' }, done ? el('span', { html: icon('check', 'i i--xs') }) : String(index + 1)),
      categoryBadge(getCategory(place.category)),
      el('span', { class: 'item__body' },
        el('span', { class: 'item__name' }, el('span', {}, place.name)),
        el('span', { class: 'item__meta num' }, meta))),
    el('button', { class: 'stop__drag', type: 'button', 'aria-label': 'Drag to reorder', html: icon('drag') }),
    el('div', { class: 'stop__actions' },
      el('input', { type: 'time', class: 'stop__time num', value: stop.time ?? '', 'aria-label': 'Planned arrival time', onchange: (e) => setStopTime(date, stop.id, e.target.value) }),
      iconButton('up', 'Move up', () => moveStop(date, stop.id, index - 1), { disabled: index === 0 }),
      iconButton('down', 'Move down', () => moveStop(date, stop.id, index + 1), { disabled: index === count - 1 }),
      iconButton('check', done ? 'Mark as not done' : 'Complete stop', () => (done ? setStopStatus(date, stop.id, 'pending') : completeStop(stop.id)), { pressed: done }),
      iconButton('skip', skipped ? 'Unskip' : 'Skip stop', () => (skipped ? setStopStatus(date, stop.id, 'pending') : skipStop(stop.id)), { pressed: skipped }),
      iconButton('close', 'Remove from plan', remove)));
  return row;
}

/** Drag a stop by its handle. Legs hide while reordering; the new order is saved once, on release. */
function enableDrag(list, date) {
  let dragging = null;
  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.stop__drag');
    if (!handle || dragging) return;
    dragging = handle.closest('.stop');
    dragging.classList.add('is-dragging');
    list.classList.add('is-reordering');
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  list.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rows = [...list.querySelectorAll('.stop')].filter((r) => r !== dragging);
    const after = rows.find((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
    if (after) { if (after !== dragging.nextElementSibling) list.insertBefore(dragging, after); }
    else if (list.lastElementChild !== dragging) list.append(dragging);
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
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
}

function fact(value, caption) {
  return el('div', {}, el('b', { class: 'num' }, value), el('span', {}, caption));
}

function summary(date, stops, next) {
  const totals = dayTotals(date);
  const done = stops.filter((s) => s.status === 'done').length;
  return el('section', { class: 'plan-sum' },
    el('div', { class: 'facts' },
      fact(`${totals.complete ? '' : '≈ '}${fmtDistance(totals.metres)}`, 'walking'),
      fact(fmtDuration(totals.seconds), totals.complete ? 'on foot' : 'estimated'),
      fact(`${done}/${stops.length}`, 'done')),
    el('div', { class: 'plan-sum__actions' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { setPlanDay(date); emit('go', 'map'); } }, el('span', { html: icon('route') }), 'View daily route'),
      next && el('button', { class: 'btn', type: 'button', onclick: () => { setPlanDay(date); navigateTo(next); } }, el('span', { html: icon('walk') }), done || next !== stops[0] ? 'Walk to next' : 'Start day')));
}

function stayRow() {
  const stay = getStay();
  return el('div', { class: 'item stay-row' },
    el('button', { class: 'item__main', type: 'button', onclick: stay ? goStay : setupStay },
      categoryBadge(getCategory('stay')),
      el('span', { class: 'item__body' },
        el('span', { class: 'item__name' }, el('span', {}, stay ? 'Walk to your stay' : 'Set up your stay')),
        el('span', { class: 'item__meta' }, stay ? stay.address : 'Your accommodation, saved on this phone only'))),
    stay && el('button', { class: 'item__walk', type: 'button', 'aria-label': 'Edit your stay', onclick: setupStay, html: icon('chev') }));
}

function render() {
  const date = currentDay();
  const stops = getStops(date);
  const next = nextStop(date);
  ensureLegs(date);
  const legs = legsOf(date);
  const list = el('div', { class: 'list list--plan' }, stops.flatMap((stop, i) => {
    const leg = legs.find((l) => l.from.id === stop.id);
    return [stopRow(date, stop, i, stops.length, next), leg && legRow(leg)];
  }));
  enableDrag(list, date);

  root.replaceChildren(...[
    el('div', { class: 'title-row' }, el('h1', { class: 'title' }, 'Plan'), el('span', { class: 'hint num' }, stops.length ? `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}` : '')),
    el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Day' }, tripDays().map((d) => {
      const n = getStops(d).length;
      return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(d === date), onclick: () => setPref('planView', d) },
        dayLabel(d), n ? el('span', { class: 'chip__count num' }, String(n)) : null);
    })),
    stops.length ? summary(date, stops, next) : emptyState({
      kind: 'pin',
      stampLabel: dayLabel(date).toUpperCase(),
      title: 'Nothing planned yet',
      text: 'Add places in the order you want to visit them. Reorder them any time.',
      action: { label: 'Add a place', onclick: () => addPlace(date) },
    }),
    stops.length && list,
    stops.length && el('button', { class: 'btn add-stop', type: 'button', onclick: () => addPlace(date) }, el('span', { html: icon('plus') }), 'Add a place'),
    el('div', { class: 'section-head' }, el('h2', {}, 'Stay')),
    stayRow(),
  ].filter(Boolean));
}

function mount(node) {
  root = node;
}

export default { id: 'plan', label: 'Plan', icon: 'plan', tab: true, mount, render };

// Events (data/events.json, content/SCHEMA.md → Events): dated concerts, parties, fairs and shows, each linked
// to one place, so a venue keeps one map pin however many events it hosts. Times are Kraków local time (hours.js);
// a night that ends after midnight belongs to the day it starts ("Fri 18 · 22:30–6:00 (Sat)").
// Status from the data: "confirmed" (announced for that date), "weekly" (a regular night, not yet announced for
// the trip), "unconfirmed" (date or time from a single unofficial source). Only confirmed events read as certain.

import { emit } from './store.js';
import { getPlace } from './data.js';
import { eventState, eventTime } from './hours.js';
import { el, icon, toast } from './components.js';
import { tripDays, askDay, defaultDay, addStop, setStopTime, dayLabel } from './plan.js';

const STATUS = {
  confirmed: ['Confirmed', 'ok'],
  weekly: ['Weekly night · not announced for these dates', 'warn'],
  unconfirmed: ['Not confirmed', 'warn'],
};

const safeUrl = (url) => (typeof url === 'string' && /^https:\/\//i.test(url) ? url : null);

/** Chronological, with ended events after the rest. */
export function sortEvents(list, now = new Date()) {
  const key = (e) => `${eventState(e, now) === 'ended' ? 1 : 0}|${e.date}|${e.start ?? '99:99'}`;
  return [...list].sort((a, b) => key(a).localeCompare(key(b)));
}

/** Adds the event's place to the plan on the event's day (asks for a day outside the trip) at its start time. */
function addToPlan(ev) {
  const place = getPlace(ev.placeId);
  const add = (date) => {
    const id = addStop(date, place.id);
    if (ev.start && date === ev.date) setStopTime(date, id, ev.start);
    toast(`Added ${place.name} to ${dayLabel(date)}${ev.start && date === ev.date ? ` at ${ev.start}` : ''}`);
  };
  if (tripDays().includes(ev.date)) add(ev.date);
  else askDay(defaultDay()).then((date) => date && add(date));
}

/** One event. `withPlace` names the venue (a button that opens it), for lists that mix venues. */
export function eventCard(ev, { withPlace = false } = {}) {
  const state = eventState(ev);
  const place = getPlace(ev.placeId);
  const [statusText, tone] = state === 'ended' ? ['Ended', 'muted'] : STATUS[ev.status] ?? STATUS.unconfirmed;
  const ticket = safeUrl(ev.ticket);
  const source = safeUrl(ev.source);
  return el('article', { class: `ev${state === 'ended' ? ' is-ended' : ''}` },
    el('div', { class: 'ev__when num' }, el('b', {}, dayLabel(ev.date)), el('span', {}, eventTime(ev))),
    el('div', { class: 'ev__body' },
      el('b', { class: 'ev__name' }, ev.name),
      withPlace && place && el('button', { class: 'ev__place', type: 'button', onclick: () => emit('open-place', place) },
        el('span', { html: icon('pin', 'i i--xs') }), place.name),
      (ev.type || ev.where) && el('span', { class: 'ev__meta' }, [ev.type, ev.where].filter(Boolean).join(' · ')),
      ev.desc && el('span', { class: 'ev__desc' }, ev.desc),
      el('span', { class: 'ev__tags' },
        state === 'live' && el('span', { class: 'tag tag--ok' }, 'On now'),
        el('span', { class: `tag tag--${tone}` }, statusText),
        ev.price && el('span', { class: 'tag num' }, ev.price)),
      ev.note && el('span', { class: 'ev__note' }, ev.note),
      el('span', { class: 'ev__actions' },
        ticket && el('a', { class: 'btn btn--small', href: ticket, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ticket', 'i i--sm') }), 'Tickets'),
        state !== 'ended' && place && el('button', { class: 'btn btn--small', type: 'button', onclick: () => addToPlan(ev) }, el('span', { html: icon('plan', 'i i--sm') }), 'Add to plan'),
        source && el('a', { class: 'ev__source', href: source, target: '_blank', rel: 'noopener' }, 'Source'),
        ev.verified && el('small', { class: 'ev__checked' }, `checked ${ev.verified}`))));
}

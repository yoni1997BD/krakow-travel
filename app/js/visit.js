// "Tickets & visitor info" in the place sheet, for places with `"visit": true` (content/SCHEMA.md → Visitor info).
// data/visit.json is fetched the first time such a place is opened, never at startup. Prices are per adult in PLN;
// missing prices are shown as unknown, never guessed.

import { loadVisit } from './data.js';
import { el, icon } from './components.js';

const safeUrl = (url) => (typeof url === 'string' && /^https:\/\//i.test(url) ? url : null);
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtDay = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? DAY.format(new Date(`${iso}T00:00:00Z`)) : iso);

const ADMISSION = {
  free: ['Free admission', 'ok'],
  'free-with-optional-purchases': ['Free entry · purchases optional', 'ok'],
  paid: ['Paid admission', ''],
};

function ticketRow(t) {
  const price = typeof t.pricePLN === 'number' ? `${t.pricePLN} zł` : 'price not published';
  const pair = typeof t.couplePLN === 'number' ? `${t.couplePLN} zł for two` : null;
  const how = [t.online === true && 'online', t.walkIn === true && 'at the door', t.walkIn === false && 'no walk-in'].filter(Boolean).join(' · ');
  return el('li', { class: 'tk' },
    el('div', { class: 'tk__top' }, el('b', {}, t.type), el('span', { class: 'tk__price num' }, price, pair && el('small', {}, pair))),
    t.includes && el('span', {}, t.includes),
    (how || t.notes) && el('small', {}, [how && `Tickets: ${how}`, t.notes].filter(Boolean).join(' · ')));
}

function rows(v) {
  const dates = v.dates?.start && (v.dates.start === v.dates.end ? fmtDay(v.dates.start) : `${fmtDay(v.dates.start)} – ${fmtDay(v.dates.end)}`);
  const setting = [v.indoor && v.indoor[0].toUpperCase() + v.indoor.slice(1), v.weatherDependent && 'weather-dependent'].filter(Boolean).join(' · ');
  return [
    ['Dates', dates ?? v.season],
    ['Times', v.eventTimes],
    ['Free', v.freeDays],
    ['Allow', v.duration],
    ['Best time', v.bestTime],
    ['Setting', setting],
    ['Winter', v.winter],
    ['Booking', v.reservation],
    ['Cost for two', v.costForTwo],
    ['Dress code', v.dressCode],
    ['Age', v.age],
    ['Access', v.accessibility],
    ['Note', v.restrictions],
  ].filter(([, value]) => value);
}

function fill(box, title, v) {
  if (!v) return box.remove();
  title.textContent = v.tickets?.length > 0 || v.admission || v.bookingUrl ? 'Tickets & visitor info' : 'Good to know';
  const [badge, tone] = ADMISSION[v.admission] ?? [null, ''];
  const booking = safeUrl(v.bookingUrl);
  box.replaceChildren(...[
    title,
    (badge || v.priceSummary) && el('p', { class: 'visit__price' },
      badge && el('span', { class: `tag${tone ? ` tag--${tone}` : ''}` }, badge),
      v.priceSummary && el('b', { class: 'num' }, v.priceSummary)),
    v.tickets?.length > 0 && el('ul', { class: 'tks' }, v.tickets.map(ticketRow)),
    el('dl', { class: 'visit__rows' }, rows(v).flatMap(([k, value]) => [el('dt', {}, k), el('dd', {}, value)])),
    booking && el('a', { class: 'btn', href: booking, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ticket', 'i i--sm') }), 'View tickets'),
    v.priceVerified && el('p', { class: 'visit__fine' }, `Prices: ${v.priceVerified}`),
  ].filter(Boolean));
}

/** The section for the sheet, filled once data/visit.json arrives; `onfill` lets the sheet re-measure itself. */
export function visitSection(place, onfill) {
  if (!place.visit) return null;
  const title = el('h3', {}, 'Tickets & visitor info');
  const box = el('section', { class: 'ps__section visit' }, title, el('p', { class: 'visit__fine' }, 'Loading…'));
  loadVisit(place.id)
    .then((v) => fill(box, title, v))
    .catch(() => box.replaceChildren(title, el('p', { class: 'visit__fine' }, 'Visitor info loads once you are online.')))
    .finally(() => onfill?.());
  return box;
}

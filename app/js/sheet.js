// Map state 1, "Selected place": a compact, draggable sheet over the map with the place's
// details, plus a footer that keeps Save, Instagram and Walk there in thumb reach.
// Everything comes from the place record (content/SCHEMA.md); fields that are missing are simply not shown.
// The menu (menu.js) and the visitor info (visit.js) load only when needed; events come from data/events.json.

import { on, emit, isFav, isVisited, addRecent } from './store.js';
import { getCategory, getSubcategory, alsoLabels, eventsAt } from './data.js';
import { fmtDistance, walkMinutes, appleMapsUrl, googleMapsUrl } from './geo.js';
import { el, icon, categoryBadge, kindLabel, metresTo, toggleFavorite, toggleVisit, toast } from './components.js';
import { galleryStrip, openLightbox, photoUrl, thumbUrl } from './gallery.js';
import { getMapRoot, setBottomInset, framePlace } from './map.js';
import { hoursSummary } from './hours.js';
import { askDay, addStop, defaultDay, activePlanDay, dayLabel, getStops, tripDays } from './plan.js';
import { openMenu } from './menu.js';
import { openShops } from './shops.js';
import { visitSection } from './visit.js';
import { eventCard, sortEvents } from './events.js';

let place = null;
let visible = false;
let shownId = null; // the place the open sheet was last framed for
let expanded = false;
let y = 0; // current translateY of the sheet in px (0 = fully expanded)

let sheet;
let top; // drag zone: grabber, title, facts
let more; // scrollable details
let foot;
let live = {}; // nodes updated in place on every GPS tick

const safeUrl = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);

const link = (href, label, iconName = 'ext') =>
  href && el('a', { class: 'text-link', href, target: '_blank', rel: 'noopener' }, el('span', { html: icon(iconName, 'i i--sm') }), label);

/** 12 → "12 zł", "14–18" → "14–18 zł"; text such as "20–40 zł per person" or "Free entry" stays as written. */
const fmtPrice = (value) => (typeof value === 'number' || /^[\d\s.,–-]+$/.test(value) ? `${value} zł` : value);
/** Instagram reels among the sources get their own section; the rest stay in the "Sources" line. */
const isReel = (src) => /instagram\.com\/(?:[\w.]+\/)?reels?\/[\w-]+/i.test(src.url || '');
const fmtCount = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n));

/** Recommended dishes, drinks or highlights. A photo opens the viewer (at its place in the gallery when it is part of it). */
function itemList(items, photos) {
  return el('ul', { class: 'recs' }, items.map((item) => {
    const src = photoUrl(item.photo);
    const inGallery = photos.findIndex((p) => p.src === src);
    const viewer = inGallery >= 0 ? () => openLightbox(photos, inGallery) : () => openLightbox([{ src, caption: item.name }]);
    const href = safeUrl(item.link);
    const hasPrice = typeof item.price === 'number' || (typeof item.price === 'string' && item.price);
    return el('li', { class: 'rec' },
      src && el('button', { class: 'rec__photo', type: 'button', 'aria-label': `Photo of ${item.name}`, onclick: viewer },
        el('img', { src: thumbUrl(src), alt: '', width: 112, height: 112, loading: 'lazy', decoding: 'async', onerror: (e) => e.target.closest('button').remove() })),
      el('div', { class: 'rec__body' },
        el('b', {}, item.name),
        item.desc && el('span', {}, item.desc),
        href && el('a', { class: 'rec__link', href, target: '_blank', rel: 'noopener' }, /instagram\.com/i.test(href) ? 'View on Instagram' : 'More')),
      hasPrice && el('span', { class: 'rec__price num' }, fmtPrice(item.price)));
  }));
}

function fact(value, caption, valueClass = '') {
  const b = el('b', { class: `num ${valueClass}` }, value);
  return [el('div', {}, b, el('span', {}, caption)), b];
}

function render() {
  const category = getCategory(place.category);
  const metres = metresTo(place);
  const fav = isFav(place.id);
  const visited = isVisited(place.id);
  const { links, photos, items } = place;
  const reels = place.sources.filter((src) => isReel(src) && safeUrl(src.url));
  const sources = place.sources.filter((src) => !isReel(src));
  const instagram = safeUrl(links.instagram);
  const rating = Number.isFinite(place.rating) ? place.rating.toFixed(1) : null;
  const reviews = Number.isFinite(place.reviewCount) ? `${fmtCount(place.reviewCount)} reviews` : 'rating';

  const [distCell, dist] = fact(metres != null ? fmtDistance(metres) : '—', metres != null ? 'away' : 'location off', 'cobalt');
  const [minsCell, mins] = fact(metres != null ? `≈ ${walkMinutes(metres)} min` : '—', 'on foot');
  const walkSub = el('span', { class: 'btn__sub num' }, metres != null ? `· ${walkMinutes(metres)} min` : '');
  live = { dist, mins, walkSub, hadPosition: metres != null };

  top.replaceChildren(
    el('span', { class: 'grabber' }),
    el('div', { class: 'ps__head' },
      categoryBadge(category, 'badge--lg'),
      el('div', { class: 'ps__titles' },
        el('h2', { class: 'ps__name' }, place.name),
        el('p', { class: 'ps__meta' }, [kindLabel(place), ...alsoLabels(place)].join(' · ')),
        place.address && el('p', { class: 'ps__addr' }, place.address)),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: closePlace, html: icon('close', 'i i--sm') })),
    el('div', { class: 'facts' },
      distCell, minsCell,
      rating && el('div', {}, el('b', { class: 'num' }, rating), el('span', { class: 'facts__star' }, el('span', { html: icon('star', 'i i--xs') }), reviews))),
    // A shopping centre's store directory (js/shops.js): in the always-visible part, so it is one tap from the map.
    place.shops > 0 ? el('button', { class: 'btn btn--menu btn--shops', type: 'button', onclick: () => openShops(place) },
      el('span', { html: icon('shop') }), `Shops · ${place.shops}`, el('span', { class: 'btn--shops__go', html: icon('chev', 'i i--sm') })) : '');

  const openNow = hoursSummary(place.hours);
  // Food and drink first under the category's title ("What to order"); highlights (sights, shows, photo tips) apart.
  const sub = getSubcategory(place);
  const highlights = items.filter((item) => item.type === 'highlight');
  const others = items.filter((item) => item.type !== 'highlight');
  const section = (title, list) => list.length > 0 && el('section', { class: 'ps__section' }, el('h3', {}, title), itemList(list, photos));
  const events = sortEvents(eventsAt(place.id));
  const plannedOn = tripDays().filter((d) => getStops(d).some((s) => s.placeId === place.id));
  const addToDay = () => askDay(activePlanDay() ?? defaultDay()).then( // the day on the map is the one you are planning
    (d) => { if (d) { addStop(d, place.id); toast(`Added to ${dayLabel(d)}`); } });

  more.replaceChildren(...[
    galleryStrip(photos),
    place.hours && el('p', { class: 'ps__hours' }, el('span', { html: icon('clock', 'i i--sm') }), place.hours),
    // Worked out from the published hours in Kraków time; it is not live availability.
    openNow && el('p', { class: `ps__open${openNow.startsWith('Open') ? ' is-open' : ''}` }, openNow, el('small', {}, ' · by published hours')),
    // Breakfast and brunch serving times differ from the venue's opening hours.
    place.serving && el('p', { class: 'ps__hours ps__serving' }, el('span', { html: icon('breakfast', 'i i--sm') }), place.serving),
    place.price && el('p', { class: 'ps__hours' }, el('span', { html: icon('price', 'i i--sm') }), fmtPrice(place.price)),
    place.menu && el('button', { class: 'btn btn--menu', type: 'button', onclick: () => openMenu(place) }, el('span', { html: icon('menu') }), 'View menu'),
    place.desc && el('p', { class: 'ps__desc' }, place.desc),
    visitSection(place, measure),
    events.length > 0 && el('section', { class: 'ps__section' }, el('h3', {}, events.length === 1 ? 'Event' : 'Events'), el('div', { class: 'evs' }, events.map((e) => eventCard(e)))),
    section(sub?.itemsTitle ?? category.itemsTitle ?? 'Recommended', others),
    section(sub?.highlightsTitle ?? category.highlightsTitle ?? 'Highlights', highlights),
    reels.length > 0 && el('section', { class: 'ps__section' }, el('h3', {}, 'Instagram Reels'),
      el('div', { class: 'links' }, reels.map((src) => link(src.url, src.label || 'Reel', 'instagram')))),
    place.notes && el('section', { class: 'ps__notes' }, el('h3', {}, 'My notes'), el('p', {}, place.notes)),
    el('button', { class: 'check-row', type: 'button', 'aria-pressed': String(visited), onclick: () => toggleVisit(place) },
      el('span', { class: 'box', html: icon('check') }),
      el('span', {}, el('b', {}, visited ? 'Visited' : 'Mark as visited'), el('small', {}, visited ? 'Tap to undo' : 'Adds it to your Visited list'))),
    el('button', { class: 'check-row check-row--plan', type: 'button', 'aria-pressed': String(plannedOn.length > 0), onclick: addToDay },
      el('span', { class: 'box', html: icon('plan', 'i i--xs') }),
      el('span', {}, el('b', {}, 'Add to a day'), el('small', {}, plannedOn.length ? `In your plan: ${plannedOn.map((d) => dayLabel(d)).join(', ')}` : 'Put it on your daily plan'))),
    el('div', { class: 'links' },
      link(instagram, 'Instagram', 'instagram'),
      link(safeUrl(links.website), 'Website'),
      link(safeUrl(links.menu), place.menu ? 'Official menu' : 'Menu'),
      link(safeUrl(links.reservation), 'Reserve'),
      link(safeUrl(links.googleMaps) ?? googleMapsUrl(place), 'Google Maps'),
      link(appleMapsUrl(place), 'Apple Maps')),
    sources.length && el('p', { class: 'ps__sources' }, 'Sources: ',
      sources.flatMap((src, i) => [i ? ' · ' : null, safeUrl(src.url) ? el('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.label || 'link') : src.label])),
  ].filter(Boolean));

  foot.replaceChildren(...[
    el('button', { class: 'save', type: 'button', 'aria-pressed': String(fav), 'aria-label': fav ? 'Remove from favorites' : 'Save to favorites', onclick: () => toggleFavorite(place), html: icon('heart') }),
    instagram && el('a', { class: 'save save--ig', href: instagram, target: '_blank', rel: 'noopener', 'aria-label': 'Instagram', html: icon('instagram') }),
    el('button', { class: 'btn btn--primary', type: 'button', onclick: () => emit('walk', place) },
      el('span', { html: icon('walk') }), 'Walk there', walkSub),
  ].filter(Boolean));
}

// ---------- Detents and drag ----------

/** Sheet offset that leaves only the drag zone (title and facts) above the footer. */
const compactY = () => Math.max(0, sheet.offsetHeight - top.offsetHeight - foot.offsetHeight);

function setY(next, { animate = true } = {}) {
  y = next;
  sheet.style.transition = animate ? '' : 'none';
  sheet.style.transform = `translateY(${y}px)`;
  // The map's location button rides on the sheet edge, but stops rising once the sheet is taller than half the screen.
  const covered = Math.min(sheet.offsetHeight - y, getMapRoot().clientHeight * 0.55);
  setBottomInset(covered, { animate });
}

function snap(toExpanded, options) {
  expanded = toExpanded && compactY() > 0;
  sheet.classList.toggle('is-expanded', expanded);
  setY(expanded ? 0 : compactY(), options);
}

/** Content changed size (photo loaded, text updated): keep the current detent. */
function measure() {
  if (visible) snap(expanded, { animate: false });
}

function enableDrag() {
  let start = null;
  let samples = [];
  top.addEventListener('pointerdown', (e) => {
    if (start || e.target.closest('button, a')) return; // one finger only; buttons stay buttons
    start = { pointerY: e.clientY, sheetY: y, moved: false };
    samples = [{ y: e.clientY, t: e.timeStamp }];
    top.setPointerCapture(e.pointerId);
  });
  top.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = e.clientY - start.pointerY;
    if (Math.abs(dy) > 5) start.moved = true;
    if (!start.moved) return;
    samples.push({ y: e.clientY, t: e.timeStamp });
    if (samples.length > 6) samples.shift();
    // Track the finger 1:1; past either end the sheet resists instead of stopping dead.
    const max = compactY();
    let next = start.sheetY + dy;
    if (next < 0) next *= 0.25;
    if (next > max) next = max + (next - max) * 0.25;
    setY(next, { animate: false });
  });
  const finish = (e) => {
    if (!start) return;
    const { moved } = start;
    start = null;
    if (!moved) return snap(!expanded); // a tap on the handle toggles
    const first = samples[0];
    const last = samples[samples.length - 1];
    const velocity = (last.y - first.y) / Math.max(1, last.t - first.t); // px per ms, + is downward
    const projected = y + velocity * 220; // a flick counts, not just distance
    snap(projected < compactY() / 2);
  };
  top.addEventListener('pointerup', finish);
  top.addEventListener('pointercancel', finish);
}

// ---------- Public API ----------

export function initSheet() {
  top = el('div', { class: 'psheet__top' });
  more = el('div', { class: 'psheet__more' });
  sheet = el('section', { class: 'psheet', 'aria-label': 'Place details' }, top, more);
  foot = el('div', { class: 'pfoot' });
  getMapRoot().append(sheet, foot);
  enableDrag();

  on('change', () => {
    if (!place) return;
    render();
    measure();
  });
  on('gps', () => {
    if (!place) return;
    const metres = metresTo(place);
    if ((metres != null) !== live.hadPosition) {
      render();
      return measure();
    }
    if (metres == null) return;
    live.dist.textContent = fmtDistance(metres);
    live.mins.textContent = `≈ ${walkMinutes(metres)} min`;
    live.walkSub.textContent = `· ${walkMinutes(metres)} min`;
  });
  window.addEventListener('resize', measure);
}

export const selectedPlace = () => place;

/** Selects a place: remembers it as recently viewed and fills the sheet. app.js then shows the map and the sheet. */
export function openPlace(next) {
  place = next;
  addRecent(place.id);
  render();
  more.scrollTop = 0;
}

export function closePlace() {
  if (!place) return;
  place = null;
  emit('place');
}

/** Shows or hides the sheet (it stays hidden while walking to the selected place). */
export function setSheetVisible(show) {
  const changed = show !== visible || (show && shownId !== place.id);
  visible = show;
  shownId = show ? place.id : null;
  sheet.classList.toggle('is-open', show);
  foot.classList.toggle('is-open', show);
  if (!show) return;
  snap(changed ? false : expanded, { animate: true });
  if (changed) framePlace(place);
}

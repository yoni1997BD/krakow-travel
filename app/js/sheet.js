// Map state 1, "Selected place": a compact, draggable sheet over the map with the place's
// details, plus a footer that keeps Save and Walk there in thumb reach.

import { on, emit, isFav, isVisited, addRecent } from './store.js';
import { getCategory } from './data.js';
import { fmtDistance, walkMinutes, appleMapsUrl } from './geo.js';
import { el, icon, categoryBadge, placeMeta, metresTo, toggleFavorite, toggleVisit } from './components.js';
import { getMapRoot, setBottomInset, framePlace } from './map.js';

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
const instagramUrl = (value) =>
  !value ? null : safeUrl(value) ?? `https://www.instagram.com/${encodeURIComponent(String(value).replace(/^@/, ''))}/`;
const photoUrl = (value) => (typeof value === 'string' && value && !/^\s*(javascript|data):/i.test(value) ? value : null);

const link = (href, label) =>
  el('a', { class: 'text-link', href, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), label);

function fact(value, caption, valueClass = '') {
  const b = el('b', { class: `num ${valueClass}` }, value);
  return [el('div', {}, b, el('span', {}, caption)), b];
}

function render() {
  const category = getCategory(place.category);
  const metres = metresTo(place);
  const fav = isFav(place.id);
  const visited = isVisited(place.id);
  const website = safeUrl(place.url);
  const instagram = instagramUrl(place.instagram);
  const photo = photoUrl(place.photo);
  const rating = Number.isFinite(place.rating) ? place.rating.toFixed(1) : null;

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
        el('p', { class: 'ps__meta' }, placeMeta(place))),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: closePlace, html: icon('close', 'i i--sm') })),
    el('div', { class: 'facts' },
      distCell, minsCell,
      rating && el('div', {}, el('b', { class: 'num' }, rating), el('span', { class: 'facts__star' }, el('span', { html: icon('star', 'i i--xs') }), 'rating'))));

  more.replaceChildren(...[
    place.hours && el('p', { class: 'ps__hours' }, el('span', { html: icon('clock', 'i i--sm') }), place.hours),
    photo && el('img', { class: 'ps__photo', src: photo, alt: '', loading: 'lazy', onerror: (e) => e.target.remove(), onload: measure }),
    place.desc && el('p', { class: 'ps__desc' }, place.desc),
    el('button', { class: 'check-row', type: 'button', 'aria-pressed': String(visited), onclick: () => toggleVisit(place) },
      el('span', { class: 'box', html: icon('check') }),
      el('span', {}, el('b', {}, visited ? 'Visited' : 'Mark as visited'), el('small', {}, visited ? 'Tap to undo' : 'Adds it to your Visited list'))),
    el('div', { class: 'links' },
      link(appleMapsUrl(place), 'Apple Maps'),
      website && link(website, 'Website'),
      instagram && link(instagram, 'Instagram')),
  ].filter(Boolean));

  foot.replaceChildren(
    el('button', { class: 'save', type: 'button', 'aria-pressed': String(fav), 'aria-label': fav ? 'Remove from favorites' : 'Save to favorites', onclick: () => toggleFavorite(place), html: icon('heart') }),
    el('button', { class: 'btn btn--primary', type: 'button', onclick: () => emit('walk', place) },
      el('span', { html: icon('walk') }), 'Walk there', walkSub));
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

// Welcome: the trip's photos crossfading behind the title, on the first launch of each day.
// Photos come from trip.json "welcome" (content/tools/places.py welcome). No photos, no welcome screen.
// Two image layers only: the next photo is decoded on the hidden layer while the current one shows,
// so a transition never waits on the network and at most two photos are held in memory.

import { el } from './components.js';

const SLIDE_MS = 6000;               // one photo to the next
const FADE_MS = 1800;                // crossfade; the new photo fades in over the old one, so there is no dip
const DRIFT_MS = SLIDE_MS + FADE_MS; // keeps drifting until fully covered by the next photo
const EXIT_MS = 400;
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'; // --ease-out in tokens.css
const KEY = 'krakow.welcome';
const forced = new URLSearchParams(location.search).has('welcome'); // ?welcome shows it again

// Ken Burns: alternating slow push-ins and pull-outs with a sideways drift.
// Kept inside the overhang that the zoom creates, so an edge never shows.
const DRIFTS = [
  ['scale(1.06) translate(-2%, 0)', 'scale(1.16) translate(3%, -1%)'],
  ['scale(1.16) translate(3%, 1%)', 'scale(1.06) translate(-1%, 0)'],
  ['scale(1.06) translate(2%, 0)', 'scale(1.16) translate(-3%, -1%)'],
  ['scale(1.16) translate(-3%, 1%)', 'scale(1.06) translate(1%, 0)'],
];

const today = () => new Date().toLocaleDateString('en-CA');

function seenToday() {
  try { return localStorage.getItem(KEY) === today(); } catch { return false; }
}

/** "December 15–19, 2026" */
function dateRange({ start, end }) {
  const from = new Date(`${start}T00:00`);
  const to = new Date(`${end}T00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' })
    .formatRange(from, to).replace(/\s*–\s*/, '–');
}

/** Decodes src into img. Resolves false if it can't load (offline and never cached), so the slide is skipped. */
const load = (img, src) => { img.src = src; return img.decode().then(() => true, () => false); };

export function showWelcome(trip) {
  const photos = (trip.welcome ?? []).filter((p) => typeof p?.src === 'string');
  if (!photos.length || (seenToday() && !forced)) return;
  try { localStorage.setItem(KEY, today()); } catch { /* private mode: it shows again next launch */ }

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const layers = [0, 1].map(() => el('img', { class: 'welcome__img', alt: '', decoding: 'async' }));
  const dots = photos.map(() => el('i'));
  const enter = el('button', { class: 'btn btn--primary welcome__enter', type: 'button' }, 'Enter');
  const dates = dateRange(trip);
  // The licenses (CC BY-SA) ask for author, license, a link and a note of changes: shown for the photo on screen.
  const credit = el('a', { class: 'welcome__credit', target: '_blank', rel: 'noopener' });
  const root = el('div', { class: 'welcome', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Welcome to ${trip.name}` },
    el('div', { class: 'welcome__stage', 'aria-hidden': 'true' }, layers),
    el('div', { class: 'welcome__body' },
      photos.length > 1 && el('div', { class: 'welcome__dots', 'aria-hidden': 'true' }, dots),
      el('h1', { class: 'welcome__title' }, trip.name),
      dates && el('p', { class: 'sticker welcome__dates num' }, dates),
      enter,
      credit));

  const behind = ['screens', 'nav', 'walkbar'].map((id) => document.getElementById(id));
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const theme = themeMeta?.content;
  behind.forEach((n) => n?.setAttribute('inert', ''));
  themeMeta?.setAttribute('content', '#1F1D1B');
  document.body.append(root); // everything behind is inert, so Enter is the first and only tab stop

  let front = 0;      // layer on top
  let shown = -1;     // photo index on the front layer
  let next = -1;      // photo index decoded and waiting on the back layer, or -1
  let due = true;     // time for the next photo; it shows as soon as it is decoded
  let timer = 0;
  let closed = false;

  /** Decodes the next photo that loads into the back layer, skipping any that can't. */
  async function preload() {
    next = -1;
    for (let step = 1; step <= photos.length; step++) {
      const i = (shown + step) % photos.length;
      if (i === shown && shown !== -1) return; // only the current photo is available
      if (await load(layers[1 - front], photos[i].src)) {
        next = i;
        reveal(); // only acts if the slide is already due (slow network)
        return;
      }
      if (closed) return;
    }
  }

  function reveal() {
    if (closed || !due || next === -1) return;
    due = false;
    const back = layers[1 - front];
    const old = layers[front];
    back.style.zIndex = 2;
    old.style.zIndex = 1;
    back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: EASE_IN_OUT, fill: 'forwards' })
      .finished.then(() => {
        if (closed) return;
        old.getAnimations().forEach((a) => a.cancel()); // back to opacity 0, under the new photo
        preload();
      }, () => {});
    if (!reduce) {
      const [from, to] = DRIFTS[next % DRIFTS.length];
      back.animate([{ transform: from }, { transform: to }], { duration: DRIFT_MS, easing: 'linear', fill: 'forwards' });
    }
    front = 1 - front;
    shown = next;
    next = -1;
    dots.forEach((d, i) => d.classList.toggle('is-on', i === shown));
    const { credit: who, sourceUrl } = photos[shown];
    credit.textContent = who ? `Photo: ${who} · cropped` : '';
    if (sourceUrl) credit.href = sourceUrl;
    else credit.removeAttribute('href');
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (photos.length > 1) timer = setTimeout(() => { due = true; reveal(); }, SLIDE_MS);
  }

  // A hidden page (app switcher, locked phone) costs nothing: animations pause and the timer stops.
  function onVisibility() {
    const anims = root.getAnimations({ subtree: true });
    if (document.hidden) {
      clearTimeout(timer);
      anims.forEach((a) => a.playState === 'running' && a.pause());
    } else {
      anims.forEach((a) => a.playState === 'paused' && a.play());
      schedule();
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    behind.forEach((n) => n?.removeAttribute('inert'));
    if (theme) themeMeta.setAttribute('content', theme);
    root.style.pointerEvents = 'none';
    root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: EXIT_MS, easing: EASE_OUT, fill: 'forwards' })
      .finished.then(() => root.remove(), () => root.remove());
  }

  enter.addEventListener('click', close);
  document.addEventListener('visibilitychange', onVisibility);
  preload(); // the first photo fades in from the dark background as soon as it is decoded
}

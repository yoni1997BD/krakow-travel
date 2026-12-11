// Place photos: a swipeable strip of thumbnails for the place sheet and a full-screen viewer.
// Works for any place from its `photos` list (content/SCHEMA.md). Each photos/<id>/NN.webp has a
// smaller NN-sm.webp next to it: the strip loads only those; full size loads only in the viewer.

import { el, icon } from './components.js';

/** Relative paths inside the app or https URLs only. */
export const photoUrl = (value) => (typeof value === 'string' && value && !/^\s*(javascript|data|http):/i.test(value) ? value : null);
export const thumbUrl = (src) => src.replace(/\.webp$/i, '-sm.webp');
const safeLink = (url) => (typeof url === 'string' && /^https:\/\//i.test(url) ? url : null);

export function galleryStrip(photos) {
  const usable = photos.filter((p) => photoUrl(p.src));
  if (!usable.length) return null;
  return el('div', { class: 'gallery', role: 'list', 'aria-label': 'Photos' },
    usable.map((photo, i) => el('figure', { class: 'gallery__item', role: 'listitem' },
      el('button', { class: 'gallery__open', type: 'button', 'aria-label': `Open photo ${i + 1} of ${usable.length}`, onclick: () => openLightbox(usable, i) },
        // The first two tiles are on screen when the sheet opens: load them straight away, the first one first.
        el('img', { src: thumbUrl(photo.src), alt: photo.caption ?? '', width: 720, height: 540, loading: i < 2 ? 'eager' : 'lazy', fetchpriority: i === 0 ? 'high' : 'auto', decoding: 'async', onerror: (e) => e.target.closest('figure').remove() })),
      photo.caption && el('figcaption', {}, photo.caption))));
}

// ---------- Full-screen viewer ----------

let dialog;

/** Opens the viewer on photos[start]. Swipe for the others; pinch zooms (browser zoom); Esc or ✕ closes. */
export function openLightbox(photos, start = 0) {
  if (!dialog) {
    dialog = el('dialog', { class: 'lb', 'aria-label': 'Photo viewer' });
    dialog.addEventListener('close', () => dialog.replaceChildren());
    document.body.append(dialog);
  }
  const counter = el('span', { class: 'lb__count num' });
  const caption = el('div', { class: 'lb__caption' });
  // Full-size files load only for the shown photo and its neighbours (the next one is ready before the swipe),
  // never the whole set: lazy-loading inside a horizontal scroller would fetch them all.
  const imgs = photos.map((photo) => el('img', { alt: photo.caption ?? '', decoding: 'async',
    onerror: (e) => { e.target.replaceWith(el('p', { class: 'lb__error' }, 'Photo unavailable offline')); } }));
  const load = (i) => { const img = imgs[i]; if (img && !img.src) img.src = photos[i].src; };
  const track = el('div', { class: 'lb__track' }, imgs.map((img) => el('figure', { class: 'lb__slide' }, img)));
  let shown = -1;
  const update = () => {
    const i = Math.min(photos.length - 1, Math.max(0, Math.round(track.scrollLeft / track.clientWidth)));
    if (i === shown) return;
    shown = i;
    load(i); load(i + 1); load(i - 1);
    const photo = photos[i];
    const source = safeLink(photo.sourceUrl);
    counter.textContent = photos.length > 1 ? `${i + 1} / ${photos.length}` : '';
    caption.replaceChildren(...[
      photo.caption && el('p', {}, photo.caption),
      (photo.credit || source) && el('small', {}, photo.credit && `Photo: ${photo.credit}`, photo.credit && source && ' · ',
        source && el('a', { href: source, target: '_blank', rel: 'noopener' }, /instagram\.com/i.test(source) ? 'View on Instagram' : 'Source')),
    ].filter(Boolean));
  };
  track.addEventListener('scroll', update, { passive: true });
  dialog.replaceChildren(
    el('div', { class: 'lb__bar' }, counter,
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close photo', onclick: () => dialog.close(), html: icon('close', 'i i--sm') })),
    track, caption);
  dialog.showModal();
  track.scrollLeft = start * track.clientWidth;
  update();
}

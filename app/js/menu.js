// "View menu": a full-screen, searchable English menu for places with a `menu` field (content/SCHEMA.md → Menus).
// The JSON (data/menus/<key>.json) is fetched only when the viewer opens, never at startup; the service worker
// keeps menus that were opened for offline use. Partial or possibly outdated menus say so at the top.

import { loadMenu } from './data.js';
import { el, icon } from './components.js';

const safeUrl = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);
const fold = (text) => String(text ?? '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "2026-07" → "Jul 2026", "2026-11-09" → "9 Nov 2026"; anything else as written. */
function fmtDate(text) {
  if (/^\d{4}-\d{2}$/.test(text)) return MONTH.format(new Date(`${text}-01T00:00:00Z`));
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return DAY.format(new Date(`${text}T00:00:00Z`));
  return text;
}

const zl = (n) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, '')} zł`;

/** "36 zł / 100 g", "39 / 49 zł", or '' when the menu prints no price. */
function priceOf(item) {
  if (item.priceText) return /zł/i.test(item.priceText) ? item.priceText : `${item.priceText} zł`;
  if (typeof item.price !== 'number') return '';
  return item.unit ? `${zl(item.price)} / ${item.unit}` : zl(item.price);
}

const extraPrice = (x) => (typeof x.price === 'number' ? `${x.price >= 0 ? '+' : ''}${zl(x.price)}` : x.priceText ?? '');

function itemNode(item) {
  const price = priceOf(item);
  const meta = [item.portion, item.pieces && `${item.pieces} pcs`, item.origin, item.ageing].filter(Boolean).join(' · ');
  return el('li', { class: `mi${item.recommended ? ' is-pick' : ''}` },
    el('div', { class: 'mi__top' },
      el('b', { class: 'mi__name' }, item.recommended && el('span', { class: 'mi__star', 'aria-label': 'Recommended', html: icon('star', 'i i--xs') }), item.name),
      price && el('span', { class: 'mi__price num' }, price)),
    item.nameOriginal && item.nameOriginal !== item.name && el('i', { class: 'mi__orig' }, item.nameOriginal),
    item.desc && el('p', { class: 'mi__desc' }, item.desc),
    meta && el('p', { class: 'mi__meta num' }, meta),
    item.variants?.length > 0 && el('ul', { class: 'mi__vars num' }, item.variants.map((v) =>
      el('li', {}, el('span', {}, v.name), el('b', {}, typeof v.price === 'number' ? zl(v.price) : v.priceText ?? '')))),
    item.extras?.length > 0 && el('p', { class: 'mi__extras num' }, 'Extras: ', item.extras.map((x) => `${x.name} ${extraPrice(x)}`.trim()).join(' · ')),
    (item.dietary?.length > 0 || Boolean(item.allergens)) && el('p', { class: 'mi__diet' }, [
      item.dietary?.join(' · '),
      item.allergens && `Allergens: ${Array.isArray(item.allergens) ? item.allergens.join(', ') : item.allergens}`,
    ].filter(Boolean).join(' · ')),
    item.flags?.length > 0 && el('p', { class: 'mi__flags' }, item.flags.join(' · ')));
}

function render(dialog, place, menu) {
  const scroller = dialog.querySelector('.mv__scroll');
  const input = el('input', { type: 'search', placeholder: 'Search this menu', 'aria-label': 'Search this menu', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const hasPicks = menu.sections.some((s) => s.items.some((i) => i.recommended));
  let picksOnly = false;
  const sections = menu.sections.map((s, i) => {
    const items = s.items.map((item) => ({ item, node: itemNode(item), text: fold([item.name, item.nameOriginal, item.desc].join(' ')) }));
    const node = el('section', { class: 'mv__section', id: `mv-s${i}` },
      el('h2', {}, s.title, s.titleOriginal && s.titleOriginal !== s.title && el('small', {}, s.titleOriginal)),
      s.note && el('p', { class: 'mv__note' }, s.note),
      el('ul', { class: 'mv__items' }, items.map((x) => x.node)));
    return { s, node, items, chip: el('button', { class: 'chip', type: 'button', onclick: () => node.scrollIntoView({ block: 'start' }) }, s.title) };
  });
  const empty = el('p', { class: 'mv__empty', hidden: true }, 'No dishes match.');
  const picksChip = hasPicks && el('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: () => { picksOnly = !picksOnly; picksChip.setAttribute('aria-pressed', String(picksOnly)); filter(); } },
    el('span', { html: icon('star', 'i i--xs') }), 'Our picks');

  function filter() {
    const words = fold(input.value).split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const sec of sections) {
      let n = 0;
      for (const x of sec.items) {
        const ok = (!picksOnly || x.item.recommended) && words.every((w) => x.text.includes(w));
        x.node.hidden = !ok;
        if (ok) n++;
      }
      sec.node.hidden = !n;
      sec.chip.hidden = !n;
      shown += n;
    }
    empty.hidden = shown > 0;
  }
  input.addEventListener('input', filter);

  const status = menu.status === 'complete' ? 'Complete menu' : 'Partial menu';
  const dates = [menu.menuDate && `Menu dated ${fmtDate(menu.menuDate)}`, menu.dateNote, menu.verified && `checked ${fmtDate(menu.verified)}`].filter(Boolean).join(' · ');
  const source = safeUrl(menu.sourceUrl);
  const count = sections.reduce((n, sec) => n + sec.items.length, 0);

  scroller.replaceChildren(
    el('div', { class: 'mv__intro' },
      el('div', { class: 'mv__tags' },
        el('span', { class: `tag tag--${menu.status === 'complete' ? 'ok' : 'warn'}` }, status),
        el('span', { class: 'tag num' }, `${count} items · prices in PLN`)),
      dates && el('p', { class: 'mv__dates' }, dates),
      menu.warning && el('p', { class: 'mv__warn' }, menu.warning),
      menu.serving && el('p', { class: 'mv__dates' }, menu.serving)),
    el('div', { class: 'mv__sticky' },
      el('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); } }, el('span', { html: icon('search') }), input),
      el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Menu sections' }, picksChip, sections.map((sec) => sec.chip))),
    ...sections.map((sec) => sec.node),
    empty,
    el('footer', { class: 'mv__foot' },
      hasPicks && el('p', {}, el('span', { html: icon('star', 'i i--xs') }), ' marks the dishes recommended in this app.'),
      menu.notes?.length > 0 && el('details', {}, el('summary', {}, 'About this menu'), el('ul', {}, menu.notes.map((n) => el('li', {}, n)))),
      source && el('a', { class: 'btn', href: source, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), 'Official menu'),
      el('p', { class: 'mv__fine' }, 'English translation of the official menu. Prices and dishes can change; the restaurant\'s own menu wins.')));
}

/** Opens the menu of `place` (it must have a `menu` key). */
export function openMenu(place) {
  const scroller = el('div', { class: 'mv__scroll' }, el('p', { class: 'mv__empty' }, 'Loading menu…'));
  const dialog = el('dialog', { class: 'mv', 'aria-label': `Menu: ${place.name}` },
    el('header', { class: 'mv__bar' },
      el('div', {}, el('small', {}, 'Menu'), el('h1', {}, place.name)),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close menu', onclick: () => dialog.close(), html: icon('close', 'i i--sm') })),
    scroller);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  loadMenu(place.menu)
    .then((menu) => dialog.isConnected && render(dialog, place, menu))
    .catch(() => scroller.replaceChildren(el('p', { class: 'mv__empty' }, 'The menu could not be loaded. It works offline only after it has been opened once with a connection.')));
}

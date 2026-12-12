// Shopping-centre directories. "Shops · N" on a centre's place sheet opens every store of that centre from
// data/shops/<place id>.json (content/SCHEMA.md → Shopping directories): fetched only when opened, kept for offline use
// by the service worker once viewed. Search, filters (active deals, Tax Free, category, floor or zone, favorites) and
// store details with every promotion condition and source exactly as researched.
// Each open layer (directory, store, picker) owns one history entry, so Back and the iPhone swipe close only the top
// one; the map underneath is never touched. Search, filters and scroll position last for the session, per centre;
// favorite stores are kept on the phone.

import { loadShops, getTrip } from './data.js';
import { el, icon, sheetDialog } from './components.js';
import { warsawNow, promoTiming, dayMonth } from './hours.js';

const FAVS_KEY = 'krakow-travel:shop-favs:v1'; // { "<place id>": ["<store id>", …] }
// The research guide's order: clothes first, services last. Any other category follows A–Z.
const CATEGORY_ORDER = ['Fashion & Clothing', 'Shoes', 'Sports', 'Bags & Accessories', 'Optics', 'Perfume & Cosmetics',
  'Drugstore & Personal Care', 'Electronics & Computers', 'Mobile & Accessories', 'Home', 'Books & Gifts', 'Supermarkets & Food',
  'Restaurants', 'Cafés & Desserts', 'Entertainment & Leisure', 'Banks & Currency Exchange', 'Services'];
// Kept apart on purpose: a brand-level listing is not a confirmation for this branch.
const TAX_FREE = {
  branch: { tag: 'Tax Free · verified here', title: 'Branch verified', hint: 'Confirmed for this store location' },
  brand: { tag: 'Tax Free · brand level', title: 'Brand level', hint: 'The brand takes part in Poland; this branch is not verified, so ask at the till' },
  unk: { tag: 'Tax Free unknown', title: 'Unknown', hint: 'No reliable confirmation found' },
  na: { tag: null, title: 'Not applicable', hint: 'Restaurants and services' },
};
const TAX_FREE_FILTERS = [
  { id: 'all', label: 'All stores' },
  { id: 'yes', label: 'Any Tax Free', hint: 'Branch verified or brand level' },
  ...['branch', 'brand', 'unk', 'na'].map((id) => ({ id, label: TAX_FREE[id].title, hint: TAX_FREE[id].hint })),
];
const DEAL_STATUS = {
  yes: 'Confirmed promotion',
  maybe: 'Promotion, validity unconfirmed',
  online: 'Online-only promotion',
  campaign: 'Holiday campaign, no discount',
  expired: 'Promotion ended before your trip',
  none: 'No confirmed promotion',
};

const safeUrl = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);
const fold = (text) => String(text ?? '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- Favorite stores (on this phone) ----------

function readFavs() {
  try {
    const v = JSON.parse(localStorage.getItem(FAVS_KEY));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
let favs = readFavs();
const favsOf = (pid) => (Array.isArray(favs[pid]) ? favs[pid] : []);
const isFav = (pid, sid) => favsOf(pid).includes(sid);
function toggleFav(pid, sid) {
  const list = favsOf(pid);
  favs = { ...favs, [pid]: list.includes(sid) ? list.filter((id) => id !== sid) : [...list, sid] };
  try {
    localStorage.setItem(FAVS_KEY, JSON.stringify(favs));
  } catch {
    // storage blocked: favorites last for this session
  }
}

// ---------- History: one entry per open layer ----------

const layers = [];

function asLayer(dialog) {
  layers.push(dialog);
  history.pushState({ shops: layers.length }, '');
  dialog.addEventListener('close', () => {
    const i = layers.indexOf(dialog);
    if (i < 0) return; // closed by Back (below)
    layers.splice(i, 1);
    history.back();
  });
  return dialog;
}

window.addEventListener('popstate', () => {
  const depth = history.state?.shops ?? 0;
  while (layers.length > depth) layers.pop().close();
});

// ---------- Directory ----------

const sessions = new Map(); // place id → { q, deals, tf, cat, level, fav, scroll }

/** Opens the store directory of `place` (it must have `shops`). */
export function openShops(place) {
  const st = sessions.get(place.id) ?? { q: '', deals: false, tf: 'all', cat: 'all', level: 'all', fav: false, scroll: 0 };
  sessions.set(place.id, st);
  const scroller = el('div', { class: 'mv__scroll' }, el('p', { class: 'mv__empty' }, 'Loading shops…'));
  const dialog = el('dialog', { class: 'mv shops', 'aria-label': `Shops at ${place.name}` },
    el('header', { class: 'mv__bar shops__bar' },
      el('button', { class: 'close', type: 'button', 'aria-label': 'Back to the map', onclick: () => dialog.close(), html: icon('back', 'i i--sm') }),
      el('div', { class: 'shops__title' }, el('small', {}, 'Shops'), el('h1', {}, place.name))),
    scroller);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  asLayer(dialog);
  loadShops(place.id)
    .then((centre) => dialog.isConnected && directory(scroller, centre, st))
    .catch(() => scroller.replaceChildren(el('p', { class: 'mv__empty' }, 'The shops could not be loaded. They work offline only after they have been opened once with a connection.')));
}

function directory(scroller, centre, st) {
  const pid = centre.placeId;
  const zoned = Boolean(centre.zoned);
  const today = warsawNow().date;
  const tripEnd = getTrip().end ?? today;
  const UNKNOWN = { id: 'u', key: '?', label: zoned ? 'Zone unknown' : 'Floor unknown', name: zoned ? 'Not marked on the centre map' : 'Floor not published by the mall' };
  const levelById = new Map(centre.levels.map((l) => [l.id, l]));
  const levelsOf = (s) => s.levels.map((id) => levelById.get(id) ?? UNKNOWN);
  const RANK = { branch: 0, brand: 1, unk: 2, na: 3 };
  const stores = centre.stores
    .map((s) => {
      const timing = s.deal === 'yes' ? promoTiming(s, today, tripEnd) : null;
      return { ...s, levels: s.levels?.length ? s.levels : ['u'], timing, active: Boolean(timing?.active), folded: fold(s.name) };
    })
    .sort((a, b) => b.active - a.active || RANK[a.taxFree] - RANK[b.taxFree] || a.name.localeCompare(b.name, 'pl'));

  // ----- Filters: every one combines with the others; each control counts what it would show -----
  const tfYes = (s) => s.taxFree === 'branch' || s.taxFree === 'brand';
  let words = [];
  const tests = {
    q: (s) => words.every((w) => s.folded.includes(w)),
    deals: (s) => !st.deals || s.active,
    tf: (s) => st.tf === 'all' || (st.tf === 'yes' ? tfYes(s) : s.taxFree === st.tf),
    cat: (s) => st.cat === 'all' || s.category === st.cat,
    level: (s) => st.level === 'all' || s.levels.includes(st.level),
    fav: (s) => !st.fav || isFav(pid, s.id),
  };
  const passing = (...skip) => stores.filter((s) => Object.entries(tests).every(([k, ok]) => skip.includes(k) || ok(s)));
  const dirty = () => Boolean(st.q || st.deals || st.tf !== 'all' || st.cat !== 'all' || st.level !== 'all' || st.fav);

  // ----- Pieces -----
  function levelPill(s, extra = '') {
    const keys = zoned ? [s.unit ?? '?'] : levelsOf(s).map((l) => l.key ?? l.label);
    const label = zoned ? (s.unitText ?? `Unit ${s.unit ?? 'unknown'}`) : levelsOf(s).map((l) => l.name).join(' + ');
    return el('span', { class: `shop__lv num ${extra}`, role: 'img', 'aria-label': label },
      keys.map((k) => el('b', { class: k === '?' ? 'is-unknown' : '' }, k)));
  }
  const levelCaption = (s) => levelsOf(s).map((l) => l.label).join(' + ');

  const timingTag = (t) => t?.label && el('span', { class: `tag ${t.urgent ? 'tag--end' : 'tag--muted'}` }, t.urgent && el('span', { html: icon('clock', 'i i--xs') }), t.label);
  function taxFreeTag(s) {
    const t = TAX_FREE[s.taxFree];
    if (!t?.tag) return null;
    const label = s.taxFree === 'brand' && s.taxFreeSome ? 'Tax Free · some branches only' : t.tag;
    return el('span', { class: `tag tag--tf-${s.taxFree}` }, s.taxFree !== 'unk' && el('span', { html: icon('check', 'i i--xs') }), label);
  }
  function dealStatusTag(s) {
    if (s.deal === 'yes' || s.deal === 'na') return null;
    const text = s.outlet && s.deal === 'none' ? 'Outlet price only, no extra promotion' : DEAL_STATUS[s.deal];
    return el('span', { class: `tag ${s.deal === 'maybe' || s.deal === 'online' ? 'tag--maybe' : 'tag--muted'}` }, text);
  }
  const dealBox = (s, extra = '') => s.deal === 'yes' && el('span', { class: `deal ${extra}` },
    el('b', {}, s.dealHeadline), s.dealScope && el('small', {}, s.dealScope));

  function card(s) {
    const fav = el('button', { class: 'shop__fav', type: 'button', 'aria-pressed': String(isFav(pid, s.id)), 'aria-label': `Favorite: ${s.name}`, html: icon('heart'),
      onclick: () => {
        toggleFav(pid, s.id);
        fav.setAttribute('aria-pressed', String(isFav(pid, s.id)));
        update({ keepList: !st.fav });
      } });
    const unit = !zoned && s.unit ? ` · Unit ${s.unit}` : '';
    return el('article', { class: `shop${s.active ? ' is-deal' : ''}${s.timing && !s.timing.active ? ' is-ended' : ''}` },
      el('button', { class: 'shop__main', type: 'button', onclick: () => openStore(s) },
        el('span', { class: 'shop__top' }, el('span', { class: 'shop__name' }, s.name), levelPill(s)),
        el('span', { class: 'shop__meta' }, `${s.sub ?? s.category} · ${levelCaption(s)}${unit}`),
        dealBox(s),
        el('span', { class: 'shop__tags' }, timingTag(s.timing), s.status && el('span', { class: 'tag tag--warn' }, s.status), taxFreeTag(s), dealStatusTag(s))),
      fav);
  }

  // ----- Store details -----
  function openStore(s) {
    const t = s.timing;
    const site = safeUrl(s.website);
    const pages = (s.pages ?? []).map(safeUrl).filter(Boolean);
    const link = (href, label) => el('a', { class: 'text-link', href, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), label);
    const section = (title, ...body) => el('section', { class: 'store__sec' }, el('h3', {}, title), ...body);
    const body = el('div', { class: 'store' },
      el('p', { class: 'store__meta' }, [s.category, s.sub !== s.category && s.sub].filter(Boolean).join(' · ')),
      s.status && el('p', { class: 'mv__warn' }, s.status),
      el('div', { class: 'store__where' }, levelPill(s, 'shop__lv--lg'),
        el('div', {},
          el('b', {}, levelsOf(s).map((l) => (l === UNKNOWN ? l.label : l.name)).join(' + ')),
          (s.unitText || s.unit) && el('small', {}, s.unitText ?? `Unit ${s.unit}`),
          s.levels[0] === 'u' && el('small', {}, UNKNOWN.name))),
      section('Promotion',
        el('div', { class: 'shop__tags' },
          el('span', { class: `tag ${s.deal === 'yes' ? 'tag--ok' : s.deal === 'maybe' || s.deal === 'online' ? 'tag--maybe' : 'tag--muted'}` }, s.deal === 'na' ? 'Promotions not applicable' : DEAL_STATUS[s.deal]),
          timingTag(t),
          t && !t.label && s.ends && el('span', { class: 'tag tag--ok' }, `${s.endsPart ? 'One offer until' : 'Until'} ${dayMonth(s.ends)}`)),
        dealBox(s, 'deal--lg'),
        s.outlet && el('p', { class: 'store__note' }, s.deal === 'yes'
          ? 'Outlet store: the base is the regular outlet price. The discount is extra only where the promotion says so.'
          : 'Outlet store: prices are the regular outlet prices.'),
        s.promo && el('div', { class: 'store__text' }, el('h4', {}, 'Promotions during your visit'), el('p', {}, s.promo)),
        s.conditions && el('div', { class: 'store__text store__cond' }, el('h4', {}, 'Important conditions'), el('p', {}, s.conditions))),
      section('Tax Free',
        el('div', { class: 'shop__tags' }, taxFreeTag(s) ?? el('span', { class: 'tag tag--muted' }, 'Not applicable')),
        s.taxFreeText && el('p', { class: 'store__p' }, s.taxFreeText)),
      s.desc && section('About', el('p', { class: 'store__p' }, s.desc)),
      (site || pages.length > 0) && el('div', { class: 'links' },
        site && link(site, 'Website'),
        pages.map((u, i) => link(u, `${centre.pageLabel}${pages.length > 1 ? ` ${i + 1}` : ''}`))),
      s.sources?.length > 0 && el('p', { class: 'ps__sources' }, `Sources${s.checked ? ` · checked ${dayMonth(s.checked)}` : ''}: `,
        s.sources.flatMap((src, i) => [i ? ' · ' : null, safeUrl(src.url) ? el('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.label || 'link') : src.label])));
    const favButton = el('button', { class: 'save', type: 'button', 'aria-pressed': String(isFav(pid, s.id)), 'aria-label': 'Favorite', html: icon('heart'),
      onclick: () => {
        toggleFav(pid, s.id);
        favButton.setAttribute('aria-pressed', String(isFav(pid, s.id)));
        update(); // the cards behind show the new state too
      } });
    const actions = [favButton, site && el('a', { class: 'btn store__site', href: site, target: '_blank', rel: 'noopener' }, el('span', { html: icon('ext', 'i i--sm') }), 'Store website')];
    asLayer(sheetDialog({ title: s.name, body, actions: actions.filter(Boolean) }));
  }

  // ----- Pickers (Tax Free, category): bottom sheets with live counts -----
  function pick(title, options, current, onpick) {
    const dialog = sheetDialog({ title, body: el('div', { class: 'opts' }, options.map((o) =>
      el('button', { class: 'check-row', type: 'button', 'aria-pressed': String(o.id === current), disabled: !o.count && o.id !== current,
        onclick: () => { onpick(o.id); dialog.close(); } },
        el('span', { class: 'box', html: icon('check') }),
        el('span', { class: 'opt__label' }, el('b', {}, o.label), o.hint && el('small', {}, o.hint)),
        el('span', { class: 'opt__n num' }, String(o.count))))) });
    asLayer(dialog);
  }
  function pickTaxFree() {
    const base = passing('tf');
    const count = (id) => (id === 'all' ? base.length : base.filter((s) => (id === 'yes' ? tfYes(s) : s.taxFree === id)).length);
    pick('Tax Free', TAX_FREE_FILTERS.map((o) => ({ ...o, count: count(o.id) })), st.tf, (id) => { st.tf = id; changed(); });
  }
  function pickCategory() {
    const base = passing('cat');
    const n = new Map();
    for (const s of base) n.set(s.category, (n.get(s.category) ?? 0) + 1);
    const all = [...new Set(stores.map((s) => s.category))];
    const ordered = [...CATEGORY_ORDER.filter((c) => all.includes(c)), ...all.filter((c) => !CATEGORY_ORDER.includes(c)).sort()];
    pick('Category', [{ id: 'all', label: 'All categories', count: base.length }, ...ordered.map((c) => ({ id: c, label: c, count: n.get(c) ?? 0 }))],
      st.cat, (id) => { st.cat = id; changed(); });
  }

  // ----- Layout -----
  const input = el('input', { type: 'search', placeholder: `Search ${stores.length} stores`, 'aria-label': 'Search stores by name', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  input.value = st.q;
  input.addEventListener('input', () => { st.q = input.value; changed(); });
  const filterRow = el('div', { class: 'chip-row', role: 'group', 'aria-label': 'Filters' });
  const levelRow = el('div', { class: 'chip-row', role: 'group', 'aria-label': zoned ? 'Zone' : 'Floor' });
  const count = el('div', { class: 'shops__count', 'aria-live': 'polite' });
  const list = el('div', { class: 'shops__list' });
  const activeDeals = stores.filter((s) => s.active).length;
  const intro = el('div', { class: 'mv__intro' },
    el('div', { class: 'facts shops__facts' },
      el('div', {}, el('b', { class: 'num' }, String(stores.length)), el('span', {}, 'stores')),
      el('div', {}, el('b', { class: 'num' }, String(activeDeals)), el('span', {}, activeDeals === 1 ? 'active deal' : 'active deals')),
      el('div', {}, el('b', { class: 'num' }, String(stores.filter((s) => s.taxFree === 'branch').length)), el('span', {}, 'Tax Free verified here'))),
    el('p', { class: 'mv__dates' }, `Brand-level Tax Free (not verified for this branch): ${plural(stores.filter((s) => s.taxFree === 'brand').length, 'store')}`),
    el('p', { class: 'mv__dates' }, [centre.type, centre.hours].filter(Boolean).join(' · ')));

  const chip = (label, { pressed = false, n, iconName, cls = '', onclick, popup = false }) =>
    el('button', { class: `chip ${cls}`, type: 'button', 'aria-pressed': String(pressed), 'aria-haspopup': popup ? 'dialog' : null, onclick },
      iconName && el('span', { html: icon(iconName, 'i i--sm') }), label, n != null && el('small', { class: 'num' }, String(n)),
      popup && el('span', { class: 'chip__chev', html: icon('down', 'i i--xs') }));

  function renderFilters() {
    const combo = st.deals && st.tf === 'yes';
    const tfShort = { all: 'Tax Free', yes: 'Any Tax Free', branch: 'Tax Free: verified here', brand: 'Tax Free: brand level', unk: 'Tax Free: unknown', na: 'Tax Free: not applicable' };
    filterRow.replaceChildren(
      chip('Active deals', { cls: 'chip--deal', iconName: 'price', pressed: st.deals, n: passing('deals').filter((s) => s.active).length,
        onclick: () => { st.deals = !st.deals; changed(); } }),
      chip('Deals + Tax Free', { cls: 'chip--deal', pressed: combo, n: passing('deals', 'tf').filter((s) => s.active && tfYes(s)).length,
        onclick: () => { st.deals = !combo; st.tf = combo ? 'all' : 'yes'; changed(); } }),
      chip(tfShort[st.tf], { pressed: st.tf !== 'all', popup: true, onclick: pickTaxFree }),
      chip(st.cat === 'all' ? 'Category' : st.cat, { pressed: st.cat !== 'all', popup: true, onclick: pickCategory }),
      chip('Favorites', { iconName: 'heart', cls: 'chip--fav', pressed: st.fav, n: favsOf(pid).filter((id) => stores.some((s) => s.id === id)).length,
        onclick: () => { st.fav = !st.fav; changed(); } }));
    const base = passing('level');
    const levels = [...centre.levels, ...(stores.some((s) => s.levels.includes('u')) ? [UNKNOWN] : [])];
    levelRow.replaceChildren(
      chip(zoned ? 'All zones' : 'All floors', { pressed: st.level === 'all', n: base.length, onclick: () => { st.level = 'all'; changed(); } }),
      ...levels.map((l) => el('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.level === l.id), onclick: () => { st.level = st.level === l.id ? 'all' : l.id; changed(); } },
        l.key && el('span', { class: `chip__key num${l === UNKNOWN ? ' is-unknown' : ''}` }, l.key), l.label,
        el('small', { class: 'num' }, String(base.filter((s) => s.levels.includes(l.id)).length)))));
  }

  function emptyState() {
    if (st.fav && favsOf(pid).length === 0) return el('p', { class: 'mv__empty' }, 'No favorites here yet. Tap ♥ on a store to keep it in this list.');
    const others = st.deals || st.tf !== 'all' || st.cat !== 'all' || st.level !== 'all' || st.fav;
    const msg = st.q && others ? `No store called “${st.q.trim()}” matches these filters.` : st.q ? `No store called “${st.q.trim()}”.` : 'No stores match these filters.';
    return el('div', { class: 'mv__empty shops__empty' }, el('p', {}, msg),
      st.q && others && el('button', { class: 'btn', type: 'button', onclick: () => { Object.assign(st, { deals: false, tf: 'all', cat: 'all', level: 'all', fav: false }); changed(); } }, 'Search all stores'),
      !st.q && el('button', { class: 'btn', type: 'button', onclick: clearAll }, 'Clear filters'));
  }

  function clearAll() {
    Object.assign(st, { q: '', deals: false, tf: 'all', cat: 'all', level: 'all', fav: false });
    input.value = '';
    changed();
  }

  /** Re-renders the controls and, unless `keepList`, the store list. */
  function update({ keepList = false } = {}) {
    words = fold(st.q).split(/\s+/).filter(Boolean);
    renderFilters();
    const shown = passing();
    const deals = shown.filter((s) => s.active).length;
    count.replaceChildren(...[
      el('p', {}, el('b', { class: 'num' }, plural(shown.length, 'store')), !st.deals && deals > 0 && el('span', { class: 'num' }, ` · ${deals} with an active deal`)),
      dirty() && el('button', { class: 'shops__clear', type: 'button', onclick: clearAll }, 'Clear filters'),
    ].filter(Boolean));
    if (!keepList) list.replaceChildren(...(shown.length ? shown.map(card) : [emptyState()]));
  }

  /** A filter or the search changed: show the top of the new results. */
  function changed() {
    update();
    const top = intro.offsetTop + intro.offsetHeight;
    if (scroller.scrollTop > top) scroller.scrollTop = top;
  }

  scroller.replaceChildren(
    intro,
    el('div', { class: 'mv__sticky' },
      el('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); } }, el('span', { html: icon('search') }), input),
      filterRow, levelRow),
    count,
    list,
    el('footer', { class: 'mv__foot' },
      centre.notes?.length > 0 && el('details', {}, el('summary', {}, 'About this guide'), el('ul', {}, centre.notes.map((n) => el('li', {}, n)))),
      el('p', { class: 'mv__fine' }, 'From the shopping research of 11–12 Dec 2026. Promotions, Tax Free and stores can change: check in store before you pay.')));
  update();
  scroller.scrollTop = st.scroll;
  scroller.addEventListener('scroll', () => { st.scroll = scroller.scrollTop; }, { passive: true });
}

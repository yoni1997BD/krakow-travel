// Boot, navigation and wiring between modules.

import { registerSheetElements } from '../vendor/bottom-sheet/browser.min.js';
import { on } from './store.js';
import { loadData } from './data.js';
import { el, icon, toast } from './components.js';
import { screen as mapScreen, focusPlace } from './map.js';
import { walkTo } from './routing.js';
import home from './screens/home.js';
import nearby from './screens/nearby.js';
import favorites from './screens/favorites.js';

// Screen registry. To add a screen: create js/screens/<name>.js exporting
// { id, label, icon, mount?(root), render?(root) } and list it here. Nothing else changes.
const screens = [home, mapScreen, nearby, favorites];

let current = null;

function show(id) {
  const next = screens.find((s) => s.id === id) ?? screens[0];
  if (location.hash.slice(1) !== next.id) history.replaceState(null, '', `#${next.id}`);
  current = next;
  for (const s of screens) {
    s.root.hidden = s !== next;
    s.tab.toggleAttribute('aria-current', s === next);
  }
  next.render?.(next.root);
}

async function boot() {
  registerSheetElements();
  const loaded = await loadData();

  const main = document.getElementById('screens');
  const nav = document.getElementById('nav');
  for (const s of screens) {
    s.root = el('section', { class: 'screen', id: `screen-${s.id}`, 'aria-label': s.label, hidden: true });
    s.tab = el('a', { class: 'nav__tab', href: `#${s.id}` }, el('span', { html: icon(s.icon) }), el('span', { class: 'nav__label' }, s.label));
    main.append(s.root);
    nav.append(s.tab);
    s.mount?.(s.root);
  }

  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  on('go', show);
  on('change', () => current.render?.(current.root));
  on('walk', (place) => { show('map'); walkTo(place); });
  on('show-on-map', (place) => { show('map'); focusPlace(place); });

  show(location.hash.slice(1));
  if (!loaded) toast("Some data couldn't be loaded. Check your connection and reopen the app.");

  navigator.storage?.persist?.(); // ask the browser not to evict favorites when storage runs low
  registerServiceWorker();
}

function registerServiceWorker() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const wasControlled = Boolean(sw.controller); // false on the very first visit
  sw.register('sw.js').catch((err) => console.warn('Service worker:', err));
  // A new deploy installs a new worker. When it takes over, reload once so the open app
  // is never left running old files against a new cache.
  sw.addEventListener('controllerchange', () => wasControlled && location.reload());
  // An installed app is often resumed rather than relaunched, so check for updates then too.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sw.getRegistration().then((reg) => reg?.update()).catch(() => {});
  });
}

boot();

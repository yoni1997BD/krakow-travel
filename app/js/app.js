// Boot, navigation and wiring between modules.

import { on } from './store.js';
import { loadData, getTrip } from './data.js';
import { showWelcome } from './welcome.js';
import { el, icon, toast } from './components.js';
import { screen as mapScreen, setDestination, setBottomInset, getMapRoot, centerOnMe } from './map.js';
import { initSheet, openPlace, closePlace, selectedPlace, setSheetVisible } from './sheet.js';
import { initRouting, walkTo, getRoute, setPanelAllowed } from './routing.js';
import home from './screens/home.js';
import nearby from './screens/nearby.js';
import saved from './screens/saved.js';
import search from './screens/search.js';

// Screen registry. To add a screen: create js/screens/<name>.js exporting
// { id, label, icon, tab: true, mount?(root), render?() } and list it here. Nothing else changes.
// Without `tab` a screen has no nav tab; `under: '<tab id>'` keeps that tab highlighted (Search sits under Home).
// The Map tab opens a plain live map centred on you; selecting a place or starting a walk also opens it.
const screens = [home, nearby, saved, mapScreen, search];

let current = null;
let lastTab = home; // where closing the map returns to
let browsing = false; // the map was opened from its tab, so it stays open when a place or walk ends

function show(id) {
  const next = screens.find((s) => s.id === id) ?? home;
  const entering = next === mapScreen && current !== mapScreen;
  current = next;
  if (next === mapScreen && !selectedPlace() && !getRoute()) browsing = true;
  if (next !== mapScreen) {
    lastTab = next;
    browsing = false;
    if (selectedPlace()) closePlace(); // left the map with the back gesture
  }
  if (location.hash.slice(1) !== next.id) history.replaceState(null, '', `#${next.id}`);
  document.documentElement.dataset.screen = next.id;
  for (const s of screens) {
    s.root.hidden = s !== next;
    s.tab?.toggleAttribute('aria-current', s === next || s.id === next.under);
  }
  next.render?.();
  if (entering && browsing) {
    syncMap();
    centerOnMe();
  }
}

/**
 * The map has two states. "place": a selected place with its sheet. "walk": active navigation.
 * A place sheet may sit on top of a walk to somewhere else; closing it returns to the walk.
 */
function syncMap() {
  const place = selectedPlace();
  const route = getRoute();
  const showSheet = Boolean(place) && route?.place.id !== place.id;
  document.documentElement.dataset.map = showSheet ? 'place' : route ? 'walk' : 'none';
  setPanelAllowed(!showSheet);
  setSheetVisible(showSheet);
  setDestination(showSheet ? place : route?.place ?? null);
  if (!place && !route) {
    if (current === mapScreen && !browsing) return show(lastTab.id);
    const nav = document.getElementById('nav');
    setBottomInset(getMapRoot().clientHeight - nav.offsetTop); // the nav owns the bottom edge
  }
}

async function boot() {
  const loaded = await loadData();

  const main = document.getElementById('screens');
  const nav = document.getElementById('nav');
  for (const s of screens) {
    s.root = el('section', { class: 'screen', id: `screen-${s.id}`, 'aria-label': s.label, hidden: true });
    main.append(s.root);
    if (s.tab) {
      s.tab = el('a', { class: 'nav__tab', href: `#${s.id}` }, el('span', { html: icon(s.icon) }), s.label);
      nav.append(s.tab);
    }
    s.mount?.(s.root);
  }
  initSheet();
  initRouting();

  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  on('go', show);
  on('change', () => current !== mapScreen && current.render?.());
  on('open-place', (place) => {
    // Opening the place you are already walking to just returns to the walk.
    if (getRoute()?.place.id === place.id) closePlace();
    else openPlace(place);
    show('map');
    syncMap(); // after the map is visible, so panels can be measured
  });
  on('walk', (place) => {
    walkTo(place);
    show('map');
    syncMap();
  });
  on('place', syncMap);
  on('route', (detail) => {
    if (detail?.reason === 'cancel') openPlace(detail.ended); // End returns to the destination's sheet
    else if (detail?.reason === 'done') closePlace();
    syncMap();
    applyPendingUpdate();
  });

  show(location.hash.slice(1));
  syncMap();
  showWelcome(getTrip()); // over the first screen, once a day; walks never survive a relaunch, so none is interrupted
  if (!loaded) toast("Some data couldn't be loaded. Check your connection and reopen the app.");

  navigator.storage?.persist?.(); // ask the browser not to evict favorites when storage runs low
  registerServiceWorker();
}

// ---------- Service worker and updates ----------

let updateWaiting = false;

/** Reloads onto a freshly installed version, but never in the middle of a walk. */
function applyPendingUpdate() {
  if (updateWaiting && !getRoute()) location.reload();
}

function registerServiceWorker() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const wasControlled = Boolean(sw.controller); // false on the very first visit
  sw.register('sw.js').catch((err) => console.warn('Service worker:', err));
  // A new deploy installs a new worker. When it takes over, reload once so the open app
  // is never left running old files against a new cache.
  sw.addEventListener('controllerchange', () => {
    if (!wasControlled) return;
    updateWaiting = true;
    applyPendingUpdate();
  });
  // An installed app is often resumed rather than relaunched, so check for updates then too.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sw.getRegistration().then((reg) => reg?.update()).catch(() => {});
  });
}

boot();

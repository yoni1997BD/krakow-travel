// Boot, navigation and wiring between modules.

import { on, emit } from './store.js';
import { loadData, getTrip, getPlace } from './data.js';
import { showWelcome } from './welcome.js';
import { el, icon, toast } from './components.js';
import { screen as mapScreen, setDestination, setBottomInset, getMapRoot, centerOnMe, addMapTool, layersButton } from './map.js';
import { initSheet, openPlace, closePlace, selectedPlace, setSheetVisible } from './sheet.js';
import { initRouting, walkTo, getRoute, setPanelAllowed } from './routing.js';
import { initPlan, activePlanDay, setPlanPanelVisible, planButton, fitDayOnce } from './plan.js';
import { stayButton, openStay } from './stay.js';
import { syncFlights } from './flights.js';
import { filterButton } from './filters.js';
import { resumeGps } from './gps.js';
import home from './screens/home.js';
import nearby from './screens/nearby.js';
import plan, { timeline } from './screens/plan.js';
import saved from './screens/saved.js';
import search from './screens/search.js';
import routes from './screens/routes.js';
import { loadItineraries } from './itineraries.js';

// Screen registry. To add a screen: create js/screens/<name>.js exporting
// { id, label, icon, tab: true, mount?(root), render?() } and list it here. Nothing else changes.
// Without `tab` a screen has no nav tab; `under: '<tab id>'` keeps that tab highlighted (Search sits under Home).
// The Map tab opens a plain live map centred on you; selecting a place or starting a walk also opens it.
const screens = [home, nearby, plan, saved, mapScreen, search, routes];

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
  if (location.hash.slice(1) !== next.id) history.replaceState(history.state, '', `#${next.id}`); // keeps an open shop directory's entry (shops.js)
  document.documentElement.dataset.screen = next.id;
  for (const s of screens) {
    s.root.hidden = s !== next;
    s.tab?.toggleAttribute('aria-current', s === next || s.id === next.under);
  }
  next.render?.();
  if (entering && browsing) {
    syncMap();
    if (activePlanDay()) fitDayOnce(); // a day on the map frames its itinerary, never the GPS position (plan.js)
    else centerOnMe();
  }
}

/**
 * The map has three states. "place": a selected place with its sheet. "walk": active navigation.
 * "plan": a day's itinerary on the map with its sheet (only when neither of the first two applies).
 * A place sheet may sit on top of a walk to somewhere else; closing it returns to the walk.
 * The day's route and numbered stops stay drawn in every state, and so does the home marker; filters never
 * touch them or the destination.
 */
function syncMap() {
  const place = selectedPlace();
  const route = getRoute();
  const showSheet = Boolean(place) && route?.place.id !== place.id;
  const mode = showSheet ? 'place' : route ? 'walk' : activePlanDay() ? 'plan' : 'none';
  document.documentElement.dataset.map = mode;
  setPanelAllowed(!showSheet);
  setSheetVisible(showSheet);
  setDestination(showSheet ? place : route?.place ?? null);
  setPlanPanelVisible(mode === 'plan');
  if (mode === 'none') {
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
      s.tab = el('a', { class: 'nav__tab', href: `#${s.id}` }, el('span', { html: icon(s.icon) }), el('span', { class: 'nav__label' }, s.label));
      nav.append(s.tab);
    }
    s.mount?.(s.root);
  }
  initSheet();
  initRouting();
  initPlan(timeline);
  // Map toolbar, bottom-up above Locate and Compass: Filter, Plan, Stay, Layers.
  addMapTool(filterButton());
  addMapTool(planButton());
  addMapTool(stayButton());
  addMapTool(layersButton());

  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  on('go', show);
  on('change', () => current !== mapScreen && current.render?.());
  on('plan-legs', () => current === plan && plan.render()); // a walking leg arrived: its row and the day's totals (plan.js holds it back during a drag)
  on('open-stay', openStay); // the home marker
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
  on('plan', syncMap);
  on('route', (detail) => {
    if (detail?.reason === 'cancel' && getPlace(detail.ended.id)) openPlace(detail.ended); // End returns to the destination's sheet (the stay has none)
    else if (detail?.reason === 'done') closePlace();
    syncMap();
    applyPendingUpdate();
  });

  show(location.hash.slice(1));
  syncMap();
  loadItineraries().then((d) => d && emit('plan-legs')); // small; names the routes on Home, the Plan tab and the map sheet
  showWelcome(getTrip()); // over the first screen, once a day; walks never survive a relaunch, so none is interrupted
  if (!loaded) toast("Some data couldn't be loaded. Check your connection and reopen the app.");

  resumeGps(); // the phone already shared its location once: pick it up again without a tap
  navigator.storage?.persist?.(); // ask the browser not to evict favorites when storage runs low
  syncFlights(); // a newer sealed flights file (new boarding passes) arrives without asking, once unlocked
  registerServiceWorker();
}

// ---------- Service worker and updates ----------

let updateWaiting = false;

/** Reloads onto a freshly installed version, but never in the middle of a walk or with a menu or shop directory open. */
function applyPendingUpdate() {
  if (updateWaiting && !getRoute() && !document.querySelector('dialog[open]')) location.reload();
}
document.addEventListener('close', applyPendingUpdate, true); // a dialog closed (close events don't bubble, so capture)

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

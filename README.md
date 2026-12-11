# Kraków Travel PWA

Personal travel map for the Kraków trip (Dec 15–19, 2026): places, GPS and walking routes in an installable web app. Plain HTML, CSS and JavaScript, no build step, no backend.

**Phase 1 status:** the foundation is complete and the places dataset is intentionally empty.

## Launch

```
cd "Travel Application/app"
python -m http.server 8123
```

Open <http://localhost:8123>. Any static server works (`npx serve app` too). It must be `http://localhost` or HTTPS, not `file://`, because of ES modules, the service worker and geolocation.

- `http://localhost:8123/?dev` loads six labelled test places from `app/dev/test-places.json` instead of the real dataset. Use it to try markers, the sheet and routing.
- `http://localhost:8123/dev/selftest.html` runs the checks for the distance, formatting and route-geometry logic.
- After editing a file, reload **twice**: the service worker serves the cached copy first and updates it in the background.

## Folder structure

```
Travel Application/
  app/                     ← the whole app; this folder is the deploy root
    index.html             shell: screen container, nav, place sheet, toast
    manifest.webmanifest   install metadata
    sw.js                  offline cache (app files + already-viewed map tiles)
    css/tokens.css         design tokens: colours, borders, shadows, type, safe areas
    css/app.css            components and screens
    js/app.js              boot, navigation, screen registry
    js/store.js            favorites, visited, preferences (localStorage) + GPS state + events
    js/data.js             loads and validates data/*.json
    js/geo.js              distance, formatting, route geometry, Apple Maps link
    js/components.js       place card, category chips, empty state, place sheet, toast, icons
    js/map.js              Leaflet map, markers, clustering, GPS
    js/routing.js          walking routes: request, draw, re-route, cancel
    js/screens/            home.js, nearby.js, favorites.js (the map screen is js/map.js)
    data/places.json       the places          ← empty in Phase 1
    data/categories.json   category config
    data/trip.json         trip name, dates, map centre, contact
    dev/                   test fixtures, self-test, icon source (not part of the app)
    icons/                 app icons
    vendor/                third-party libraries and fonts, each with its license
  research/  design/  references/   background material, never deployed
```

## Add a place

Add one record to `app/data/places.json`. Nothing else changes: the marker, cards, Nearby, Favorites and the sheet all read from this file.

```json
{
  "id": "wawel-castle",
  "name": "Zamek Królewski na Wawelu",
  "category": "attraction",
  "lat": 50.0540,
  "lng": 19.9354,
  "address": "Wawel 5",
  "desc": "Royal castle and cathedral on the hill above the Wisła.",
  "url": "https://wawel.krakow.pl",
  "instagram": ""
}
```

- Required: `id`, `name`, `lat`, `lng`. Everything else is optional.
- `id` is the stable key for favorites and visited. Keep it unique and **never change it** once the place is in use.
- `category` must match an `id` in `categories.json`. An unknown category still works and shows as "Other".
- Records with a missing or duplicate `id`, or without coordinates, are skipped with a console warning.

## Add a category

Add one line to `app/data/categories.json`:

```json
{ "id": "bar", "label": "Bars", "icon": "🍸", "color": "#B9A7FF" }
```

The filter chips, Home tiles, map pins and card badges pick it up automatically.

## Add a screen

1. Create `app/js/screens/<name>.js` exporting `{ id, label, icon, mount?(root), render?(root) }`. `mount` runs once; `render` runs each time the screen is shown and whenever favorites, visited or preferences change. Copy `favorites.js` as a starting point.
2. Import it in `app/js/app.js` and add it to the `screens` array. The tab and the `#id` route are created from that entry.
3. Add the file to `PRECACHE` in `app/sw.js` so it is available on the first offline launch.

Icons come from the `ICONS` map in `components.js`.

## Deploy and install

The app is published with GitHub Pages:

- Live app: <https://yoni1997bd.github.io/krakow-travel/>
- Same app with the labelled test places: <https://yoni1997bd.github.io/krakow-travel/?dev>
- Repository: <https://github.com/yoni1997BD/krakow-travel>

**Deploying a change:** commit and push to `main`. The workflow in `.github/workflows/deploy.yml` publishes `app/` (and nothing else) within a minute or two. From `app/dev/` only `test-places.json` is published.

**How updates reach the phone:** each deploy stamps `sw.js` with the commit id, so the browser installs a new service worker with a freshly downloaded copy of the app. An open or resumed app reloads itself once when the new version is ready; you never need to clear a cache.

**Install on the iPhone:**

1. Open the live URL in **Safari** → Share → **Add to Home Screen**.
2. In iOS Settings → Privacy & Security → Location Services → Safari Websites: "While Using the App" and **Precise Location** on.

The contact address the routing service's terms ask for is set in `app/data/trip.json` (`"contact"`) and shown at the bottom of Home. All paths in the app are relative, so it also runs from any other static HTTPS host.

## Routing and map services

- Map tiles: OpenStreetMap standard tiles, attribution shown on the map. Only tiles that were actually viewed are cached (max 400, refreshed after 7 days). Nothing is downloaded in advance.
- Walking routes: FOSSGIS `routed-foot`, with FOSSGIS Valhalla as fallback. No API key. A route is requested only when "Walk there" is tapped; requests are kept at least 1.1 s apart, and automatic re-routing (more than 40 m off the route) happens at most every 15 s.
- Nearby uses straight-line distance and never calls the routing service.
- If routing is unavailable, the route bar offers Retry and an Apple Maps link.

## Known limitations

- **Only tested in Chrome's iPhone emulation.** Still to verify on a real iPhone: the Safari location prompt, the compass arrow, Home Screen install, safe areas around the notch and home bar, drag feel of the place sheet, GPS inside the installed app, and the hand-off to Apple Maps.
- The place sheet (`pure-web-bottom-sheet`) needs iOS 18.2 or newer.
- iOS gives web apps no GPS in the background or with the screen locked. The position updates only while the app is open.
- iOS may ask for location permission again after a relaunch.
- Offline: the app, places, favorites and already-viewed map areas work. New map areas and walking routes need a connection.
- Favorites live in the browser's storage on one device. There is no sync or export yet.
- Remaining distance and time during a walk are scaled from the original route, not recalculated by the service.

## Changes from the research plan

- Libraries are stored in `app/vendor/` instead of loaded from a CDN, so the app works offline. Leaflet, markercluster and the bottom sheet are the published builds of the researched versions, because the clones in `references/` contain source only.
- The app uses a single shared cache strategy (cached copy first, background refresh) so it starts instantly on a weak connection.
- GPS: a momentary "position unavailable" keeps the last position and retries up to five times instead of switching tracking off.

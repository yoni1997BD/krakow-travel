# Kraków Travel PWA

Personal travel map for the Kraków trip (Dec 15–19, 2026): places, GPS and walking routes in an installable web app. Plain HTML, CSS and JavaScript, no build step, no backend, no API keys.

- Live app: <https://yoni1997bd.github.io/krakow-travel/>
- Same app with the labelled test places: <https://yoni1997bd.github.io/krakow-travel/?dev>
- Repository: <https://github.com/yoni1997BD/krakow-travel>

**Status:** the app follows Design V4 and uses a flat 2D vector map. The places dataset is intentionally empty; places are added by hand later.

## How the app is organised

Four tabs:

| Screen | What it does |
|---|---|
| **Home** | The closest place with a one-tap walk, category shortcuts, recently viewed places. |
| **Nearby** | Every place, nearest first, with one category filter. |
| **Saved** | Favorites and Visited, nearest first, each row with its own Walk button. |
| **Map** | A live map centred on your GPS position, wherever you are. Pan and zoom freely; the location button recentres and follows you. Selecting a place or starting a walk also opens it, in one of the two states below. |

**Map state 1, selected place.** The destination pin, your GPS position, and a draggable sheet: name, category, distance, estimated walking time, and (when the data has them) rating, hours and a photo. Save and **Walk there** stay pinned at the bottom edge. The close button returns to the tab you came from.

**Map state 2, walking navigation.** The route, your position, and one panel: minutes left, distance left, arrival time, a progress bar, **End** and an Apple Maps link. Other tabs show a "Walking to …" bar that leads back. On arrival the panel offers **Mark as visited**.

There is no explore mode: the map never shows places you did not select. Without location permission the Map tab opens on Kraków and says so.

## Launch locally

```
cd "Travel Application/app"
python -m http.server 8123
```

Open <http://localhost:8123>. Any static server works. It must be `http://localhost` or HTTPS, not `file://`.

- `http://localhost:8123/?dev` loads six labelled test places from `app/dev/test-places.json`.
- `http://localhost:8123/dev/selftest.html` runs the checks for distance, time, formatting and route geometry.
- After editing a file, reload **twice**: the service worker serves the cached copy first and updates it in the background.

## Folder structure

```
Travel Application/
  app/                     ← the whole app; this folder is the deploy root
    index.html             shell: screen container, nav, walking bar, toast
    manifest.webmanifest   install metadata
    sw.js                  offline cache (app files + already-viewed map tiles)
    css/tokens.css         Design V4 tokens: colours, borders, shadows, type, motion, safe areas
    css/app.css            components and screens
    js/app.js              boot, navigation, screen registry, map state, app updates
    js/store.js            favorites, visited, recently viewed, preferences (localStorage) + GPS state + events
    js/data.js             loads and validates data/*.json
    js/geo.js              distance, walking-time estimate, formatting, route geometry, Apple Maps link
    js/components.js       icons, category badge, filter chips, place rows, empty state, toast with Undo
    js/gps.js              GPS position and compass heading
    js/map.js              the map view: MapLibre map, position marker, destination pin, route line, camera
    js/map-style.js        the map's visual style (colours, which streets and labels show)
    js/sheet.js            map state 1: the place sheet
    js/routing.js          map state 2: route requests, progress, re-routing, arrival
    js/screens/            home.js, nearby.js, saved.js
    data/places.json       the places          ← empty for now
    data/categories.json   category config
    data/trip.json         trip name, dates, map centre, contact
    dev/                   test fixtures, self-test, icon source (not part of the app)
    icons/                 app icons
    vendor/                MapLibre GL JS and the two fonts, each with its license
  design/                  design references V1–V4 and screenshots; never deployed
  research/  references/   background material; never deployed
```

## Add a place

Add one record to `app/data/places.json`. Nothing else changes: Home, Nearby, Saved, the map pin and the sheet all read from this file.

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
  "instagram": "",
  "photo": "photos/wawel.jpg",
  "rating": 4.7,
  "hours": "Daily 9:00–17:00"
}
```

- Required: `id`, `name`, `lat`, `lng`. Everything else is optional and simply does not show when missing.
- `id` is the stable key for favorites, visited and recently viewed. Keep it unique and **never change it** once the place is in use.
- `category` must match an `id` in `categories.json`. An unknown category still works and shows as "Place".
- `photo` is a path inside `app/` (for example a file you put in `app/photos/`) or a full `https://` URL. Only use photos you have the right to publish.
- `rating` is a number shown with one decimal. `hours` is free text shown as written; the app does not work out whether a place is open.
- Records with a missing or duplicate `id`, or without coordinates, are skipped with a console warning.

## Add a category

Add one line to `app/data/categories.json`:

```json
{ "id": "bar", "label": "Bars", "one": "Bar", "icon": "bar", "color": "#B9A7FF" }
```

- `label` is the plural used on chips and tiles; `one` is the singular used in "Bar · ul. Szeroka".
- `icon` is one of the names in the `ICONS` map in `js/components.js`: `food`, `cafe`, `sight`, `shop`, `bar`, `museum`, `park`, `bed`, `star`, `pin`. To add another icon, add its SVG path there.

## Add a screen

1. Create `app/js/screens/<name>.js` exporting `{ id, label, icon, tab: true, mount?(root), render?() }`. `mount` runs once; `render` runs each time the screen is shown and whenever favorites, visited or preferences change. Copy `saved.js` as a starting point.
2. Import it in `app/js/app.js` and add it to the `screens` array. The tab and the `#id` route are created from that entry.
3. Add the file to `PRECACHE` in `app/sw.js` so it is available on the first offline launch.

## Map and routing services

**Map: MapLibre GL JS 5.24 with OpenFreeMap vector tiles.** It replaced Leaflet with OpenStreetMap raster tiles because:

- Vector tiles are restyled in `js/map-style.js` to the V4 palette, with only what helps on foot: streets, footpaths, buildings, parks, water, street names and a few landmarks. No shop icons, no 3D, no tilt or rotation.
- They stay sharp on a retina screen at every zoom and zoom smoothly; raster tiles blur between zoom levels.
- OpenFreeMap is free, needs no key or account, and sets no request limit. Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) is shown on the map.
- Cost: MapLibre is a larger download than Leaflet (about 1 MB, cached after the first visit) and needs WebGL, which every current iPhone has.

**Walking routes: FOSSGIS `routed-foot`, with FOSSGIS Valhalla as fallback.** No API key. A route is requested only when a walk starts; requests are kept at least 1.1 s apart, and automatic re-routing (more than 40 m off the route) happens at most every 15 s. Lists and the place sheet use straight-line distance and an estimated walking time (distance × 1.25 at about 80 m a minute), never the routing service. If routing is unavailable, the panel offers **Try again** and Apple Maps.

**Offline:** only map tiles that were actually viewed are cached (max 600 files, refreshed after 7 days). Nothing is downloaded in advance.

## Deploy and updates

**Deploying a change:** commit and push to `main`. The workflow in `.github/workflows/deploy.yml` publishes `app/` (and nothing else) within a minute or two. From `app/dev/` only `test-places.json` and `test-photo.svg` are published.

**How updates reach the phone:** each deploy stamps `sw.js` with the commit id, so the browser installs a new service worker with a freshly downloaded copy of the app. An open or resumed app reloads itself once when the new version is ready. During a walk the reload waits until the walk ends.

**Install on the iPhone:**

1. Open the live URL in **Safari** → Share → **Add to Home Screen**.
2. In iOS Settings → Privacy & Security → Location Services → Safari Websites: "While Using the App" and **Precise Location** on.

The contact address the routing service's terms ask for is set in `app/data/trip.json` (`"contact"`) and shown at the bottom of Home. All paths in the app are relative, so it also runs from any other static HTTPS host.

## Known limitations

- **Only tested in Chrome's iPhone emulation.** Still to verify on a real iPhone: the Safari location prompt, the compass cone (iOS asks for motion access once), map performance, Home Screen install, safe areas around the notch and home bar, the drag feel of the place sheet, GPS inside the installed app, and the hand-off to Apple Maps.
- iOS gives web apps no GPS in the background or with the screen locked. The position updates only while the app is open.
- iOS may ask for location permission again after a relaunch.
- Offline: the app, places, favorites and already-viewed map areas work. New map areas and walking routes need a connection.
- Favorites live in the browser's storage on one device. There is no sync or export yet.
- Remaining distance and time during a walk are scaled from the original route, not recalculated by the service.
- Map labels use the OpenFreeMap font (Noto Sans), not the app's fonts.

## Design history

`design/` keeps every design version for reference: the original inspiration, V2, V3, V4 (`design/design v4/`, the one implemented) and the earlier 3D map research. `design/app-v4-screenshots/` holds screenshots of the implemented app. V4's combined map-and-list "Explore" tab is deliberately not built: its list became the Nearby tab, and the map shows a selected place or a walk only.

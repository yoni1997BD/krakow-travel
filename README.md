# Kraków Travel PWA

Personal travel map for the Kraków trip (Dec 15–19, 2026): places, GPS and walking routes in an installable web app. Plain HTML, CSS and JavaScript, no build step, no backend, no API keys.

- Live app: <https://yoni1997bd.github.io/krakow-travel/>
- Same app with the labelled test places: <https://yoni1997bd.github.io/krakow-travel/?dev>
- Repository: <https://github.com/yoni1997BD/krakow-travel>

**Status:** the app follows Design V4 and uses a flat 2D vector map. The places dataset is intentionally empty; places are imported later with the workflow in [`content/`](content/README.md).

## How the app is organised

Four tabs:

| Screen | What it does |
|---|---|
| **Home** | The closest place with a one-tap walk, category shortcuts, recently viewed places. |
| **Nearby** | Every place, nearest first, with one category filter. |
| **Saved** | Favorites and Visited, nearest first, each row with its own Walk button. |
| **Map** | A live map centred on your GPS position, wherever you are. Every imported place is a category marker; markers that are close together merge into a numbered cluster (tap to zoom in). Pan, pinch to zoom and rotate with two fingers; the compass turns it back to north, the location button recentres and follows you. Tapping a marker, selecting a place elsewhere or starting a walk opens one of the two states below. |

**Map state 1, selected place.** The destination pin, your GPS position, and a draggable sheet. The sheet shows:

- Always: name, category and address, distance and walking time.
- When the data has them: a swipeable photo gallery (tap to view full screen), rating and reviews, hours, price range, description, recommended dishes or highlights with prices and photos, personal notes, and links (Instagram, website, menu, reservations, Google Maps, Apple Maps).

Save, **Instagram** (when the place has one) and **Walk there** stay pinned at the bottom edge. The close button returns to the tab you came from.

**Map state 2, walking navigation.** The route, your position, and one panel: minutes left, distance left, arrival time, a progress bar, **End** and an Apple Maps link. Other tabs show a "Walking to …" bar that leads back. On arrival the panel offers **Mark as visited**.

There is no explore mode: the map shows only places imported into the app, never external businesses. Without location permission the Map tab opens on Kraków and says so.

## Launch locally

```
cd "Travel Application/app"
python -m http.server 8123
```

Open <http://localhost:8123>. Any static server works. It must be `http://localhost` or HTTPS, not `file://`.

- `http://localhost:8123/?dev` loads eight labelled test places (cafés, two bakery branches, restaurant, attractions, shop, minimal records) from `app/dev/test-places.json`, with placeholder photos in `app/dev/photos/`.
- `http://localhost:8123/dev/selftest.html` runs the checks for distance, time, formatting and route geometry.
- After editing a file, reload **twice**: the service worker serves the cached copy first and updates it in the background.

## Folder structure

```
Travel Application/
  app/                     ← the whole app; this folder is the deploy root
    index.html             shell: screen container, nav, walking bar, toast
    manifest.webmanifest   install metadata
    sw.js                  offline cache (app files + already-viewed map tiles and photos)
    css/tokens.css         Design V4 tokens: colours, borders, shadows, type, motion, safe areas
    css/app.css            components and screens
    js/app.js              boot, navigation, screen registry, map state, app updates
    js/store.js            favorites, visited, recently viewed, preferences (localStorage) + GPS state + events
    js/data.js             loads and validates data/*.json
    js/geo.js              distance, walking-time estimate, formatting, route geometry, Apple Maps link
    js/components.js       icons, category badge, filter chips, place rows, empty state, toast with Undo
    js/gps.js              GPS position and compass heading
    js/map.js              the map view: MapLibre map, place markers and clusters, compass, position marker, destination pin, route line, camera
    js/map-style.js        the map's visual style (colours, which streets and labels show)
    js/sheet.js            map state 1: the place sheet
    js/gallery.js          photo strip and full-screen photo viewer
    js/routing.js          map state 2: route requests, progress, re-routing, arrival
    js/screens/            home.js, nearby.js, saved.js, search.js (no tab; opened from Home)
    js/welcome.js          welcome screen: trip photos crossfading behind the title, first launch each day
    welcome/               welcome photos (created by the import tool's welcome command)
    data/places.json       the places          ← empty for now; filled with content/tools/places.py
    photos/<id>/           optimized place photos (created by the import tool)
    data/categories.json   category config
    data/trip.json         trip name, dates, map centre, contact, welcome photos
    dev/                   test fixtures, self-test, icon source (not part of the app)
    icons/                 app icons
    vendor/                MapLibre GL JS and the two fonts, each with its license
  content/                 place schema, input format, templates and the import/validation tool; never deployed
  inbox/                   raw photos and notes from the user (git-ignored)
  design/                  design references V1–V4 and screenshots; never deployed
  research/  references/   background material; never deployed
```

## Add a place

Places are imported with the workflow in [`content/`](content/README.md), never typed into the JSON by hand:

- **What to send:** [`content/INPUT-FORMAT.md`](content/INPUT-FORMAT.md) explains the plain-text template and the photo folder.
- **Fields and rules:** [`content/SCHEMA.md`](content/SCHEMA.md) lists every field, plus the category, id and duplicate rules.
- **The tool:** `content/tools/places.py` adds and updates records without duplicates. It also optimizes photos to WebP into `app/photos/<id>/` and validates everything.

Home, Nearby, Saved, the map markers and the sheet all read from `app/data/places.json`, so nothing else changes. Place ids are permanent, because favorites and visited history are stored by id.

## Add a category

Add one line to `app/data/categories.json`:

```json
{ "id": "bar", "label": "Bars", "one": "Bar", "icon": "bar", "color": "#B9A7FF", "itemsTitle": "What to order" }
```

- `label` is the plural used on chips and tiles; `one` is the singular used in "Bar · ul. Szeroka".
- `subcategories` (optional): `[{ "id": "wine", "label": "Wine Bars", "one": "Wine bar" }]`. Search shows them as a second row of chips once the category is picked; a place's `"subcategory"` is one of these ids.
- `icon` is one of the names in the `ICONS` map in `js/components.js`: `food`, `cafe`, `bakery`, `breakfast`, `sight`, `shop`, `bar`, `museum`, `park`, `bed`, `star`, `pin`. To add another icon, add its SVG path there.
- `itemsTitle` is the heading of the recommended-items section ("What to order"); `addressOptional: true` lets places in this category skip the street address (outdoor attractions).

## Add a screen

1. Create `app/js/screens/<name>.js` exporting `{ id, label, icon, tab: true, mount?(root), render?() }` (leave out `tab` for a screen opened from another one, like Search; `under: 'home'` keeps that tab highlighted). `mount` runs once; `render` runs each time the screen is shown and whenever favorites, visited or preferences change. Copy `saved.js` as a starting point.
2. Import it in `app/js/app.js` and add it to the `screens` array. The tab and the `#id` route are created from that entry.
3. Add the file to `PRECACHE` in `app/sw.js` so it is available on the first offline launch.

## Map and routing services

**Map: MapLibre GL JS 5.24 with OpenFreeMap vector tiles.** It replaced Leaflet with OpenStreetMap raster tiles because:

- Vector tiles are restyled in `js/map-style.js` to the V4 palette, with only what helps on foot: streets, footpaths, buildings, parks, water, street names and a few landmarks. No shop icons and no 3D or tilt; two-finger rotation is allowed and the compass resets it.
- They stay sharp on a retina screen at every zoom and zoom smoothly; raster tiles blur between zoom levels.
- OpenFreeMap is free, needs no key or account, and sets no request limit. Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) is shown on the map.
- Cost: MapLibre is a larger download than Leaflet (about 1 MB, cached after the first visit) and needs WebGL, which every current iPhone has.

**Walking routes: FOSSGIS `routed-foot`, with FOSSGIS Valhalla as fallback.** No API key. A route is requested only when a walk starts; requests are kept at least 1.1 s apart, and automatic re-routing (more than 40 m off the route) happens at most every 15 s. Lists and the place sheet use straight-line distance and an estimated walking time (distance × 1.25 at about 80 m a minute), never the routing service. If routing is unavailable, the panel offers **Try again** and Apple Maps.

**Offline:** only map tiles and place photos that were actually viewed are cached:

- Map tiles: at most 600 files, refreshed after 7 days.
- Photos: at most 300 files, refreshed in the background.

Nothing is downloaded in advance. Photo files are never overwritten: a replaced photo gets a new file name, so no phone keeps showing an old copy.

## Deploy and updates

**Deploying a change:** commit and push to `main`. The workflow in `.github/workflows/deploy.yml` publishes `app/` (and nothing else) within a minute or two. From `app/dev/` only `test-places.json` and the placeholder test photos in `dev/photos/` are published.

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

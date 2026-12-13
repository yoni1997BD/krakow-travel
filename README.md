# Kraków Travel PWA

Personal travel map for the Kraków trip (Dec 15–19, 2026): places, GPS and walking routes in an installable web app. Plain HTML, CSS and JavaScript, no build step, no backend, no API keys.

- Live app: <https://yoni1997bd.github.io/krakow-travel/>
- Same app with the labelled test places: <https://yoni1997bd.github.io/krakow-travel/?dev>
- Repository: <https://github.com/yoni1997BD/krakow-travel>

**Status:** the app follows Design V4 and uses a flat 2D vector map. It holds 156 places (cafés, breakfast and brunch, steak, sushi and Italian restaurants, attractions and museums, Christmas markets and hidden gems, bars, clubs and romantic evenings, unique shops, six shopping centres with a directory of 904 stores), 56 structured English menus with 5,099 items, 32 dated events for 15–19 Dec and visitor info for 56 places. Content is imported with the workflow in [`content/`](content/README.md).

## How the app is organised

Five tabs:

| Screen | What it does |
|---|---|
| **Home** | The closest place with a one-tap walk, category shortcuts (a place counts in every category it is classified in), **What's on** (events by day), recently viewed places. |
| **Nearby** | Every place, nearest first, with one category filter. |
| **Search** (from Home) | Name, dish, street or event; category and subcategory chips; a **Places / Events** switch with one chip per trip day when the category has events. |
| **Plan** | One itinerary per trip day: add places from Search (or **Add to a day** on any place), order them by drag or arrows, give each a planned time, see the real walking legs between them and the day's totals, and start walking. See [Daily plan, Stay and filters](#daily-plan-stay-and-filters). |
| **Saved** | Favorites and Visited, nearest first, each row with its own Walk button. |
| **Map** | A live map centred on your GPS position, wherever you are. Every imported place is a category marker; markers that are close together merge into a numbered cluster (tap to zoom in). Pan, pinch to zoom and rotate with two fingers. The toolbar on the right has **Layers** (the map style: Classic or Detailed Streets, see [Map styles](#map-styles-classic-and-detailed-streets)), **Stay** (walk to your accommodation), **Plan** (the day's itinerary on the map), **Filter**, the compass (while rotated) and the location button (recentres and follows you). Tapping a marker, selecting a place elsewhere or starting a walk opens one of the states below. |

**Map state 1, selected place.** The destination pin, your GPS position, and a draggable sheet. The sheet shows:

- Always: name, category (plus its other classifications, e.g. "Breakfast spot · Coffee Shops") and address, distance and walking time.
- When the data has them: a swipeable photo gallery (tap to view full screen), rating and reviews, hours with "Open now", breakfast/brunch serving times, price range, **View menu**, description, **Tickets & visitor info** (or "Good to know" for bars), the place's events with **Add to plan**, recommended items ("What to order", "Signature drinks") and highlights ("What to see", "Photography tips") kept apart, personal notes, and links (Instagram, website, official menu, reservations, Google Maps, Apple Maps).

**View menu** opens a full-screen English menu: sections as chips, search inside the menu, "Our picks" (the recommended dishes, starred), prices in PLN with their unit ("54 zł / 100 g"), portions, pieces, variants, extras and dietary notes, and at the top whether it is complete or partial, the menu's date, when it was checked and a caution when it may be outdated. The official menu is one tap away. The menu file loads only when opened.

Save, **Instagram** (when the place has one) and **Walk there** stay pinned at the bottom edge. The close button returns to the tab you came from.

**Shops** (shopping centres only: Bonarka City Center, Designer Outlet Kraków, Galeria Krakowska, Galeria Kazimierz, Centrum Serenada, FACTORY Kraków). **Shops · N** sits in the compact sheet, under the distance. It opens the centre's full store directory (`js/shops.js`, data in `data/shops/<id>.json`, loaded only when opened):

- **Header:** stores, active deals and Tax Free counts.
- **Search and filters:** search by store name; **Active deals**, **Deals + Tax Free**, Tax Free (branch verified, brand level, unknown, not applicable), category, floor or zone, and Favorites. Filters combine, and each one shows how many stores it would leave.
- **Store cards:** floor or unit, the deal label, end dates that fall within the trip ("Ends Wed 16 Dec", "Ended …" once past, by Kraków date) and Tax Free status.
- **Store details:** a sheet with every promotion text, its conditions and sources, exactly as researched.

Back (or the iPhone swipe) closes only the top layer. The map, its zoom and the sheet underneath stay as they were. Search, filters and scroll position last for the session, per centre. Favorite stores are kept on the phone (`krakow-travel:shop-favs:v1`).

**Map state 2, walking navigation.** The route, your position, and one panel: minutes left, distance left, arrival time, a progress bar, **End** and an Apple Maps link. Other tabs show a "Walking to …" bar that leads back. On arrival the panel offers **Mark as visited**, or **Complete stop** / **Skip** when the walk is part of the daily plan.

**Map state 3, daily plan.** A day's stops as numbered markers (the next one marigold, done and skipped ones faded), the planned legs as a dashed line, and a panel with the next unfinished stop, **Start route** / **Walk to next stop**, **Skip** and **Exit**. The day stays on the map while you look at a place or walk somewhere else.

There is no explore mode: the map shows only places imported into the app, never external businesses. Without location permission the Map tab opens on Kraków and says so.

## Daily plan, Stay and filters

**Storage.** Everything lives in the browser's localStorage on the phone, no account or backend: the plan in the `plan` field of `krakow-travel:v1` as `{ days: { "2026-12-15": [ { id, placeId, time, status } ] } }` (one list per trip day from `data/trip.json`, in the order you chose; `id` is the stop's own id, `placeId` the permanent place id), the selected days and the Stay in `prefs`, and the walking legs between stops in `krakow-travel:legs:v1` (keyed by place pair and rounded coordinates, capped at 60). It survives reloads and app updates; `store.js` drops anything it cannot read.

**Stop progress.** A stop is `pending`, `arrived`, `done` or `skipped`. The app never reorders or removes stops by itself. Arrival is detected from GPS: two consecutive fixes within 35 m with accuracy under 50 m while walking to the stop (routing.js), or within 40 m while no walk is active (plan.js). Arriving only marks the stop *arrived* and shows **Complete stop**; completing is always your tap. **Complete stop** also marks the place visited (a visited place is never completed automatically). Everything can be done by hand on the Plan tab: complete, skip, undo, remove, move.

**Navigation state vs the plan.** The active walk (`routing.js`) and the itinerary (`plan.js`) are independent. A walk started from the plan carries the stop's id, so arriving and completing move the plan on to the next stop. A walk to any other place, or to the Stay, replaces the active walk and leaves the plan untouched; it never becomes a planned stop. When that walk ends, the map returns to the plan state with the next unfinished stop. **Plan** in the toolbar (or **Walk to next stop**) resumes: it finds the first stop that is neither done nor skipped, requests a new walking route from your current position to it, and reuses the cached legs for the rest of the day. When every stop is done or skipped the panel shows the completed day.

**Dynamic rerouting** (`routing.js`, every walk): a fix counts as off route when it is further from the route line than 40 m or the GPS accuracy, whichever is larger; three consecutive off-route fixes, at least 15 s after the previous request, trigger one new route from the current position. Fixes worse than 100 m accuracy are ignored for decisions. A late answer to an older request is dropped, the previous route stays on the map while the new one is calculated, and when the request fails (offline) the panel says "Rerouting unavailable" and keeps the last route. A straight line is never shown as a route. Rerouting never recentres the map and never changes the plan.

**Stay.** The accommodation is entered once in the app (toolbar **Stay** or the Plan tab): type the address and **Find address** (OpenStreetMap Nominatim, one request per tap), or **Use my location** while you are there, or type the coordinates. It is stored in the phone's preferences only; nothing about it is in this repository or the deployed files. Tapping **Stay** starts a walk home like any other walk.

**Filters** (toolbar **Filter**) narrow the place markers only; the destination, the Stay and the planned stops are never hidden. Categories and subcategories come from `data/categories.json`, so new ones appear automatically. Distance is a straight line from your GPS position (the sheet says so) with a faint circle on the map; it follows you after you move 15 m, and without a position it explains that it needs your location instead of guessing. Opening status uses the published hours (below) and re-evaluates once a minute. **Saved places only** and **Hide visited places** use your lists. **Reset** clears everything; the Filter button stays lit while filters are on. A filter lasts until the app is closed: every launch shows all places.

**Opening hours** (`js/hours.js`). The `hours` text of each place (format in `content/SCHEMA.md`) is parsed into weekday periods: day ranges including wrapped ones (`Sun–Thu`), `Daily`, closed days, closing after midnight (`Fri–Sat 9:00–1:00`), a trailing note in parentheses. The status is worked out in Europe/Warsaw whatever the phone's timezone: open now (with the closing time), closed (with the next opening), or unknown when the text cannot be read or is missing. Unknown never counts as open: "Open now" and "Opening soon" (within 30, 60 or 90 minutes) exclude it. The place sheet shows the status labelled "by published hours": it is not live availability. Checked by `dev/selftest.html`.

## Launch locally

```
cd "Travel Application/app"
python -m http.server 8123
```

Open <http://localhost:8123>. Any static server works. It must be `http://localhost` or HTTPS, not `file://`.

- `http://localhost:8123/?dev` loads eight labelled test places (cafés, two bakery branches, restaurant, attractions, shop, minimal records) from `app/dev/test-places.json`, with placeholder photos in `app/dev/photos/`.
- `http://localhost:8123/?private` adds the reference-only research photos (no permission to publish) from the git-ignored `app/private/` folder to the production places, so their galleries can be checked locally. Build it with `python content/tools/withheld.py` (see `content/README.md` → Research packages). It never reaches GitHub or the live site.
- `http://localhost:8123/dev/selftest.html` runs the checks for distance, time, formatting, route geometry and opening hours.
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
    js/map-style.js        the map styles: Classic (colours, which streets and labels show), Detailed Streets made 2D, the app's own layers on top
    js/basemap.js          the map style picker (Layers), the MapTiler key and loading of Detailed Streets
    js/sheet.js            map state 1: the place sheet
    js/gallery.js          photo strip and full-screen photo viewer
    js/routing.js          map state 2: route requests, progress, re-routing, arrival
    js/plan.js             map state 3 and the daily plan: stops, progress, cached legs, resume, plan panel
    js/stay.js             the accommodation: setup sheet, stored on the phone only
    js/filters.js          map filters: categories, distance, opening status, saved, visited
    js/hours.js            opening hours (with date exceptions) and event times, in Kraków time
    js/menu.js             the View menu screen (loads data/menus/<key>.json on demand)
    js/shops.js            a shopping centre's store directory and store details (loads data/shops/<id>.json on demand)
    js/visit.js            the Tickets & visitor info card (loads data/visit.json on demand)
    js/events.js           event cards, status labels, Add to plan
    js/screens/            home.js, nearby.js, plan.js, saved.js, search.js (no tab; opened from Home, also the Plan tab's picker)
    js/welcome.js          welcome screen: trip photos crossfading behind the title, first launch each day
    welcome/               welcome photos (created by the import tool's welcome command)
    data/places.json       the places (filled with content/tools/places.py)
    data/menus/            one structured English menu per place or shared by branches (krakow-menu/2)
    data/shops/            one store directory per shopping centre (krakow-shops/1, written by content/tools/shops.py)
    data/events.json       dated events linked to places
    data/visit.json        tickets and visitor info per place
    photos/<id>/           optimized place photos (created by the import tool)
    data/categories.json   category config
    data/trip.json         trip name, dates, map centre, contact, welcome photos
    dev/                   test fixtures, self-test, icon source (not part of the app)
    icons/                 app icons and the two map style thumbnails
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
{ "id": "spa", "label": "Spas", "one": "Spa", "icon": "star", "color": "#9ED9E8", "itemsTitle": "What to book" }
```

- `label` is the plural used on chips and tiles; `one` is the singular used in "Bar · ul. Szeroka".
- `subcategories` (optional): `[{ "id": "wine", "label": "Wine Bars", "one": "Wine bar" }]`. Search shows them as a second row of chips once the category is picked; a place's `"subcategory"` is one of these ids.
- `icon` is one of the names in the `ICONS` map in `js/components.js`: `food`, `cafe`, `bakery`, `breakfast`, `sight`, `shop`, `bar`, `museum`, `park`, `bed`, `star`, `pin`. To add another icon, add its SVG path there.
- `itemsTitle` is the heading of the recommended-items section ("What to order"), `highlightsTitle` the heading for items of type `highlight` ("What to see"); both can be set per subcategory too. `addressOptional: true` lets places in this category skip the street address (outdoor attractions).
- A place belongs to one primary category and may list more in `also` (`["breakfast/brunch"]`): it then appears, once, under each of them. See `content/SCHEMA.md`.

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

### Map styles: Classic and Detailed Streets

**Layers** in the map toolbar opens the map style picker: tap a style and the map switches (two taps in all). The choice is saved on the phone (`prefs.basemap` in `krakow-travel:v1`) and restored on the next launch. Classic is the default.

| | Classic (default) | Detailed Streets (optional) |
|---|---|---|
| Source | OpenFreeMap vector tiles, our own style (`js/map-style.js`) | MapTiler Streets v4 (`streets-v4`), MapTiler's style made 2D (`flatStreets`) |
| Data | OpenStreetMap, tiles up to z14 | OpenStreetMap, tiles up to z15 |
| Shows | streets, paths, buildings, parks, water, street names, a few landmarks | also sidewalks, crossings, steps, one-way arrows, trees, landmark and museum labels, ATMs, pharmacies, toilets |
| Offline | viewed areas, from the service worker | no (falls back to Classic) |
| Cost | free, no key, no limit | free MapTiler plan, billed per request (below) |

**What a switch changes.** Only the base map. `setBasemap()` in `js/map.js` calls MapLibre's `setStyle` with `carryOverlays`, which copies the app's own sources (places, plan stops and legs, walking route, GPS circle, distance filter) with their current data into the new style, so nothing is recalculated and nothing reloads: camera, rotation, follow mode, the open sheet, the walk, the plan, filters, favorites and visited all stay. Marker icons are re-added if MapLibre rebuilds the style (`styleimagemissing`). Streets v4 is adapted in `flatStreets`: the 3D building layer is removed (the flat building layer continues at every zoom), labels use the local Polish `name` (Streets v4 prefers English on some, e.g. "Main Square"), POI icons that compete with the app's places (food, shops, hotels, malls) and car-only ones (parking, fuel, charging) are hidden, and the style's camera is dropped so a switch never moves the map. Rotation and the compass work as on Classic; tilt stays off.

**Fallback.** If Detailed Streets cannot load (no key, key refused, origin not allowed, network error, no answer within 6 s) or three of its requests fail later (offline, quota used up, MapTiler down), the map switches to Classic once and says "Detailed Streets is temporarily unavailable. Switched to Classic Map." It never retries by itself; picking Detailed Streets again retries, and the saved choice stays, so the next launch tries again.

**MapTiler account and key.** Free plan of the trip's MapTiler Cloud account: 100,000 API requests and 5,000 map sessions a month, no card on file; when a limit is reached MapTiler pauses the service until the next month (it does not charge), and the app falls back to Classic. The free plan requires the MapTiler logo on the map (shown bottom left with "© MapTiler © OpenStreetMap contributors"). The app uses plain MapLibre, so MapTiler counts **requests**, not sessions (session billing needs MapTiler's own SDK): each vector tile is one request; the style, fonts and sprites are free. Tiles stop at z15, so walking zooms (16–19) reuse the z15 tiles, and the browser caches tiles for 4 hours. Opening a new area costs about 10–15 requests. Check usage at cloud.maptiler.com → Analytics.

The key (`MAPTILER_KEY` in `js/basemap.js`, key "Krakow Travel Application") is a browser key, so it is public by design; it is locked in MapTiler Cloud → API keys → Allowed HTTP origins to `yoni1997bd.github.io`. For local testing add `localhost` there (MapTiler refuses the key from any other origin, and the app then falls back to Classic), and remove it again afterwards. To turn Detailed Streets off, set the key to `''`.

**Caching.** MapTiler's terms allow caching only in the user's own browser cache, so the service worker never stores Detailed Streets responses (`sw.js` lets them through to the network) and nothing is downloaded in advance.

**Walking routes: FOSSGIS `routed-foot`, with FOSSGIS Valhalla as fallback.** No API key. A route is requested when a walk starts and, for the daily plan, once per pair of consecutive stops (then cached); all requests go through one queue at least 1.1 s apart, and automatic re-routing (three consecutive fixes more than 40 m off the route) happens at most every 15 s. Lists and the place sheet use straight-line distance and an estimated walking time (distance × 1.25 at about 80 m a minute), never the routing service. If routing is unavailable, the panel offers **Try again** and Apple Maps.

**Offline:** only map tiles and place photos that were actually viewed are cached:

- Map tiles: at most 600 files, refreshed after 7 days.
- Photos: at most 300 files, refreshed in the background.
- Menus, shop directories and visitor info: at most 80 files, kept once opened and refreshed in the background, so a menu or directory opened once with a connection also opens offline. Open each centre's **Shops** once before going to the malls, which often have weak signal.

Detailed Streets (MapTiler) is never cached by the service worker; without a connection the map uses Classic. Nothing is downloaded in advance. Photo files are never overwritten: a replaced photo gets a new file name, so no phone keeps showing an old copy.

## Deploy and updates

**Deploying a change:** commit and push to `main`. The workflow in `.github/workflows/deploy.yml` publishes `app/` (and nothing else) within a minute or two. From `app/dev/` only `test-places.json` and the placeholder test photos in `dev/photos/` are published.

**How updates reach the phone:** each deploy stamps `sw.js` with the commit id, so the browser installs a new service worker with a freshly downloaded copy of the app. An open or resumed app reloads itself once when the new version is ready. During a walk the reload waits until the walk ends.

**Install on the iPhone:**

1. Open the live URL in **Safari** → Share → **Add to Home Screen**.
2. In iOS Settings → Privacy & Security → Location Services → Safari Websites: "While Using the App" and **Precise Location** on.

The contact address the routing service's terms ask for is set in `app/data/trip.json` (`"contact"`) and shown at the bottom of Home. All paths in the app are relative, so it also runs from any other static HTTPS host.

## Known limitations

- **Only tested in Chrome's iPhone emulation.** Still to verify on a real iPhone: the Safari location prompt, the compass cone (iOS asks for motion access once), map performance, Home Screen install, safe areas around the notch and home bar, the drag feel of the place sheet and of reordering stops, the bottom-sheet dialogs (filters, day picker, Stay setup) with the keyboard open, arrival detection and rerouting with real GPS noise, GPS inside the installed app, and the hand-off to Apple Maps.
- iOS gives web apps no GPS in the background or with the screen locked. The position updates only while the app is open.
- iOS may ask for location permission again after a relaunch.
- Offline: the app, places, favorites and already-viewed map areas (Classic) work. New map areas, Detailed Streets and walking routes need a connection.
- Detailed Streets: switching shows the new base map once its first tiles arrive (about 1–2 s in emulation, faster with cached tiles); the app's markers, plan and route stay drawn throughout. It draws more layers than Classic (169 vs 37), so it settles about 0.5–1.5 s later per view in emulation; scrolling and zooming ran at 60 fps in both. Real-iPhone performance is still to be checked. Some MapTiler POI icons are missing from MapTiler's own sprite (the console warns once per icon; the label still shows).
- Favorites live in the browser's storage on one device. There is no sync or export yet.
- Photos of the breakfast places, restaurants and bars from the Dec 2026 research are not published: they come from the businesses' Instagram accounts without republication permission (marked reference-only in the research packages). Those places show their details, menus and links without a gallery. Attractions, museums and Christmas places use Wikimedia Commons photos with their credit.
- Menus are translations of the official menus as checked on 12 Dec 2026. Some are partial or older; the menu screen says so.
- Remaining distance and time during a walk are scaled from the original route, not recalculated by the service.
- Map labels use the OpenFreeMap font (Noto Sans), not the app's fonts.

## Design history

`design/` keeps every design version for reference: the original inspiration, V2, V3, V4 (`design/design v4/`, the one implemented) and the earlier 3D map research. `design/app-v4-screenshots/` holds screenshots of the implemented app. V4's combined map-and-list "Explore" tab is deliberately not built: its list became the Nearby tab, and the map shows a selected place or a walk only.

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
| **Home** | The closest place with a one-tap walk, **Romantic Winter Itineraries** (see [below](#romantic-winter-itineraries)), category shortcuts (a place counts in every category it is classified in), **What's on** (events by day), recently viewed places. |
| **Nearby** | Every place, nearest first, with one category filter. |
| **Search** (from Home) | Name, dish, street or event; category and subcategory chips; a **Places / Events** switch with one chip per trip day when the category has events. |
| **Plan** | One page per trip day (the day chips at the top switch between them): add places from Search (or **Add to a day** on any place), load one of the romantic itineraries (**Use a romantic itinerary**) and edit it freely, order the stops by drag (or let **Optimize route** propose a shorter order), give each a planned time, choose where the day starts and ends (home by default), see the real walking legs between them and the day's totals, **View route** on the map, **Start Exploring**, and **Reset** the day (asks first, with Undo). See [Daily plan, Stay and filters](#daily-plan-stay-and-filters). |
| **Saved** | Favorites and Visited, nearest first, each row with its own Walk button. |
| **Map** | A live map centred on your GPS position, wherever you are. (Location starts on a tap the first time, as iOS requires; once it has worked on the phone, every later launch resumes it by itself, so Home and Nearby are sorted at once.) Every imported place is a category marker; markers that are close together merge into a numbered cluster (tap to zoom in). Pan, pinch to zoom and rotate with two fingers. The toolbar on the right has **Layers** (the map style: Classic or Detailed Streets, see [Map styles](#map-styles-classic-and-detailed-streets)), **Stay** (walk to your accommodation), **Plan** (pick the day whose itinerary the map shows), **Filter**, the compass (while rotated) and the location button (recentres and follows you). Once the stay is set up, a green home marker is always on the map; tapping it opens its sheet (address, check-in and check-out, distance, **Navigate home**, Apple Maps, Google Maps, **Copy address**). Tapping a marker, selecting a place elsewhere or starting a walk opens one of the states below. |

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

**Map state 2, walking navigation.** The route, your position, and one panel: minutes left, distance left, arrival time, a progress bar, **End** and an Apple Maps link (and **Skip stop** when the walk is part of the daily plan). From a position outside the trip area (more than 150 km from Kraków) no route is requested: the panel says walking navigation is unavailable and the planned itinerary stays a preview. Other tabs show a "Walking to …" bar that leads back. On arrival the panel offers **Mark as visited**, or **Complete stop** / **Skip** when the walk is part of the daily plan.

**Map state 3, daily plan.** The map shows only the selected day: the home marker, the day's stops as numbered cobalt markers, and its route.

- **Route.** One solid cobalt line with a white outline per segment (start → stop 1 → … → last stop → end), following the real walking route, with arrowheads in walking order and a "8 min · 600 m" label per segment from street level up. Where segments share a street or cross, the arrows show the direction; selecting a stop or a segment highlights it, draws it on top and fades the rest. A segment whose route is still loading or failed is not drawn at all (never a straight line).
- **Markers.** The next stop is larger with a marigold ring, the selected one larger with a halo, a done stop green with a check, a skipped one faded. Overlapping markers stack cleanly with the next and selected on top; tapping a pile zooms in until the stops separate, and at street level lists them. A custom start or finish has its own marker (the finish a marigold flag).
- **Route only / All places** (top of the map). Route only is the default whenever a day is opened. All places brings the other imported places back, smaller and paler with grey clusters, so you can open one and **Add to a day** (the day on the map is preselected). Switching never changes the plan.
- **The itinerary sheet.** Header: the day (tap to switch), **Fit route** (frames the whole day again; the map never re-frames by itself after you move it) and **Exit**; then stops, total distance and time, and whether the day returns home. Below: the next stop with the planned walk to it, **Start Exploring** and **Optimize**. Pull the sheet up (or tap its handle) for the ordered timeline with drag-to-reorder; it scrolls by itself, never the map. Tapping a stop on the map or in the timeline selects it in both: the sheet shows the stops before and after with the walk to each, **Walk there**, **Details** and remove. Tapping a segment (map or timeline) shows that walk.

The day stays on the map while you look at a place or walk somewhere else.

There is no explore mode: the map shows only places imported into the app, never external businesses. Without location permission the Map tab opens on Kraków and says so.

## Daily plan, Stay and filters

**Storage.** Everything lives in the browser's localStorage on the phone, no account or backend: the plan in the `plan` field of `krakow-travel:v1` as `{ days: { "2026-12-15": [ { id, placeId, time, status, locked? } ] }, opts: { "2026-12-15": { start?, end?, undo? } } }` (one list per trip day from `data/trip.json`, in the order you chose; `id` is the stop's own id, `placeId` the permanent place id), the selected days and the Stay in `prefs`, and the walking legs in `krakow-travel:legs:v1` (keyed by point pair and rounded coordinates, capped at 150). It survives reloads and app updates; `store.js` drops anything it cannot read, and a plan saved before `opts` and `locked` existed loads unchanged with the defaults.

**Each day is independent.** Its stops, order, start and end, progress and optimization undo are its own. Switching day replaces everything the map draws for the plan and frames the new day; routes are cached by point pair, so a late answer for another day can only fill the cache. **Reset <day>** (at the end of the day's page) asks for confirmation, then clears that day only: its stops, its start and end, the itinerary it held and its stashed own stops (`resetDay` in `plan.js`); the toast's **Undo** puts everything back. Other days and other itineraries' saved progress are never touched.

**Start and end of a day.** Tap the first or last row of the timeline. Start: **Home** (the default), **My current location**, **First planned stop**, or a **Custom location** (any place in the app). End: **Return home** (the default), **End at the last planned stop**, or a custom location. Home needs the Stay to be set up; until then the day is planned from its first stop to its last.

**Planning versus live navigation.** A plan is worked out from its own points only: the configured start, the stops in order, the configured end. The distances, times, totals and the map's framing never involve the GPS position, so the plan is the same wherever you are, needs no location permission, and from home shows Kraków rather than a route across Europe. (The one exception is a day you set to start at "my current location"; outside the trip area that start is left out and the row says so.) GPS is used when you start a walk (**Start Exploring**, **Walk to next stop**, **Walk there**, **Navigate home**) and to notice that you reached a stop. A walk is never requested from outside the trip area (150 km around the trip's centre, `inTripArea` in `data.js`).

**Segments and totals.** Each segment has its two points, its route geometry, distance, walking time and a status: a real route, still calculating, or unavailable (offline, or the routing service failed). The day's totals are the sum of its segments; while any segment is an estimate (straight line × 1.25) the total is marked "≈ … estimated". Routes are requested one at a time, 300 ms after the last change, and only for pairs still in the plan, so quick reordering does not fetch the orders in between; unchanged segments are never requested again.

**Optimize route.** Proposes a shorter order and shows it next to the current one (distance, walking time, stops, the saving, the new order). Nothing changes until **Apply optimized route**; **Keep original route** closes it, and after applying, **Undo** (the toast, or **Undo optimization** on the Plan tab until you reorder by hand) puts the old order back. The start and end stay, no stop is ever dropped, and a stop keeps its position if you lock it (**Keep in place** in the same sheet), if it has a planned time, or if it is already reached. One request to the routing service's table gives every walking time between the day's points; the order is then improved locally (`optimizeOrder` in `geo.js`: nearest-neighbour seed plus swap, move and reverse, checked by `dev/selftest.html`). If the table cannot be fetched the comparison uses straight-line estimates and says so.

**Stop progress.** A stop is `pending`, `arrived`, `done` or `skipped`. The app never reorders or removes stops by itself. Arrival is detected from GPS: two consecutive fixes within 35 m with accuracy under 50 m while walking to the stop (routing.js), or within 40 m while no walk is active (plan.js). Arriving only marks the stop *arrived* and shows **Complete stop**; completing is always your tap, and passing near a place never marks it visited. **Complete stop** also marks the place visited (a visited place is never completed automatically). Everything can be done by hand on the Plan tab: walk to a stop, complete, skip, undo, remove, and reorder (drag the handle, or focus it and use the arrow keys).

**Start Exploring.** Walks to the first unfinished stop from your current position. On the way the panel has **End**, the Apple Maps link, **Skip stop** (the stop stays in the plan, marked skipped) and, within 150 m of the stop, **I'm here** (arrive by hand when GPS between tall facades never gets close enough). The map frames the whole route first and starts following you once you have walked about 40 m (any walk, not only planned ones); moving the map by hand stops the following, the location button starts it again. On arrival: **Complete stop** or **Skip**, then the walk continues to the next stop, and after the last one to the day's end (home, or the custom finish). The live route is the boldest line on the map; segments already walked fade.

**Navigation state vs the plan.** The active walk (`routing.js`) and the itinerary (`plan.js`) are independent. A walk started from the plan carries the stop's id, so arriving and completing move the plan on to the next stop. A walk to any other place, or to the Stay, replaces the active walk and leaves the plan untouched; it never becomes a planned stop. When that walk ends, the map returns to the plan state with the next unfinished stop and **Walk to next stop**. When every stop is done or skipped the sheet shows the completed day with **Walk home**.

**Dynamic rerouting** (`routing.js`, every walk): a fix counts as off route when it is further from the route line than 40 m or the GPS accuracy, whichever is larger; three consecutive off-route fixes, at least 15 s after the previous request, trigger one new route from the current position. Fixes worse than 100 m accuracy are ignored for decisions. A late answer to an older request is dropped, the previous route stays on the map while the new one is calculated, and when the request fails (offline) the panel says "Rerouting unavailable" and keeps the last route. A straight line is never shown as a route. Rerouting never recentres the map and never changes the plan.

**Stay (home base).** The accommodation is entered once in the app (toolbar **Stay** or the Plan tab): an optional name, the address with **Find address** (OpenStreetMap Nominatim, one request per tap) or **Use my location** while you are there or typed coordinates, and optional check-in and check-out times. It is stored in the phone's preferences only; nothing about it is in this repository or the deployed files. From then on it is the green home marker on every map view (never filtered, clustered or numbered), the default start and end of every day, and one tap from a walk home (**Stay** in the toolbar, **Navigate home** in its sheet).

**Filters** (toolbar **Filter**) narrow the place markers only; the destination, the Stay and the planned stops are never hidden. Categories and subcategories come from `data/categories.json`, so new ones appear automatically. Distance is a straight line from your GPS position (the sheet says so) with a faint circle on the map; it follows you after you move 15 m, and without a position it explains that it needs your location instead of guessing. Opening status uses the published hours (below) and re-evaluates once a minute. **Saved places only** and **Hide visited places** use your lists. **Reset** clears everything; the Filter button stays lit while filters are on. A filter lasts until the app is closed: every launch shows all places.

**Opening hours** (`js/hours.js`). The `hours` text of each place (format in `content/SCHEMA.md`) is parsed into weekday periods: day ranges including wrapped ones (`Sun–Thu`), `Daily`, closed days, closing after midnight (`Fri–Sat 9:00–1:00`), a trailing note in parentheses. The status is worked out in Europe/Warsaw whatever the phone's timezone: open now (with the closing time), closed (with the next opening), or unknown when the text cannot be read or is missing. Unknown never counts as open: "Open now" and "Opening soon" (within 30, 60 or 90 minutes) exclude it. The place sheet shows the status labelled "by published hours": it is not live availability. Checked by `dev/selftest.html`.

## Romantic Winter Itineraries

Twenty ready-made romantic days from the Dec 2026 research (`Krakow_Romantic_Winter_Itineraries_HE.pdf`). Each one starts at the stay and ends there, or at its last stop with a taxi home.

**Where they appear.**
- **Home:** a section with the recommended route (20), the bad-weather alternative (10) and any route already on the plan.
- **All 20 itineraries** (`js/screens/routes.js`): a list that can be sorted by best overall, most romantic, Christmas, cold weather, least walking or route number.
- **A route's page:** its photo, score and rank, walking distance, duration and stops, the highlights, and the day hour by hour.
  - Each stop has its arrival time and its walk to the next stop. Optional stops are marked.
  - Meal and coffee breaks are listed, but no venue is named.
  - The page ends with the walk home, or the taxi home with its pickup point and an estimate.
  - It also has the weather alternative, ticket costs and the score breakdown.

**On the map.** **Show on map** (or **Start Exploring**) loads the route into a trip day's plan. The default day is today during the trip, otherwise Thursday 17 Dec; the page lets you pick another day. From a day's page on the Plan tab (**Use a romantic itinerary** / **Romantic itinerary**) the same list opens for that day and the route's page offers **Add to <day>**, which loads it and returns to the Plan tab (`putItinerary` in `itineraries.js`); the stops are copies, so editing the day never changes the itinerary itself. From then on it is the plan's own map state 3:
- numbered stops in order (optional ones white with a dashed ring);
- the real walking legs with "8 min · 600 m" labels;
- the planned arrival times;
- tap a stop for its photo, description and **Details**;
- Start Exploring, arrival, Complete stop and Skip.

The sheet's header and the Plan tab name the route. The Plan tab can take it off the day (**Remove**).

**Nothing is lost when switching.** The stops a day held before go to the plan's `stash`: the day's own stops under `day:<date>`, another route with its progress under its id. They come back when that route is opened again or the route is removed. A route already on a day opens on that day.

**Tram and taxi legs.**
- **Tram:** a stop reached by tram (Route 8's start, Route 17's light park and the ride back) carries `ride`. The plan doesn't walk, fetch, draw or count that leg; it shows how to ride instead, and **Directions** opens Apple Maps public transport.
- **Taxi:** five routes (3, 6, 7, 8, 15) end at their last stop, with a taxi home recommended. Walking back would retrace the route or add 1.7–2.9 km. Their day ends there (`end: 'last'`, `opts.taxi`). The route's page shows the pickup point and a car estimate (OSRM routed-car, worked out on the phone). The day-complete card offers Apple Maps driving directions home.

**Data.**
- **`data/itineraries.json`:** the routes, their stops (app place ids, planned times, `optional`, `ride`, the walk to the next stop) and their schedule with breaks. It also holds the scores (the research's subjective assessment) and the totals between stops.
- **`data/itinerary-routes.json`:** every stop-to-stop walking route as a polyline6. These were routed with OSRM foot between the app's own coordinates and checked against Valhalla. Opening a route seeds them into the plan's leg cache (`seedLegs`), so the route draws at once and offline.
- **The stay's walks:** the walks from and to the stay are never in the repository. The phone works them out: the plan's legs, plus one walking table for the totals on the cards, kept in `krakow-travel:itin-home:v1`.

Both files are built outside the repository by `research_notes/Krakow romantic winter itineraries/app/build_app.py`, from the research, `mapping.json` (research place → app place id) and the English texts. Re-run it after a place used by a route moves or is renamed.

## Flights and boarding passes

**Flights & boarding passes** on Home (`js/flights.js`) shows the booking code (copy, link to manage the booking), each flight (times, route, terminal, gate closing, the airport timeline, passengers with seat and bags) and its boarding passes: tap one to see it full screen (swipe between passengers), **Save** opens the phone's share sheet (Save to Files, AirDrop) or downloads the original PDF.

**The repository and the site hold them only encrypted**, because boarding passes carry passport numbers and the booking code. `data/flights.enc` is the flights file (format at the top of `js/flights.js`: flight details plus each boarding pass as the original PDF and a PNG preview) sealed with a trip code: AES-256-GCM, key from PBKDF2-SHA256 with 600 000 rounds and a random 60-bit code. Without the code it is unreadable.

- **On the phone, once:** Flights asks for the trip code, decrypts and keeps everything locally: details in a preference (`flights` in `krakow-travel:v1`), files in Cache Storage `flight-docs`, which `sw.js` keeps across deploys. From then on it opens straight away, offline too.
- **Updates (e.g. the return boarding passes):** rebuild the flights file outside the repo, seal it with the same code (`python content/tools/seal_flights.py <krakow-flights.json> --code <code>`), commit `app/data/flights.enc` and deploy. The phone keeps the code and imports a newer sealed file by itself at launch (`syncFlights`). A new code (`seal_flights.py` without `--code`) means typing it again.
- **Add boarding pass (PDF or photo)** under a flight adds one on the phone only. Photos open in the viewer; a PDF without a preview opens in the browser.
- The flights file and the code never go into the repository.

**Remove** (✕ on a pass, or **Remove flights from this phone**) needs a second tap.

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
    js/geo.js              distance, walking-time estimate, formatting, route geometry, the route optimizer, Apple Maps link
    js/components.js       icons, category badge, filter chips, place rows, empty state, toast with Undo
    js/gps.js              GPS position and compass heading
    js/map.js              the map view: MapLibre map, place markers and clusters, compass, position marker, destination pin, route line, camera
    js/map-style.js        the map styles: Classic (colours, which streets and labels show), Detailed Streets made 2D, the app's own layers on top
    js/basemap.js          the map style picker (Layers), the MapTiler key and loading of Detailed Streets
    js/sheet.js            map state 1: the place sheet
    js/gallery.js          photo strip and full-screen photo viewer
    js/routing.js          map state 2: route requests, progress, re-routing, arrival
    js/plan.js             map state 3 and the daily plan: stops, each day's start and end, cached legs, optimize, the itinerary sheet
    js/stay.js             the accommodation (home base): its sheet and setup, stored on the phone only
    js/filters.js          map filters: categories, distance, opening status, saved, visited
    js/hours.js            opening hours (with date exceptions) and event times, in Kraków time
    js/menu.js             the View menu screen (loads data/menus/<key>.json on demand)
    js/shops.js            a shopping centre's store directory and store details (loads data/shops/<id>.json on demand)
    js/visit.js            the Tickets & visitor info card (loads data/visit.json on demand)
    js/events.js           event cards, status labels, Add to plan
    js/screens/            home.js, nearby.js, plan.js, saved.js, search.js (no tab; opened from Home, also the Plan tab's picker), routes.js (the itineraries; no tab)
    js/itineraries.js      the romantic itineraries: load one into a trip day's plan, stash and restore progress, figures that need the stay
    js/welcome.js          welcome screen: trip photos crossfading behind the title, first launch each day
    welcome/               welcome photos (created by the import tool's welcome command)
    data/places.json       the places (filled with content/tools/places.py)
    data/menus/            one structured English menu per place or shared by branches (krakow-menu/2)
    data/shops/            one store directory per shopping centre (krakow-shops/1, written by content/tools/shops.py)
    data/events.json       dated events linked to places
    data/visit.json        tickets and visitor info per place
    data/itineraries.json  the 20 romantic winter itineraries (built by the research's build_app.py)
    data/itinerary-routes.json  their stop-to-stop walking routes (polyline6, OSRM checked with Valhalla)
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

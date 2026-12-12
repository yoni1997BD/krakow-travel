# Travel app

## Design and architecture

- **Design V4** (`design/design v4/DESIGN-SPEC.md`) is the visual source of truth. Its tokens live in `app/css/tokens.css`. Keep earlier design versions in `design/` untouched.
- **Map:** flat 2D MapLibre GL JS with OpenFreeMap vector tiles, styled in `app/js/map-style.js`. Two-finger rotation with a compass that resets to north; no 3D, tilt, pitch or terrain. Camera moves keep the user's bearing; centre-only moves use `offset`, never persistent `padding` (see `cameraOffset` in `app/js/map.js`).
- **The map has three states:** a selected place (`app/js/sheet.js`), walking navigation (`app/js/routing.js`) and the daily plan (`app/js/plan.js`: a day's numbered stops, dashed planned legs and a panel with the next stop). `syncMap()` in `app/js/app.js` picks one (`html[data-map]`). The Map tab opens the same map with none of them (a plain live GPS map). Every imported place is a clustered category marker; tapping one opens its sheet. Only imported places are shown: no explore mode or external discovery unless asked.
- **Map toolbar** (right edge, inside `.map-float` so it rides above any panel): Stay, Plan, Filter, Compass (while rotated), Locate. Filters (`app/js/filters.js`) hide place markers only, never the destination, the stay or the planned stops.
- **Daily plan** (`app/js/plan.js`, Plan tab in `app/js/screens/plan.js`): per-day ordered stops in localStorage (`plan` slice of `krakow-travel:v1`), never reordered by the app; status `pending → arrived → done`, or `skipped`. Legs between stops are real walking routes cached in `krakow-travel:legs:v1`. A walk to a stop carries `stopId`; arriving marks the stop, **Complete stop** marks it done (and visited) and walks to the next. Walking anywhere else in between never touches the plan; the Plan button resumes from the current position. See `README.md` → "Daily plan, Stay and filters".
- **Stay** (`app/js/stay.js`): the accommodation lives only in the phone's preferences (set up in the app: address lookup via Nominatim, current location, or typed coordinates). Never put the address or coordinates in the repo.
- **Opening hours** (`app/js/hours.js`) are parsed from the free-text `hours` field in the format documented in `content/SCHEMA.md`, evaluated in Europe/Warsaw; unreadable hours are "unknown" and never count as open. Checked by `app/dev/selftest.html`.
- Tabs are Home, Nearby, Plan, Saved, Map. `README.md` explains how to add categories and screens.
- **Categories** (`app/data/categories.json`): Cafés & Desserts, Breakfast & Brunch, Restaurants (steak, sushi, italian), Attractions & Sightseeing, Christmas, Nightlife, Shopping, each with subcategories. A place has one primary `category`/`subcategory` (badge, marker colour) plus optional `also` classifications; `inCategory()` in `app/js/data.js` is the single test used by Home counts, Search, Nearby, filters and the Plan picker. One record = one map pin.
- **Lazy extras:** structured menus (`app/data/menus/<key>.json`, `app/js/menu.js`, opened by **View menu**), shopping-centre store directories (`app/data/shops/<id>.json`, `app/js/shops.js`, opened by **Shops · N**; import with `content/tools/shops.py`, never by hand; Tax Free `branch`/`brand`/`unk` stay separate) and visitor info (`app/data/visit.json`, `app/js/visit.js`) load only when needed and sit in the service worker's capped `extras` cache, never precached. Events (`app/data/events.json`, `app/js/events.js`, Kraków time in `app/js/hours.js`) load with the places; Search shows them by day under "What's on" and in each place sheet, and **Add to plan** adds the venue at the event's time.
- Photos are published only with permission or an open licence. On 2026-12-12 the user confirmed permission for all photos in the Dec 2026 research collections, and they are published (credit "…, used with permission"); a new collection still needs its own confirmation. Until then, `content/tools/withheld.py` prepares them in the git-ignored `app/private/` (local `?private` preview, never cached by the service worker) and writes the coverage audit; never commit or deploy `app/private/`.
- Production data: 156 places (incl. 6 shopping centres with 904 stores), 955 photos, 56 menus, 32 events (Dec 2026). Test places live in `app/dev/test-places.json` (`?dev`, with `test-events.json` and `test-visit.json`).
- Pushing to `main` deploys `app/` to GitHub Pages. Ask before pushing.

## Place content (adding or updating places)

When the user sends places (names, addresses, Instagram links, photos, recommended dishes), follow **`content/README.md`** step by step. Don't hand-edit `places.json` or photo files.

- **Data:** `app/data/places.json` (production, public), `app/dev/test-places.json` (test, `--dev`), plus `app/data/menus/`, `events.json` and `visit.json`. Fields and rules (also `also`, `serving`, `menu`, `visit`, events, visitor info, menus): `content/SCHEMA.md`. The format the user sends: `content/INPUT-FORMAT.md` and `content/templates/`. Research packages: `content/README.md` → "Research packages".
- **Tool:** `python content/tools/places.py upsert | menu | photos | remove-photo | validate | verify` (Python + Pillow). Self-check: `python content/tools/test_places.py`.
- **One record per physical place:** merge duplicates from different research packages into the existing id (`also` for the extra classification); events at a venue go to `events.json`, not a new place.
- **Ids are permanent:** favorites and visited history are stored on the phone by `id`. Updates keep the id; never rename or delete a place unless asked.
- **No duplicates:** `upsert` refuses a similar name within 40 m or at the same address. Branches sharing an Instagram account are separate places with their own address and coordinates.
- **Never invent details;** leave unknown fields out. An exact address is required except for outdoor attractions. Verify coordinates (`verify <id>`).
- **Photos:** only images the user supplied and may publish; `--credit` is required. The tool writes WebP `NN-<hash>.webp` (1600 px) + `-sm` (720 px) into `app/photos/<id>/` and strips EXIF/GPS. A replaced photo gets a new name (`remove-photo` + `photos`), so caches never keep the old one. Never use Instagram CDN URLs. Raw files stay in `inbox/` (git-ignored).
- **Publish:** `validate` must show 0 errors; check the place in the app; ask before pushing; commit only `app/` data and photos.

## Mobile testing

When the user asks to test / check / review the app on mobile (נייד, אייפון, "איך זה נראה בטלפון"):

- Use the `playwright-iphone` MCP server (Playwright emulating iPhone 15 — 393x852, touch, iOS Safari user-agent). Do NOT use Claude in Chrome for this.
- Serve the app locally first and open its `http://localhost` URL — not `file://`. The app is in `app/`: run `python -m http.server 8123` there. Add `?dev` to the URL to load the test places (production `data/places.json` is separate). Reload twice after an edit: the service worker serves the cached copy first.
- Walk through it like a user: screenshot each screen, scroll to the bottom, tap main buttons/links, open menus and forms.
- GPS: grant the `geolocation` permission and set coordinates through the Playwright context (Rynek Główny is 50.0617, 19.9373). Each simulated position change logs one harmless "GPS error: 2" warning in Chrome.
- Check: nothing overflows horizontally, tap targets ≥ 44px, text readable without zoom, English LTR layout correct, fixed headers/footers don't cover content, safe-area (notch / home bar) respected.
- Report issues with screenshots, then fix.

Limitation: engine is Chrome, not Safari (Windows Smart App Control blocks Playwright's WebKit). Layout/RTL/sizes are reliable; Safari-only quirks (100vh, keyboard, `position: fixed` on scroll) are not — flag them as "verify on a real iPhone".
If Smart App Control gets turned off, switch to real WebKit:
`claude mcp remove playwright-iphone --scope user` then
`claude mcp add --scope user playwright-iphone -- npx -y @playwright/mcp@latest --browser webkit --device "iPhone 15"`

# Place schema

This is the canonical shape of a place record. Production places live in `app/data/places.json` and test places in `app/dev/test-places.json`. Both files are JSON arrays of these records. `content/tools/places.py validate` enforces every rule on this page.

Everything in `app/` is published on a **public** website (GitHub Pages). Only put information and photos there that may be public.

## Fields

| Field | Required | Type | Shown as / notes |
|---|---|---|---|
| `id` | **yes** | slug `a-z0-9-` | Stable key for favorites, visited and recently viewed. **Never change it** after it is published. |
| `name` | **yes** | text | Title. Keep the original Polish name (`Charlotte Chleb i Wino`). |
| `category` | **yes** | category id | One of the ids in `app/data/categories.json` (see below). Sets the badge, colour, map marker and filters. |
| `subcategory` | no | subcategory id | One of the category's `subcategories` ids (see below), e.g. `"coffee"`. Shown instead of the category ("Coffee shop") and used by the Search filters. Leave it out if none fits. |
| `also` | no | list of `"category"` or `"category/subcategory"` | More classifications for the **same** record: `["breakfast/breakfast"]` for a café that serves breakfast, `["nightlife/romantic"]` for a romantic bar. The place is listed, counted and filtered under each, still with one map pin; `category` stays the primary one (badge, marker colour). Never repeat the primary classification. |
| `address` | **yes**, except attractions | text | Exact street address, e.g. `plac Szczepański 2, 31-011 Kraków`. Optional only for categories marked `addressOptional` (attraction, christmas: parks, viewpoints, walks). |
| `lat`, `lng` | **yes** | numbers | The entrance of this exact branch, at least 5 decimals. |
| `desc` | no | text | 1–2 sentences. |
| `links` | no | object | See below. |
| `hours` | no | text | Shown as written. Keep the format `Mon–Fri 7:00–22:00 · Sat 8:00–22:00 · Sun closed` (segments joined by ` · `; days `Mon`, `Mon–Fri`, `Sun–Thu` or `Daily`; 24-hour times; a closing time before the opening time means after midnight, e.g. `Fri–Sat 9:00–1:00`; an optional trailing `(note)`). The app reads this format to show "Open now" and the Open now / Opening soon filters, in Kraków time. A segment that starts with a date is an exception for that date only: `Dec 17 8:00–16:00`, `Dec 15 closed`, `Dec 24–26 closed`; a place with only dated segments (a one-day fair) counts as closed on every other day. Anything else is shown as text only and counts as unknown hours (never as open); the validator warns. |
| `serving` | no | text | Food serving times that differ from the opening hours, one per line: `Breakfast: Mon–Fri 8:00–12:00`. Shown under the hours; never used for "Open now". |
| `rating` | no | number 0–5 | Shown with one decimal. |
| `reviewCount` | no | whole number | "1.2k reviews" under the rating. |
| `price` | no | text or number | Price range: `"25–60 zł per person"`. A number is shown as "N zł". |
| `notes` | no | text | Personal notes, shown in a "My notes" card. Line breaks are kept. These notes are public too. |
| `sources` | no | list of `{ "label", "url" }` | Where the information came from. Small "Sources:" line. Instagram reel URLs (`/reel/`) are shown apart, in an "Instagram Reels" section; label them `Reel 1 · @handle`. |
| `photos` | no | list of photo objects | Gallery. `photos[0]` is the cover. See below. |
| `items` | no | list of item objects | Recommended dishes, drinks, products or highlights. See below. |
| `menu` | no | menu key | The file `app/data/menus/<key>.json` (see **Menus**): shows **View menu**. Branches sharing one menu use the same key. Written by the `menu` command. |
| `visit` | no | `true` | The place has an entry in `app/data/visit.json` (see **Visitor info**). |
| `shops` | no | whole number | A shopping centre's store count; its directory is `app/data/shops/<id>.json` (see **Shopping directories**). Shows **Shops · N** on the sheet. Written by `shops.py`. |

Any other field is rejected, including the old flat `url`, `instagram` and `photo` fields. Empty strings and empty lists are never stored: leave unknown details out instead of inventing them.

### `links`

All optional, all `https://` URLs. Each one appears only when it is set.

| Key | Notes |
|---|---|
| `instagram` | Official profile: `https://www.instagram.com/<handle>/`. The import tool turns `@handle` or any profile URL into this form. It becomes an Instagram button in the sheet's footer. |
| `website` | Official website. |
| `googleMaps` | The place's Google Maps link. Without it, the app uses a Google Maps search for name + address. |
| `menu` | Menu page or PDF. |
| `reservation` | Booking page. |

Apple Maps walking directions are always generated from the coordinates.

### Photo object

```json
{ "src": "photos/<id>/01-3fa2b1c4.webp", "caption": "Croissants at the counter", "credit": "@handle on Instagram, used with permission", "sourceUrl": "https://www.instagram.com/p/…/", "hash": "…" }
```

- `src`: **written by the tool, never by hand.** Format `photos/<place-id>/NN-<8 hex>.webp`; test places use `dev/photos/…`. Each file has a `NN-<hash>-sm.webp` thumbnail next to it.
- `credit` (**required**): who took the photo and on what basis it may be used ("Own photo", "@handle on Instagram, used with permission", "Press kit from the website").
- `caption`, `sourceUrl`: optional.
- `hash`: written by the tool. It stops the same image from being imported twice.

### Item object

```json
{ "name": "Pain au chocolat", "type": "pastry", "desc": "Flaky, not too sweet.", "price": 12, "photo": "photos/<id>/02-9a5cf996.webp", "link": "https://www.instagram.com/p/…/" }
```

| Field | Required | Notes |
|---|---|---|
| `name` | **yes** | Unique within the place. |
| `type` | no | `dish`, `dessert`, `pastry`, `drink`, `product` or `highlight` (sights, shows, photo tips). |
| `desc` | no | One line. |
| `price` | no | Number in PLN (`12` → "12 zł") or text (`"14–18"` → "14–18 zł"). |
| `photo` | no | The `src` of one of this place's photos. Tapping it opens the photo viewer. |
| `link` | no | Instagram post or menu entry. |

Items of type `highlight` are listed apart, under the subcategory's or category's `highlightsTitle` ("What to see", "Photography tips", "What to do"; default "Highlights"). All other items go under `itemsTitle` ("What to order", "Signature drinks", "What to look for"). So museums, squares and photo spots never show "What to order". A section without items is not shown. Dated events do not belong in items: put them in `events.json` (below).

## Categories

`app/data/categories.json` (new ids appear in the Home tiles, Search, filters and map markers automatically):

| id | Label | Subcategory ids |
|---|---|---|
| `cafe` | Cafés & Desserts | `coffee`, `bakery`, `desserts`, `hot-chocolate` |
| `breakfast` | Breakfast & Brunch | `breakfast`, `brunch` |
| `restaurant` | Restaurants | `steak`, `sushi`, `italian`, `polish`, `asian` |
| `attraction` | Attractions & Sightseeing | `scenic` (Beautiful Places), `museum`, `experience` (Attractions & Experiences), `photo` (Photography Spots), `church` (Churches) |
| `christmas` | Christmas | `market`, `seasonal` (Seasonal Events), `gem` (Christmas Hidden Gems) |
| `nightlife` | Nightlife | `bar` (Bars & Cocktails), `romantic` (Romantic Evenings), `club` (Clubs & Parties) |
| `shopping` | Shopping | `unique`, `mall` (Shopping Centers), `outlet` |

- `attraction` and `christmas` allow a missing street address (`addressOptional`).
- A subcategory with no places stays hidden in Search and the filters.
- A category or subcategory may set `itemsTitle` and `highlightsTitle` (see Item object).

**Primary vs `also`.** Give a place the category it mainly is; that sets its colour and marker. List every other fitting classification in `also`. Examples:
- A café that serves breakfast: `cafe/coffee` with `also: ["breakfast/breakfast"]`.
- A museum with Christmas courtyard lights: `attraction/museum` with `also: ["christmas/gem"]`.

To add a category, add one line, e.g. `{ "id": "spa", "label": "Spas", "one": "Spa", "icon": "star", "color": "#9ED9E8", "itemsTitle": "What to book" }`. `icon` must be a name in `ICONS` in `app/js/components.js`.

To add a subcategory, add it to its category's `subcategories` list: `{ "id": "wine", "label": "Wine Bars", "one": "Wine bar" }` (`one` is the singular shown on a place; it defaults to `label`). Never rename or remove an id that places use (in `subcategory` or `also`): `validate` reports them.

## Ids

- Lower-case slug of the name with Polish letters folded: `Café Łódź` → `cafe-lodz`. The tool creates it.
- A second branch of the same business gets its street appended: `charlotte-szczepanski`. A number is appended only if the street is taken too.
- Never rename an id. Favorites, visited and recently viewed are stored on the phone by id; a new id loses them.

## Duplicates and branches

A new record is a **duplicate** of an existing one only if its name is similar **and** it is either within 40 m or at the same street address. Then `upsert` refuses it.

A shared Instagram account or name is **not** a duplicate. Branches are separate places, each with its own id, exact address and coordinates.

**One record per physical place.** Two research sources sometimes describe the same spot, for example a Christmas fair and its square, or a museum and its courtyard lights. Keep the existing id, merge the other source's items, sources and notes into it, and add its classification to `also`. A concert, party or procession at a venue is an **event** linked to that venue (below), not a second place. Two businesses in one building (a bar upstairs from a restaurant) are two places.

## Events

`app/data/events.json` is a list of dated events, each tied to one place by `placeId`, so the place keeps one map pin. It loads with the places (a few KB). Edit it by hand, then run `validate`.

```json
{ "id": "prozak-2-0-12-18-2230", "placeId": "prozak-2-0", "name": "SPEEDUP FRIDAY", "date": "2026-12-18", "start": "22:30", "end": "06:00",
  "type": "Club night · techno", "desc": "Line-up …", "where": "Optional spot inside the venue", "price": "30–60 zł at the door",
  "ticket": "https://…", "status": "confirmed", "note": "18+.", "verified": "2026-12-12", "source": "https://…" }
```

- **Times** are Kraków local time, 24-hour.
  - An `end` at or before `start` means the event ends the next morning. It belongs to the night it starts ("Fri 18 · 22:30–6:00 (Sat)").
  - Without `start`, the event counts as all day. Without `end`, the app assumes two hours.
- **`status`** is one of:
  - `confirmed`: announced for that date.
  - `weekly`: a regular night, not yet announced for these dates.
  - `unconfirmed`: the date or time comes from one unofficial source.

  Only `confirmed` reads as certain. The app adds "Ended" by itself.
- Write one record per date and start time. `price` is text as published; leave it out when unknown.

## Visitor info

`app/data/visit.json` has the shape `{ "verified": "YYYY-MM-DD", "currency": "PLN", "places": { "<id>": { … } } }`. It is fetched only when such a place is opened, and the place needs `"visit": true`. Every field is optional:

| Field | Notes |
|---|---|
| `admission` | `paid`, `free` or `free-with-optional-purchases` (free entry, with things to buy). Only when verified. |
| `priceSummary` | One line: "30 zł per adult · 60 zł for two". |
| `tickets` | `[{ "type", "pricePLN", "couplePLN", "includes", "online", "walkIn", "notes" }]`. An unknown price is `null`, never a guess. |
| `dates`, `season` | `dates` is `{ "start", "end" }` (ISO) for an exhibition or season; use `season` as text when the dates are vague. |
| `eventTimes`, `freeDays`, `duration`, `bestTime`, `winter`, `reservation`, `restrictions`, `costForTwo`, `dressCode`, `age`, `accessibility` | Text. Label estimates "(estimate)". |
| `indoor`, `weatherDependent` | `indoor`, `outdoor` or `mixed`; `true` or `false`. |
| `bookingUrl` | Official ticket page (https), shown as **View tickets**. |
| `priceVerified` | When and where the prices were checked. |

## Menus

Menus live in `app/data/menus/<key>.json`, format `krakow-menu/2`. They are fetched only when **View menu** is tapped: never at startup, never precached.

Create them with `places.py menu <menu-en.json>`. The command:
- reads every research menu format (krakow-menu/1, the sushi/Italian format, the steak format);
- keeps the original section order;
- stars items that match the place's recommended `items`.

```json
{ "format": "krakow-menu/2", "placeIds": ["urban-coffee-plac-wolnica", "urban-coffee-lobzowska"], "name": "Urban Coffee", "title": "Breakfast & coffee menu",
  "status": "complete", "menuDate": "2026-07", "dateNote": "Current website menu; undated", "verified": "2026-12-12", "sourceUrl": "https://…",
  "warning": "Menu from Jul 2026: prices and dishes may have changed.", "serving": "Breakfast: …", "notes": ["Service 10% for 6+ guests"],
  "sections": [{ "title": "Steaks", "titleOriginal": "Steki", "note": "…", "items": [
    { "name": "Rib eye", "nameOriginal": "Antrykot", "desc": "…", "price": 54, "unit": "100 g", "portion": "300 g", "pieces": 8,
      "origin": "Argentina", "ageing": "aged 40 days", "variants": [{ "name": "32 cm", "price": 45 }], "extras": [{ "name": "Bacon", "price": 9 }],
      "dietary": ["vegan"], "allergens": ["gluten"], "flags": ["seasonal"], "recommended": true } ] }] }
```

- **Prices.** `price` is a number in PLN. `unit` says what the price is for ("100 g", "40 ml", "bottle"), so a per-weight steak price never looks like a portion price. Ranges or "from 36" go in `priceText`. Without a price, leave both out.
- **Status.** `status` is `complete` or `partial`.
- **Warning.** `warning` is shown above the menu.
  - The command writes one for an undated menu, or for one dated more than four months before it was checked.
  - Pass `--warning "…"` for anything else: a summer card, a 2022 PDF, or online prices that may differ from dine-in.
  - Never present an old or unverified menu as current.
- **Originals.** Original menu files (PDFs, photos) are third-party material. They stay in the research folder, never in `app/`.

## Shopping directories

Each shopping centre with `shops` has `app/data/shops/<place id>.json`, format `krakow-shops/1`. **Shops · N** on the centre's sheet opens it (`app/js/shops.js`). It is fetched only then, never at startup, and the service worker keeps it in the capped `extras` cache. Write it only with the importer, which reads the research guide's embedded data:

```
python content/tools/shops.py "../מחקרים/Bonarka_Interactive_Shopping_Guide.html" [--dry-run]
```

- **What the importer does.** It maps each guide centre to its place id (`CENTRES` at the top of the script), writes the six files and sets `shops` on each place.
- **Self-checks on every run.** Before writing, it checks that every guide field survives unchanged, and that the promotion end dates read from the headlines are right.
- **Order.** Add the centres' places first, with `places.py upsert`.

The file holds the centre (`name`, `short`, `type`, `zoned`, `address`, `hours`, `website`, `maps`, `pageLabel`, `notes`) and its floors or zones, `levels: [{ id, key?, label, name }]`. A store's `levels` may also be `"u"`, for unknown.

Each store has these fields:

| Field | Notes |
|---|---|
| `id`, `name`, `category`, `sub`, `desc` | `id` is a slug of the name, unique in the centre. Favorite stores are kept on the phone by it. |
| `levels`, `unit`, `unitText` | Floor or zone ids; unit number as on the centre map. |
| `taxFree` | `branch` (verified for this store location), `brand` (the brand takes part in Poland, this branch is not verified), `unk` (no reliable confirmation), `na` (restaurants and services). **Never merge them.** `taxFreeSome`: the brand takes part at some branches only. `taxFreeText`: the full research note. |
| `deal` | `yes` (confirmed promotion valid on at least one trip day), `maybe` (validity unconfirmed), `online` (online only), `campaign` (no discount), `expired` (ended before 15 Dec), `none`, `na`. |
| `dealHeadline`, `dealScope` | The confirmed deal and where it applies ("At this branch · mall promo page", "Extra, on top of outlet price"). |
| `ends`, `endsOnly`, `endsPart` | Read from the headline. `ends` is the earliest end date. `endsOnly` marks a single-day offer. `endsPart` means other offers in the headline run longer or are undated. The app compares them with today's Kraków date. |
| `promo`, `conditions` | All promotions during the visit, and the conditions (minimum spend, loyalty membership, selected items). Shown in full. |
| `outlet` | The store sells at outlet prices: the outlet price is the base, never a promotion. |
| `website`, `pages`, `sources`, `checked`, `status` | Store website, store pages on the centre's website, research sources `{ label, url }`, research date, and a warning such as "Temporarily closed". |


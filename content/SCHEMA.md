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
| `address` | **yes**, except attractions | text | Exact street address, e.g. `plac Szczepański 2, 31-011 Kraków`. Optional only for categories marked `addressOptional` (attraction: parks, viewpoints). |
| `lat`, `lng` | **yes** | numbers | The entrance of this exact branch, at least 5 decimals. |
| `desc` | no | text | 1–2 sentences. |
| `links` | no | object | See below. |
| `hours` | no | text | Shown as written. Keep the format `Mon–Fri 7:00–22:00 · Sat 8:00–22:00 · Sun closed` (segments joined by ` · `; days `Mon`, `Mon–Fri`, `Sun–Thu` or `Daily`; 24-hour times; a closing time before the opening time means after midnight, e.g. `Fri–Sat 9:00–1:00`; an optional trailing `(note)`). The app reads this format to show "Open now" and the Open now / Opening soon filters, in Kraków time. Anything else is shown as text only and counts as unknown hours (never as open); the validator warns. |
| `rating` | no | number 0–5 | Shown with one decimal. |
| `reviewCount` | no | whole number | "1.2k reviews" under the rating. |
| `price` | no | text or number | Price range: `"25–60 zł per person"`. A number is shown as "N zł". |
| `notes` | no | text | Personal notes, shown in a "My notes" card. Line breaks are kept. These notes are public too. |
| `sources` | no | list of `{ "label", "url" }` | Where the information came from. Small "Sources:" line. |
| `photos` | no | list of photo objects | Gallery. `photos[0]` is the cover. See below. |
| `items` | no | list of item objects | Recommended dishes, drinks, products or highlights. See below. |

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
| `type` | no | `dish`, `dessert`, `pastry`, `drink`, `product` or `highlight` (for attractions and shops). |
| `desc` | no | One line. |
| `price` | no | Number in PLN (`12` → "12 zł") or text (`"14–18"` → "14–18 zł"). |
| `photo` | no | The `src` of one of this place's photos. Tapping it opens the photo viewer. |
| `link` | no | Instagram post or menu entry. |

The section title comes from the category's `itemsTitle` ("What to order", "What to try", "Highlights", …). Without items the section is not shown.

## Categories

`app/data/categories.json`:

| id | Label | Subcategory ids | Items title | Address |
|---|---|---|---|---|
| `cafe` | Cafés & Desserts | `coffee`, `bakery`, `desserts`, `hot-chocolate` | What to order | required |
| `breakfast` | Breakfast & Brunch | `breakfast`, `brunch` | What to order | required |
| `restaurant` | Restaurants | `italian`, `asian`, `steak` | What to order | required |
| `attraction` | Attractions | none | Highlights | optional |
| `shopping` | Shopping | none | What to look for | required |

To add a category (for example bars), add one line there:
`{ "id": "bar", "label": "Bars", "one": "Bar", "icon": "bar", "color": "#B9A7FF", "itemsTitle": "What to order" }`.
`icon` must be a name in `ICONS` in `app/js/components.js`. Filters, Home tiles, Search and map markers pick the new category up automatically.

To add a subcategory, add it to its category's `subcategories` list: `{ "id": "wine", "label": "Wine Bars", "one": "Wine bar" }` (`one` is the singular shown on a place; it defaults to `label`). Search shows it as a filter chip straight away. Never rename or remove a subcategory id that places use: `validate` reports them.

## Ids

- Lower-case slug of the name with Polish letters folded: `Café Łódź` → `cafe-lodz`. The tool creates it.
- A second branch of the same business gets its street appended: `charlotte-szczepanski`. A number is appended only if the street is taken too.
- Never rename an id. Favorites, visited and recently viewed are stored on the phone by id; a new id loses them.

## Duplicates and branches

A new record is a **duplicate** of an existing one only if its name is similar **and** it is either within 40 m or at the same street address. Then `upsert` refuses it.

A shared Instagram account or name is **not** a duplicate. Branches are separate places, each with its own id, exact address and coordinates.

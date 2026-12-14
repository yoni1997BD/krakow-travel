# Importing places: workflow

This page is for any Claude Code session that receives new place information (cafés, restaurants, attractions, Christmas markets, bars, shops, menus, events) for the Kraków app. Follow it step by step; it does not depend on earlier conversations.

| File | Purpose |
|---|---|
| [`SCHEMA.md`](SCHEMA.md) | Canonical fields, categories, id and duplicate rules |
| [`INPUT-FORMAT.md`](INPUT-FORMAT.md) | What the user sends (plain text + photo folder) |
| [`templates/`](templates/) | Blank text template, blank JSON, complete example café (text + JSON) |
| [`tools/places.py`](tools/places.py) | Import, menus, photo processing, validation, verification (Python 3.10+ and Pillow) |
| [`tools/test_places.py`](tools/test_places.py) | Self-check of the tool's rules (`python content/tools/test_places.py`) |

Data: production places in `app/data/places.json` (published at the live URL), test places in `app/dev/test-places.json` (`?dev`). Next to the places: `app/data/menus/*.json`, `app/data/events.json` and `app/data/visit.json` (test: `app/dev/test-events.json`, `test-visit.json`). Photos: `app/photos/<id>/` (test: `app/dev/photos/<id>/`). Add `--dev` to any command to work on the test dataset.

**Everything in `app/` is public on GitHub Pages.** Publish only information and photos the user approved for public use.

## Steps

Run commands from `Travel Application/`.

1. **Receive.** Text in the template format (or JSON), plus photos in `inbox/<place-name>/` (git-ignored). If the user pastes text without the template, map it onto the template fields yourself.

2. **Read and validate the input.** For each place you need a name, a category from `app/data/categories.json`, and its location: an exact street address (attractions may skip it) and coordinates. If any of these is missing or ambiguous, ask; don't guess. Never invent hours, prices, ratings or descriptions: leave fields out. Map the user's words to category ids (café → `cafe`). A category that doesn't exist yet needs the user's OK (see SCHEMA.md).

3. **Check whether it already exists.** Search `app/data/places.json` for the name and address. If it's an update to an existing place, use its existing `id` in the input. The tool also refuses near-duplicates: similar name **and** (within 40 m **or** same address). A shared Instagram account or name is a branch, not a duplicate: give each branch its own address and coordinates.

4. **Get and verify the coordinates.**
   - Best: the place's Google Maps link. Resolve a short link (`maps.app.goo.gl`) and use the place pin in the expanded URL: the `!3d<lat>!4d<lng>` part, not the `@lat,lng` map centre.
   - Otherwise, geocode the exact address with OpenStreetMap Nominatim (max 1 request per second, no personal data in the request).
   - Use at least 5 decimals. After the upsert, run `python content/tools/places.py verify <id>`: it warns if the address and the coordinates are more than 75 m apart. Investigate every warning.

5. **Write the input JSON** in the scratchpad, not in the repo: one object or a list, following `templates/example-cafe.json`. Leave out `id` for new places (the tool assigns it), and leave out `photos` (step 7 adds them). Items may reference photos only after step 7.

6. **Add or update the records:**
   ```
   python content/tools/places.py upsert <input.json> --dry-run
   python content/tools/places.py upsert <input.json>
   ```
   The whole batch is validated first. If any record is rejected, **nothing** is written; fix it and re-run (re-running is safe, unchanged records are reported as unchanged). On updates: the id never changes, empty values never erase data, `links` merge by key, `items` merge by name, `photos` merge by `src`. To actually remove a field, edit the JSON by hand and say so in the commit.

7. **Process the photos**, one call per photo so each gets its caption and credit:
   ```
   python content/tools/places.py photos <id> inbox/<place>/croissants.jpg --caption "Croissants" --credit "Own photo" [--source-url https://...]
   ```
   - Output: `NN-<hash>.webp` (1600 px long edge, WebP q78, ≤ 300 KB) and `NN-<hash>-sm.webp` (720 px, q70, ≤ 80 KB) in `app/photos/<id>/`. EXIF/GPS is stripped, orientation is fixed, colours are converted to sRGB, nothing is cropped.
   - Order = gallery order; the first photo is the cover. The same image is never imported twice (hash).
   - `--credit` is required. Without a credit, or without the user confirming the photo may be published, don't import it. Never download images from Instagram or other sites yourself, and never link to Instagram CDN URLs.
   - Link an item to a photo by upserting `{"id": "<id>", "items": [{"name": "...", "photo": "<src printed by the tool>"}]}`. Fix a caption the same way via `photos: [{"src": "...", "caption": "..."}]`.
   - **Replace** a photo: `python content/tools/places.py remove-photo <id> NN`, then import the new file. It gets a new file name, so no phone keeps showing a cached old copy. Never overwrite a photo file in place.
   - HEIC needs `pip install pillow-heif` once.

8. **Validate:**
   ```
   python content/tools/places.py validate
   python content/tools/places.py verify <id> --links     (or --all)
   ```
   `validate` must report 0 errors. Warnings (outside Kraków, unused photo files, possible duplicates) need a look. `--links` makes HTTP requests to every external link. Instagram often refuses scripts, so check those by opening them.

9. **Check it in the app.** Serve `app/` (`python -m http.server 8123` in `app/`) and open `http://localhost:8123/`. Reload twice, because the service worker serves the cached copy first. Then check:
   - The place appears in Home tiles, Nearby (with its filter chip) and on the Map tab.
   - The marker opens the sheet.
   - The gallery, recommended items, links and the Instagram button look right.
   - "Walk there" works.

   For iPhone checks use the `playwright-iphone` MCP (see `Travel Application/CLAUDE.md`). Show the user screenshots.

10. **Publish after approval.** Ask the user before pushing. Then:
    1. Commit `app/data/places.json` and `app/photos/` with a message listing the added and updated places.
    2. Push to `main`.
    3. Watch the GitHub Actions run.
    4. Check the live URL.

    Never commit `inbox/`, research notes, or photos without a credit.

## Batches

Put all places in one input JSON list and run `upsert` once: it is all-or-nothing and prints added / updated / unchanged / rejected. Then run `photos` per place, `validate` once at the end, one commit.

## Research packages (menus, events, visitor info)

The research folder (`מחקרים/Krakow_*_Import_Package/`) holds packages with `places.json`, `branch-verification.json`, `photo-sources.json`, menus and sometimes `visitor-info.json` or `events.json`. The Dec 2026 integration of six packages followed these steps. Repeat them for a new package:

1. **Compare before importing.** Match the package's records against production and the other packages: same id, a similar name within about 60 m, or the same address.
   - A duplicate physical place keeps the existing id. Its items, sources and notes are merged in, and its classification goes into `also`.
   - An event at a known venue goes to `events.json` (SCHEMA.md → Events). Dated highlight items such as "Fri 18 Dec: party" move there too.
2. **Classify.** Map each record to a primary `category`/`subcategory` and add the other fitting classifications to `also` (SCHEMA.md → Categories). A new category needs a line in `categories.json`.
3. **Upsert** the records as in step 6 above. The tool keeps the ids and merges updates.
4. **Menus.** Run `python content/tools/places.py menu <package>/menus/<id>/menu-en.json [--warning "…"]` once per menu. It writes `app/data/menus/<key>.json` and sets `menu` on every place listed in the menu's `placeIds`, so add the places first.
   - Pass `--warning` when the package's `import-review.md` says a menu is old, seasonal or branch-unconfirmed.
   - Original menu files (PDF, JPG) are never copied into `app/`.
5. **Visitor info.** Add entries to `app/data/visit.json` and set `"visit": true` on the place (SCHEMA.md → Visitor info). Ticket prices come only from the package; an unknown price is `null`.
6. **Hours and serving times.** Write date-specific changes as exceptions (`Dec 18 10:00–14:00`). Put breakfast or brunch times in `serving`, not in `hours`.
7. **Photos.** Import only photos whose `usage.publishable` is `true` in `photo-sources.json`, such as Wikimedia Commons files under CC BY, CC BY-SA or public domain. Pass the given `--credit`, `--caption` and `--source-url`.
   - The `usage.publishable` flag can be wrong: a Wikimedia Commons file under CC0, CC BY or CC BY-SA may be published even when the package says reference-only. Check the licence on its Commons page.
   - Instagram and official-website photos marked reference-only stay in the research folder until the user confirms permission. Permission for one collection never covers another. (The user confirmed it for every Dec 2026 collection on 2026-12-12, and on 2026-12-13 for the official Instagram and website photos of the places from `מחקרים/new.md` (collection in `מחקרים/Krakow_New_Places_Photos/`); those photos are published with the credit "…, used with permission".)
   - `python content/tools/withheld.py --reports ../reports` prepares those reference-only photos with the same encoder into the git-ignored `app/private/` folder, viewable at `http://localhost:8123/?private`. It also writes `photo-coverage-audit.md` (every place: research photos, in the app, excluded and why) and `withheld-photos.md` (each withheld photo with its original file and post link, ready for `places.py photos` once the business agrees). Its contact-sheet exclusions and merged ids are listed at the top of the script.
   - Look at a contact sheet first. Drop near-duplicates, photos of another branch or event, and promotional graphics.
   - Keep 8 photos or fewer per place.
8. **Validate.** `validate` checks places, menus, `events.json`, `visit.json` and the shopping directories together.

**Shopping centre directories** come from the interactive shopping guide, not from a package. Upsert the centres as places, then run `python content/tools/shops.py <guide.html>`. See SCHEMA.md → Shopping directories. When the guide is updated, re-run it. Store ids are slugs of the store names, so a renamed store loses its favorite.

## Welcome screen photos

The welcome screen (`app/js/welcome.js`) crossfades the photos listed in `app/data/trip.json` under `"welcome"`, with each photo's credit as a link to its source. With no list there is no welcome screen. It appears on the first launch of each day; add `?welcome` to the URL to see it again.

```
python content/tools/places.py welcome inbox/welcome/1.jpg inbox/welcome/2.jpg ...   --focus 0.6 0.6 0.5 0.4   --credit "Author · CC BY-SA 4.0" "Author 2 · CC BY 4.0" ...   --source-url https://commons.wikimedia.org/wiki/File:... ...
```

- **Only photos whose license allows a public website**: Wikimedia Commons (CC0, CC BY, CC BY-SA), Unsplash (not Unsplash+), Pexels, or your own. Check the license on the photo's page and copy the author and license into `--credit`. Never stock previews (Adobe Stock `240_F_…jpg` and similar).
- The order on the command line is the slideshow order. The command replaces the whole set; old files are deleted.
- `--focus` gives one value per photo: where the main subject sits, from 0 (left edge) to 1 (right edge). Each photo is cropped to a 1:2 portrait around it.
- Output: `app/welcome/NN-<hash>.webp`, 1200 × 2400 at most, WebP q84 stepping down to stay ≤ 500 KB. Metadata is stripped. Nothing is enlarged: a crop under 1600 px tall is refused, and `validate` fails if one is listed.
- The screen shows "Photo: <credit> · cropped", linked to `--source-url`, which covers CC BY / BY-SA attribution.
- Offline: each photo is cached the first time it shows. A photo that isn't cached yet is skipped while offline.

Current photos (all Wikimedia Commons, originals in `inbox/welcome/`): St Mary's Basilica through the Sukiennice arches (Jar.ciurus, CC BY-SA 3.0 PL), the Rynek Christmas tree and the Town Hall Tower at the Christmas market (Zala, CC BY-SA 4.0), Wawel at dusk (TimiKowalski, CC BY-SA 4.0).

## Favorites and visited history

They are stored on the phone by place `id`. Keeping ids stable (the tool never changes them) keeps the user's history. Deleting a place from `places.json` silently drops it from their lists, so only delete on request.

## Performance budget

Measured with the 150 places of Dec 2026 (955 photos, 56 menus, 32 events): Home is ready in about 0.3 s on localhost. Startup loads `places.json` (480 KB, about 1/4 of that gzipped), `events.json` (14 KB) and the app files. It loads no photo, menu or visitor info. A menu (4–36 KB) loads only when opened.

Earlier test with 300 places × 5 photos:
- 565 KB JSON
- Home renders in under 0.2 s, Nearby in about 0.1 s
- About 56 fps on the map
- No photo is downloaded until a place is opened

Lists show no photos. A place sheet loads only its thumbnails; full-size photos load only in the viewer. Viewed photos are cached for offline use, at most 300 files, never precached. Keep photos ≤ 8 per place and within the size caps above.

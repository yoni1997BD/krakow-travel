# Importing places: workflow

This page is for any Claude Code session that receives new place information (cafés, bakeries, restaurants, attractions, shops) for the Kraków app. Follow it step by step; it does not depend on earlier conversations.

| File | Purpose |
|---|---|
| [`SCHEMA.md`](SCHEMA.md) | Canonical fields, categories, id and duplicate rules |
| [`INPUT-FORMAT.md`](INPUT-FORMAT.md) | What the user sends (plain text + photo folder) |
| [`templates/`](templates/) | Blank text template, blank JSON, complete example café (text + JSON) |
| [`tools/places.py`](tools/places.py) | Import, photo processing, validation, verification (Python 3.10+ and Pillow) |
| [`tools/test_places.py`](tools/test_places.py) | Self-check of the tool's rules (`python content/tools/test_places.py`) |

Data: production places in `app/data/places.json` (published at the live URL), test places in `app/dev/test-places.json` (`?dev`). Photos: `app/photos/<id>/` (test: `app/dev/photos/<id>/`). Add `--dev` to any command to work on the test dataset.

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

## Welcome screen photos

The welcome screen (`app/js/welcome.js`) crossfades the photos listed in `app/data/trip.json` under `"welcome"`. With no list there is no welcome screen. It appears on the first launch of each day; add `?welcome` to the URL to see it again.

```
python content/tools/places.py welcome inbox/welcome/1.jpg inbox/welcome/2.jpg ... --credit "Name / Adobe Stock, licensed" --focus 0.57 0.40 0.43 0.36
```

- **Licensed originals only.** Stock preview files (Adobe Stock `240_F_…jpg` and similar) are comps for mock-ups and must not be published. They are also far too small.
- The order on the command line is the slideshow order. The command replaces the whole set; old files are deleted.
- `--focus` gives one value per photo: where the main subject sits, from 0 (left edge) to 1 (right edge). Each photo is cropped to a 3:5 portrait around it, wider than a phone screen so the slow drift has room.
- Output: `app/welcome/NN-<hash>.webp`, at most 2400 px tall, WebP q86 (quality first; ~300–700 KB each). Metadata is stripped. Nothing is ever enlarged: a crop under 1600 px tall is refused, and `validate` fails if one is listed.
- Offline: each photo is cached the first time it shows. A photo that isn't cached yet is skipped while offline.

## Favorites and visited history

They are stored on the phone by place `id`. Keeping ids stable (the tool never changes them) keeps the user's history. Deleting a place from `places.json` silently drops it from their lists, so only delete on request.

## Performance budget

Tested with 300 places × 5 photos:
- 565 KB JSON
- Home renders in under 0.2 s, Nearby in about 0.1 s
- About 56 fps on the map
- No photo is downloaded until a place is opened

Lists show no photos. A place sheet loads only its thumbnails; full-size photos load only in the viewer. Viewed photos are cached for offline use, at most 300 files, never precached. Keep photos ≤ 8 per place and within the size caps above.

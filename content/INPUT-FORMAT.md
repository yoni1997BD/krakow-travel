# How to send new places

You don't need to write JSON. Send plain text using the template, plus a folder of photos. Claude Code turns it into the app's format, checks it, and shows you the result before anything is published.

## 1. The text

Copy [`templates/place-template.md`](templates/place-template.md) once per place and fill in what you know. A complete example is in [`templates/example-cafe.md`](templates/example-cafe.md).

- **Leave out what you don't know.** Missing details are simply not shown in the app. Nothing is guessed or filled in.
- **Required:** name, category, and where it is. "Where" means the exact street address of this branch plus, ideally, its Google Maps link. Parks and outdoor sights may skip the address.
- **Everything else is optional:** subcategory, Instagram, website, menu, reservations, opening hours, rating and number of reviews, price range, short description, personal notes, sources, recommended items, photos.
- **Keep Polish names as they are** (Rynek Główny, ul. Floriańska).
- **Several places at once:** put several filled-in templates in one message or one file, one after another.
- **Branches:** each branch is its own place with its own address, even when they share an Instagram account.
- **Updates:** say which place it is ("update Charlotte on plac Szczepański") and send only what changed. Existing information stays unless you ask to remove it.

### Categories

- **Cafés & Desserts:** Coffee Shops, Bakeries & Pastries, Desserts, Hot Chocolate
- **Breakfast & Brunch:** Breakfast, Brunch
- **Restaurants:** Italian, Asian, Steaks & Meat
- **Attractions**
- **Shopping**

Name the category and, if one fits, the subcategory. To add another (bars, museums, Polish food…), just ask.

### Recommended items

One line each: `name — price — short description — photo file — link`. Only the name is required.

- Price is in złoty: `16`, `14–18`.
- For attractions and shops, list highlights or things to look for instead of dishes.

## 2. The photos

Put them in a folder **`Travel Application/inbox/<place-name>/`** (for example `inbox/charlotte/`). The `inbox/` folder is never committed or published as-is. Only the optimized copies are.

- **Formats:** JPG, PNG, WebP or HEIC (straight from the iPhone).
- **Size:** at least 1600 px on the long side if possible. Smaller works but looks soft when enlarged.
- **Shape:** anything. 4:5, 1:1 and 4:3 all look good. The gallery shows a 4:3 crop; tapping shows the whole photo.
- **How many:** up to about 8 per place. The first one is the cover.
- **File names:** anything; descriptive is easiest (`croissants.jpg`). Refer to them by name in the template.
- **Rights (important, the site is public):** only send photos you took yourself or that you have permission to use. For each photo, say who took it and, if it came from Instagram or a website, the link. Claude will not download photos from Instagram or other sites for you.
- Location data (GPS) and other metadata are removed from every photo during import.

## 3. What happens next

Claude Code follows [`README.md`](README.md):

1. Converts your text into place records.
2. Checks for duplicates.
3. Verifies the coordinates.
4. Optimizes the photos.
5. Validates everything.
6. Shows you the places in the app.
7. Publishes only after you approve.

## The canonical JSON (for reference)

[`templates/example-cafe.json`](templates/example-cafe.json) is the same example café in the app's format, and [`templates/place.blank.json`](templates/place.blank.json) is an empty record. You can send JSON directly if another AI agent prepared it. The fields are described in [`SCHEMA.md`](SCHEMA.md).

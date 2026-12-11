# Travel app

## Design and architecture

- **Design V4** (`design/design v4/DESIGN-SPEC.md`) is the visual source of truth. Its tokens live in `app/css/tokens.css`. Keep earlier design versions in `design/` untouched.
- **Map:** flat 2D MapLibre GL JS with OpenFreeMap vector tiles, styled in `app/js/map-style.js`. No 3D, tilt, rotation or terrain.
- **The map has two states only:** a selected place (`app/js/sheet.js`) and walking navigation (`app/js/routing.js`). The Map tab opens the same map with neither (a plain live GPS map). There is no explore mode; do not add map-based discovery unless asked.
- Tabs are Home, Nearby, Saved, Map. `README.md` explains how to add places, categories and screens.
- `app/data/places.json` stays empty until the user adds places. Test places live in `app/dev/test-places.json` (`?dev`).
- Pushing to `main` deploys `app/` to GitHub Pages. Ask before pushing.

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

# Travel app — mobile testing

When the user asks to test / check / review the app on mobile (נייד, אייפון, "איך זה נראה בטלפון"):

- Use the `playwright-iphone` MCP server (Playwright emulating iPhone 15 — 393x852, touch, iOS Safari user-agent). Do NOT use Claude in Chrome for this.
- Serve the app locally first and open its `http://localhost` URL — not `file://`. The app is in `app/`: run `python -m http.server 8123` there. Add `?dev` to the URL to load the test places (production `data/places.json` is separate). Reload twice after an edit: the service worker serves the cached copy first.
- Walk through it like a user: screenshot each screen, scroll to the bottom, tap main buttons/links, open menus and forms.
- Check: nothing overflows horizontally, tap targets ≥ 44px, text readable without zoom, English LTR layout correct, fixed headers/footers don't cover content, safe-area (notch / home bar) respected.
- Report issues with screenshots, then fix.

Limitation: engine is Chrome, not Safari (Windows Smart App Control blocks Playwright's WebKit). Layout/RTL/sizes are reliable; Safari-only quirks (100vh, keyboard, `position: fixed` on scroll) are not — flag them as "verify on a real iPhone".
If Smart App Control gets turned off, switch to real WebKit:
`claude mcp remove playwright-iphone --scope user` then
`claude mcp add --scope user playwright-iphone -- npx -y @playwright/mcp@latest --browser webkit --device "iPhone 15"`

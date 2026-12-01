# IKEA Store 3D

[![Walking through the generated IKEA store (click to play the video)](docs/demo.jpg)](docs/demo.mp4)

A Chrome extension that adds an **"Enter the store"** button to IKEA category pages
(e.g. <https://www.ikea.com/gb/en/cat/chest-of-drawers-drawer-units-st004/>) and lets you walk the
category as a first-person IKEA showroom, built from IKEA's own 3D models.

- Every article in the category that has a 3D model is placed in room settings along a
  winding showroom path. The hall is generated per category and sized to the number of items.
- Shelf tags show price and the self-serve pickup location; look at a product and press
  <kbd>E</kbd> to open its product page.
- Doors and "Shortcut" signs lead to real neighbouring departments (sub-categories,
  siblings, top-level departments) from IKEA's category tree.
- Other shoppers browse, carry yellow bags, push trolleys and say sorry when you bump into them.

## Install

```sh
npm install
npm run build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and
pick the `dist/` folder. Visit any IKEA category page and click the button in the
bottom-left corner.

Controls: <kbd>W A S D</kbd> walk, <kbd>Shift</kbd> run, mouse to look, <kbd>E</kbd> open
product, <kbd>M</kbd> toggle sound, <kbd>Esc</kbd> pause.

## How it works

- `src/content.js` runs on ikea.com. It injects the button and a fullscreen iframe
  (`world.html`), and proxies network requests for it over a `MessageChannel`: IKEA's
  model API only accepts requests whose `Origin` is `https://www.ikea.com`.
- Products come from the same search API the listing page uses; 3D models come from
  IKEA's "rotera" model API (Draco-compressed GLB). The category tree is read from the
  page's hydration data.
- `src/world/` is the three.js app, bundled with esbuild:
  `layout.js` (procedural floor plan), `hall.js` (architecture), `products.js`
  (model streaming), `people.js` (crowd), `player.js` (controls).

## Smoke test

`npm test` drives the extension against the live site in headless Chrome for Testing
(branded Chrome no longer supports `--load-extension`); screenshots go to `test-output/`.
Install one with `npx @puppeteer/browsers install chrome@stable` or set `CHROME_PATH`.

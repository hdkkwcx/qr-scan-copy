# QR Scan & Copy

A minimal Chrome extension: press a key and the link inside the QR code on your screen is on your clipboard.

| Do this | What happens |
|---|---|
| **Alt+Shift+Q** (⌥⇧Q on Mac) or click the toolbar icon | Scans the visible page. The cursor turns into a crosshair, and every QR code found is outlined with its number and link. |
| Click inside an outline, press its number **1–9**, or press **Enter** when there's only one | That code is copied. |
| Drag a box, or click on a code that wasn't outlined | That area is enlarged and scanned. |
| **⌥⇧Q again** or **Esc** | Closes the overlay. |
| Right-click an image → **Scan QR code** | Scans just that image. |
| Right-click the page or a video → **Scan QR code in area…** | Same as ⌥⇧Q. |

Outlines also appear on videos, canvases and iframes, because the scan reads the screenshot rather than the page code. On pages where the extension can't draw (`chrome://`, Chrome Web Store), ⌥⇧Q copies the first code it finds.

A small toast confirms what was copied. Click it to open the link in a new tab. Links never open on their own, which is a guard against QR phishing. Text that isn't a link (Wi‑Fi credentials, plain text) is copied as-is.

## Install

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this folder.
3. Optional: change the shortcut at `chrome://extensions/shortcuts`.

There is nothing to build. `vendor/` already contains the decoder.

## How it works

- **Decoder:** [zxing-wasm](https://github.com/Sec-ant/zxing-wasm), the zxing-cpp library compiled to WebAssembly. A full Retina screenshot (2880×1800) decodes in about 10–20 ms. It finds several codes at once and handles rotated, inverted, tiny and Micro QR codes.
- **Flow:** `background.js` (service worker) takes a lossless screenshot of the visible tab. `offscreen.html` is a hidden page that stays loaded so the decoder is always warm; it decodes the screenshot and writes to the clipboard. `content/ui.js` is injected only when needed and draws the toast, picker and selection box inside a closed shadow root.
- **Permissions:** `activeTab`, `scripting`, `contextMenus`, `offscreen`, `clipboardWrite`. There are **no host permissions**: the extension can only see a tab after you press the shortcut, click the icon or use the menu. Nothing leaves your machine.
- **Restricted pages** (`chrome://`, Chrome Web Store) can't show a toast. There, a ✓ or ✕ badge on the icon gives the result instead.

## Development

```sh
npm install
npm test                             # decode pipeline tests (Node)
npx playwright install chromium      # once
npm run e2e                          # full extension in headless Chromium
python3 -m http.server -d test 8765  # manual test page: http://localhost:8765/page.html
```

`npm run vendor` refreshes `vendor/` after you upgrade `zxing-wasm`. `npm run icons` redraws the icons.

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest, shortcut, CSP (`wasm-unsafe-eval` for the decoder) |
| `background.js` | Triggers → capture → decode → copy → feedback |
| `offscreen.html` / `offscreen.js` | Warm WASM decoder, crop + upscale, clipboard |
| `core.js` | Pure helpers shared with the tests |
| `content/ui.js` | Overlay (crosshair + outlines), toast |

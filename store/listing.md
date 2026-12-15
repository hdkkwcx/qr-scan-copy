# Chrome Web Store submission

Dashboard: https://chrome.google.com/webstore/devconsole
Package: `dist/qr-scan-copy-1.0.0.zip` (rebuild with `npm run package`)

The name and short summary come from `manifest.json`.

## Store listing tab

**Description**

Press a key and the link inside the QR code on your screen is on your clipboard. No phone needed.

Press Alt+Shift+Q (⌥⇧Q on Mac) or click the toolbar icon. Every code visible in the tab is outlined with the link it contains. Click one, press its number, or press Enter if there is only one, and it is copied.

• Works on images, videos, slides and embedded frames
• Finds several codes at once
• Too small to be found? Drag a box around it and that area is enlarged and scanned
• Right-click an image to scan just that image
• Also copies codes that are not links, such as Wi-Fi details and plain text

You see where a link goes before you use it. Links never open on their own: click the "Copied" message if you want to open one.

Scanning happens on your device. There are no accounts, ads or analytics, and no screenshots are saved or uploaded. The extension can only see a tab after you activate it there.

You can change the shortcut at chrome://extensions/shortcuts.

**Category:** Tools
**Language:** English
**Store icon:** `icons/128.png`
**Screenshots, in order:** `store/images/1-scan.png`, `2-copied.png`, `3-several.png`
**Small promo tile:** `store/images/promo-440x280.png`
**Homepage URL:** https://github.com/hdkkwcx/qr-scan-copy
**Support URL:** https://github.com/hdkkwcx/qr-scan-copy/issues

## Privacy tab

**Single purpose**

Read QR codes visible in the current tab and copy their contents to the clipboard.

**Permission justifications**

- **activeTab:** Takes a screenshot of the visible tab to find QR codes in it, and shows the results on that page. Access is granted only when the user clicks the icon, presses the shortcut or uses the right-click menu.
- **scripting:** Adds the extension's overlay (outlines, area selection and the "Copied" message) to the current tab after the user starts a scan, and finds the position of an image the user right-clicked. Only code included in the package is injected.
- **contextMenus:** Adds "Scan QR code" to the right-click menu for images, and "Scan QR code in area…" for pages and videos.
- **offscreen:** Runs the bundled WebAssembly QR decoder and writes to the clipboard. Both need a document, which a service worker does not have.
- **clipboardWrite:** Copies the contents of the chosen QR code to the clipboard. The extension never reads the clipboard.

**Remote code:** No, I am not using remote code. (The decoder's JavaScript and .wasm are both in the package.)

**Data usage:** Tick **Website content** only. Google counts taking a screenshot as handling user data, even when it stays on the device. Then tick the certification boxes; all of them are true of this extension.

**Privacy policy URL:** https://github.com/hdkkwcx/qr-scan-copy/blob/main/PRIVACY.md

## Distribution tab

Free, Public, All regions.

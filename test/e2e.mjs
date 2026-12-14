// End-to-end test in headless Chromium (Playwright). Your own Chrome and your
// system clipboard are not touched: headless Chromium has its own clipboard.
//
//   npx playwright install chromium   # once
//   npm run e2e
//
// A temporary copy of the extension gets <all_urls> (standing in for the
// activeTab grant a real click/shortcut gives, which automation can't press),
// exposes the background flows so the test can trigger them, and opens its
// shadow root so the test can inspect the overlay.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { TEXT as T } from "./fixtures.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXT = mkdtempSync(join(tmpdir(), "qr-ext-"));

for (const p of ["manifest.json", "background.js", "offscreen.html", "offscreen.js", "core.js", "content", "vendor", "icons"])
  cpSync(join(ROOT, p), join(EXT, p), { recursive: true });
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
manifest.host_permissions = ["<all_urls>"];
writeFileSync(join(EXT, "manifest.json"), JSON.stringify(manifest, null, 2));
writeFileSync(
  join(EXT, "background.js"),
  "globalThis.__log = []; { const w = console.warn; console.warn = (...a) => { __log.push(a.map((x) => x?.stack ?? String(x)).join(' ')); w(...a); }; }\n" +
    readFileSync(join(EXT, "background.js"), "utf8") +
    "\nglobalThis.__qrTest = { startSelect, scanImage };\n",
);
const uiPath = join(EXT, "content", "ui.js");
writeFileSync(uiPath, readFileSync(uiPath, "utf8").replace('mode: "closed"', 'mode: "open"'));

const server = createServer((req, res) => {
  const path = join(ROOT, "test", decodeURIComponent(new URL(req.url, "http://x").pathname));
  try {
    const body = readFileSync(path);
    res.writeHead(200, { "content-type": { ".html": "text/html", ".png": "image/png" }[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;

const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2, // Retina-sized captures
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
await ctx.route("https://example.com/**", (r) => r.fulfill({ body: "opened" }));

const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
await sw.evaluate((b) => (self.__base = b), BASE);
const page = await ctx.newPage();
await page.goto(`${BASE}/page.html`);
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
await page.bringToFront();

// ── helpers ──────────────────────────────────────────────────────────────
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "✔" : "✘"} ${name}${detail ? `  (${detail})` : ""}`);
};
const SENTINEL = "<empty>";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const resetClip = () => page.evaluate((s) => navigator.clipboard.writeText(s), SENTINEL);
const waitClip = async () => {
  for (const t0 = Date.now(); Date.now() - t0 < 4000; await sleep(50))
    if ((await clip().catch(() => SENTINEL)) !== SENTINEL) return;
};
/** Show one test section; wait for a repaint (headless only paints on demand). */
const only = async (id) => {
  await page.evaluate((id) => {
    document.querySelectorAll("section").forEach((s) => (s.style.display = s.id === id ? "" : "none"));
    scrollTo(0, 0);
  }, id);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
};
/** Press the toolbar icon / Alt+Shift+Q (runs the same flow as action.onClicked). */
const press = () =>
  sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: `${self.__base}/*` });
    await __qrTest.startSelect(tab);
  });
const rightClickImage = (frameId, file) =>
  sw.evaluate(async ([frameId, srcUrl]) => {
    const [tab] = await chrome.tabs.query({ url: `${self.__base}/*` });
    await __qrTest.scanImage(tab, { frameId, srcUrl });
  }, [frameId, `${BASE}/fixtures/${file}`]);
/** What the extension's overlay shows right now. */
const overlay = () =>
  page.evaluate(() => {
    const r = document.querySelector("qr-scan-ui")?.shadowRoot;
    const sel = r?.querySelector(".select");
    return {
      open: !!sel,
      crosshair: sel ? getComputedStyle(sel).cursor : null,
      hint: r?.querySelector(".hint")?.textContent ?? null,
      boxes: r?.querySelectorAll(".box").length ?? 0,
      labels: [...(r?.querySelectorAll(".tag") ?? [])].map((t) => t.textContent),
      hot: r?.querySelectorAll(".box.hot").length ?? 0,
      toast: r?.querySelector(".toast")?.textContent ?? null,
      toastError: !!r?.querySelector(".toast.err"),
    };
  });
const box = async (sel) => {
  const b = await page.locator(sel).boundingBox();
  return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
};
const drag = async (x0, y0, x1, y1) => {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 6 });
  await page.mouse.up();
};
const QUOTA = 600; // captureVisibleTab allows 2 calls/s

// ── scenarios ────────────────────────────────────────────────────────────
try {
  // One code: one press → crosshair + outline + label; Enter copies.
  await only("single");
  await resetClip();
  await press();
  let o = await overlay();
  check("press → crosshair cursor", o.crosshair === "crosshair", `cursor: ${o.crosshair}`);
  check("press → the code is outlined with its link", o.boxes === 1 && /example\.com\/hello/.test(o.labels[0] ?? ""), o.labels.join(" | "));
  check("hint says 1 code, Enter, and how to close", /1 QR code.*Enter.*(or Esc|Esc) to close/.test(o.hint ?? ""), o.hint);
  await page.screenshot({ path: join(tmpdir(), "qr-e2e-one.png") });
  await page.keyboard.press("Enter");
  await waitClip();
  check("Enter copies the only code", (await clip()) === T.link, await clip());
  check("…and the overlay closes", !(await overlay()).open);

  // Second press closes; Esc closes.
  await sleep(QUOTA);
  await press();
  await press();
  check("second press closes the overlay", !(await overlay()).open);
  await sleep(QUOTA);
  await press();
  await page.keyboard.press("Escape");
  check("Esc closes the overlay", !(await overlay()).open);

  // Two codes: both outlined; key 2; then click inside outline "a".
  await sleep(QUOTA);
  await only("double");
  await resetClip();
  await press();
  o = await overlay();
  check("two codes → 2 outlines with labels", o.boxes === 2 && o.labels.length === 2, o.labels.join(" | "));
  await page.screenshot({ path: join(tmpdir(), "qr-e2e-two.png") });
  const a = await box('img[alt="QR a"]'), b = await box('img[alt="QR b"]');
  await page.mouse.move(a.cx, a.cy);
  check("hovering an outline highlights it", (await overlay()).hot === 1);
  await page.keyboard.press("2");
  await waitClip();
  const picked = await clip();
  check("key 2 copies one of them", picked === T.a || picked === T.b, picked);
  await sleep(QUOTA);
  await resetClip();
  await press();
  await page.mouse.click(a.cx, a.cy);
  await waitClip();
  check("click inside outline a → copies a", (await clip()) === T.a, await clip());

  // Drag around both → outlined again → click b.
  await sleep(QUOTA);
  await resetClip();
  await press();
  await drag(a.x - 20, a.y - 20, b.x + b.width + 20, b.y + b.height + 20);
  await page.waitForFunction(() => document.querySelector("qr-scan-ui")?.shadowRoot?.querySelectorAll(".box").length === 2, null, { timeout: 4000 }).catch(() => {});
  check("drag around both → 2 outlines again", (await overlay()).boxes === 2);
  await page.mouse.click(b.cx, b.cy);
  await waitClip();
  check("click inside outline b → copies b", (await clip()) === T.b, await clip());

  // Tiny code: drag around it (works whether or not it was outlined).
  await sleep(QUOTA);
  await only("tiny");
  await resetClip();
  await press();
  const t = await box('img[alt="tiny QR"]');
  await drag(t.x - 30, t.y - 30, t.x + t.width + 30, t.y + t.height + 30);
  await waitClip();
  check("drag around a tiny code → copied", (await clip()) === T.tiny, await clip());

  // Nothing on the page → empty overlay with a hint; clicking empty space says so.
  await sleep(QUOTA);
  await only("blank");
  await resetClip();
  await press();
  o = await overlay();
  check("no codes → crosshair with 'No QR code found' hint", o.crosshair === "crosshair" && o.boxes === 0 && /No QR code found/.test(o.hint ?? ""), o.hint);
  await page.mouse.click(640, 600);
  await page.waitForFunction(() => !!document.querySelector("qr-scan-ui")?.shadowRoot?.querySelector(".toast.err"), null, { timeout: 4000 }).catch(() => {});
  o = await overlay();
  check("click on empty space → error toast, clipboard untouched", o.toastError && (await clip()) === SENTINEL, o.toast);

  // Right-click an image (crop path), and one inside an iframe (fetch path).
  await sleep(QUOTA);
  await only("tiny");
  await resetClip();
  await rightClickImage(0, "tiny.png");
  check("right-click image → copied", (await clip()) === T.tiny, await clip());
  await sleep(QUOTA);
  await only("frame");
  await resetClip();
  await rightClickImage(1, "link.png");
  check("right-click image inside an iframe → copied", (await clip()) === T.link, await clip());

  // Code inside an iframe is outlined too (the scan reads the screenshot).
  await sleep(QUOTA);
  await resetClip();
  await press();
  o = await overlay();
  check("code inside an iframe is outlined", o.boxes === 1, o.labels.join(" | "));
  await page.keyboard.press("Enter");
  await waitClip();
  check("…and Enter copies it", (await clip()) === T.link, await clip());

  // Non-URL payload; its toast must not open anything.
  await sleep(QUOTA);
  await only("wifi");
  await resetClip();
  await press();
  await page.keyboard.press("Enter");
  await waitClip();
  check("non-URL payload (Wi-Fi) → copied verbatim", (await clip()) === T.wifi, await clip());
  const before = ctx.pages().length;
  await page.mouse.click(640, 760); // the toast
  await sleep(400);
  check("clicking a non-URL toast opens nothing", ctx.pages().length === before);

  // URL toast opens the link in a new tab.
  await sleep(QUOTA);
  await only("single");
  await press();
  await page.keyboard.press("Enter");
  await sleep(200);
  const opened = ctx.waitForEvent("page", { timeout: 3000 }).catch(() => null);
  await page.mouse.click(640, 760);
  const np = await opened;
  check("clicking a URL toast opens it in a new tab", np?.url() === T.link, np?.url());
} finally {
  const failed = results.filter((ok) => !ok).length;
  const log = await sw.evaluate(() => globalThis.__log).catch(() => []);
  if (log.length) console.log(`\nservice-worker warnings:\n  ${log.join("\n  ")}`);
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await ctx.close();
  server.close();
  rmSync(EXT, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}

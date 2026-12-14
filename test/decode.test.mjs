// Runs the extension's decode pipeline (core.js + zxing reader, same options)
// against generated "screenshots". The canvas crop/upscale step of offscreen.js
// is mirrored by cropScale() below (nearest neighbour, like imageSmoothing=false).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import {
  READER_OPTIONS,
  cssRectToImage,
  isWebUrl,
  toHits,
  upscaleFactor,
} from "../core.js";
import { TEXT, scenes } from "./fixtures.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function cropScale(img, r, k) {
  const w = r.w * k, h = r.h * k;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const si = ((r.y + Math.floor(y / k)) * img.width + r.x + Math.floor(x / k)) * 4;
      data.set(img.data.subarray(si, si + 4), (y * w + x) * 4);
    }
  return { data, width: w, height: h, colorSpace: "srgb" };
}

const asImageData = (img) => ({ ...img, colorSpace: "srgb" });

/** Same steps as offscreen.js scan(): full image, or region (CSS px) → crop → upscale → decode. */
async function scan(img, { region, viewportWidth } = {}) {
  if (!region) {
    const k = upscaleFactor(img.width, img.height);
    const input = k === 1 ? asImageData(img) : cropScale(img, { x: 0, y: 0, w: img.width, h: img.height }, k);
    return toHits(await readBarcodes(input, READER_OPTIONS), { scale: k });
  }
  const r = cssRectToImage(region, viewportWidth, img.width, img.height);
  const k = upscaleFactor(r.w, r.h);
  let hits = toHits(await readBarcodes(cropScale(img, r, k), READER_OPTIONS), { scale: k, offset: r });
  if (!hits.length && k > 1) hits = toHits(await readBarcodes(cropScale(img, r, 1), READER_OPTIONS), { offset: r });
  return hits;
}

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

let S;
before(async () => {
  await prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(join(root, "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm")).buffer,
    },
    fireImmediately: true,
  });
  S = await scenes();
});

describe("core helpers", () => {
  test("upscaleFactor enlarges small crops only", () => {
    assert.equal(upscaleFactor(1280, 800), 1);
    assert.equal(upscaleFactor(250, 100), 4);
    assert.equal(upscaleFactor(20, 20), 8); // capped
    assert.equal(upscaleFactor(0, 0), 1);
  });

  test("cssRectToImage scales by devicePixelRatio and clamps", () => {
    assert.deepEqual(cssRectToImage({ x: 100, y: 50, w: 200, h: 100 }, 1280, 2560, 1600, 0), { x: 200, y: 100, w: 400, h: 200 });
    assert.deepEqual(cssRectToImage({ x: -50, y: -50, w: 100, h: 100 }, 1000, 1000, 800, 8), { x: 0, y: 0, w: 58, h: 58 });
  });

  test("isWebUrl only accepts http(s)", () => {
    assert.ok(isWebUrl("https://example.com/x"));
    assert.ok(isWebUrl(" http://a.b "));
    assert.ok(!isWebUrl("javascript:alert(1)"));
    assert.ok(!isWebUrl(TEXT.wifi));
  });
});

describe("decode", () => {
  test("single QR in a full screenshot → text and box", async () => {
    const hits = await scan(S.single.img);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].text, TEXT.link);
    const { inner } = S.single.box;
    near(hits[0].box.x, inner.x, 6, "box.x");
    near(hits[0].box.y, inner.y, 6, "box.y");
    near(hits[0].box.w, inner.w, 12, "box.w");
  });

  test("two QRs → both found, de-duplicated, with distinct boxes", async () => {
    const hits = await scan(S.double.img);
    assert.deepEqual(hits.map((h) => h.text).sort(), [TEXT.a, TEXT.b]);
    const a = hits.find((h) => h.text === TEXT.a), b = hits.find((h) => h.text === TEXT.b);
    near(a.box.x, S.double.boxes[0].inner.x, 6, "a.x");
    near(b.box.x, S.double.boxes[1].inner.x, 6, "b.x");
  });

  test("tiny QR (1 px/module) decodes from an area selection after upscaling", async () => {
    const { x, y, w, h } = S.tiny.box;
    const region = { x: x - 20, y: y - 20, w: w + 40, h: h + 40 }; // CSS px, dpr 1
    const hits = await scan(S.tiny.img, { region, viewportWidth: 1280 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].text, TEXT.tiny);
    near(hits[0].box.x, S.tiny.box.inner.x, 2, "box mapped back to full-image x");
    near(hits[0].box.y, S.tiny.box.inner.y, 2, "box mapped back to full-image y");
  });

  test("click-to-scan square (320 CSS px) around a QR on a 2x screen", async () => {
    // Retina capture is 2880 px wide for a 1440 CSS px viewport.
    const { inner } = S.retina.box;
    const cx = (inner.x + inner.w / 2) / 2, cy = (inner.y + inner.w / 2) / 2;
    const region = { x: cx - 160, y: cy - 160, w: 320, h: 320 };
    const hits = await scan(S.retina.img, { region, viewportWidth: 1440 });
    assert.equal(hits[0]?.text, TEXT.link);
  });

  test("non-URL payload (Wi-Fi) is returned verbatim", async () => {
    const hits = await scan(S.wifi.img);
    assert.equal(hits[0]?.text, TEXT.wifi);
    assert.ok(!isWebUrl(hits[0].text));
  });

  test("empty page → no hits", async () => {
    const blank = { width: 640, height: 400, data: new Uint8ClampedArray(640 * 400 * 4).fill(240) };
    assert.deepEqual(await scan(blank), []);
  });

  test("full Retina screenshot decodes fast once warm", async () => {
    await scan(S.retina.img); // warm-up
    const t0 = performance.now();
    const hits = await scan(S.retina.img);
    const ms = performance.now() - t0;
    console.log(`    2880×1800 full-screen decode: ${ms.toFixed(1)} ms`);
    assert.equal(hits[0]?.text, TEXT.link);
    assert.ok(ms < 1500, `too slow: ${ms} ms`);
  });
});

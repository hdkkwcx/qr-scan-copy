// Hidden, long-lived document: keeps the zxing WASM module compiled and warm,
// decodes screenshots, and writes to the clipboard (service workers can't).
import { READER_OPTIONS, cssRectToImage, toHits, upscaleFactor } from "./core.js";

const Z = globalThis.ZXingWASM;

// Serve the .wasm from the extension itself (zxing-wasm defaults to a CDN).
const ready = Z.prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) =>
      path.endsWith(".wasm") ? chrome.runtime.getURL(`vendor/${path}`) : prefix + path,
  },
  fireImmediately: true,
});

async function loadBitmap(src) {
  const blob = await (await fetch(src)).blob();
  return createImageBitmap(blob);
}

/** Draw (a region of) a bitmap, nearest-neighbour scaled by k, and read pixels. */
function pixels(bmp, sx, sy, sw, sh, k) {
  const c = new OffscreenCanvas(sw * k, sh * k);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/**
 * Decode QR codes in an image. With `region` (CSS px of a viewport `viewportWidth`
 * wide) only that part is read, enlarged first if small.
 * Hit boxes are returned in full-image px together with the image width.
 */
async function scan({ src, region, viewportWidth }) {
  await ready;
  const t0 = performance.now();
  const bmp = await loadBitmap(src);
  try {
    let hits;
    if (region) {
      const r = cssRectToImage(region, viewportWidth, bmp.width, bmp.height);
      if (!r.w || !r.h) return { width: bmp.width, hits: [] };
      const k = upscaleFactor(r.w, r.h);
      const results = await Z.readBarcodes(pixels(bmp, r.x, r.y, r.w, r.h, k), READER_OPTIONS);
      hits = toHits(results, { scale: k, offset: r });
      if (!hits.length && k > 1) {
        hits = toHits(await Z.readBarcodes(pixels(bmp, r.x, r.y, r.w, r.h, 1), READER_OPTIONS), { offset: r });
      }
    } else {
      const k = upscaleFactor(bmp.width, bmp.height); // only enlarges small images (e.g. a right-clicked icon)
      hits = toHits(await Z.readBarcodes(pixels(bmp, 0, 0, bmp.width, bmp.height, k), READER_OPTIONS), { scale: k });
    }
    console.debug(`[qr] ${bmp.width}×${bmp.height}${region ? " (region)" : ""}: ${hits.length} hit(s) in ${(performance.now() - t0).toFixed(1)} ms`);
    return { width: bmp.width, hits };
  } finally {
    bmp.close();
  }
}

function copy(text) {
  const ta = document.getElementById("clip");
  ta.value = text;
  ta.select();
  const ok = document.execCommand("copy");
  ta.value = "";
  return ok;
}

const handlers = {
  scan,
  copy: ({ text }) => ({ ok: copy(text) }),
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.target !== "offscreen") return false;
  const handler = handlers[msg.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(msg))
    .then(reply, (err) => reply({ error: String(err?.message ?? err) }));
  return true; // async reply
});

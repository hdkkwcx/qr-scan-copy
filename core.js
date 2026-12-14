// Pure helpers shared by the offscreen decoder and the Node tests.

/** zxing-cpp reader options. "QRCode" also covers Micro QR and rMQR. */
export const READER_OPTIONS = Object.freeze({
  formats: ["QRCode"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  maxNumberOfSymbols: 16,
});

/** Crops smaller than this (long side, px) are enlarged before decoding. */
export const TARGET_LONG_SIDE = 1000;
export const MAX_UPSCALE = 8;

/** Integer nearest-neighbour factor that brings a crop up to ~TARGET_LONG_SIDE. */
export function upscaleFactor(w, h) {
  const long = Math.max(w, h);
  if (!(long > 0) || long >= TARGET_LONG_SIDE) return 1;
  return Math.min(MAX_UPSCALE, Math.ceil(TARGET_LONG_SIDE / long));
}

/**
 * Convert a rect in CSS px (viewport coordinates) to an integer rect in
 * screenshot px, padded and clamped to the image.
 */
export function cssRectToImage(rect, viewportWidth, imgW, imgH, padCss = 8) {
  const k = imgW / viewportWidth;
  const x0 = Math.max(0, Math.floor((rect.x - padCss) * k));
  const y0 = Math.max(0, Math.floor((rect.y - padCss) * k));
  const x1 = Math.min(imgW, Math.ceil((rect.x + rect.w + padCss) * k));
  const y1 = Math.min(imgH, Math.ceil((rect.y + rect.h + padCss) * k));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * Turn zxing results into unique hits with an axis-aligned box in the
 * coordinates of the *full* image. `scale` and `offset` undo a crop+upscale.
 */
export function toHits(results, { scale = 1, offset = { x: 0, y: 0 } } = {}) {
  const seen = new Set();
  const hits = [];
  for (const r of results) {
    if (!r || r.isValid === false || !r.text || seen.has(r.text)) continue;
    seen.add(r.text);
    const p = r.position;
    const xs = [p.topLeft.x, p.topRight.x, p.bottomRight.x, p.bottomLeft.x];
    const ys = [p.topLeft.y, p.topRight.y, p.bottomRight.y, p.bottomLeft.y];
    const x = Math.min(...xs) / scale + offset.x;
    const y = Math.min(...ys) / scale + offset.y;
    hits.push({
      text: r.text,
      box: { x, y, w: Math.max(...xs) / scale + offset.x - x, h: Math.max(...ys) / scale + offset.y - y },
    });
  }
  return hits;
}

/** True for links we are willing to open on click. */
export function isWebUrl(text) {
  try {
    const u = new URL(text.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

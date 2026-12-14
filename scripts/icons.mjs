// Draws the toolbar icon: a QR "finder pattern" plus a green dot on a white
// rounded tile, so it reads on dark and light toolbars alike. Minimal on
// purpose; recognisable at 16px.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canvas, encodePNG } from "./png.mjs";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "icons");
mkdirSync(out, { recursive: true });

const TILE = [255, 255, 255];
const EDGE = [212, 212, 216];
const INK = [24, 24, 27];
const ACCENT = [16, 185, 129];

// Shapes in a 16-unit grid.
const inRect = (u, v, x0, y0, x1, y1) => u >= x0 && u < x1 && v >= y0 && v < y1;
function inRounded(u, v, x0, y0, x1, y1, r) {
  if (!inRect(u, v, x0, y0, x1, y1)) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r);
  const cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

/** Colour at a point of the 16-unit grid, or null for transparent. */
function paint(u, v) {
  if (!inRounded(u, v, 0.3, 0.3, 15.7, 15.7, 3.6)) return null;
  const ring = inRect(u, v, 2.6, 2.6, 10.8, 10.8) && !inRect(u, v, 4.4, 4.4, 9.0, 9.0);
  const eye = inRect(u, v, 5.6, 5.6, 7.8, 7.8);
  if (ring || eye) return INK;
  if (inRect(u, v, 11.0, 11.0, 13.4, 13.4)) return ACCENT;
  if (!inRounded(u, v, 0.9, 0.9, 15.1, 15.1, 3.1)) return EDGE;
  return TILE;
}

for (const size of [16, 32, 48, 128]) {
  const img = canvas(size, size, [0, 0, 0, 0]);
  const S = 4; // 4×4 supersampling for smooth edges
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const c = paint(((px + (sx + 0.5) / S) / size) * 16, ((py + (sy + 0.5) / S) / size) * 16);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      if (a) img.data.set([r / a, g / a, b / a, (255 * a) / (S * S)], (py * size + px) * 4);
    }
  }
  writeFileSync(join(out, `${size}.png`), encodePNG(img));
  console.log(`icons/${size}.png`);
}

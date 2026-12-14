// Generates QR test images with zxing-wasm's writer.
//   node test/fixtures.mjs   → writes test/fixtures/*.png for test/page.html
//   import { scenes }        → raw RGBA "screenshots" for the Node tests
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";
import { canvas, encodePNG, fillRect } from "../scripts/png.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

await prepareZXingModule({
  overrides: {
    wasmBinary: readFileSync(join(root, "node_modules/zxing-wasm/dist/writer/zxing_writer.wasm")).buffer,
  },
  fireImmediately: true,
});

export const TEXT = {
  link: "https://example.com/hello?ref=qr-scan",
  a: "https://example.com/a",
  b: "https://example.org/b",
  tiny: "https://example.com/tiny",
  wifi: "WIFI:T:WPA;S:Home Network;P:correct horse battery;;",
};

const BLACK = [0, 0, 0, 255];
const WHITE = [255, 255, 255, 255];

/** Module matrix for `text` (data[i] === 0 means a dark module). */
async function matrix(text) {
  const { symbol, error } = await writeBarcode(text, { format: "QRCode" });
  if (error) throw new Error(error);
  return symbol;
}

/** Paint a QR (with a 4-module quiet zone) at x,y. Returns its outer box. */
function paint(img, sym, x, y, mod, quiet = 4) {
  const size = (sym.width + quiet * 2) * mod;
  fillRect(img, x, y, size, size, WHITE);
  for (let my = 0; my < sym.height; my++)
    for (let mx = 0; mx < sym.width; mx++)
      if (sym.data[my * sym.width + mx] === 0)
        fillRect(img, x + (mx + quiet) * mod, y + (my + quiet) * mod, mod, mod, BLACK);
  return { x, y, w: size, h: size, inner: { x: x + quiet * mod, y: y + quiet * mod, w: sym.width * mod } };
}

/** Standalone QR image. */
async function qrImage(text, mod) {
  const sym = await matrix(text);
  const size = (sym.width + 8) * mod;
  const img = canvas(size, size);
  paint(img, sym, 0, 0, mod);
  return img;
}

/** Fake "visible tab" screenshots, as the extension would capture them. */
export async function scenes() {
  const page = (w, h) => canvas(w, h, [244, 244, 245, 255]);

  const single = page(1280, 800);
  const singleBox = paint(single, await matrix(TEXT.link), 480, 180, 6);

  const double = page(1280, 800);
  const aBox = paint(double, await matrix(TEXT.a), 180, 240, 5);
  const bBox = paint(double, await matrix(TEXT.b), 820, 240, 5);

  const tiny = page(1280, 800);
  const tinyBox = paint(tiny, await matrix(TEXT.tiny), 600, 400, 1); // 1 px per module

  const wifi = page(800, 600);
  paint(wifi, await matrix(TEXT.wifi), 200, 100, 5);

  // Retina-sized capture (2x of a 1440×900 viewport) for a timing check.
  const retina = page(2880, 1800);
  const retinaBox = paint(retina, await matrix(TEXT.link), 2000, 1100, 8);

  return {
    single: { img: single, box: singleBox },
    double: { img: double, boxes: [aBox, bBox] },
    tiny: { img: tiny, box: tinyBox },
    wifi: { img: wifi },
    retina: { img: retina, box: retinaBox },
  };
}

export async function writeFixtures() {
  const out = join(here, "fixtures");
  mkdirSync(out, { recursive: true });
  const files = {
    "link.png": await qrImage(TEXT.link, 6),
    "a.png": await qrImage(TEXT.a, 5),
    "b.png": await qrImage(TEXT.b, 5),
    "tiny.png": await qrImage(TEXT.tiny, 1),
    "wifi.png": await qrImage(TEXT.wifi, 5),
  };
  for (const [name, img] of Object.entries(files)) writeFileSync(join(out, name), encodePNG(img));
  console.log(`test/fixtures: ${Object.keys(files).join(", ")}`);
}

if (import.meta.main) await writeFixtures();

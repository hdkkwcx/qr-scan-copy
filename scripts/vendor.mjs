// Copies the zxing-wasm reader (IIFE + .wasm) into vendor/ so the extension
// loads everything locally: no CDN fetches, no build step.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "node_modules", "zxing-wasm");
const out = join(root, "vendor");
mkdirSync(out, { recursive: true });

for (const [from, to] of [
  ["dist/iife/reader/index.js", "zxing-reader.js"],
  ["dist/reader/zxing_reader.wasm", "zxing_reader.wasm"],
]) {
  copyFileSync(join(pkg, from), join(out, to));
  console.log(`vendor/${to}  ←  zxing-wasm/${from}`);
}

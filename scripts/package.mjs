// Builds dist/qr-scan-copy-<version>.zip for the Chrome Web Store: only the
// files the extension needs, manifest at the root of the zip.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["manifest.json", "background.js", "offscreen.html", "offscreen.js", "core.js", "content", "icons", "vendor"];

const stage = mkdtempSync(join(tmpdir(), "qr-pkg-"));
for (const f of FILES)
  cpSync(join(root, f), join(stage, f), { recursive: true, filter: (p) => !p.endsWith(".DS_Store") });

// zxing-wasm falls back to a CDN for its .wasm. offscreen.js always overrides
// that, so the URL is dead code, but Manifest V3 forbids remotely hosted code
// and a reviewer can't tell. Point the fallback at the local path instead.
const reader = join(stage, "vendor", "zxing-reader.js");
const src = readFileSync(reader, "utf8");
const out = src.replace(/return n\?`https:\/\/fastly\.jsdelivr\.net\/[^`]*`:t\+e/, "return t+e");
if (out === src || out.includes("jsdelivr")) throw new Error("CDN fallback not found where expected; check vendor/zxing-reader.js");
writeFileSync(reader, out);

// The decoder is MIT-licensed: its notice has to travel with it.
cpSync(join(root, "node_modules", "zxing-wasm", "LICENSE"), join(stage, "vendor", "LICENSE-zxing-wasm.txt"));

const { version } = JSON.parse(readFileSync(join(stage, "manifest.json"), "utf8"));
const zip = join(root, "dist", `qr-scan-copy-${version}.zip`);
mkdirSync(dirname(zip), { recursive: true });
rmSync(zip, { force: true });
execFileSync("zip", ["-X", "-q", "-r", zip, "."], { cwd: stage });
rmSync(stage, { recursive: true, force: true });
console.log(zip);

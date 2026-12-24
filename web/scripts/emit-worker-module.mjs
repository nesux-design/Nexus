import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = resolve(here, "../dist/index.html");
const outPath = resolve(here, "../../features/web-app-bundle.js");

const html = readFileSync(htmlPath, "utf8");
const rawKb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
const gzKb = (gzipSync(html).length / 1024).toFixed(1);

const banner = `// AUTO-GENERATED from web/ by scripts/emit-worker-module.mjs — do not edit by hand.\n`;
writeFileSync(outPath, `${banner}export const WEB_APP_HTML = ${JSON.stringify(html)};\n`, "utf8");
console.log(`Emitted features/web-app-bundle.js (${rawKb} KB raw, ${gzKb} KB gzip)`);

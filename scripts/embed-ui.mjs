// Puts the files of ui/ inside the Worker, so the whole app is one script and one deploy.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../ui/", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const out = {};
const walk = (dir, at) => { for (const f of readdirSync(dir, { withFileTypes: true })) {
  if (f.isDirectory()) { walk(join(dir, f.name), `${at}${f.name}/`); continue; }
  const type = types[extname(f.name)]; if (!type) continue;
  const raw = readFileSync(join(dir, f.name)), b64 = type === "image/png", buf = b64 ? raw : Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"));
  out[f.name === "index.html" ? at : at + f.name] = { type, body: buf.toString(b64 ? "base64" : "utf8"), tag: `"${createHash("sha256").update(buf).digest("hex").slice(0, 16)}"`, ...(b64 ? { b64: true } : {}) };
} };
walk(root, "/");
const text = `// Made by scripts/embed-ui.mjs from ui/. Do not edit.\nexport const UI: Record<string, { type: string; body: string; tag: string; b64?: boolean }> = ${JSON.stringify(out, null, 1)};\n`;
const file = new URL("../src/ui.gen.ts", import.meta.url);
let old = ""; try { old = readFileSync(file, "utf8"); } catch { /* first time */ }
if (old !== text) writeFileSync(file, text);

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const say = (t = "") => console.log(t);
export function fail(t) { console.error(`\n${t}\n`); process.exit(1); }

/** Runs Wrangler with this Node.js, so it needs no global install and no .cmd files on Windows. `input` goes to stdin, never on the command line. */
export function wrangler(args, { input, show = false } = {}) {
  const pkg = createRequire(import.meta.url).resolve("wrangler/package.json"), bin = join(dirname(pkg), "bin", "wrangler.js");
  return new Promise((done) => {
    const p = spawn(process.execPath, [bin, ...args], { cwd: ROOT, stdio: [input === undefined ? "inherit" : "pipe", show ? "inherit" : "pipe", show ? "inherit" : "pipe"], env: { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" } });
    let out = "", err = "";
    p.stdout?.on("data", (d) => { out += d; }); p.stderr?.on("data", (d) => { err += d; });
    p.on("error", (e) => done({ code: 1, out, err: String(e) })); p.on("close", (code) => done({ code: code ?? 1, out, err }));
    if (input !== undefined) p.stdin.end(input);
  });
}
/** Opens the default browser. The address goes to the system as one argument, never through a shell. */
export function browse(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* the address is printed anyway */ }
}

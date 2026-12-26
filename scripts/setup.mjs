import { createHmac, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ROOT, browse, fail, say, wrangler } from "./run.mjs";

export const setupCode = (secret) => createHmac("sha256", secret).update("setup\nv1").digest("base64url").slice(0, 20);
export function options(argv) {
  const o = { name: "lampkeeper", dry: false, open: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") o.dry = true; else if (argv[i] === "--no-open") o.open = false;
    else if (argv[i] === "--name") o.name = argv[++i] ?? ""; else fail(`Unknown option: ${argv[i]}. Use --name <name>, --no-open or --dry-run.`);
  }
  if (!/^[a-z0-9]([a-z0-9-]{0,52}[a-z0-9])?$/.test(o.name)) fail("The name can have small letters, numbers and dashes.");
  return o;
}
const find = (text) => /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(text)?.[0];
const tail = (r) => (r.err || r.out).trim().split("\n").slice(-12).join("\n");

export async function setup(argv) {
  const o = options(argv);
  if (Number(process.versions.node.split(".")[0]) < 22) fail("Lampkeeper needs Node.js 22 or newer: https://nodejs.org");
  execFileSync(process.execPath, [join(ROOT, "scripts", "embed-ui.mjs")], { stdio: "inherit" });
  if (o.dry) {
    say("Checking the build. Nothing is sent to Cloudflare.");
    const r = await wrangler(["deploy", "--dry-run", "--name", o.name]);
    if (r.code) fail(tail(r)); say(/Total Upload.*/.exec(r.out)?.[0] ?? "The build is fine."); say("Dry run finished."); return;
  }
  say("\nLampkeeper goes into your own Cloudflare account, on the free plan.\n");
  if ((await wrangler(["whoami", "--json"])).code) {
    say("Sign in to Cloudflare in the browser window that opens. No account yet? You can make a free one there.\n");
    if ((await wrangler(["login"], { show: true })).code || (await wrangler(["whoami", "--json"])).code) fail("The Cloudflare sign-in did not finish. Run this again to retry.");
  }
  const had = await wrangler(["secret", "list", "--name", o.name, "--format", "json"]), exists = !had.code;
  let known = false; try { known = JSON.parse(had.out).some((s) => s.name === "LAMP_SECRET"); } catch { /* not there yet */ }
  if (exists && !known) fail(`Your account already has a Worker called “${o.name}” that is not Lampkeeper. Nothing was changed. Use another name: --name my-lampkeeper`);

  say(exists ? "Updating your Lampkeeper. Your data and keys stay as they are." : "Installing.");
  // Shown live, because Cloudflare may ask a new account to choose its workers.dev address here.
  let r = await wrangler(["deploy", "--name", o.name]);
  if (r.code) { say(tail(r)); say("\nTrying once more, so you can answer any question from Cloudflare.\n"); if ((await wrangler(["deploy", "--name", o.name], { show: true })).code) fail("Cloudflare did not accept the installation. The message above says why."); r = await wrangler(["deploy", "--name", o.name]); }
  const url = find(r.out + r.err); if (!url) fail("It was installed, but its address could not be read. Look under Workers in the Cloudflare dashboard.");

  let secret = null;
  if (!known) { secret = randomBytes(32).toString("base64url"); const s = await wrangler(["secret", "put", "LAMP_SECRET", "--name", o.name], { input: secret }); if (s.code) fail(`The secret could not be saved:\n${tail(s)}`); }
  say("Waiting for it to answer.");
  let door = null;
  for (let i = 0; i < 45 && !door; i++) { try { const x = await fetch(`${url}/api/door`, { signal: AbortSignal.timeout(5000) }); if (x.ok) door = await x.json(); } catch { /* a new address takes a moment */ } if (!door) await new Promise((d) => setTimeout(d, 2000)); }
  if (!door && !secret) return say(`\nUpdated: ${url}`);
  if (door && !door.claimed && !secret) {
    // Installed earlier, never opened. Nothing is encrypted yet, so a new secret is safe and gives a new setup link.
    secret = randomBytes(32).toString("base64url"); if ((await wrangler(["secret", "put", "LAMP_SECRET", "--name", o.name], { input: secret })).code) fail("The secret could not be saved.");
    await new Promise((d) => setTimeout(d, 4000));
  }
  const link = secret ? `${url}/#setup=${setupCode(secret)}` : url;
  say(`\n${secret ? "Ready. Open this link to make it yours. Keep it private until you have:" : "Updated:"}\n\n  ${link}\n`);
  if (o.open) browse(link);
}

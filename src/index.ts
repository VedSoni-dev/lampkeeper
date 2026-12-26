import type { Env } from "./types";
import { UI } from "./ui.gen";
import { makeSession, readCode, readSession, secretOf } from "./vault";
export { Keeper } from "./keeper";
export { Door } from "./door";

const DAYS = 60;
const SAFE = {
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "strict-transport-security": "max-age=31536000", "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'none'; script-src 'self' https://publikhq.com; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-src https://publikhq.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { ...SAFE, "content-type": "application/json", "cache-control": "no-store", ...headers } });
const cookieName = (u: URL) => u.protocol === "https:" ? "__Host-lamp" : "lamp";
const cookie = (u: URL, v: string, age: number) => `${cookieName(u)}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${u.protocol === "https:" ? "; Secure" : ""}`;
const readCookie = (req: Request, u: URL) => req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${cookieName(u)}=`))?.split("=").slice(1).join("=");

async function body(req: Request): Promise<any> {
  if (Number(req.headers.get("content-length") ?? 0) > 400_000) throw new Error("too large");
  const t = await req.text(); if (t.length > 400_000) throw new Error("too large");
  const b = JSON.parse(t || "{}"); if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("not an object"); return b;
}

export default {
  async fetch(req, env): Promise<Response> {
    const u = new URL(req.url), path = u.pathname;
    if (!path.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405 });
      const f = UI[path] ?? (path.includes(".") ? undefined : UI["/"]);
      if (!f) return new Response("Not found", { status: 404, headers: SAFE });
      if (req.headers.get("if-none-match") === f.tag) return new Response(null, { status: 304, headers: SAFE });
      return new Response(f.b64 ? Uint8Array.from(atob(f.body), (c) => c.charCodeAt(0)) : f.body, { headers: { ...SAFE, "content-type": f.type, etag: f.tag, "cache-control": "no-cache" } });
    }
    let secret: string;
    try { secret = secretOf(env); } catch { return json({ error: "This installation has no LAMP_SECRET yet. Run npm run setup, or add the secret in the Cloudflare dashboard.", setup: true }, 503); }
    const door = env.DOOR.getByName("door"), ip = req.headers.get("cf-connecting-ip") ?? "local";

    // From scripts/connect-chatgpt.mjs, not from a page: a one-time code instead of a cookie.
    if (path === "/api/connect/chatgpt" && req.method === "POST") {
      const b = await body(req).catch(() => null), c = b && await readCode(secret, b.code);
      if (!c) return json({ error: "That code is not right." }, 403);
      const r = await env.KEEPER.getByName(c.person).connectChatGpt(c.code, b.session); return json(r.body, r.status);
    }
    // Anything that changes something must come from our own page.
    if (req.method === "POST" && req.headers.get("origin") !== u.origin) return json({ error: "Wrong origin." }, 403);

    const enter = async (r: Awaited<ReturnType<typeof door.login>>, tz: unknown) => {
      if (!r.ok) return json({ error: r.error }, 403);
      const epoch = await env.KEEPER.getByName(r.person.id).born({ ...r.person, timezone: String(tz ?? "UTC") }), until = Date.now() + DAYS * 86_400_000;
      return json({ ok: true }, 200, { "set-cookie": cookie(u, await makeSession(secret, r.person.id, epoch, until), DAYS * 86_400) });
    };
    if (path === "/api/door") {
      if (req.method === "GET") return json(await door.look());
      const b = await body(req).catch(() => null); if (!b) return json({ error: "Bad request." }, 400);
      if (b.action === "claim") return enter(await door.claim(ip, b.code, b.name, b.pass), b.timezone);
      if (b.action === "login") return enter(await door.login(ip, b.name, b.pass), b.timezone);
      if (b.action === "join") return enter(await door.join(ip, b.token, b.name, b.pass), b.timezone);
      if (b.action === "reset") { const r = await door.reset(ip, b.code, b.pass); if (r.ok) await env.KEEPER.getByName(r.person.id).signOutAll(); return enter(r, b.timezone); }
      if (b.action === "leave") return json({ ok: true }, 200, { "set-cookie": cookie(u, "", 0) });
      return json({ error: "Unknown action." }, 404);
    }

    const who = await readSession(secret, readCookie(req, u));
    if (!who) return json({ error: "Please sign in." }, 401);
    const keeper = env.KEEPER.getByName(who.person); // the only way to a person's agent: the id inside their own signed session

    if (path === "/api/live") {
      if (req.headers.get("upgrade") !== "websocket" || req.headers.get("origin") !== u.origin) return json({ error: "Wrong origin." }, 403);
      const h = new Headers(req.headers); h.set("x-lamp-epoch", String(who.epoch));
      return keeper.fetch(new Request(req, { headers: h }));
    }
    if (path === "/api/state" && req.method === "GET") { const r = await keeper.api(who.epoch, "state", {}); return json(r.body, r.status); }
    if (path === "/api/passphrase" && req.method === "POST") {
      if (await keeper.epoch() !== who.epoch) return json({ error: "Please sign in." }, 401);
      const b = await body(req).catch(() => null), bad = await door.change(ip, who.person, b?.old, b?.pass); return bad ? json({ error: bad }, 400) : json({ ok: true });
    }
    if (path === "/api/people" && req.method === "POST") {
      if (await keeper.epoch() !== who.epoch) return json({ error: "Please sign in." }, 401);
      const b = await body(req).catch(() => null);
      if (b?.action === "list") { const p = await door.people(who.person); return p ? json({ people: p }) : json({ error: "Only the owner can do this." }, 403); }
      if (b?.action === "invite") { const t = await door.invite(who.person); return t ? json({ link: `${u.origin}/#join=${t}` }) : json({ error: "Only the owner can do this." }, 403); }
      if (b?.action === "remove") { if (!(await door.remove(who.person, String(b.id)))) return json({ error: "That person cannot be removed." }, 403); await env.KEEPER.getByName(String(b.id)).close(); return json({ ok: true }); }
      return json({ error: "Unknown action." }, 404);
    }
    if (path === "/api/do" && req.method === "POST") {
      const b = await body(req).catch(() => null); if (!b || typeof b.action !== "string") return json({ error: "Bad request." }, 400);
      const r = await keeper.api(who.epoch, b.action, { ...b, origin: u.origin }); return json(r.body, r.status);
    }
    return json({ error: "Not found." }, 404);
  },
} satisfies ExportedHandler<Env>;

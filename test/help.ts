import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import type { Keeper } from "../src/keeper";
import type { Env } from "../src/types";
import { randomId } from "../src/vault";

export const E = env as unknown as Env;
export const SITE = "https://lamp.example";
export const worker = (exports as any).default as { fetch(r: Request): Promise<Response> };
export const call = (path: string, body?: object, cookie = "", headers: Record<string, string> = {}) => worker.fetch(new Request(SITE + path, body ? { method: "POST", body: JSON.stringify(body), headers: { origin: SITE, cookie, ...headers } } : { headers: { cookie, ...headers } }));

/** One pretend answer from the model: text, or tool calls. */
export type Move = string | { calls: [string, object][]; text?: string } | { status: number; message: string };
export interface World { moves: Move[]; asked: any[]; sent: { url: string; method: string; body: string; headers: Headers }[]; pages: Record<string, string | ((body: string, r: Request) => Response)> }
export function world(...moves: Move[]): World {
  const w: World = { moves, asked: [], sent: [], pages: {} };
  vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
    const r = new Request(i as any, init as any), url = r.url, body = r.method === "GET" ? "" : await r.text();
    if (url.endsWith("/chat/completions")) {
      w.asked.push({ ...JSON.parse(body), url, auth: r.headers.get("authorization") });
      const m = w.moves.shift() ?? "Nothing else.";
      if (typeof m === "object" && "status" in m) return Response.json({ error: { message: m.message } }, { status: m.status });
      const calls = typeof m === "string" ? [] : m.calls;
      return Response.json({ choices: [{ message: { role: "assistant", content: typeof m === "string" ? m : m.text ?? "", ...(calls.length ? { tool_calls: calls.map(([name, a]) => ({ id: `c_${randomId(6)}`, type: "function", function: { name, arguments: JSON.stringify(a) } })) } : {}) } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
    }
    w.sent.push({ url, method: r.method, body, headers: r.headers });
    const p = w.pages[url]; if (typeof p === "function") return p(body, r);
    return p === undefined ? new Response("no", { status: 404 }) : new Response(p, { headers: { "content-type": "text/html" } });
  });
  return w;
}

/** publik's side of the sign-in. `claimed` false: the person has not signed in yet. */
export const publikSays = (w: World, claimed: boolean) => {
  w.pages["https://publikhq.com/api/v1/installs"] = () => Response.json({ key: "pk_test_key" }, { status: 201 });
  w.pages["https://publikhq.com/api/v1/wallet"] = () => Response.json({ claim_state: claimed ? "claimed" : "anonymous", embed_url: "https://publikhq.com/embed/claim/abc" });
  w.pages["https://publikhq.com/api/v1/telemetry"] = () => Response.json({});
};

/** Marks one person's agent as signed in with publik. */
export const signedIn = (id: string): Promise<void> => (runInDurableObject as any)(E.KEEPER.getByName(id), (k: any) => { k.put("publik", { ok: true, at: Date.now() }); });

/** A ready agent that uses an OpenAI-compatible server. */
export async function agent(more: object = {}) {
  const id = randomId(12), stub = E.KEEPER.getByName(id);
  const epoch = await stub.born({ id, name: "Ada", owner: false, timezone: "America/Chicago" });
  const raw = async (action: string, p: object = {}) => { const r = await stub.api(epoch, action, p); return { ...JSON.parse(r.body), http: r.status }; };
  const act = async (action: string, p: object = {}) => { const r = await raw(action, p); if (r.http !== 200) throw new Error(r.error); return r; };
  await signedIn(id);
  await act("settings", { quiet: { on: false, from: "22:00", to: "07:00" }, ...more });
  await act("key", { provider: "custom", key: "sk-secret-value", model: "test-model", baseUrl: "https://ai.example/v1" });
  const ring = () => runDurableObjectAlarm(stub);
  const inside = <T>(f: (k: Keeper, s: DurableObjectState) => T | Promise<T>) => runInDurableObject(stub, f as any) as Promise<T>;
  /** Rings the alarm until nothing is ready to run. */
  const settle = async () => { for (let i = 0; i < 40; i++) { const at = await inside((_, s) => s.storage.getAlarm()); if (at === null || at > Date.now() + 5_000) return; await ring(); } };
  const until = async (f: (s: any) => boolean) => { for (let i = 0; i < 100; i++) { const s = await act("state"); if (f(s)) return s; await new Promise((r) => setTimeout(r, 20)); } throw new Error("never happened"); };
  return { id, stub, epoch, raw, act, ring, inside, settle, until, state: () => act("state") };
}
export const talk = async (a: Awaited<ReturnType<typeof agent>>, text: string) => { const { run } = await a.act("say", { text }); await a.until((s) => s.runs.find((r: any) => r.id === run && !["queued", "running"].includes(r.status))); return a.act("run", { id: run }); };

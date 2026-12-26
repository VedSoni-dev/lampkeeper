// Sign in with publik, usage counting and publik API for one person's agent. Runs in the Worker, never in the page.
// Follows https://publikhq.com/sdk/publik.server.ts.md. The key is encrypted by the caller before it is stored.
import TOKEN from "./publik-app-token";

export const APP_SLUG = "lampkeeper";
export const APP_VERSION = "1.0.0";
export const ORIGIN = "https://publikhq.com";
export const PUBLIK_API = `${ORIGIN}/api/v1`;

/** The app token is public by design (people run this themselves). No token in the build: no publik gate. */
export const hasGate = () => TOKEN.startsWith("pat_");

export interface Install { installId: string; key: string }
export async function mint(): Promise<Install> {
  for (let i = 0; i < 3; i++) {
    const installId = crypto.randomUUID();
    const res = await fetch(`${ORIGIN}/api/v1/installs`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ app_token: TOKEN, app_slug: APP_SLUG, app_version: APP_VERSION, os: "web", install_id: installId, disclosure_version: 1, dialects: ["chat_completions"] }) });
    const b = await res.json<any>().catch(() => ({}));
    if (typeof b.key === "string" && b.key.startsWith("pk_")) return { installId, key: b.key };
    if (b.error?.type !== "install_revoked") throw new Error(b.error?.message ?? `publik could not set up this agent (${res.status}).`);
  }
  throw new Error("publik could not set up this agent.");
}

const page = (u: unknown, path: string): string | null => { try { const x = new URL(String(u)); return x.origin === ORIGIN && x.pathname.startsWith(path) ? x.href : null; } catch { return null; } };
export interface Wallet { claimed: boolean; ended: boolean; signIn: string | null; claimUrl: string | null; plan: string | null; topUp: string | null; left: number | null }
export async function wallet(key: string): Promise<Wallet | null> {
  const res = await fetch(`${ORIGIN}/api/v1/wallet`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  const b = await res.json<any>().catch(() => null);
  const none = { claimed: false, ended: false, signIn: null, claimUrl: null, plan: null, topUp: null, left: null };
  if ((res.status === 401 || res.status === 403) && b?.error?.type) return { ...none, ended: true };
  if (!res.ok || typeof b?.claim_state !== "string") return null;
  return { claimed: b.claim_state === "claimed", ended: false, signIn: page(b.embed_url, "/embed/claim/"), claimUrl: page(b.claim_url, "/"), plan: page(b.plan_embed_url, "/embed/plan/"), topUp: page(b.top_up_url, "/"),
    left: typeof b.remaining_percent === "number" ? b.remaining_percent : typeof b.prepaid_remaining_percent === "number" ? b.prepaid_remaining_percent : null };
}

/** Counts a visit. No content, never throws. */
export async function count(i: Install, event: "app_opened" | "active_session"): Promise<void> {
  try {
    const r = await fetch(`${ORIGIN}/api/v1/telemetry`, { method: "POST", signal: AbortSignal.timeout(5_000), headers: { "content-type": "application/json", authorization: `Bearer ${i.key}` },
      body: JSON.stringify({ v: 1, app: APP_SLUG, install_id: i.installId, event, app_version: APP_VERSION, os: "web" }) });
    await r.body?.cancel();
  } catch { /* counting never breaks the app */ }
}

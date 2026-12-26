// A ChatGPT plan session, made on the person's own computer by scripts/connect-chatgpt.mjs and handed over once.
// https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms
import { BrainError } from "./brains";

export interface ChatGptSession { client_id: string; access_token: string; refresh_token: string; expires_at: number; scopes: string[] }
const TOKENS = "https://auth.openai.com/api/accounts/oauth/token";

export function checkSession(x: any): ChatGptSession {
  if (typeof x?.client_id !== "string" || x.client_id === "dynamic_agent_client" || typeof x.access_token !== "string" || typeof x.refresh_token !== "string" || !Array.isArray(x.scopes)) throw new Error("That is not a ChatGPT sign-in.");
  if (!x.scopes.includes("chatgpt.tokens.use.direct")) throw new Error("ChatGPT did not give permission to use your plan. Sign in again and allow it.");
  return { client_id: x.client_id, access_token: x.access_token, refresh_token: x.refresh_token, expires_at: Number(x.expires_at) || 0, scopes: x.scopes.map(String) };
}
export async function refresh(s: ChatGptSession): Promise<ChatGptSession> {
  const res = await fetch(TOKENS, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: s.client_id, refresh_token: s.refresh_token, resource: "https://api.openai.com/v1" }) });
  const b = await res.json<any>().catch(() => ({}));
  if (!res.ok || !b.access_token) throw new BrainError("Your ChatGPT sign-in has ended. Connect it again in Settings.", res.status >= 500 ? "busy" : "auth");
  return { ...s, access_token: b.access_token, refresh_token: b.refresh_token ?? s.refresh_token, expires_at: Date.now() + (Number(b.expires_in) || 3600) * 1000, scopes: b.scope ? String(b.scope).split(" ") : s.scopes };
}

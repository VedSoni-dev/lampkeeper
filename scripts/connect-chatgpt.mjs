// Sign in with ChatGPT for an agent that runs somewhere else. OpenAI sends the answer only to 127.0.0.1, so this small
// program receives it on the person's own computer, checks it, and hands it to their agent once.
// https://developers.openai.com/siwc/token-sharing-open-source/sign-in and .../self-hosted-vms
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import { browse, fail, say } from "./run.mjs";

const ISSUER = "https://auth.openai.com", RESOURCE = "https://api.openai.com/v1", NEED = "chatgpt.tokens.use.direct";
const b64 = (n) => randomBytes(n).toString("base64url");

export function authorizeUrl({ host, redirect, state, nonce, challenge }) {
  const u = new URL(`${ISSUER}/api/accounts/authorize`);
  u.search = new URLSearchParams({ client_id: "dynamic_agent_client", agent_name_hint: "Lampkeeper", ext_agent_host_id: host, response_type: "code", redirect_uri: redirect, scope: `openid profile email offline_access resource.invoke ${NEED}`, resource: RESOURCE, state, nonce, code_challenge_method: "S256", code_challenge: challenge }).toString();
  return u.href;
}
/** Signature, issuer, audience, time and nonce. */
export function checkIdToken(token, jwks, { client, nonce, now = Date.now() / 1000 }) {
  const [h, p, s] = String(token).split("."), head = JSON.parse(Buffer.from(h, "base64url")), claims = JSON.parse(Buffer.from(p, "base64url")), jwk = jwks.keys.find((k) => k.kid === head.kid);
  if (!jwk || !["RS256", "ES256"].includes(head.alg)) throw new Error("The sign-in is signed with an unknown key.");
  if (!verify("sha256", Buffer.from(`${h}.${p}`), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))) throw new Error("The sign-in signature is not right.");
  if (claims.iss !== ISSUER || ![claims.aud].flat().includes(client) || !(claims.exp > now - 60) || claims.nonce !== nonce) throw new Error("The sign-in does not belong to this request.");
  return claims;
}
export function address(text) {
  const u = new URL(text); if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error("The address must start with https."); return u.origin;
}

export async function connect([to, code, host]) {
  if (!to || !code || !/^urn:uuid:[\w-]{36}$/.test(host ?? "")) fail("Copy the whole command from Lampkeeper: Settings, AI account, ChatGPT plan.");
  let origin; try { origin = address(to); } catch { fail("That address is not right. Copy the whole command from Lampkeeper."); }
  const verifier = b64(48), state = b64(24), nonce = b64(24), server = createServer();
  const port = await new Promise((ok) => { server.once("error", () => { server.listen(0, "127.0.0.1", () => ok(server.address().port)); }); server.listen(1455, "127.0.0.1", () => ok(1455)); });
  const redirect = `http://127.0.0.1:${port}/auth/callback`;
  const back = new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error("No answer after 10 minutes. Run the command again.")), 600_000);
    server.on("request", (req, res) => {
      const u = new URL(req.url, redirect); if (u.pathname !== "/auth/callback") { res.writeHead(404).end(); return; }
      if (u.searchParams.get("state") !== state) { res.writeHead(400).end("This answer belongs to another sign-in."); return; }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close" }).end("<!doctype html><meta name=viewport content='width=device-width'><title>Lampkeeper</title><body style='font:17px system-ui;margin:15vh auto;max-width:26em;padding:0 1em'><p>You can close this page and go back to Lampkeeper.");
      clearTimeout(timer); u.searchParams.get("error") ? no(new Error(u.searchParams.get("error") === "access_denied" ? "ChatGPT was not connected, because permission was not given." : `ChatGPT answered: ${u.searchParams.get("error")}`)) : ok(u.searchParams);
    });
  });
  const url = authorizeUrl({ host, redirect, state, nonce, challenge: createHash("sha256").update(verifier).digest("base64url") });
  say(`\nSign in to ChatGPT in your browser and allow Lampkeeper to use your plan.\nIf no window opens, go to:\n\n${url}\n`); browse(url);
  try {
    const q = await back, client = q.get("client_id"); if (!client || client === "dynamic_agent_client" || !q.get("code")) throw new Error("ChatGPT did not finish the registration. Try again.");
    const r = await fetch(`${ISSUER}/api/accounts/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: client, code: q.get("code"), code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE }) });
    const t = await r.json().catch(() => ({})); if (!r.ok || !t.access_token || !t.refresh_token) throw new Error("ChatGPT did not finish the sign-in. Try again.");
    const conf = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json(); checkIdToken(t.id_token, await (await fetch(conf.jwks_uri)).json(), { client, nonce });
    const scopes = String(t.scope ?? "").split(" "); if (!scopes.includes(NEED)) throw new Error("ChatGPT did not give permission to use your plan. Run the command again and allow it.");
    const x = await fetch(`${origin}/api/connect/chatgpt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, session: { client_id: client, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000, scopes } }) });
    const b = await x.json().catch(() => ({})); if (!x.ok) throw new Error(b.error ?? "Your Lampkeeper did not accept the sign-in.");
    say("Connected. Lampkeeper now uses your ChatGPT plan. Nothing was saved on this computer.");
  } catch (e) { server.close(); fail(e.message); }
  server.close(); server.closeAllConnections?.();
}

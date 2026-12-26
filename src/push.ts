// Web push with no content in it. The phone is told "something is new"; the page then asks this Worker what.
// So the push service (Apple, Google, Mozilla) never sees a word of it.
import { b64u } from "./vault";

export interface PushKeys { publicKey: string; jwk: JsonWebKey }
export async function makePushKeys(): Promise<PushKeys> {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  return { publicKey: b64u(await crypto.subtle.exportKey("raw", k.publicKey) as ArrayBuffer), jwk: await crypto.subtle.exportKey("jwk", k.privateKey) as JsonWebKey };
}
/** Returns false when the device is gone and should be forgotten. */
export async function nudge(endpoint: string, keys: PushKeys, contact: string): Promise<boolean> {
  const j = (o: object) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const head = `${j({ typ: "JWT", alg: "ES256" })}.${j({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey("jwk", keys.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head)));
  const res = await fetch(endpoint, { method: "POST", headers: { ttl: "86400", urgency: "normal", authorization: `vapid t=${head}.${sig}, k=${keys.publicKey}` }, signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel();
  return res.status !== 404 && res.status !== 410;
}

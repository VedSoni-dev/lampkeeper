// Keys and tokens are encrypted with AES-GCM before they reach storage. The key comes from LAMP_SECRET,
// a Worker secret, so a copy of the database alone reveals nothing. Each record is tied to one person and one name.
const enc = new TextEncoder(), dec = new TextDecoder();

export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const randomId = (bytes = 12) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));

export function secretOf(env: { LAMP_SECRET?: string }): string {
  const s = env.LAMP_SECRET ?? "";
  if (s.length < 24) throw new Error("LAMP_SECRET is missing or shorter than 24 characters.");
  return s;
}

async function derive(secret: string, use: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("lampkeeper"), info: enc.encode(use) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function seal(secret: string, owner: string, name: string, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`${owner}/${name}`) }, await derive(secret, "vault"), enc.encode(value));
  return `${b64u(iv)}.${b64u(out)}`;
}
export async function open(secret: string, owner: string, name: string, sealed: string): Promise<string> {
  const [iv, body] = sealed.split(".");
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv!), additionalData: enc.encode(`${owner}/${name}`) }, await derive(secret, "vault"), unb64u(body!)));
}

async function hmac(secret: string, use: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(`${use}\n${text}`)));
}
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** The one-time setup code: proves the first visitor can read the secret, without showing the secret itself. */
export const setupCode = async (secret: string) => (await hmac(secret, "setup", "v1")).slice(0, 20);

/** Session: person, epoch (raised to sign out everywhere) and expiry, signed. */
export async function makeSession(secret: string, person: string, epoch: number, until: number): Promise<string> {
  const body = `${person}.${epoch}.${until}`;
  return `${body}.${await hmac(secret, "session", body)}`;
}
export async function readSession(secret: string, token: string | undefined, now = Date.now()): Promise<{ person: string; epoch: number } | null> {
  const p = (token ?? "").split(".");
  if (p.length !== 4) return null;
  const body = p.slice(0, 3).join(".");
  if (!same(await hmac(secret, "session", body), p[3]!) || Number(p[2]) < now) return null;
  return { person: p[0]!, epoch: Number(p[1]) };
}

/** A one-time code that names its person. Signed, so a made-up code is turned away before anyone's agent is woken. */
export async function makeCode(secret: string, person: string, code: string): Promise<string> { return `${person}.${code}.${(await hmac(secret, "code", `${person}.${code}`)).slice(0, 22)}`; }
export async function readCode(secret: string, text: string): Promise<{ person: string; code: string } | null> {
  const [person, code, sig] = String(text ?? "").split(".");
  return person && code && sig && same(await makeCode(secret, person, code), `${person}.${code}.${sig}`) ? { person, code } : null;
}

export async function hashPass(pass: string, salt: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  return b64u(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64u(salt), iterations: 100_000 }, k, 256));
}
export const sha256 = async (t: string) => b64u(await crypto.subtle.digest("SHA-256", enc.encode(t)));

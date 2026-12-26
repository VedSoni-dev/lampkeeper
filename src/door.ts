// The door: who may come in. It knows names and passphrase hashes, nothing about what anyone's agent does.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./types";
import { hashPass, randomId, same, secretOf, setupCode, sha256 } from "./vault";

export interface Person { id: string; name: string; owner: boolean }
type Try = { ok: true; person: Person } | { ok: false; error: string };
const nameOf = (n: unknown) => String(n ?? "").trim().replace(/\s+/g, " ").slice(0, 60);

export class Door extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, hash TEXT NOT NULL, owner INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries (who TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS used (hash TEXT PRIMARY KEY);`); });
  }
  private rows(q: string, ...p: any[]): any[] { return this.ctx.storage.sql.exec(q, ...p).toArray(); }

  async look(): Promise<{ claimed: boolean; many: boolean }> { const n = this.rows("SELECT COUNT(*) AS n FROM people")[0].n; return { claimed: n > 0, many: n > 1 }; }
  /** Ten wrong tries from one address, or 60 in total, close the door for 15 minutes. */
  private shut(ip: string): string | null {
    this.rows("DELETE FROM tries WHERE until < ?", Date.now());
    return this.rows("SELECT 1 FROM tries WHERE (who = ? AND n >= 10) OR (who = '*' AND n >= 60)", ip).length ? "Too many tries. Wait 15 minutes." : null;
  }
  private wrong(ip: string, error: string): Try { for (const w of [ip, "*"]) this.rows("INSERT INTO tries VALUES (?, 1, ?) ON CONFLICT (who) DO UPDATE SET n = n + 1", w, Date.now() + 15 * 60_000); return { ok: false, error }; }
  private async add(name: string, pass: string, owner: boolean): Promise<Try> {
    if (!name) return { ok: false, error: "Enter your name." };
    if (typeof pass !== "string" || pass.length < 10) return { ok: false, error: "Use a passphrase of at least 10 characters." };
    const salt = randomId(16), hash = await hashPass(pass, salt), id = randomId(12);
    if (owner && this.rows("SELECT 1 FROM people").length) return { ok: false, error: "This Lampkeeper already has an owner. Sign in." };
    if (this.rows("SELECT 1 FROM people WHERE name = ?", name).length) return { ok: false, error: "That name is taken here. Use another." };
    this.rows("INSERT INTO people VALUES (?, ?, ?, ?, ?, ?)", id, name, salt, hash, owner ? 1 : 0, Date.now());
    return { ok: true, person: { id, name, owner } };
  }
  async claim(ip: string, code: string, name: string, pass: string): Promise<Try> {
    const shut = this.shut(ip); if (shut) return { ok: false, error: shut };
    if (this.rows("SELECT 1 FROM people").length) return { ok: false, error: "This Lampkeeper already has an owner. Sign in." };
    const secret = secretOf(this.env), c = String(code ?? "").trim();
    if (!same(c, await setupCode(secret)) && !same(c, secret)) return this.wrong(ip, "That setup code is not right.");
    return this.add(nameOf(name), pass, true);
  }
  async login(ip: string, name: string, pass: string): Promise<Try> {
    const shut = this.shut(ip); if (shut) return { ok: false, error: shut };
    const all = this.rows("SELECT * FROM people"), p = nameOf(name) ? this.rows("SELECT * FROM people WHERE name = ?", nameOf(name))[0] : all.length === 1 ? all[0] : null;
    const hash = await hashPass(String(pass ?? ""), p?.salt ?? "AAAAAAAAAAAAAAAAAAAAAA"); // same work for a name that does not exist
    if (!p || !same(hash, p.hash)) return this.wrong(ip, all.length > 1 ? "That name and passphrase do not match." : "That passphrase is not right.");
    return { ok: true, person: { id: p.id, name: p.name, owner: !!p.owner } };
  }
  private async setPass(id: string, pass: string): Promise<string | null> {
    if (typeof pass !== "string" || pass.length < 10) return "Use a passphrase of at least 10 characters.";
    const salt = randomId(16), hash = await hashPass(pass, salt); this.rows("UPDATE people SET salt = ?, hash = ? WHERE id = ?", salt, hash, id); return null;
  }
  /** Forgotten passphrase. The code is a Worker secret that only somebody with the Cloudflare account can set. It works once. */
  async reset(ip: string, code: string, pass: string): Promise<Try> {
    const shut = this.shut(ip); if (shut) return { ok: false, error: shut };
    const want = this.env.RESET_CODE ?? "", h = await sha256(want), p = this.rows("SELECT * FROM people WHERE owner = 1")[0];
    if (!p || want.length < 20 || !same(want, String(code ?? "")) || this.rows("SELECT 1 FROM used WHERE hash = ?", h).length) return this.wrong(ip, "That link has been used or is not right.");
    const bad = await this.setPass(p.id, pass); if (bad) return { ok: false, error: bad };
    this.rows("INSERT OR IGNORE INTO used VALUES (?)", h); return { ok: true, person: { id: p.id, name: p.name, owner: true } };
  }
  async change(ip: string, id: string, old: string, pass: string): Promise<string | null> {
    const shut = this.shut(ip); if (shut) return shut;
    const p = this.rows("SELECT * FROM people WHERE id = ?", id)[0]; if (!p) return "Please sign in.";
    if (!same(await hashPass(String(old ?? ""), p.salt), p.hash)) { this.wrong(ip, ""); return "Your current passphrase is not right."; }
    return this.setPass(id, pass);
  }
  async invite(by: string): Promise<string | null> {
    if (!this.rows("SELECT 1 FROM people WHERE id = ? AND owner = 1", by).length) return null;
    const t = randomId(24); this.rows("DELETE FROM invites WHERE until < ?", Date.now()); this.rows("INSERT INTO invites VALUES (?, ?)", await sha256(t), Date.now() + 3 * 86_400_000); return t;
  }
  async join(ip: string, token: string, name: string, pass: string): Promise<Try> {
    const shut = this.shut(ip); if (shut) return { ok: false, error: shut };
    const h = await sha256(String(token ?? "")); if (!this.rows("SELECT 1 FROM invites WHERE hash = ? AND until > ?", h, Date.now()).length) return this.wrong(ip, "That invitation has been used or has expired.");
    const r = await this.add(nameOf(name), pass, false);
    // Used once: if two people race with one link, the second is turned away.
    if (r.ok && !this.rows("DELETE FROM invites WHERE hash = ? RETURNING hash", h).length) { this.rows("DELETE FROM people WHERE id = ?", r.person.id); return { ok: false, error: "That invitation has been used or has expired." }; }
    return r;
  }
  async people(by: string): Promise<Person[] | null> { return this.rows("SELECT 1 FROM people WHERE id = ? AND owner = 1", by).length ? this.rows("SELECT id, name, owner FROM people ORDER BY created").map((p) => ({ ...p, owner: !!p.owner })) : null; }
  async remove(by: string, id: string): Promise<boolean> { return this.rows("SELECT 1 FROM people WHERE id = ? AND owner = 1", by).length > 0 && this.rows("DELETE FROM people WHERE id = ? AND owner = 0 RETURNING id", id).length > 0; }
}

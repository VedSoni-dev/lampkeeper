// One Keeper is one person's agent: its own database, its own alarm, its own keys. Nothing is shared between two people.
// It sleeps until its alarm rings or its owner speaks, does a little work, sets the next alarm and sleeps again.
import { DurableObject } from "cloudflare:workers";
import { BrainError, PROVIDERS, pick, think } from "./brains";
import { loadCalendar, happenings } from "./calendar";
import { EFFORT, MAX_STEPS_PER_RUN, estimate, percent, room, type Spent } from "./caps";
import { checkSession, refresh, type ChatGptSession } from "./chatgpt";
import { McpClient, type AppTool } from "./mcp";
import { decide, isSerious } from "./policy";
import { systemPrompt } from "./prompt";
import { count, hasGate, mint, PUBLIK_API, wallet, type Install } from "./publik";
import { makePushKeys, nudge, type PushKeys } from "./push";
import { badArgs, knownHome, toolsFor, type Tool } from "./tools";
import type { Brain, Env, ProviderId, RunKind, RunStatus, Settings, ToolCall, Turn } from "./types";
import { b64u, makeCode, open, randomId, same, seal, secretOf, sha256 } from "./vault";
import { checkUrl, normalUrl, outside, searchBrave, searchPublik, urlsIn, type Found } from "./web";
import { checkCron, goodTime, goodZone, isQuiet, localDay, nextClock, nextCron, nextMidnight, parseLocal } from "./when";

export interface RunRow {
  id: string; kind: RunKind; title: string; instruction: string; status: RunStatus; created: number; updated: number; finished: number | null;
  lease: number; steps: number; tries: number; not_before: number; tainted: number; quiet: number; activity: string; error: string | null; summary: string | null; schedule_id: string | null; upto: number; began: number;
}
/** The body is already JSON text, so it crosses to the Worker unchanged. */
export interface Answer { status: number; body: string }
const ok = (body: unknown = { ok: true }): Answer => ({ status: 200, body: JSON.stringify(body) });
const no = (message: string, status = 400): Answer => ({ status, body: JSON.stringify({ error: message }) });

const LEASE = 200_000, APPROVAL_DAYS = 3, DAY = 86_400_000;
const DEFAULTS: Settings = { name: "", about: "", timezone: "UTC", paused: false, quiet: { on: true, from: "22:00", to: "07:30" }, rounds: { on: true, hours: 4 }, effort: "steady", brain: null, ready: false };
const text = (v: unknown, max: number, what: string): string => { const t = typeof v === "string" ? v.trim() : ""; if (!t) throw new Error(`${what} is empty.`); if (t.length > max) throw new Error(`${what} is too long (at most ${max} characters).`); return t; };

export class Keeper extends DurableObject<Env> {
  private refreshing: Promise<ChatGptSession> | null = null;
  private calendarCache: { at: number; list: string[] } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, run_id TEXT, kind TEXT);
        CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, instruction TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, finished INTEGER,
          lease INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, not_before INTEGER NOT NULL DEFAULT 0, tainted INTEGER NOT NULL DEFAULT 0, quiet INTEGER NOT NULL DEFAULT 0,
          activity TEXT NOT NULL DEFAULT '', error TEXT, summary TEXT, schedule_id TEXT, upto INTEGER NOT NULL DEFAULT 0, began INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS runs_status ON runs (status);
        CREATE TABLE IF NOT EXISTS turns (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, ts INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, calls TEXT, call_id TEXT, name TEXT, raw TEXT, raw_from TEXT);
        CREATE INDEX IF NOT EXISTS turns_run ON turns (run_id);
        CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, call_id TEXT NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL, say TEXT NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL, note TEXT, created INTEGER NOT NULL, decided INTEGER);
        CREATE TABLE IF NOT EXISTS started (run_id TEXT NOT NULL, call_id TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (run_id, call_id));
        CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, name TEXT NOT NULL, instruction TEXT NOT NULL, cron TEXT, next INTEGER, last INTEGER, last_summary TEXT, enabled INTEGER NOT NULL, made_by TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, title TEXT NOT NULL, why TEXT NOT NULL, instruction TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, text TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, run_id TEXT, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, steps INTEGER NOT NULL, micros INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, tools TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS rules (tool TEXT PRIMARY KEY, rule TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS urls (url TEXT PRIMARY KEY, ts INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS devices (endpoint TEXT PRIMARY KEY, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, run_id TEXT);`);
    });
  }

  // ---------- storage helpers ----------
  sql(q: string, ...p: unknown[]) { return this.ctx.storage.sql.exec(q, ...(p as any[])); }
  rows<T = any>(q: string, ...p: unknown[]): T[] { return this.sql(q, ...p).toArray() as T[]; }
  private kv<T>(k: string): T | null { const r = this.rows<{ v: string }>("SELECT v FROM kv WHERE k = ?", k)[0]; return r ? JSON.parse(r.v) : null; }
  private put(k: string, v: unknown) { if (v === null) this.sql("DELETE FROM kv WHERE k = ?", k); else this.sql("INSERT INTO kv VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v)); }
  get settings(): Settings { return { ...DEFAULTS, ...this.kv<Settings>("settings") }; }
  private log(kind: string, t: string, run?: string) { this.sql("INSERT INTO log (ts, kind, text, run_id) VALUES (?, ?, ?, ?)", Date.now(), kind, t.slice(0, 500), run ?? null); }
  private get me(): string { return this.kv<{ id: string }>("person")!.id; }
  private async setSecret(name: string, value: string) { const s = await seal(secretOf(this.env), this.me, name, value); this.sql("INSERT INTO secrets VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed", name, s); }
  private async secret(name: string): Promise<string | null> {
    if (name === "key:publik" && !this.hasSecret(name) && this.kv<any>("person")?.owner && this.env.PUBLIK_API_KEY) return this.env.PUBLIK_API_KEY;
    const r = this.rows<{ sealed: string }>("SELECT sealed FROM secrets WHERE name = ?", name)[0];
    return r ? open(secretOf(this.env), this.me, name, r.sealed) : null;
  }
  private hasSecret(name: string) { return this.rows("SELECT 1 FROM secrets WHERE name = ?", name).length > 0; }
  private connected(): Set<ProviderId> {
    const s = new Set(this.rows<{ name: string }>("SELECT name FROM secrets WHERE name LIKE 'key:%'").map((r) => r.name.slice(4) as ProviderId));
    if (this.kv<any>("person")?.owner && this.env.PUBLIK_API_KEY) s.add("publik");
    return s;
  }
  private brain() { return pick(this.settings.brain, { keys: this.connected(), ai: !!this.env.AI }); }
  private run(id: string): RunRow | undefined { return this.rows<RunRow>("SELECT * FROM runs WHERE id = ?", id)[0]; }
  private spent(): Spent { return this.rows<Spent>("SELECT steps, micros FROM usage WHERE day = ?", localDay(Date.now(), this.settings.timezone))[0] ?? { steps: 0, micros: 0 }; }
  private spend(steps: number, micros: number) { this.sql("INSERT INTO usage VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET steps = steps + excluded.steps, micros = micros + excluded.micros", localDay(Date.now(), this.settings.timezone), steps, Math.max(0, Math.round(micros))); }

  // ---------- called by the Worker ----------
  async born(person: { id: string; name: string; owner: boolean; timezone: string }): Promise<number> {
    if (!this.kv("person")) {
      this.put("person", { id: person.id, owner: person.owner }); this.put("epoch", 1);
      this.put("settings", { ...DEFAULTS, name: person.name.slice(0, 60), timezone: goodZone(person.timezone) ? person.timezone : "UTC" });
    }
    return this.kv<number>("epoch")!;
  }
  async epoch(): Promise<number> { return this.kv<number>("epoch") ?? 0; }
  /** The person was removed: every session ends and everything stops. The data stays until they or the owner erase it. */
  async close() { this.put("epoch", (this.kv<number>("epoch") ?? 0) + 1); this.put("settings", { ...this.settings, paused: true }); await this.ctx.storage.deleteAlarm(); this.kick(); }

  async signOutAll() { this.put("epoch", (this.kv<number>("epoch") ?? 0) + 1); this.kick(); }
  private kick() { for (const w of this.ctx.getWebSockets()) w.close(4001, "signed out"); }
  async fetch(req: Request): Promise<Response> {
    if (Number(req.headers.get("x-lamp-epoch")) !== this.kv<number>("epoch")) return new Response(null, { status: 401 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async webSocketMessage() { /* the page only listens */ }
  private changed() { for (const w of this.ctx.getWebSockets()) try { w.send("changed"); } catch { /* closed */ } }

  async api(epoch: number, action: string, p: any): Promise<Answer> {
    if (!this.kv("person") || epoch !== this.kv<number>("epoch")) return no("Please sign in again.", 401);
    try {
      if (action === "state") return ok(await this.state());
      if (hasGate() && !["publik_status", "sign_out_everywhere"].includes(action) && !(await this.publikOk())) return no("Sign in with publik first.", 403);
      const r = await this.act(action, p ?? {});
      this.changed();
      await this.rearm();
      return r;
    } catch (e) { return no(e instanceof Error ? e.message : "Something went wrong."); }
  }

  private async act(action: string, p: any): Promise<Answer> {
    const s = this.settings;
    switch (action) {
      case "say": {
        const t = text(p.text, 20_000, "Your message");
        const b = this.brain(); if ("missing" in b) return no(b.missing);
        if (s.paused) return no("Lampkeeper is paused. Resume it to talk.");
        this.learnUrls(urlsIn(t));
        this.sql("INSERT INTO messages (ts, who, text) VALUES (?, 'you', ?)", Date.now(), t);
        const upto = this.rows<{ id: number }>("SELECT MAX(id) AS id FROM messages")[0]!.id;
        const id = this.newRun("chat", t.slice(0, 80), "", { upto });
        this.sql("UPDATE messages SET run_id = ? WHERE id = ?", id, upto);
        this.ctx.waitUntil(this.work(id, 8)); // starts at once; the alarm takes over if this is interrupted
        return ok({ run: id });
      }
      case "run": { const r = this.run(String(p.id)); return r ? ok(this.story(r)) : no("That work is no longer kept.", 404); }
      case "stop": this.end(String(p.id), "stopped", "You stopped this."); return ok();
      case "retry": {
        const r = this.run(String(p.id)); if (!r || !["failed", "limited"].includes(r.status)) return no("There is nothing to try again.");
        this.sql("UPDATE runs SET status = 'queued', tries = 0, not_before = 0, error = NULL, finished = NULL, updated = ? WHERE id = ?", Date.now(), r.id); this.put("notice", null); return ok();
      }
      case "decide": return this.decideApproval(String(p.id), p.yes === true, typeof p.note === "string" ? p.note.slice(0, 500) : "");
      case "pause": this.put("settings", { ...s, paused: p.on === true }); this.log("pause", p.on ? "Paused" : "Resumed"); return ok();
      case "settings": return this.saveSettings(p);
      case "start": {
        const b = this.brain(); if ("missing" in b) return no(b.missing);
        this.put("settings", { ...this.settings, ready: true });
        this.put("next_round", Date.now() + (Number(this.env.DEV_ROUND_SECONDS) || 90) * 1000);
        return ok();
      }
      case "round_now": this.put("next_round", Date.now()); this.put("round_asked", true); return ok();
      case "key": {
        const id = p.provider as ProviderId, pr = PROVIDERS[id];
        if (!pr || (pr.needs !== "key" && id !== "publik")) return no("That provider does not use a key.");
        await this.setSecret(`key:${id}`, text(p.key, 500, "The key"));
        if (id === "custom") { if (checkUrl(String(p.baseUrl)).protocol !== "https:") return no("Use an https address."); }
        this.put("settings", { ...s, brain: { provider: id, model: String(p.model || pr.model).slice(0, 120), ...(id === "custom" ? { baseUrl: String(p.baseUrl) } : {}) } });
        this.put("notice", null); this.log("settings", `Connected ${pr.name}`); return ok();
      }
      case "brain": {
        const id = p.provider as ProviderId; if (!PROVIDERS[id]) return no("Unknown provider.");
        const b: Brain = { provider: id, model: String(p.model || PROVIDERS[id].model).slice(0, 120), ...(id === "custom" && s.brain?.baseUrl ? { baseUrl: s.brain.baseUrl } : {}) };
        const r = pick(b, { keys: this.connected(), ai: !!this.env.AI }); if ("missing" in r) return no(r.missing);
        this.put("settings", { ...s, brain: b }); this.put("notice", null); return ok();
      }
      case "forget_key": this.sql("DELETE FROM secrets WHERE name = ?", `key:${p.provider}`); if (s.brain?.provider === p.provider) this.put("settings", { ...s, brain: null }); return ok();
      case "search_key": if (p.key) await this.setSecret("search:brave", text(p.key, 200, "The key")); else this.sql("DELETE FROM secrets WHERE name = 'search:brave'"); return ok();
      case "openrouter_start": {
        const v = randomId(48); await this.setSecret("openrouter:verifier", v);
        const c = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
        return ok({ url: `https://openrouter.ai/auth?callback_url=${encodeURIComponent(`${p.origin}/?connected=openrouter`)}&code_challenge=${c}&code_challenge_method=S256` });
      }
      case "openrouter_finish": {
        const v = await this.secret("openrouter:verifier"); if (!v) return no("Start again from Settings.");
        this.sql("DELETE FROM secrets WHERE name = 'openrouter:verifier'");
        const res = await fetch("https://openrouter.ai/api/v1/auth/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: String(p.code), code_verifier: v, code_challenge_method: "S256" }) });
        const b = await res.json<any>().catch(() => ({})); if (!res.ok || !b.key) return no("OpenRouter did not finish the sign-in. Try again.");
        await this.setSecret("key:openrouter", b.key); this.put("settings", { ...s, brain: { provider: "openrouter", model: PROVIDERS.openrouter.model } }); this.put("notice", null); return ok();
      }
      case "chatgpt_code": { const c = randomId(24); this.put("chatgpt_code", { hash: await sha256(c), until: Date.now() + 15 * 60_000 }); if (!this.kv("host")) this.put("host", `urn:uuid:${crypto.randomUUID()}`); return ok({ code: await makeCode(secretOf(this.env), this.me, c), host: this.kv("host") }); }
      case "publik_status": return ok({ state: (await this.publikOk(true)) ? "claimed" : "sign_in" });
      case "publik_plan": { const k = await this.secret("key:publik"), w = k ? await wallet(k) : null; return ok({ inside: w?.plan ?? w?.signIn ?? null, url: w?.topUp ?? null }); }
      case "add_schedule": return ok(this.addSchedule(p, "you"));
      case "edit_schedule": {
        const x = this.rows("SELECT * FROM schedules WHERE id = ?", String(p.id))[0]; if (!x) return no("That schedule is gone.", 404);
        if (p.enabled !== undefined) {
          const next = x.cron ? nextCron(x.cron, s.timezone, Date.now()) : x.next; if (p.enabled && (!next || next < Date.now())) return no("That time has passed. Make a new one.");
          this.sql("UPDATE schedules SET enabled = ?, next = ? WHERE id = ?", p.enabled ? 1 : 0, next, x.id); return ok();
        }
        this.db(() => { this.sql("DELETE FROM schedules WHERE id = ?", x.id); this.addSchedule(p, x.made_by, x.id); }); return ok();
      }
      case "delete_schedule": this.sql("DELETE FROM schedules WHERE id = ?", String(p.id)); return ok();
      case "run_schedule": { const x = this.rows("SELECT * FROM schedules WHERE id = ?", String(p.id))[0]; if (!x) return no("That schedule is gone.", 404); return ok({ run: this.newRun("routine", x.name, x.instruction, { schedule: x.id }) }); }
      case "idea": {
        const i = this.rows("SELECT * FROM ideas WHERE id = ? AND status = 'open'", String(p.id))[0]; if (!i) return no("That suggestion is gone.", 404);
        this.sql("UPDATE ideas SET status = ? WHERE id = ?", p.yes ? "accepted" : "declined", i.id);
        return ok({ run: p.yes ? this.newRun("task", i.title, i.instruction) : null });
      }
      case "add_memory": this.remember(text(p.text, 500, "The note"), "you"); return ok();
      case "delete_memory": this.sql("DELETE FROM memories WHERE id = ?", String(p.id)); return ok();
      case "file": { const f = this.rows("SELECT * FROM files WHERE id = ?", String(p.id))[0]; return f ? ok(f) : no("That file is gone.", 404); }
      case "delete_file": this.sql("DELETE FROM files WHERE id = ?", String(p.id)); return ok();
      case "add_app": {
        const url = checkUrl(String(p.url)).href, name = text(p.name, 40, "The name"), token = typeof p.token === "string" && p.token.trim() ? p.token.trim() : null;
        const c = new McpClient(url, token); await c.start(); const tools = await c.tools();
        const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 16) || "app") + "_" + randomId(3).replace(/[^a-z0-9]/gi, "x").toLowerCase();
        if (token) await this.setSecret(`app:${id}`, token);
        this.sql("INSERT INTO apps VALUES (?, ?, ?, ?, ?)", id, name, url, JSON.stringify(tools), Date.now()); this.log("settings", `Connected ${name}`); return ok({ id, tools: tools.length });
      }
      case "remove_app": this.db(() => { this.sql("DELETE FROM apps WHERE id = ?", String(p.id)); this.sql("DELETE FROM secrets WHERE name = ?", `app:${p.id}`); this.sql("DELETE FROM rules WHERE substr(tool, 1, ?) = ?", String(p.id).length + 2, `${p.id}__`); }); return ok();
      case "rule": { if (!["allow", "ask", "never"].includes(p.rule)) return no("Unknown rule."); this.sql("INSERT INTO rules VALUES (?, ?) ON CONFLICT (tool) DO UPDATE SET rule = excluded.rule", text(p.tool, 100, "The tool"), p.rule); return ok(); }
      case "add_calendar": {
        const link = text(p.link, 2000, "The link"); happenings(await loadCalendar(link), Date.now(), Date.now() + DAY);
        const id = randomId(6); await this.setSecret(`cal:${id}`, link); this.sql("INSERT INTO calendars VALUES (?, ?, ?)", id, text(p.name || "Calendar", 40, "The name"), Date.now()); this.calendarCache = null; return ok();
      }
      case "remove_calendar": this.sql("DELETE FROM calendars WHERE id = ?", String(p.id)); this.sql("DELETE FROM secrets WHERE name = ?", `cal:${p.id}`); this.calendarCache = null; return ok();
      case "push_on": { const u = new URL(text(p.endpoint, 1000, "The device")); if (u.protocol !== "https:") return no("Not a push address."); checkUrl(u.href); this.sql("INSERT OR IGNORE INTO devices VALUES (?, ?)", u.href, Date.now()); return ok(); }
      case "push_off": this.sql("DELETE FROM devices WHERE endpoint = ?", String(p.endpoint)); return ok();
      case "latest": return ok(this.kv("latest") ?? { title: "Lampkeeper", body: "Something is new." });
      case "sign_out_everywhere": await this.signOutAll(); return ok();
      case "erase": {
        if (p.sure !== "erase") return no("Not confirmed.");
        this.db(() => { for (const t of ["messages", "runs", "turns", "approvals", "started", "schedules", "ideas", "memories", "files", "urls", "log", "apps", "calendars", "rules", "devices", "secrets"]) this.sql(`DELETE FROM ${t}`);
          this.sql("DELETE FROM kv WHERE k NOT IN ('person', 'epoch')"); this.put("settings", { ...DEFAULTS, name: s.name, timezone: s.timezone }); });
        return ok();
      }
      default: return no("Unknown action.", 404);
    }
  }
  private db(f: () => void) { this.ctx.storage.transactionSync(f); }

  private saveSettings(p: any): Answer {
    const s = this.settings, n: Settings = { ...s };
    if (p.name !== undefined) n.name = String(p.name).trim().slice(0, 60);
    if (p.about !== undefined) { n.about = String(p.about).trim().slice(0, 4000); this.learnUrls(urlsIn(n.about)); }
    if (p.timezone !== undefined) { if (!goodZone(String(p.timezone))) return no("Unknown timezone."); n.timezone = p.timezone; }
    let moved = false;
    if (p.quiet !== undefined) { moved = true; if (!goodTime(p.quiet.from) || !goodTime(p.quiet.to)) return no("Use times like 22:00."); n.quiet = { on: !!p.quiet.on, from: p.quiet.from, to: p.quiet.to }; }
    if (p.rounds !== undefined) { if (![1, 2, 4, 8, 24].includes(p.rounds.hours)) return no("Unknown pace."); n.rounds = { on: !!p.rounds.on, hours: p.rounds.hours }; moved = true; }
    if (p.effort !== undefined) { if (!(p.effort in EFFORT)) return no("Unknown limit."); n.effort = p.effort; this.sql("UPDATE runs SET not_before = 0 WHERE status = 'limited'"); }
    this.put("settings", n);
    if (moved && n.ready) this.put("next_round", this.outsideQuiet(p.rounds ? Date.now() + n.rounds.hours * 3_600_000 : this.kv<number>("next_round") ?? Date.now() + n.rounds.hours * 3_600_000));
    if (n.timezone !== s.timezone) for (const x of this.rows("SELECT id, cron FROM schedules WHERE cron IS NOT NULL")) this.sql("UPDATE schedules SET next = ? WHERE id = ?", nextCron(x.cron, n.timezone, Date.now()), x.id);
    return ok();
  }

  /** From the helper on the person's computer. The one-time code is the only proof, so it works once and for 15 minutes. */
  async connectChatGpt(code: string, session: unknown): Promise<Answer> {
    const c = this.kv<{ hash: string; until: number }>("chatgpt_code");
    if (!c || c.until < Date.now() || !same(c.hash, await sha256(code))) return no("That code has expired. Get a new one in Settings.", 403);
    this.put("chatgpt_code", null);
    try { await this.setSecret("key:chatgpt", JSON.stringify(checkSession(session))); } catch (e) { return no((e as Error).message); }
    this.put("settings", { ...this.settings, brain: { provider: "chatgpt", model: PROVIDERS.chatgpt.model } }); this.put("notice", null); this.log("settings", "Connected ChatGPT plan"); this.changed();
    return ok();
  }

  // ---------- publik ----------
  private async publikOk(now = false): Promise<boolean> {
    const c = this.kv<{ ok: boolean; at: number }>("publik");
    if (c?.ok && !now && Date.now() - c.at < 10 * 60_000) return true;
    if (c && !c.ok && !now && Date.now() - c.at < 3_000) return false;
    const key = await this.secret("key:publik"), w = key ? await wallet(key).catch(() => null) : null;
    const good = w ? w.claimed : !!c?.ok; // publik is down: someone who signed in before stays in
    this.put("publik", { ok: good, at: Date.now() });
    return good;
  }
  private async gate(): Promise<{ embed: string | null; url: string | null; error?: string } | null> {
    if (!hasGate() || await this.publikOk()) return null;
    try {
      let key = await this.secret("key:publik"), w = key ? await wallet(key) : null;
      if (!key || w?.ended) { const i = await mint(); await this.setSecret("key:publik", i.key); this.put("install", i.installId); key = i.key; w = await wallet(key); }
      return w ? { embed: w.signIn, url: w.claimUrl } : { embed: null, url: null, error: "publik is not reachable. Check your connection." };
    } catch (e) { return { embed: null, url: null, error: (e as Error).message }; }
  }
  private async visited() {
    const id = this.kv<string>("install"), last = this.kv<number>("visit") ?? 0; if (!id || Date.now() - last < 30 * 60_000) return;
    const key = await this.secret("key:publik"); if (!key) return;
    this.put("visit", Date.now()); await count({ installId: id, key } as Install, Date.now() - last > 60 * 60_000 ? "app_opened" : "active_session");
  }

  // ---------- what the page shows ----------
  private async state() {
    const gate = await this.gate(); if (gate) return { gate };
    this.ctx.waitUntil(this.visited());
    const s = this.settings, b = this.brain(), person = this.kv<any>("person");
    let push = this.kv<string>("push_public"); if (!push) { const k = await makePushKeys(); await this.setSecret("push", JSON.stringify(k)); this.put("push_public", push = k.publicKey); }
    const short = (r: RunRow) => ({ id: r.id, kind: r.kind, title: r.title, status: r.status, created: r.created, updated: r.updated, activity: r.activity, summary: r.summary, error: r.error, not_before: r.not_before, steps: r.steps });
    return {
      now: Date.now(), settings: s, owner: !!person.owner, push,
      brain: "missing" in b ? null : b, brainProblem: "missing" in b ? b.missing : null, notice: this.kv("notice"),
      providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, model: p.model, needs: p.needs, ready: p.needs === "none" ? !!this.env.AI : this.connected().has(id as ProviderId) })),
      search: this.canSearch() ? (this.hasSecret("search:brave") ? "brave" : "publik") : null, computer: this.hasComputer(),
      used: percent(s.effort, this.spent()), limits: EFFORT[s.effort].steps, nextRound: s.rounds.on && s.ready ? this.kv("next_round") : null, quietNow: isQuiet(s.quiet, s.timezone, Date.now()),
      messages: this.rows("SELECT * FROM (SELECT * FROM messages ORDER BY id DESC LIMIT 120) ORDER BY id"),
      runs: this.rows<RunRow>("SELECT * FROM runs ORDER BY updated DESC LIMIT 60").map(short),
      lastRound: this.rows("SELECT id, status, finished, summary FROM runs WHERE kind = 'round' AND finished IS NOT NULL ORDER BY finished DESC LIMIT 1")[0] ?? null,
      approvals: this.rows("SELECT id, run_id, tool, args, say, why, created FROM approvals WHERE status = 'pending' ORDER BY created").map((a) => ({ ...a, args: JSON.parse(a.args) })),
      ideas: this.rows("SELECT id, title, why, created FROM ideas WHERE status = 'open' ORDER BY created DESC LIMIT 12"),
      schedules: this.rows("SELECT * FROM schedules ORDER BY enabled DESC, next"),
      memories: this.rows("SELECT * FROM memories ORDER BY created DESC LIMIT 200"),
      files: this.rows("SELECT id, title, run_id, updated, length(body) AS size FROM files ORDER BY updated DESC LIMIT 100"),
      apps: this.rows("SELECT * FROM apps").map((a) => ({ id: a.id, name: a.name, url: new URL(a.url).hostname, tools: (JSON.parse(a.tools) as AppTool[]).map((t) => ({ id: `${a.id}__${t.name}`, name: t.name, readOnly: t.readOnly, serious: !t.readOnly && isSerious(t.name), rule: this.ruleOf(`${a.id}__${t.name}`) ?? (t.readOnly ? "allow" : "ask") })) })),
      calendars: this.rows("SELECT * FROM calendars"), log: this.rows("SELECT * FROM log ORDER BY id DESC LIMIT 60"),
    };
  }
  private story(r: RunRow) {
    const tools = toolsFor(this, r.kind), asks = this.rows("SELECT * FROM approvals WHERE run_id = ?", r.id);
    return { ...r, turns: this.turns(r.id).map((t) => t.role === "tool" ? { role: "tool", callId: t.callId, name: t.name, text: t.text.slice(0, 1500) } : { role: t.role, text: t.text, calls: t.calls?.map((c) => { let say = c.name; try { say = tools.find((x) => x.name === c.name)?.say(c.args) ?? c.name; } catch { /* odd arguments */ } return { id: c.id, name: c.name, say }; }) }), approvals: asks.map((a) => ({ call_id: a.call_id, status: a.status, note: a.note })) };
  }

  // ---------- things tools can do ----------
  learnUrls(list: string[]) { const now = Date.now(); for (const u of list.map(normalUrl).filter((x): x is string => !!x && x.length < 2000).slice(0, 60)) this.sql("INSERT INTO urls VALUES (?, ?) ON CONFLICT (url) DO NOTHING", u, now); }
  private known(url: string): boolean { const n = normalUrl(url); return !!n && (knownHome(url) || this.rows("SELECT 1 FROM urls WHERE url = ?", n).length > 0); }
  saveFile(title: unknown, body: unknown, id: unknown, run: string): string {
    const t = text(title, 120, "The title"), b = text(body, 200_000, "The file");
    const old = id && this.rows("SELECT id FROM files WHERE id = ?", String(id))[0], key = old ? String(id) : randomId(6);
    this.sql("INSERT INTO files VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, body = excluded.body, run_id = excluded.run_id, updated = excluded.updated", key, t, b, run, Date.now());
    return key;
  }
  remember(fact: unknown, source: string) {
    const t = text(fact, 500, "The fact"); if (this.rows("SELECT 1 FROM memories WHERE text = ?", t).length) return;
    if (this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM memories")[0]!.n >= 300) throw new Error("Memory is full. Forget something first.");
    this.sql("INSERT INTO memories VALUES (?, ?, ?, ?)", randomId(6), t, source, Date.now());
  }
  addSchedule(p: any, by: string, id = randomId(6)): { id: string; next: number } {
    const tz = this.settings.timezone, now = Date.now(), name = text(p.name, 80, "The name"), what = text(p.instruction, 4000, "The instruction");
    let next: number | null, cron: string | null = null;
    if (p.cron) { cron = String(p.cron).trim(); const bad = checkCron(cron, tz, now); if (bad) throw new Error(bad); next = nextCron(cron, tz, now); }
    else { next = parseLocal(String(p.at ?? ""), tz); if (!next) throw new Error("Give a time like 2026-12-28T09:00, or a repeating pattern."); if (next < now - 60_000) throw new Error("That time has passed."); }
    if (this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM schedules WHERE enabled = 1")[0]!.n >= 40) throw new Error("There are already 40 schedules. Remove one first.");
    this.learnUrls(urlsIn(by === "you" ? what : ""));
    this.sql("INSERT INTO schedules (id, name, instruction, cron, next, enabled, made_by, created) VALUES (?, ?, ?, ?, ?, 1, ?, ?)", id, name, what, cron, next, by, now);
    return { id, next: next! };
  }
  newRun(kind: RunKind, title: string, instruction: string, more: { upto?: number; schedule?: string } = {}): string {
    const id = randomId(9), now = Date.now();
    this.sql("INSERT INTO runs (id, kind, title, instruction, status, created, updated, upto, schedule_id) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)", id, kind, String(title).slice(0, 120), String(instruction).slice(0, 8000), now, now, more.upto ?? 0, more.schedule ?? null);
    if (kind !== "chat") this.sql("INSERT INTO turns (run_id, ts, role, text) VALUES (?, ?, 'user', ?)", id, now, kind === "round" ? "Do your round now." : instruction);
    return id;
  }
  async messageOwner(t: unknown, run: RunRow): Promise<string> {
    const body = text(t, 4000, "The message");
    if (this.rows("SELECT 1 FROM messages WHERE run_id = ? AND who = 'agent'", run.id).length) return "You already sent a message in this work. Finish now.";
    if (run.kind === "round" && this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM messages m JOIN runs r ON r.id = m.run_id WHERE r.kind = 'round' AND m.ts > ?", Date.now() - DAY)[0]!.n >= 4) return "Not sent: you have already written four times today from rounds. Use suggest, or finish quietly.";
    this.post("agent", body, run.id, run.kind); await this.tell(run.kind === "round" ? "Something you may want to know" : run.title, body);
    return "Sent. Finish now.";
  }
  suggest(title: unknown, why: unknown, instruction: unknown): string {
    const t = text(title, 120, "The title"), open = this.rows("SELECT title FROM ideas WHERE status = 'open'");
    if (this.rows("SELECT 1 FROM ideas WHERE lower(title) = lower(?)", t).length) return "You already suggested this.";
    if (open.length >= 6) return "Not added: six suggestions are already waiting.";
    this.sql("INSERT INTO ideas VALUES (?, ?, ?, ?, 'open', ?)", randomId(6), t, text(why, 400, "The reason"), text(instruction, 4000, "The task"), Date.now());
    return "Suggested.";
  }
  canSearch(): boolean { return this.hasSecret("search:brave") || this.connected().has("publik"); }
  async search(q: string): Promise<Found[]> {
    const brave = await this.secret("search:brave");
    const r = brave ? await searchBrave(brave, q) : await searchPublik(PUBLIK_API, (await this.secret("key:publik"))!, q);
    this.spend(0, r.micros); this.learnUrls(r.results.map((x) => x.url)); return r.results;
  }
  async calendars(): Promise<string[]> {
    if (this.calendarCache && Date.now() - this.calendarCache.at < 10 * 60_000) return this.calendarCache.list;
    const list: string[] = []; for (const c of this.rows("SELECT id FROM calendars")) list.push(await loadCalendar((await this.secret(`cal:${c.id}`))!));
    this.calendarCache = { at: Date.now(), list }; return list;
  }
  async sendRequest(a: any): Promise<string> {
    const u = checkUrl(a.url), body = a.body ? String(a.body) : undefined, json = !!body && /^\s*[{[]/.test(body);
    const res = await fetch(u.href, { method: a.method, redirect: "manual", body, headers: body ? { "content-type": json ? "application/json" : "text/plain; charset=utf-8" } : {}, signal: AbortSignal.timeout(30_000) });
    return outside(u.hostname, `Answer ${res.status}\n${(await res.text()).slice(0, 4000)}`);
  }
  hasComputer(): boolean { return !!this.env.COMPUTER; }
  computer(command: string): Promise<string> { return this.env.COMPUTER!.getByName(this.me).exec(command.slice(0, 8000)); }
  private ruleOf(tool: string) { return this.rows("SELECT rule FROM rules WHERE tool = ?", tool)[0]?.rule; }
  appTools(): Tool[] {
    return this.rows("SELECT * FROM apps").flatMap((a) => (JSON.parse(a.tools) as AppTool[]).map((t): Tool => ({
      name: `${a.id}__${t.name}`.replace(/[^\w-]/g, "_").slice(0, 64), appTool: t.name, reach: t.readOnly ? "read" : "outward", outside: true, description: `${a.name}: ${t.description}`, parameters: t.schema,
      say: (x) => `${a.name}: ${t.name.replace(/[_-]+/g, " ")} ${JSON.stringify(x).slice(0, 80)}`,
      run: async (x) => { const c = new McpClient(a.url, await this.secret(`app:${a.id}`)); await c.start(); return outside(a.name, await c.call(t.name, x)); },
    })));
  }

  // ---------- telling the person ----------
  private post(who: "agent" | "event", t: string, run: string | null, kind: string) { this.sql("INSERT INTO messages (ts, who, text, run_id, kind) VALUES (?, ?, ?, ?, ?)", Date.now(), who, t, run, kind); }
  private async tell(title: string, body: string) {
    this.put("latest", { title: title.slice(0, 80), body: body.replace(/[*_#`>]/g, "").slice(0, 180) });
    const s = this.settings;
    if (isQuiet(s.quiet, s.timezone, Date.now())) { this.put("held", nextClock(s.quiet.to, s.timezone, Date.now())); return; }
    await this.ring();
  }
  private async ring() {
    this.put("held", null);
    const devices = this.rows<{ endpoint: string }>("SELECT endpoint FROM devices LIMIT 6"); if (!devices.length) return;
    const keys = JSON.parse((await this.secret("push"))!) as PushKeys;
    await Promise.all(devices.map(async (d) => { try { if (!(await nudge(d.endpoint, keys, "https://github.com/VedSoni-dev/lampkeeper"))) this.sql("DELETE FROM devices WHERE endpoint = ?", d.endpoint); } catch { /* the message is in the app anyway */ } }));
  }

  // ---------- approvals ----------
  private decideApproval(id: string, yes: boolean, note: string): Answer {
    const a = this.rows("SELECT * FROM approvals WHERE id = ?", id)[0];
    if (!a || a.status !== "pending") return no("That has already been decided.", 409);
    this.db(() => {
      this.sql("UPDATE approvals SET status = ?, note = ?, decided = ? WHERE id = ?", yes ? "approved" : "declined", note || null, Date.now(), id);
      this.log("approval", `You ${yes ? "approved" : "declined"}: ${a.say}`, a.run_id);
      this.wake(a.run_id);
    });
    return ok();
  }
  private wake(run: string) { if (!this.rows("SELECT 1 FROM approvals WHERE run_id = ? AND status = 'pending'", run).length) this.sql("UPDATE runs SET status = 'queued', activity = '', updated = ? WHERE id = ? AND status = 'waiting'", Date.now(), run); }

  // ---------- the loop ----------
  private turns(run: string): (Turn & { id: number })[] {
    return this.rows("SELECT * FROM turns WHERE run_id = ? ORDER BY id", run).map((t) => ({ id: t.id, role: t.role, text: t.text, calls: t.calls ? JSON.parse(t.calls) : undefined, callId: t.call_id ?? undefined, name: t.name ?? undefined, raw: t.raw ? JSON.parse(t.raw) : undefined, rawFrom: t.raw_from ?? undefined }));
  }
  private history(r: RunRow): Turn[] {
    const own: Turn[] = this.turns(r.id).map((t) => ({ ...t }));
    let size = own.reduce((n, t) => n + t.text.length, 0);
    for (const t of own) { if (size < 160_000) break; if (t.role === "tool" && t.text.length > 400) { size -= t.text.length; t.text = "[This older result was removed to save space. Do it again if you need it.]"; } }
    if (r.kind !== "chat") return own;
    // Everything said before this reply began, with the owner's message last. What an earlier reply still waits for is written in, so it is not done twice.
    const said = this.rows("SELECT id, who, text, kind, run_id FROM messages WHERE who != 'event' AND (id < ? OR (who = 'agent' AND ts <= ?)) ORDER BY id DESC LIMIT 30", r.upto, r.began).reverse();
    said.push(...this.rows("SELECT id, who, text, kind, run_id FROM messages WHERE id = ?", r.upto));
    const talk: Turn[] = []; let room = 60_000;
    for (const m of said.reverse()) {
      room -= m.text.length; if (room < 0 && talk.length) break;
      if (m.who === "you" && m.id !== r.upto) for (const a of this.rows("SELECT say FROM approvals WHERE run_id = ? AND status = 'pending'", m.run_id)) talk.unshift({ role: "assistant", text: `[Already in hand, waiting for your approval: ${a.say}]` });
      talk.unshift({ role: m.who === "you" ? "user" : "assistant", text: m.kind && m.kind !== "chat" && m.who === "agent" ? `[From your background work]\n${m.text}` : m.text });
    }
    while (talk.length && talk[0]!.role !== "user") talk.shift();
    return [...talk, ...own];
  }

  private earlier(r: RunRow) { return this.rows("SELECT 1 FROM runs WHERE kind = 'chat' AND status IN ('queued', 'running') AND upto < ? AND not_before <= ?", r.upto, Date.now()).length > 0; }
  private claim(id: string): boolean {
    const now = Date.now(), r = this.run(id);
    if (!r || this.settings.paused || !["queued", "running", "limited"].includes(r.status) || r.lease > now || r.not_before > now) return false;
    if (r.kind === "chat" && this.earlier(r)) return false; // replies take turns, in the order they were asked for
    this.sql("UPDATE runs SET status = 'running', lease = ?, updated = ?, began = CASE began WHEN 0 THEN ? ELSE began END WHERE id = ?", now + LEASE, now, now, id);
    return true;
  }
  private hold(id: string, activity: string) { this.sql("UPDATE runs SET lease = ?, activity = ?, updated = ? WHERE id = ?", Date.now() + LEASE, activity.slice(0, 200), Date.now(), id); this.changed(); }
  private live(id: string) { return this.run(id)?.status === "running" && !this.settings.paused; }

  async work(id: string, steps: number): Promise<void> {
    if (!this.claim(id)) return;
    await this.rearm(); // a fallback at the end of the lease, in case this object is stopped half way
    try { for (let i = 0; i < steps; i++) if (!(await this.advance(id))) break; }
    catch (e) { await this.trouble(id, e); }
    finally { this.sql("UPDATE runs SET lease = 0 WHERE id = ?", id); this.changed(); await this.rearm(); }
    const next = this.rows<{ id: string }>("SELECT id FROM runs WHERE kind = 'chat' AND status = 'queued' AND lease = 0 AND not_before <= ? ORDER BY upto LIMIT 1", Date.now())[0];
    if (next && next.id !== id) this.ctx.waitUntil(this.work(next.id, 8));
  }

  /** One step: finish open tool calls, or ask the model for the next move. Returns true while there is more to do. */
  private async advance(id: string): Promise<boolean> {
    let r = this.run(id)!;
    if (!this.live(id)) return false;
    const turns = this.turns(id), last = turns.findLast((t) => t.role === "assistant"), at = last ? turns.indexOf(last) : -1;
    const done = new Set(turns.slice(at + 1).map((t) => t.callId)), open = (last?.calls ?? []).filter((c) => !done.has(c.id));
    if (open.length) {
      let waiting = false;
      for (const c of open) { if (!this.live(id)) return false; if (await this.perform(this.run(id)!, c, last!.id)) waiting = true; }
      if (waiting) { this.sql("UPDATE runs SET status = 'waiting', activity = 'Waiting for you', updated = ? WHERE id = ? AND status = 'running'", Date.now(), id); return false; }
      if (this.run(id)!.quiet) { this.finish(id, ""); return false; }
      return this.live(id);
    }
    if (last && !last.calls?.length) { await this.finish(id, last.text); return false; }

    const brain = this.brain(); if ("missing" in brain) throw new BrainError(brain.missing, "auth");
    const max = MAX_STEPS_PER_RUN[r.kind]; if (r.steps >= max) throw new BrainError(`Stopped after ${max} steps without finishing.`, "other");
    const s = this.settings, final = r.steps === max - 1, system = systemPrompt(this, r) + (final ? "\n\nThis is your last step. Do not call a tool. Say what you found and what is left." : "");
    const history = this.history(r), tools = toolsFor(this, r.kind);
    const guess = estimate(brain.model, Math.ceil((system.length + history.reduce((n, t) => n + t.text.length, 0) + JSON.stringify(tools).length) / 3.5), 2000) * (["workersai", "chatgpt"].includes(brain.provider) ? 0 : 1);
    if (!room(s.effort, this.spent(), r.kind !== "chat", guess)) {
      if (r.kind === "round") { this.end(id, "stopped", "Skipped: today's limit is reached."); return false; }
      this.sql("UPDATE runs SET status = 'limited', activity = ?, not_before = ?, updated = ? WHERE id = ?", "Today's limit is reached. This goes on tomorrow.", nextMidnight(s.timezone, Date.now()), Date.now(), id);
      this.log("limit", "Today's limit is reached", id); return false;
    }
    this.hold(id, "Thinking");
    this.spend(1, guess); // reserved first, corrected after, so parallel work cannot pass the limit together
    let reply;
    try { reply = await think(this.env, brain, await this.keyFor(brain.provider), { system, turns: history, tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })), maxTokens: 8000 }); }
    catch (e) { this.spend(0, 0); this.sql("UPDATE usage SET micros = MAX(0, micros - ?) WHERE day = ?", guess, localDay(Date.now(), s.timezone)); throw e; }
    const cost = reply.usage.micros ?? estimate(brain.model, reply.usage.input, reply.usage.output);
    this.sql("UPDATE usage SET micros = MAX(0, micros + ?) WHERE day = ?", Math.round(cost - guess), localDay(Date.now(), s.timezone));
    if (!this.live(id)) return false; // stopped or paused while thinking
    const calls = final ? [] : reply.calls.slice(0, 5);
    if (final && !reply.text.trim()) throw new BrainError(`Stopped after ${max} steps without finishing.`, "other");
    if (!reply.text.trim() && !calls.length) throw new BrainError("The AI provider sent an empty answer.", "busy");
    this.db(() => {
      this.sql("INSERT INTO turns (run_id, ts, role, text, calls, raw, raw_from) VALUES (?, ?, 'assistant', ?, ?, ?, ?)", id, Date.now(), reply.text, calls.length ? JSON.stringify(calls) : null, reply.raw && calls.length === reply.calls.length ? JSON.stringify(reply.raw) : null, `${brain.provider}/${brain.model}`);
      this.sql("UPDATE runs SET steps = steps + 1, tries = 0, updated = ? WHERE id = ?", Date.now(), id);
    });
    if (this.kv("notice")) this.put("notice", null);
    r = this.run(id)!;
    if (!calls.length) { await this.finish(id, reply.text); return false; }
    return true;
  }

  private async keyFor(p: ProviderId): Promise<string> {
    if (p === "workersai") return "";
    const v = await this.secret(`key:${p}`); if (!v) throw new BrainError(`${PROVIDERS[p].name} is not connected.`, "auth");
    if (p !== "chatgpt") return v;
    const s = JSON.parse(v) as ChatGptSession; if (s.expires_at > Date.now() + 120_000) return s.access_token;
    // The refresh token changes each time, so only one refresh may run.
    this.refreshing ??= refresh(s).then(async (n) => { await this.setSecret("key:chatgpt", JSON.stringify(n)); return n; }).finally(() => { this.refreshing = null; });
    return (await this.refreshing).access_token;
  }

  /** Runs one tool call. Returns true when it has to wait for the person. */
  private async perform(r: RunRow, c: ToolCall, turn: number): Promise<boolean> {
    const answer = (t: string, outside = false) => {
      const [x] = this.rows<{ id: number }>("INSERT INTO turns (run_id, ts, role, text, call_id, name) VALUES (?, ?, 'tool', ?, ?, ?) RETURNING id", r.id, Date.now(), t, c.id, c.name);
      // Remembers where outside content first came in. What the model decided before that was not influenced by it.
      if (outside) this.sql("UPDATE runs SET tainted = ? WHERE id = ? AND tainted = 0", x!.id, r.id);
      return false;
    };
    const tool = toolsFor(this, r.kind).find((t) => t.name === c.name);
    if (!tool) return answer(`Error: there is no tool called ${c.name}.`);
    const bad = c.bad ?? badArgs(tool, c.args); if (bad) return answer(`Error: ${bad}`);
    const rule = this.ruleOf(tool.name);
    const a = this.rows("SELECT * FROM approvals WHERE run_id = ? AND call_id = ?", r.id, c.id)[0];
    if (a?.status === "pending") return true;
    if (a && a.status !== "approved") return answer(a.status === "expired" ? "The owner did not answer in time, so this was not done." : `The owner declined this, so it was not done.${a.note ? ` They said: ${a.note}` : ""}`);
    if (rule === "never") return answer("Not done: the owner has blocked this tool.");
    if (!a) {
      const v = decide({ tool: tool.appTool ?? tool.name, reach: tool.reach, rule, run: r.kind, once: !c.args.cron, tainted: r.tainted > 0 && r.tainted < turn, app: !!tool.appTool, knownUrl: tool.url ? this.known(tool.url(c.args)) : undefined });
      if (v.go === "deny") return answer(`Not done: ${v.why}`);
      if (v.go === "ask") {
        const say = tool.say(c.args);
        this.sql("INSERT INTO approvals (id, run_id, call_id, tool, args, say, why, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)", randomId(9), r.id, c.id, tool.name, JSON.stringify(c.args), say, v.why, Date.now());
        this.log("ask", `Asked you: ${say}`, r.id); await this.tell("Lampkeeper needs a yes or no", say); return true;
      }
    }
    if (tool.reach === "outward") {
      // Written down before it happens. If the object stops half way, it is never sent twice.
      if (this.rows("SELECT 1 FROM started WHERE run_id = ? AND call_id = ?", r.id, c.id).length) return answer("This was started, then interrupted. It may or may not have happened. Do not repeat it; tell the owner to check.");
      this.sql("INSERT INTO started VALUES (?, ?, ?)", r.id, c.id, Date.now());
    }
    this.hold(r.id, tool.say(c.args));
    let out: string;
    try { out = await tool.run(c.args, r); } catch (e) { out = `Error: ${(e as Error).message}`; }
    if (tool.reach === "outward") this.log("did", tool.say(c.args), r.id);
    return answer(out + (a?.note ? `\n\nThe owner approved this and added: ${a.note}` : ""), !!tool.outside);
  }

  private async finish(id: string, t: string): Promise<void> {
    const r = this.run(id)!; if (r.status !== "running") return;
    const body = t.trim(), told = this.rows("SELECT 1 FROM messages WHERE run_id = ? AND who = 'agent'", id).length > 0;
    this.sql("UPDATE runs SET status = 'done', activity = '', summary = COALESCE(summary, ?), finished = ?, updated = ? WHERE id = ?", body.slice(0, 1500), Date.now(), Date.now(), id);
    if (r.schedule_id) this.sql("UPDATE schedules SET last_summary = ? WHERE id = ?", (body || r.summary || "").slice(0, 3000), r.schedule_id);
    if (r.kind === "chat") { this.post("agent", body || "Done.", id, "chat"); if (Date.now() - r.created > 25_000) await this.tell("Lampkeeper answered", body); }
    else if (r.kind !== "round" && !r.quiet && !told && body) { this.post("agent", body, id, r.kind); await this.tell(r.title, body); }
    this.log("done", r.kind === "round" ? `Round finished. ${this.run(id)!.summary ?? ""}` : `Finished: ${r.title}`, id);
  }
  private end(id: string, status: "stopped" | "failed", why: string) {
    const r = this.run(id); if (!r || ["done", "failed", "stopped"].includes(r.status)) return;
    this.sql("UPDATE runs SET status = ?, activity = '', error = ?, finished = ?, updated = ? WHERE id = ?", status, why, Date.now(), Date.now(), id);
    this.sql("UPDATE approvals SET status = 'expired', decided = ? WHERE run_id = ? AND status = 'pending'", Date.now(), id);
    this.log(status, `${r.title}: ${why}`, id);
  }
  private async trouble(id: string, e: unknown) {
    const r = this.run(id)!, m = e instanceof Error ? e.message : String(e), kind = e instanceof BrainError ? e.kind : "other";
    if (r.status !== "running") return;
    if (kind === "busy" && r.tries < 3) { this.sql("UPDATE runs SET status = 'queued', tries = tries + 1, activity = ?, not_before = ?, updated = ? WHERE id = ?", `Trying again soon. ${m}`.slice(0, 200), Date.now() + 15_000 * 3 ** r.tries, Date.now(), id); return; }
    if (kind === "credit" || kind === "auth") {
      const b = this.brain(); this.put("notice", { kind, text: m, at: Date.now(), provider: "missing" in b ? null : b.provider });
      if (kind === "credit" && r.kind !== "round") { this.sql("UPDATE runs SET status = 'limited', activity = ?, not_before = ?, updated = ? WHERE id = ?", m.slice(0, 200), Date.now() + 6 * 3_600_000, Date.now(), id); return; }
    }
    this.end(id, "failed", m);
    if (r.kind !== "round") { this.post("event", `${r.kind === "chat" ? "I could not answer" : `“${r.title}” did not finish`}: ${m}`, id, "failed"); if (r.kind !== "chat") await this.tell("Something did not finish", r.title); }
  }

  // ---------- waking up ----------
  async alarm(): Promise<void> {
    const now = Date.now(), s = this.settings;
    if (s.paused) return;
    this.clean(now);
    const held = this.kv<number>("held"); if (held && held <= now) await this.ring();
    for (const x of this.rows("SELECT * FROM schedules WHERE enabled = 1 AND next <= ?", now)) {
      const next = x.cron ? nextCron(x.cron, s.timezone, now) : null; // moved on first, so a crash cannot run it twice
      this.db(() => {
        this.sql("UPDATE schedules SET next = COALESCE(?, next), last = ?, enabled = ? WHERE id = ?", next, now, next ? 1 : 0, x.id);
        if (this.rows("SELECT 1 FROM runs WHERE schedule_id = ? AND status NOT IN ('done', 'failed', 'stopped')", x.id).length) this.log("skip", `${x.name}: the last one is still open`);
        else { const id = this.newRun("routine", x.name, x.instruction, { schedule: x.id }); this.log("wake", `Woke up for ${x.name}`, id); }
      });
    }
    this.maybeRound(now);
    const due = this.rows<{ id: string; kind: RunKind }>("SELECT id, kind FROM runs WHERE status IN ('queued', 'running', 'limited') AND lease <= ? AND not_before <= ? ORDER BY kind = 'chat' DESC, upto, updated LIMIT 2", now, now);
    // Two pieces of work at a time and two steps each: inside the free plan's 50 outside requests for one wake-up.
    await Promise.all(due.map((d) => this.work(d.id, 2)));
    this.changed();
    await this.rearm();
  }
  private outsideQuiet(t: number) { const s = this.settings; return isQuiet(s.quiet, s.timezone, t) ? nextClock(s.quiet.to, s.timezone, t) + 5 * 60_000 : t; }
  private maybeRound(now: number) {
    const s = this.settings, next = this.kv<number>("next_round"), asked = !!this.kv("round_asked");
    if (!s.ready || !next || next > now || (!s.rounds.on && !asked)) return;
    if (!asked && isQuiet(s.quiet, s.timezone, now)) { this.put("next_round", this.outsideQuiet(now)); return; }
    this.put("next_round", this.outsideQuiet(now + s.rounds.hours * 3_600_000)); this.put("round_asked", null);
    const notice = this.kv<{ kind: string; at: number }>("notice"); // out of credit: look again after half a day, a bad key: wait for the owner
    if ("missing" in this.brain() || (notice && (notice.kind === "auth" || notice.at > now - DAY / 2)) || this.rows("SELECT 1 FROM runs WHERE kind = 'round' AND status IN ('queued', 'running')").length) return;
    if (!room(s.effort, this.spent(), true, 0)) return;
    const id = this.newRun("round", "Round", ""); this.log("wake", asked ? "Started a round because you asked" : "Woke up by itself for a round", id);
  }
  private clean(now: number) {
    for (const a of this.rows("SELECT id, run_id, say FROM approvals WHERE status = 'pending' AND created < ?", now - APPROVAL_DAYS * DAY)) { this.sql("UPDATE approvals SET status = 'expired', decided = ? WHERE id = ?", now, a.id); this.log("skip", `No answer in ${APPROVAL_DAYS} days: ${a.say}`, a.run_id); this.wake(a.run_id); }
    if ((this.kv<number>("cleaned") ?? 0) > now - DAY) return;
    this.put("cleaned", now);
    const old = now - 30 * DAY;
    this.sql("DELETE FROM turns WHERE run_id IN (SELECT id FROM runs WHERE finished < ?)", old); this.sql("DELETE FROM started WHERE ts < ?", old); this.sql("DELETE FROM approvals WHERE decided < ?", old); this.sql("DELETE FROM runs WHERE finished < ?", old);
    this.sql("DELETE FROM urls WHERE ts < ?", old); this.sql("DELETE FROM log WHERE ts < ?", old); this.sql("DELETE FROM usage WHERE day < ?", localDay(old, "UTC"));
  }
  /** One alarm for everything: the earliest moment at which there is something to do. */
  private async rearm(): Promise<void> {
    const s = this.settings;
    if (s.paused) { await this.ctx.storage.deleteAlarm(); return; }
    const t: (number | null | undefined)[] = [
      // A reply that waits its turn rings no alarm of its own: the one before it does.
      this.rows<{ t: number | null }>("SELECT MIN(MAX(lease, not_before)) AS t FROM runs r WHERE status IN ('queued', 'running', 'limited') AND NOT (kind = 'chat' AND EXISTS (SELECT 1 FROM runs e WHERE e.kind = 'chat' AND e.status IN ('queued', 'running') AND e.upto < r.upto))")[0]?.t,
      this.rows<{ t: number | null }>("SELECT MIN(next) AS t FROM schedules WHERE enabled = 1")[0]?.t,
      s.ready && (s.rounds.on || this.kv("round_asked")) ? this.kv<number>("next_round") : null, this.kv<number>("held"),
      ((x) => x ? x + APPROVAL_DAYS * DAY + 1000 : null)(this.rows<{ t: number | null }>("SELECT MIN(created) AS t FROM approvals WHERE status = 'pending'")[0]?.t),
    ];
    const next = Math.min(...t.filter((x): x is number => typeof x === "number"));
    if (next === Infinity) await this.ctx.storage.deleteAlarm(); else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 20));
  }
}

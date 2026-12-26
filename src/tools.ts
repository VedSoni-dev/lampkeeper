import { clashes, happenings } from "./calendar";
import type { Keeper, RunRow } from "./keeper";
import type { Reach, RunKind, ToolSpec } from "./types";
import { normalUrl, outside, readPage } from "./web";
import { localLabel, parseLocal } from "./when";

export interface Tool extends ToolSpec {
  reach: Reach;
  /** The answer contains text written by somebody else. */
  outside?: boolean;
  /** Set for tools of a connected app: the app's own name for the tool. */
  appTool?: string;
  url?: (a: any) => string;
  /** One plain sentence for the approval card and the timeline. */
  say: (a: any) => string;
  run: (a: any, run: RunRow) => Promise<string>;
}
const str = (description: string) => ({ type: "string", description });
const obj = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
const cut = (s: unknown, n = 90) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export function toolsFor(k: Keeper, kind: RunKind): Tool[] {
  const tools: Tool[] = [
    { name: "read_page", reach: "read", outside: true, description: "Open a public web page and read its text and links. Use addresses from the owner, search results or page links.", parameters: obj({ url: str("Full https address") }), url: (a) => a.url, say: (a) => `Read ${cut(a.url)}`,
      run: async (a) => { const p = await readPage(a.url); k.learnUrls([p.url, ...p.links.map((l) => l.url)]); return outside(p.url, `${p.title}\n\n${p.text}\n\nLinks:\n${p.links.slice(0, 40).map((l) => `- ${l.text} ${l.url}`).join("\n")}`); } },
    { name: "list_files", reach: "read", description: "List the files you have written for the owner.", parameters: obj({}), say: () => "Look through its files",
      run: async () => k.rows<any>("SELECT id, title, updated FROM files ORDER BY updated DESC LIMIT 60").map((f) => `${f.id}  ${f.title}  (${new Date(f.updated).toISOString().slice(0, 10)})`).join("\n") || "No files yet." },
    { name: "read_file", reach: "read", description: "Read one of your files.", parameters: obj({ id: str("File id") }), say: () => "Read one of its files",
      run: async (a) => { const f = k.rows<any>("SELECT title, body FROM files WHERE id = ?", String(a.id))[0]; return f ? `# ${f.title}\n\n${f.body}` : "There is no file with that id."; } },
    { name: "write_file", reach: "self", description: "Save longer work (a report, a draft, a table, a plan) as a Markdown file the owner can open. Pass id to replace an existing file.", parameters: obj({ title: str("Short title"), body: str("Markdown"), id: str("Only when replacing a file") }, ["title", "body"]), say: (a) => `Write “${cut(a.title, 60)}”`,
      run: async (a, run) => `Saved. The owner sees a button to open it, so do not repeat its content or mention its id. File id: ${k.saveFile(a.title, a.body, a.id, run.id)}` },
    { name: "remember", reach: "self", description: "Keep one lasting fact about the owner, their preferences or their projects. One sentence. Not for passwords or keys.", parameters: obj({ fact: str("One sentence") }), say: (a) => `Remember: ${cut(a.fact)}`,
      run: async (a, run) => { k.remember(a.fact, run.tainted || run.kind === "round" ? "background" : "chat"); return "Remembered."; } },
    { name: "forget", reach: "self", description: "Remove a remembered fact by its id.", parameters: obj({ id: str("Memory id") }), say: () => "Forget something",
      run: async (a) => { k.sql("DELETE FROM memories WHERE id = ?", String(a.id)); return "Forgotten."; } },
    { name: "create_schedule", reach: "self", description: "Do something later or repeatedly. Give either at (once, local time like 2026-12-28T09:00) or cron (five fields, local time, at least 15 minutes apart).", parameters: obj({ name: str("Short name"), instruction: str("What to do each time, complete on its own"), at: str("Local date and time, for once"), cron: str("Five-field cron pattern, for repeating") }, ["name", "instruction"]), say: (a) => { const t = a.at ? parseLocal(String(a.at), k.settings.timezone) : null; return `Schedule “${cut(a.name, 60)}”${t ? `, ${localLabel(t, k.settings.timezone)}` : a.cron ? `, repeating (${cut(a.cron, 30)})` : ""}`; },
      run: async (a) => { const s = k.addSchedule(a, "agent"); return `Scheduled. Next: ${localLabel(s.next, k.settings.timezone)}. Id: ${s.id}`; } },
    { name: "list_schedules", reach: "read", description: "List scheduled work and its ids.", parameters: obj({}), say: () => "Check the schedule",
      run: async () => k.rows<any>("SELECT * FROM schedules ORDER BY next").map((s) => `${s.id}  ${s.name}  ${s.cron || "once"}  ${s.enabled ? `next ${localLabel(s.next, k.settings.timezone)}` : "off"}`).join("\n") || "Nothing is scheduled." },
    { name: "cancel_schedule", reach: "self", description: "Turn off scheduled work by its id.", parameters: obj({ id: str("Schedule id") }), say: () => "Turn off a schedule",
      run: async (a) => { k.sql("UPDATE schedules SET enabled = 0 WHERE id = ?", String(a.id)); return "Turned off. The owner can turn it back on."; } },
    { name: "start_task", reach: "self", description: "Start a longer piece of work in the background, so the conversation can go on. You report back when it is done. Use it when the work needs many steps.", parameters: obj({ title: str("Short title"), instruction: str("Everything needed to do the work, complete on its own") }), say: (a) => `Start “${cut(a.title, 60)}”`,
      run: async (a) => { k.newRun("task", a.title, a.instruction); return "Started. Tell the owner it is under way."; } },
    { name: "message_owner", reach: "self", description: "Send the owner a message now. Only for something useful and timely.", parameters: obj({ text: str("Short message, Markdown allowed") }), say: (a) => `Message you: ${cut(a.text)}`,
      run: async (a, run) => k.messageOwner(a.text, run) },
    { name: "suggest", reach: "self", description: "Offer one piece of work you could do. The owner sees it as a card and can say yes or no.", parameters: obj({ title: str("What you would do, under 70 characters"), why: str("Why now, one sentence"), instruction: str("The full task to run if the owner says yes") }), say: (a) => `Suggest: ${cut(a.title)}`,
      run: async (a) => k.suggest(a.title, a.why, a.instruction) },
    { name: "finish_quietly", reach: "self", description: "End this background work without telling the owner, because nothing is worth their attention.", parameters: obj({ note: str("What you checked and what you found, one line for the activity log") }, []), say: (a) => cut(a.note) || "Nothing to report",
      run: async (a, run) => { k.sql("UPDATE runs SET quiet = 1, summary = ? WHERE id = ?", cut(a.note, 300) || "Nothing to report.", run.id); return "Done."; } },
    { name: "send_web_request", reach: "outward", outside: true, description: "Send data to a web address (POST, PUT, PATCH or DELETE). The owner approves each one.", parameters: obj({ method: { type: "string", enum: ["POST", "PUT", "PATCH", "DELETE"] }, url: str("Full https address"), body: str("Text or JSON to send") }, ["method", "url"]), say: (a) => `Send ${a.method} to ${cut(a.url)}`,
      run: async (a) => k.sendRequest(a) },
  ];
  if (k.canSearch()) tools.unshift({ name: "web_search", reach: "read", outside: true, description: "Search the web.", parameters: obj({ query: str("Search words") }), say: (a) => `Search for “${cut(a.query, 70)}”`,
    run: async (a) => { const r = await k.search(String(a.query).slice(0, 300)); return outside("web search", r.map((x) => `${x.title}\n${x.url}\n${x.snippet}`).join("\n\n") || "No results."); } });
  if (k.rows("SELECT id FROM calendars LIMIT 1").length) tools.unshift({ name: "look_at_calendar", reach: "read", outside: true, description: "Read the owner's calendars, including clashes.", parameters: obj({ days: { type: "integer", description: "Days ahead, 1 to 31" } }), say: (a) => `Look at the next ${a.days} days in your calendar`,
    run: async (a) => {
      const from = Date.now(), to = from + Math.min(31, Math.max(1, Number(a.days) || 7)) * 86_400_000, tz = k.settings.timezone;
      const list = (await k.calendars()).flatMap((c) => happenings(c, from, to)).sort((x, y) => x.start - y.start), c = clashes(list);
      return outside("calendar", (list.map((e) => `${localLabel(e.start, tz)}${e.allDay ? " (all day)" : ` for ${Math.round((e.end - e.start) / 60_000)} min`}: ${e.title}${e.place ? ` at ${e.place}` : ""}`).join("\n") || "Nothing in this period.") + (c.length ? `\n\nThese overlap:\n${c.map(([x, y]) => `- ${x.title} and ${y.title}, ${localLabel(y.start, tz)}`).join("\n")}` : ""));
    } });
  if (k.hasComputer()) tools.push({ name: "use_computer", reach: "self", outside: true, description: "Run a shell command on your own private Linux computer (Debian, Node.js). It has no internet and no access to the owner's accounts. Files may be lost when it sleeps.", parameters: obj({ command: str("A bash command") }), say: (a) => `Run ${cut(a.command, 70)}`,
    run: async (a) => outside("computer", await k.computer(String(a.command))) });
  for (const t of k.appTools()) tools.push(t);
  return tools.filter((t) => kind === "round" ? t.reach === "read" || ["message_owner", "suggest", "remember", "finish_quietly"].includes(t.name)
    : kind === "chat" ? !["message_owner", "suggest", "finish_quietly"].includes(t.name) : t.name !== "start_task" && t.name !== "suggest");
}

/** Enough checking to stop a malformed call from reaching a tool. */
export function badArgs(t: Tool, a: Record<string, any>): string | null {
  const s = t.parameters as any;
  for (const r of s.required ?? []) if (a[r] === undefined || a[r] === null || a[r] === "") return `“${r}” is missing.`;
  if (t.appTool) return null;
  for (const [key, v] of Object.entries(a)) {
    const p = s.properties?.[key];
    if (!p) return `“${key}” is not a field of this tool.`;
    if (p.type === "string" && typeof v !== "string") return `“${key}” must be text.`;
    if (p.enum && !p.enum.includes(v)) return `“${key}” must be one of ${p.enum.join(", ")}.`;
  }
  return null;
}
export const knownHome = (u: string): boolean => { const n = normalUrl(u); if (!n) return false; const x = new URL(n), l = x.hostname.split("."); return x.pathname === "/" && !x.search && l.length <= 3 && l.every((p) => p.length <= 24); };

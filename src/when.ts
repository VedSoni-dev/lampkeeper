import { Cron } from "croner";

export function goodZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const goodTime = (t: unknown): t is string => typeof t === "string" && HHMM.test(t);

export function localDay(ts: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
}
export function localTime(ts: number, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ts);
}
export function localLabel(ts: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(ts);
}

/** The next time a cron pattern matches after `after`, in the person's timezone (daylight saving included). */
export function nextCron(pattern: string, tz: string, after: number): number | null {
  return new Cron(pattern, { timezone: tz, paused: true }).nextRun(new Date(after))?.getTime() ?? null;
}
export const nextClock = (hhmm: string, tz: string, after: number): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return nextCron(`${m} ${h} * * *`, tz, after)!;
};
export const nextMidnight = (tz: string, after: number): number => nextClock("00:00", tz, after);

/** At least 15 minutes between runs, checked over the next 60 firings. */
export function checkCron(pattern: string, tz: string, after: number): string | null {
  if (typeof pattern !== "string" || pattern.trim().split(/\s+/).length !== 5) return "Use a five-field cron pattern.";
  try {
    const c = new Cron(pattern, { timezone: tz, paused: true });
    const next = c.nextRuns(60, new Date(after));
    if (!next.length) return "That schedule never happens.";
    for (let i = 1; i < next.length; i++) if (next[i]!.getTime() - next[i - 1]!.getTime() < 15 * 60_000) return "The shortest allowed gap is 15 minutes.";
    return null;
  } catch (e) { return `That schedule is not valid: ${(e as Error).message}`; }
}

/** "2026-12-28T09:00" as a wall clock in `tz`, or a full ISO time with an offset. */
export function parseLocal(text: string, tz: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(text.trim());
  if (!m) { const t = Date.parse(text); return /(?:Z|[+-]\d{2}:?\d{2})$/.test(text.trim()) && !Number.isNaN(t) ? t : null; }
  const want = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  const shown = (t: number) => { const [d, c] = [localDay(t, tz), localTime(t, tz)]; return Date.parse(`${d}T${c}:00Z`); };
  let t = want;
  for (let i = 0; i < 3; i++) t += want - shown(t);
  return t;
}

export function isQuiet(q: { on: boolean; from: string; to: string }, tz: string, ts: number): boolean {
  if (!q.on || q.from === q.to) return false;
  const now = localTime(ts, tz);
  return q.from < q.to ? now >= q.from && now < q.to : now >= q.from || now < q.to;
}

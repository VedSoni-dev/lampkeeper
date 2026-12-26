import ICAL from "ical.js";
import { get } from "./web";

export interface Happening { title: string; start: number; end: number; allDay: boolean; place: string }

export async function loadCalendar(link: string): Promise<string> {
  const r = await get(link.trim().replace(/^webcal:/i, "https:"), "text/calendar,*/*", 5_000_000);
  const text = new TextDecoder().decode(r.body);
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("That link did not return a calendar.");
  if (r.cut) throw new Error("That calendar is too large to read.");
  return text;
}

/** Events between two moments, with repeating events expanded. */
export function happenings(ics: string, from: number, to: number, max = 80): Happening[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const z of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(z);
  const all = root.getAllSubcomponents("vevent").map((c) => new ICAL.Event(c));
  // Changed copies of a repeating event replace the original on that day.
  for (const x of all.filter((e) => e.isRecurrenceException())) all.find((e) => e.uid === x.uid && !e.isRecurrenceException())?.relateException(x);
  const out: Happening[] = [];
  const add = (e: ICAL.Event, s: ICAL.Time, f: ICAL.Time) => {
    const start = s.toJSDate().getTime(), end = f.toJSDate().getTime();
    if (end > from && start < to && e.component.getFirstPropertyValue("status") !== "CANCELLED") out.push({ title: String(e.summary ?? "Untitled"), start, end, allDay: s.isDate, place: String(e.location ?? "") });
  };
  for (const e of all) {
    if (e.isRecurrenceException()) continue;
    if (!e.isRecurring()) { if (e.startDate) add(e, e.startDate, e.endDate); continue; }
    const it = e.iterator(); let t: ICAL.Time | null, n = 0;
    while (n++ < 4000 && (t = it.next())) {
      if (t.toJSDate().getTime() >= to) break;
      const d = e.getOccurrenceDetails(t); add(d.item, d.startDate, d.endDate);
    }
  }
  return out.sort((a, b) => a.start - b.start).slice(0, max);
}
export function clashes(list: Happening[]): [Happening, Happening][] {
  const timed = list.filter((e) => !e.allDay), out: [Happening, Happening][] = [];
  for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length && timed[j]!.start < timed[i]!.end; j++) out.push([timed[i]!, timed[j]!]);
  return out;
}

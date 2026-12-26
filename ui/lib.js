import { html } from "/vendor/preact-htm.js";

export async function api(path, body) {
  let r;
  try { r = await fetch(path, body ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}); }
  catch { throw new Error("Cannot reach your Lampkeeper. Check your connection."); }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.error ?? `Something went wrong (${r.status}).`), { status: r.status, setup: b.setup });
  return b;
}

// ---------- icons: one stroke weight, drawn for this app ----------
const I = {
  talk: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z",
  work: "M5 7h.01M5 12h.01M5 17h.01M9 7h10M9 12h10M9 17h6", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  notes: "M6 3.5h8.5L19 8v12.5H6zM14 3.5V8.5h5M9 12.5h7M9 16h5", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  up: "M12 19V5M6 11l6-6 6 6", x: "M6 6l12 12M18 6L6 18", check: "M5 12.5l4.5 4.5L19 7.5", next: "M9 5l7 7-7 7", plus: "M12 5v14M5 12h14", pause: "M9 6v12M15 6v12", play: "M8 5.5v13l10.5-6.5z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1", link: "M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 6 6l1-1", trash: "M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13", back: "M15 5l-7 7 7 7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.5 4.5", eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z", send: "M20 4L4 10.5l6.5 3L13.5 20z", pen: "M5 19l1-4L16.5 4.5l3 3L9 18z",
};
export const Icon = ({ n, s = 20 }) => html`<svg class="i" width=${s} height=${s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${I[n]} /></svg>`;
export const Lamp = ({ s = 28, on = true }) => html`<svg class=${`lamp ${on ? "on" : ""}`} width=${s} height=${s} viewBox="86 70 340 340" aria-hidden="true"><path d="M206 134a50 50 0 0 1 100 0" fill="none" stroke="currentColor" stroke-width="22" stroke-linecap="round"/><path d="M176 178l22-34h116l22 34z" fill="currentColor"/><path class="glass" d="M184 196h144l18 146H166z"/><path class="flame" d="M256 236c22 28 32 44 32 62a32 32 0 0 1-64 0c0-18 10-34 32-62z"/><rect x="150" y="358" width="212" height="32" rx="16" fill="currentColor"/></svg>`;

// ---------- time ----------
let zone; export const setZone = (z) => { zone = z; };
const f = (o) => (t) => new Intl.DateTimeFormat(undefined, { timeZone: zone, ...o }).format(t);
export const clock = f({ hour: "numeric", minute: "2-digit" });
const day = f({ year: "numeric", month: "numeric", day: "numeric" }), short = f({ weekday: "short", month: "short", day: "numeric" });
export function dayName(t) { const n = Date.now(); return day(t) === day(n) ? "Today" : day(t) === day(n - 864e5) ? "Yesterday" : day(t) === day(n + 864e5) ? "Tomorrow" : short(t); }
export const when = (t) => dayName(t) === "Today" ? clock(t) : `${dayName(t)}, ${clock(t)}`;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function cronWords(c) {
  const [m, h, d, mo, w] = c.split(" "), t = /^\d+$/.test(m) && /^\d+$/.test(h) ? new Date(2020, 0, 1, +h, +m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null;
  if (d === "*" && mo === "*") {
    if (t && w === "*") return `Every day at ${t}`; if (t && w === "1-5") return `Weekdays at ${t}`;
    if (t && /^[\d,]+$/.test(w)) return `${w.split(",").map((x) => DAYS[+x % 7]).join(", ")} at ${t}`;
    if (w === "*" && m === "0" && /^\*\/\d+$/.test(h)) return `Every ${h.slice(2)} hours`; if (w === "*" && m === "0" && h === "*") return "Every hour"; if (w === "*" && h === "*" && /^\*\/\d+$/.test(m)) return `Every ${m.slice(2)} minutes`;
  }
  return t && mo === "*" && w === "*" && /^\d+$/.test(d) ? `Day ${d} of each month at ${t}` : c;
}

// ---------- Markdown to elements. No HTML strings, so nothing in a message can run. ----------
const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?])|\*\*(.+?)\*\*|`([^`]+)`|(?<![\w*])\*([^*\s][^*]*)\*(?!\w)/g;
function inline(s) {
  const out = []; let at = 0;
  for (const m of s.matchAll(LINK)) {
    if (m.index > at) out.push(s.slice(at, m.index)); at = m.index + m[0].length;
    const a = (h, t) => html`<a href=${h} target="_blank" rel="noopener noreferrer" title=${h}>${t}</a>`;
    out.push(m[1] ? a(m[2], m[1]) : m[3] ? a(m[3], m[3].replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").slice(0, 60)) : m[4] ? html`<strong>${inline(m[4])}</strong>` : m[5] ? html`<code>${m[5]}</code>` : html`<em>${m[6]}</em>`);
  }
  if (at < s.length) out.push(s.slice(at)); return out;
}
export function Markdown({ text }) {
  const L = text.replace(/\r/g, "").split("\n"), out = []; let i = 0;
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (/^```/.test(l)) { const b = []; i++; while (i < L.length && !/^```/.test(L[i])) b.push(L[i++]); i++; out.push(html`<pre><code>${b.join("\n")}</code></pre>`); continue; }
    const h = /^(#{1,6})\s+(.*)/.exec(l); if (h) { out.push(h[1].length < 3 ? html`<h3>${inline(h[2])}</h3>` : html`<h4>${inline(h[2])}</h4>`); i++; continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(l)) { out.push(html`<hr/>`); i++; continue; }
    if (l.includes("|") && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(L[i + 1] ?? "")) { const head = cells(l), rows = []; i += 2; while (i < L.length && L[i].includes("|")) rows.push(cells(L[i++])); out.push(html`<div class="table"><table><thead><tr>${head.map((c) => html`<th>${inline(c)}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`); continue; }
    const li = /^\s*(?:[-*•]|(\d+)[.)])\s+/;
    if (li.test(l)) { const num = !!li.exec(l)[1], items = []; while (i < L.length && (li.test(L[i]) || (/^\s+\S/.test(L[i]) && items.length))) { if (li.test(L[i])) items.push({ deep: /^\s{2,}/.test(L[i]), t: L[i].replace(li, "") }); else items.at(-1).t += ` ${L[i].trim()}`; i++; } const x = items.map((t) => html`<li class=${t.deep ? "deep" : ""}>${inline(t.t)}</li>`); out.push(num ? html`<ol>${x}</ol>` : html`<ul>${x}</ul>`); continue; }
    if (/^>\s?/.test(l)) { const b = []; while (i < L.length && /^>\s?/.test(L[i])) b.push(L[i++].replace(/^>\s?/, "")); out.push(html`<blockquote>${inline(b.join(" "))}</blockquote>`); continue; }
    const p = [l]; i++; while (i < L.length && L[i].trim() && !/^(#{1,6}\s|```|>|\s*(?:[-*•]|\d+[.)])\s)/.test(L[i])) p.push(L[i++]);
    out.push(html`<p>${p.flatMap((x, n) => n ? [html`<br/>`, ...inline(x)] : inline(x))}</p>`);
  }
  return html`<div class="md">${out}</div>`;
}

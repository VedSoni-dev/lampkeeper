// Reading the open web. Everything returned from here was written by a stranger.
const AGENT = "Lampkeeper/1.0 (personal agent; reads pages for its owner)";

export function checkUrl(input: string): URL {
  let u: URL;
  try { u = new URL(input); } catch { throw new Error("That is not a web address."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https addresses can be opened.");
  if (u.username || u.password) throw new Error("Addresses with a password in them are not opened.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("Only the usual web ports can be opened.");
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || h.startsWith("[") || /^[\d.]+$/.test(h) || /(?:^|\.)(?:localhost|local|internal|lan|home|corp|arpa)$/.test(h)) throw new Error("Private and local addresses cannot be opened.");
  return u;
}
/** The form addresses are compared in, so a tracking fragment or a trailing slash does not matter. */
export function normalUrl(s: string): string | null {
  try { const u = checkUrl(s); u.hash = ""; return u.href.replace(/\/$/, ""); } catch { return null; }
}
export const urlsIn = (text: string): string[] => [...new Set<string>(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])].map((u) => normalUrl(u.replace(/[.,;:!?]+$/, ""))).filter((u): u is string => !!u);

/** Follows redirects itself, so every hop is checked. */
export async function get(url: string, accept: string, maxBytes = 1_500_000): Promise<{ url: string; type: string; body: Uint8Array; cut: boolean }> {
  let at = checkUrl(url);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(at.href, { redirect: "manual", headers: { "user-agent": AGENT, accept }, signal: AbortSignal.timeout(20_000) });
    const to = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && to) { await res.body?.cancel(); at = checkUrl(new URL(to, at).href); continue; }
    if (!res.ok) { await res.body?.cancel(); throw new Error(`${at.hostname} answered ${res.status}.`); }
    const parts: Uint8Array[] = []; let size = 0, cut = false;
    const r = res.body?.getReader();
    while (r) {
      const { done, value } = await r.read();
      if (done) break;
      parts.push(value); size += value.length;
      if (size > maxBytes) { cut = true; await r.cancel(); break; }
    }
    const body = new Uint8Array(size); let o = 0;
    for (const p of parts) { body.set(p, o); o += p.length; }
    return { url: at.href, type: res.headers.get("content-type") ?? "", body, cut };
  }
  throw new Error("Too many redirects.");
}

export interface Page { url: string; title: string; text: string; links: { text: string; url: string }[] }
export async function readPage(url: string, limit = 12_000): Promise<Page> {
  const r = await get(url, "text/html,text/plain,application/json,application/rss+xml,application/xml;q=0.9,*/*;q=0.1");
  if (/^(?:image|audio|video|font)\/|octet-stream|zip|pdf/.test(r.type)) throw new Error(`That is a ${r.type.split(";")[0]} file. Only text pages can be read.`);
  const raw = new TextDecoder("utf-8", { ignoreBOM: false }).decode(r.body);
  if (!/html/.test(r.type) && !/^\s*<(?:!doctype html|html)/i.test(raw)) return { url: r.url, title: "", text: raw.slice(0, limit), links: urlsIn(raw).slice(0, 40).map((u) => ({ text: "", url: u })) };

  let title = "", text = "", main = "", inMain = 0, skip = 0, link: { text: string; url: string } | null = null;
  const links: Page["links"] = [];
  const add = (t: string) => { if (text.length < limit * 3) text += t; if (inMain && main.length < limit * 3) main += t; };
  const out = new HTMLRewriter()
    .on("main,article", { element(e) { inMain++; e.onEndTag(() => { inMain--; }); } })
    .on("title", { text(t) { if (title.length < 300) title += t.text; } })
    .on("script,style,noscript,svg,template,nav,footer,iframe,form", { element(e) { skip++; e.onEndTag(() => { skip--; }); } })
    .on("p,div,section,article,li,tr,h1,h2,h3,h4,h5,h6,blockquote,pre", { element(e) { if (!skip) add(/^h/.test(e.tagName) ? "\n\n# " : e.tagName === "li" ? "\n- " : "\n"); } })
    .on("br", { element() { add("\n"); } })
    .on("td,th", { element() { add(" | "); } })
    .on("a[href]", { element(e) {
      const href = e.getAttribute("href") ?? ""; let u: string | null = null;
      try { u = normalUrl(new URL(href.replace(/&amp;/g, "&"), r.url).href); } catch { /* not an address */ }
      if (skip || !u) return;
      const mine = { text: "", url: u }; link = mine;
      e.onEndTag(() => { mine.text = unescape(mine.text).replace(/\s+/g, " ").trim().slice(0, 100); if (mine.text && links.length < 60 && !links.some((l) => l.url === mine.url)) links.push(mine); link = null; });
    } })
    .on("body", { text(t) { if (skip) return; add(t.text); if (link) link.text += t.text; } })
    .transform(new Response(raw, { headers: { "content-type": "text/html" } }));
  await out.arrayBuffer();
  if (main.trim().length > 400) text = main; // leaves out menus and lists of products
  text = unescape(text).replace(/[ \t ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/(?:\n- )+(?=\n|$)/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return { url: r.url, title: unescape(title).trim().slice(0, 300), text: text.slice(0, limit), links };
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
function unescape(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => {
    const c = d ? Number(d) : h ? parseInt(h, 16) : 0;
    return c ? (c <= 0x10ffff ? String.fromCodePoint(c) : m) : NAMED[n?.toLowerCase()] ?? m;
  });
}

/** Marks text as data. The closing tag is removed from the text, so a page cannot step outside. */
export const outside = (source: string, text: string) => `<outside_content source="${source.replace(/["<>\n]/g, "")}">\n${text.replace(/<\/?outside_content/gi, "[tag]")}\n</outside_content>`;

export interface Found { url: string; title: string; snippet: string }
export async function searchPublik(base: string, key: string, q: string): Promise<{ results: Found[]; micros: number }> {
  const res = await fetch(`${base}/search`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ q, count: 8 }), signal: AbortSignal.timeout(20_000) });
  const b = await res.json<any>().catch(() => ({}));
  if (!res.ok) throw new Error(b.error?.message ?? `Search answered ${res.status}.`);
  return { results: (b.results ?? []).map((r: any) => ({ url: r.url, title: r.title, snippet: r.snippet ?? "" })), micros: Number(res.headers.get("x-publik-charge-micros") ?? b.charge_micros ?? 0) || 0 };
}
export async function searchBrave(key: string, q: string): Promise<{ results: Found[]; micros: number }> {
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?count=8&q=${encodeURIComponent(q)}`, { headers: { "x-subscription-token": key, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Brave Search answered ${res.status}.`);
  const b = await res.json<any>();
  return { results: (b.web?.results ?? []).map((r: any) => ({ url: r.url, title: r.title, snippet: r.description ?? "" })), micros: 5000 };
}

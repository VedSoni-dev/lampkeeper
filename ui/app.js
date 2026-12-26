import { html, render, useCallback, useEffect, useLayoutEffect, useRef, useState } from "/vendor/preact-htm.js";
import { Icon, Lamp, Markdown, api, clock, cronWords, dayName, setZone, when } from "/lib.js";
import { Settings, AiAccount } from "/settings.js";
import { Sheet, Switch, useAct } from "/parts.js";

const TABS = [["talk", "Talk", "talk"], ["work", "Work", "work"], ["schedule", "Schedule", "clock"], ["notes", "Notes", "notes"], ["settings", "Settings", "gear"]];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

function App() {
  const [s, setS] = useState(null), [door, setDoor] = useState(null), [bad, setBad] = useState(null), [tab, setTab] = useState(() => TABS.some(([t]) => `#${t}` === location.hash) ? location.hash.slice(1) : "talk"), [open, setOpen] = useState(null);
  const load = useCallback(async () => {
    try { const n = await api("/api/state"); if (n.settings) setZone(n.settings.timezone); setS(n); setDoor(null); setBad(null); }
    catch (e) { if (e.status === 401) { setS(null); setDoor(await api("/api/door").catch(() => ({ claimed: true }))); } else setBad(e); }
  }, []);
  useEffect(() => { load(); const f = () => { const h = location.hash.slice(1); if (TABS.some(([t]) => t === h)) { setTab(h); scrollTo(0, 0); } }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const inside = !!s?.settings;
  useEffect(() => { // live updates, with a slow check in case the line drops
    if (!inside) return; let ws, timer, wait, gone = false, tries = 0;
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 120); };
    const dial = () => { if (gone) return; ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live`); ws.onopen = () => { tries = 0; soon(); }; ws.onmessage = soon; ws.onclose = () => { if (!gone) wait = setTimeout(dial, Math.min(30_000, 1000 * 2 ** tries++)); }; };
    dial(); const slow = setInterval(() => { if (!document.hidden && ws.readyState !== 1) load(); }, 20_000), seen = () => { if (!document.hidden) load(); }; document.addEventListener("visibilitychange", seen);
    return () => { gone = true; clearTimeout(timer); clearTimeout(wait); clearInterval(slow); ws?.close(); document.removeEventListener("visibilitychange", seen); };
  }, [inside]);
  useEffect(() => { const q = new URLSearchParams(location.search); if (inside && q.get("connected") === "openrouter" && q.get("code")) { history.replaceState(null, "", "/#settings"); api("/api/do", { action: "openrouter_finish", code: q.get("code") }).then(load, setBad); } }, [inside]);

  if (bad?.setup) return html`<${Front} title="Almost there"><p>${bad.message}</p><//>`;
  if (door || (s && /#reset=/.test(location.hash))) return html`<${Door} door=${door ?? { claimed: true }} done=${load}/>`;
  if (!s) return html`<div class="front"><${Lamp} s=${56} on=${false}/>${bad && html`<p>${bad.message}</p><button class="btn" onClick=${load}>Try again</button>`}</div>`;
  if (s.gate) return html`<${Gate} gate=${s.gate} again=${load}/>`;
  if (!s.settings.ready) return html`<${Welcome} s=${s} load=${load}/>`;
  const go = (t) => { location.hash = t; }, waiting = s.approvals.length, page = { s, load, go, show: setOpen };
  return html`<div class="shell">
    <aside class="side">
      <div class="brand"><${Lamp} s=${30} on=${!s.settings.paused}/><strong>Lampkeeper</strong></div>
      <nav>${TABS.map(([id, name, icon]) => html`<a href=${`#${id}`} class=${tab === id ? "on" : ""} aria-current=${tab === id ? "page" : undefined}><${Icon} n=${icon}/>${name}${id === "talk" && waiting ? html`<span class="count">${waiting}</span>` : ""}</a>`)}</nav>
      <${Pulse} s=${s} load=${load}/>
    </aside>
    <main class=${tab}>${tab === "talk" ? html`<${Talk} ...${page}/>` : tab === "work" ? html`<${Work} ...${page}/>` : tab === "schedule" ? html`<${Schedule} ...${page}/>` : tab === "notes" ? html`<${Notes} ...${page}/>` : html`<${Settings} ...${page}/>`}</main>
    <nav class="tabs">${TABS.map(([id, name, icon]) => html`<a href=${`#${id}`} class=${tab === id ? "on" : ""} aria-current=${tab === id ? "page" : undefined}><${Icon} n=${icon} s=${23}/><span>${name}</span>${id === "talk" && waiting ? html`<i class="mark"/>` : ""}</a>`)}</nav>
    ${bad && html`<div class="toast" role="alert">${bad.message}</div>`}
    ${open?.run && html`<${RunSheet} id=${open.run} s=${s} close=${() => setOpen(null)} load=${load}/>`}
    ${open?.file && html`<${FileSheet} id=${open.file} close=${() => setOpen(null)} load=${load}/>`}
    ${open?.schedule && html`<${ScheduleSheet} x=${open.schedule} close=${() => setOpen(null)} load=${load}/>`}
  </div>`;
}

function status(s) {
  if (s.settings.paused) return ["Paused", "Nothing runs until you resume."];
  const busy = s.runs.filter((r) => ["running", "queued"].includes(r.status)); if (busy.length) return [busy.length > 1 ? `Working on ${busy.length} things` : "Working", busy[0].activity || busy[0].title];
  if (s.approvals.length) return ["Waiting for you", s.approvals[0].say];
  const next = [s.nextRound && { t: s.nextRound, n: "round" }, ...s.schedules.filter((x) => x.enabled).map((x) => ({ t: x.next, n: x.name }))].filter(Boolean).sort((a, b) => a.t - b.t)[0];
  return ["Resting", next ? `Wakes ${when(next.t).replace(/^T(?=omorrow)/, "t")} for ${next.n === "round" ? "a round" : next.n}` : "Wakes when you write."];
}
function Pulse({ s, load }) {
  const [act, busy] = useAct(load), [a, b] = status(s);
  return html`<div class="pulse"><div class="pulse-now"><b>${a}</b><span>${b}</span></div>
    <div class="meter" title="Share of today's limit"><i style=${{ width: `${s.used}%` }}/></div>
    <div class="row-between"><span class="dim small">${s.used}% of today</span><button class="btn quiet small" disabled=${busy} onClick=${() => act("pause", { on: !s.settings.paused })}><${Icon} n=${s.settings.paused ? "play" : "pause"} s=${15}/>${s.settings.paused ? "Resume" : "Pause"}</button></div></div>`;
}

// ---------- first visit ----------
const Front = ({ title, children }) => html`<div class="front"><div class="front-card"><${Lamp} s=${52}/><h1>${title}</h1>${children}</div></div>`;
function Door({ door, done }) {
  const join = /#join=([\w-]+)/.exec(location.hash)?.[1], code = /#setup=([\w-]+)/.exec(location.hash)?.[1], reset = /#reset=([\w-]+)/.exec(location.hash)?.[1], claim = !door.claimed, make = claim || join || reset;
  const [f, setF] = useState({ code: code ?? reset ?? "" }), [err, setErr] = useState(""), [busy, setBusy] = useState(false), on = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const send = async (e) => { e.preventDefault(); setBusy(true); setErr(""); try { await api("/api/door", { action: claim ? "claim" : reset ? "reset" : join ? "join" : "login", token: join, timezone: TZ, ...f }); history.replaceState(null, "", "/"); await done(); } catch (x) { setErr(x.message); } setBusy(false); };
  return html`<${Front} title=${claim ? "This one is yours" : reset ? "Choose a new passphrase" : join ? "You are invited" : "Welcome back"}>
    <p>${claim ? "Lampkeeper is running in your own Cloudflare account. Choose how you sign in." : reset ? "Every device that was signed in is signed out." : join ? "You get your own private agent here. Nobody else can see it from the app." : "Sign in to your agent."}</p>
    <form onSubmit=${send}>
      ${claim && !code && html`<label>Setup code<input required autocomplete="off" value=${f.code} onInput=${on("code")}/></label>`}
      ${(claim || join || (door.many && !reset)) && html`<label>Your name<input required autocomplete="username" maxlength="60" value=${f.name ?? ""} onInput=${on("name")}/></label>`}
      <label>Passphrase<input required type="password" minlength=${make ? 10 : undefined} autocomplete=${make ? "new-password" : "current-password"} value=${f.pass ?? ""} onInput=${on("pass")}/></label>
      ${make && html`<p class="dim small">At least 10 characters. It cannot be reset by email, so save it in your password manager.</p>`}
      ${err && html`<p class="err" role="alert">${err}</p>`}<button class="btn main wide" disabled=${busy}>${make ? "Continue" : "Sign in"}</button>
      ${!make && html`<details class="small dim"><summary>Forgot it?</summary><p>On the computer where you installed Lampkeeper, run the setup command again with the word passphrase after it. You sign in to Cloudflare and choose a new one. Invited people can ask the owner for a new invitation.</p></details>`}
    </form><//>`;
}
export function publikFrame(embedUrl) {
  return new Promise((ok, no) => { const f = () => window.Publik.signIn({ embedUrl }).then(ok, no); if (window.Publik) return f(); const t = document.createElement("script"); t.src = "https://publikhq.com/embed.js"; t.onload = f; t.onerror = () => no(new Error("publik is not reachable. Check your connection.")); document.head.append(t); });
}
function Gate({ gate, again }) {
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); setNote(""); try { if (!gate.embed) return void (location.href = gate.url); await publikFrame(gate.embed); const r = await api("/api/do", { action: "publik_status" }); if (r.state !== "claimed") setNote("You are not signed in yet. Try again."); await again(); } catch (e) { setNote(e.message); } setBusy(false); };
  return html`<${Front} title="Sign in with publik">${gate.error ? html`<p>${gate.error}</p><button class="btn main wide" onClick=${again}>Retry</button>` : html`<p>This app uses your publik account. Sign in here. You can still use another AI account for the work.</p><button class="btn main wide" disabled=${busy} onClick=${go}>Sign in with publik</button>`}${note && html`<p class="err">${note}</p>`}<//>`;
}
function Welcome({ s, load }) {
  const [step, setStep] = useState(0), [name, setName] = useState(s.settings.name), [about, setAbout] = useState(s.settings.about), [act, busy, err] = useAct(load);
  if (step === 0) return html`<${Front} title="What should it look after?"><p>Write it the way you would brief a new assistant. It uses this to decide what is worth checking.</p>
    <form onSubmit=${async (e) => { e.preventDefault(); if (await act("settings", { name, about, timezone: TZ })) setStep(1); }}>
      <label>Your name<input required maxlength="60" value=${name} onInput=${(e) => setName(e.target.value)}/></label>
      <label>About you and what is on your plate<textarea rows="6" maxlength="4000" placeholder="I run a small photo studio in Austin. I am planning a move in March. Watch for changes to the city's parking rules near my street." value=${about} onInput=${(e) => setAbout(e.target.value)}/></label>
      ${err && html`<p class="err">${err}</p>`}<button class="btn main wide" disabled=${busy}>Continue</button></form><//>`;
  return html`<div class="front"><div class="front-card broad"><${Lamp} s=${52}/><h1>Choose who does the thinking</h1><p>Use an account you already have. You can change this at any time.</p><${AiAccount} s=${s} load=${load}/>
    ${err && html`<p class="err">${err}</p>`}<div class="row-between top"><button class="btn quiet" onClick=${() => setStep(0)}>Back</button><button class="btn main" disabled=${!s.brain || busy} onClick=${() => act("start")}>Light the lamp</button></div><p class="dim small">It does its first round in about a minute and a half. Rounds only read. Anything that sends, posts, buys or deletes waits for your yes.</p></div></div>`;
}

// ---------- Talk ----------
const FROM = { round: "From a round", routine: "From your schedule", task: "Finished work" };
function Talk({ s, load, show, go }) {
  const [text, setText] = useState(() => { try { return sessionStorage.getItem("draft") ?? ""; } catch { return ""; } }), [act, busy, err] = useAct(load), box = useRef(), end = useRef(), last = s.messages.at(-1)?.id;
  const chat = s.runs.find((r) => r.kind === "chat" && ["queued", "running", "waiting", "limited"].includes(r.status));
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [last, !!chat, s.approvals.length]);
  useLayoutEffect(() => { const b = box.current; if (!b) return; b.style.height = "auto"; b.style.height = `${Math.min(200, b.scrollHeight)}px`; try { sessionStorage.setItem("draft", text); } catch { /* private window */ } }, [text]);
  const send = async (e) => { e?.preventDefault(); const t = text.trim(); if (!t || busy) return; setText(""); if (!(await act("say", { text: t }))) setText(t); };
  const key = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) send(e); };
  const need = s.approvals.length + s.ideas.length, other = s.runs.filter((r) => r.kind !== "chat" && ["queued", "running", "waiting", "limited"].includes(r.status));
  let prev = "";
  return html`<div class="talk-main">
    <header class="phone-head"><${Lamp} s=${26} on=${!s.settings.paused}/><div><b>${status(s)[0]}</b><span>${status(s)[1]}</span></div></header>
    <div class=${`stream ${s.notice || s.brainProblem ? "low" : ""}`} role="log" aria-live="polite">
      ${!s.messages.length && html`<div class="empty"><h1>${s.settings.name ? `Hello, ${s.settings.name.split(" ")[0]}.` : "Hello."}</h1><p>Ask for something, or leave it to look around. ${s.nextRound ? `The next round is at ${clock(s.nextRound)}.` : ""}</p>
        <div class="starts">${["What should I know before Monday?", "Every weekday at 8, tell me what changed on a page I follow", "Compare three options for me and write it up"].map((t) => html`<button class="btn" onClick=${() => { setText(t); box.current.focus(); }}>${t}</button>`)}</div></div>`}
      ${s.messages.map((m) => { const d = dayName(m.ts), head = d !== prev; prev = d; return html`${head && html`<div class="day">${d}</div>`}<article key=${m.id} class=${`msg ${m.who}`}>${m.who === "agent" && FROM[m.kind] && html`<div class="cap">${FROM[m.kind]}, ${clock(m.ts)}</div>`}
        ${m.who === "you" ? html`<div class="bubble">${m.text}</div>` : html`<${Markdown} text=${m.text}/>`}
        ${m.who === "agent" && s.files.filter((f) => f.run_id && f.run_id === m.run_id).map((f) => html`<button class="paper" onClick=${() => show({ file: f.id })}><${Icon} n="notes"/><span class="grow">${f.title}</span><${Icon} n="next" s=${14}/></button>`)}
        ${m.who !== "you" && m.run_id && s.runs.some((r) => r.id === m.run_id && (r.steps > 1 || m.who === "event")) && html`<button class="how" onClick=${() => show({ run: m.run_id })}>${m.who === "event" ? "See what happened" : "How it got here"}<${Icon} n="next" s=${13}/></button>`}</article>`; })}
      ${chat && html`<div class="doing"><${Lamp} s=${20}/><span>${chat.status === "waiting" ? "Waiting for your yes or no" : chat.activity || "Thinking"}</span>${chat.status !== "waiting" && html`<button class="link" onClick=${() => act("stop", { id: chat.id })}>Stop</button>`}</div>`}
      <div class="inline-need">${s.approvals.map((a) => html`<${Approval} key=${a.id} a=${a} load=${load} show=${show}/>`)}${s.ideas.slice(0, 2).map((i) => html`<${Idea} key=${i.id} i=${i} load=${load}/>`)}</div><div ref=${end} class="end"/>
    </div>
    <div class="dock"><${Notice} s=${s} load=${load} go=${go}/>${err && html`<p class="err">${err}</p>`}
      <form class="composer" onSubmit=${send}><textarea ref=${box} rows="1" aria-label="Message" placeholder=${s.settings.paused ? "Paused" : "Write to your agent"} disabled=${s.settings.paused} value=${text} onInput=${(e) => setText(e.target.value)} onKeyDown=${key}/><button class="send" aria-label="Send" disabled=${!text.trim() || busy || s.settings.paused}><${Icon} n="up"/></button></form></div>
  </div>
  <aside class="desk">${need > 0 && html`<h2>Needs you</h2>`}${s.approvals.map((a) => html`<${Approval} key=${a.id} a=${a} load=${load} show=${show}/>`)}${s.ideas.map((i) => html`<${Idea} key=${i.id} i=${i} load=${load}/>`)}
    ${other.length > 0 && html`<h2>In progress</h2><div class="list">${other.map((r) => html`<${RunRow} r=${r} show=${show}/>`)}</div>`}
    ${s.lastRound?.summary && html`<h2>Last round</h2><div class="list"><button class="item" onClick=${() => show({ run: s.lastRound.id })}><span class="grow two"><span class="small">${s.lastRound.summary}</span><span class="dim small">${when(s.lastRound.finished)}</span></span><${Icon} n="next" s=${14}/></button></div>`}
    <h2>Coming up</h2><div class="list">${s.nextRound && html`<div class="item still"><span class="grow">Round</span><span class="dim">${when(s.nextRound)}</span></div>`}${s.schedules.filter((x) => x.enabled).slice(0, 5).map((x) => html`<button class="item" onClick=${() => show({ schedule: x })}><span class="grow">${x.name}</span><span class="dim">${when(x.next)}</span></button>`)}${!s.nextRound && !s.schedules.some((x) => x.enabled) && html`<div class="item still dim">Nothing planned.</div>`}</div></aside>`;
}
function Notice({ s, load, go }) {
  const n = s.notice, [act, busy] = useAct(load), [err, setErr] = useState("");
  if (s.brainProblem) return html`<div class="notice"><span class="grow">${s.brainProblem}</span><button class="btn small" onClick=${() => go("settings")}>Settings</button></div>`;
  if (!n) return null;
  const plan = async () => { try { const p = await api("/api/do", { action: "publik_plan" }); if (p.inside) await publikFrame(p.inside); else if (p.url) open(p.url, "_blank", "noopener"); const l = s.runs.filter((r) => r.status === "limited"); for (const r of l) await act("retry", { id: r.id }); } catch (e) { setErr(e.message); } };
  const stuck = s.runs.find((r) => r.status === "limited" || (r.kind === "chat" && r.status === "failed"));
  return html`<div class="notice"><span class="grow">${err || n.text}</span>${n.kind === "credit" && n.provider === "publik" && html`<button class="btn small" onClick=${plan}>Get a plan</button>`}<button class="btn small" onClick=${() => go("settings")}>Use another account</button>${stuck && html`<button class="btn small" disabled=${busy} onClick=${() => act("retry", { id: stuck.id })}>Try again</button>`}</div>`;
}
const TOOL_ICON = { read_page: "eye", web_search: "search", look_at_calendar: "clock", write_file: "pen", create_schedule: "clock", send_web_request: "send" };
function Approval({ a, load, show }) {
  const [act, busy, err] = useAct(load), [more, setMore] = useState(false), [note, setNote] = useState("");
  return html`<section class="card ask"><div class="card-head"><${Icon} n=${TOOL_ICON[a.tool] ?? "send"}/><b>${a.say}</b></div><p class="dim">${a.why}</p>
    <dl>${Object.entries(a.args).map(([k, v]) => html`<dt>${k.replace(/_/g, " ")}</dt><dd>${typeof v === "string" ? v : JSON.stringify(v, null, 1)}</dd>`)}</dl>
    ${more && html`<input aria-label="Note" placeholder="Tell it why, or what to change" value=${note} onInput=${(e) => setNote(e.target.value)}/>`}${err && html`<p class="err">${err}</p>`}
    <div class="acts slim"><button class="link" onClick=${() => show({ run: a.run_id })}>See the work</button>${!more && html`<button class="link" onClick=${() => setMore(true)}>Add a note</button>`}</div><div class="acts pair"><button class="btn" disabled=${busy} onClick=${() => act("decide", { id: a.id, yes: false, note })}>No</button><button class="btn main" disabled=${busy} onClick=${() => act("decide", { id: a.id, yes: true, note })}>Yes, do it</button></div></section>`;
}
function Idea({ i, load }) {
  const [act, busy] = useAct(load);
  return html`<section class="card"><div class="card-head"><b>${i.title}</b></div><p class="dim">${i.why}</p><div class="acts"><span class="grow"/><button class="btn quiet" disabled=${busy} onClick=${() => act("idea", { id: i.id, yes: false })}>Not useful</button><button class="btn" disabled=${busy} onClick=${() => act("idea", { id: i.id, yes: true })}>Do it</button></div></section>`;
}

// ---------- Work ----------
const STATE = { queued: "Starting", running: "Working", waiting: "Waiting for you", limited: "On hold", done: "Done", failed: "Did not finish", stopped: "Stopped" };
const KIND = { chat: "Conversation", task: "Task", routine: "Schedule", round: "Round" };
const RunRow = ({ r, show }) => html`<button class="item" onClick=${() => show({ run: r.id })}><i class=${`state ${r.status}`}/><span class="grow two"><span>${r.kind === "round" ? "Round" : r.title}</span><span class="dim small">${["running", "queued", "limited", "waiting"].includes(r.status) ? r.activity || STATE[r.status] : r.error || r.summary?.replace(/[#*`|]/g, "").slice(0, 140) || STATE[r.status]}</span></span><span class="dim small nowrap">${clock(r.updated)}</span></button>`;
function Work({ s, load, show }) {
  const [act, busy, err] = useAct(load), [all, setAll] = useState(false), list = s.runs.filter((r) => all || r.kind !== "chat" || r.steps > 1), days = Map.groupBy ? Map.groupBy(list, (r) => dayName(r.updated)) : list.reduce((m, r) => m.set(dayName(r.updated), [...(m.get(dayName(r.updated)) ?? []), r]), new Map());
  return html`<${Head} title="Work" sub="Everything it did, with every step."><button class="btn" disabled=${busy || s.settings.paused} onClick=${() => act("round_now")}>Do a round now</button><//>${err && html`<p class="err">${err}</p>`}
    ${!list.length && html`<p class="none">Nothing yet. Work appears here as soon as it wakes up.</p>`}
    ${[...days].map(([d, rs]) => html`<h2>${d}</h2><div class="list">${rs.map((r) => html`<${RunRow} key=${r.id} r=${r} show=${show}/>`)}</div>`)}
    ${s.runs.length > list.length && html`<button class="link pad" onClick=${() => setAll(true)}>Show short replies too</button>`}
    ${s.log.length > 0 && html`<details><summary>Log</summary><div class="list">${s.log.map((l) => html`<div class="item still"><span class="grow small">${l.text}</span><span class="dim small nowrap">${when(l.ts)}</span></div>`)}</div></details>`}`;
}
export const Head = ({ title, sub, children }) => html`<header class="head"><div><h1>${title}</h1>${sub && html`<p class="dim">${sub}</p>`}</div>${children}</header>`;
function RunSheet({ id, s, close, load }) {
  const [r, setR] = useState(null), [act, busy] = useAct(load), [err, setErr] = useState(""), live = s.runs.find((x) => x.id === id);
  useEffect(() => { api("/api/do", { action: "run", id }).then(setR, (e) => setErr(e.message)); }, [id, live?.updated]);
  const open = r && !["done", "failed", "stopped"].includes(r.status), steps = [];
  if (r) for (const t of r.turns) { if (t.role === "assistant") { if (t.calls?.length && t.text) steps.push({ say: t.text, soft: true }); for (const c of t.calls ?? []) steps.push({ ...c, out: r.turns.find((x) => x.callId === c.id)?.text, ask: r.approvals.find((a) => a.call_id === c.id) }); } }
  return html`<${Sheet} title=${r ? (r.kind === "round" ? "Round" : r.title) : "Work"} close=${close}>${err && html`<p class="err">${err}</p>`}${r && html`
    <p class="dim">${KIND[r.kind]}. ${STATE[r.status]}${r.finished ? ` ${when(r.finished)}` : ""}, ${r.steps} ${r.steps === 1 ? "step" : "steps"}.</p>
    ${r.kind !== "chat" && r.instruction && html`<div class="well">${r.instruction}</div>`}
    <ol class="trail">${steps.map((x) => x.soft ? html`<li class="soft">${x.say}</li>` : html`<li><${Icon} n=${TOOL_ICON[x.name] ?? "check"} s=${17}/><div class="grow"><span>${x.say}</span>${x.ask && html`<span class="tag">${{ approved: "You said yes", declined: "You said no", pending: "Waiting for you", expired: "No answer" }[x.ask.status]}</span>`}${x.out && html`<details><summary>Result</summary><pre>${x.out.replace(/<\/?outside_content[^>]*>\n?/g, "")}</pre></details>`}</div></li>`)}${!steps.length && !open && html`<li class="soft">It answered without using any tools.</li>`}</ol>
    ${r.error && html`<p class="err">${r.error}</p>`}${r.summary && r.status === "done" && html`<h3>Result</h3><${Markdown} text=${r.summary}/>`}
    <div class="acts">${open && html`<button class="btn" disabled=${busy} onClick=${() => act("stop", { id })}>Stop</button>`}${["failed", "limited"].includes(r.status) && html`<button class="btn main" disabled=${busy} onClick=${() => act("retry", { id })}>Try again</button>`}</div>`}<//>`;
}

// ---------- Schedule ----------
function Schedule({ s, load, show }) {
  const [act] = useAct(load);
  return html`<${Head} title="Schedule" sub=${`Times are in ${s.settings.timezone.replace(/_/g, " ")}.`}><button class="btn main" onClick=${() => show({ schedule: {} })}><${Icon} n="plus" s=${16}/>New</button><//>
    <div class="list"><a class="item" href="#settings"><span class="grow two"><span>Rounds</span><span class="dim small">${s.settings.rounds.on ? `Every ${s.settings.rounds.hours === 1 ? "hour" : `${s.settings.rounds.hours} hours`}, outside quiet hours. Read-only.` : "Off"}</span></span><span class="dim small nowrap">${s.nextRound ? when(s.nextRound) : ""}</span><${Icon} n="next" s=${15}/></a></div>
    ${s.schedules.length ? html`<div class="list">${s.schedules.map((x) => html`<div class=${`item still ${x.enabled ? "" : "off"}`} key=${x.id}><button class="grow two plain" onClick=${() => show({ schedule: x })}><span>${x.name}</span><span class="dim small">${x.cron ? cronWords(x.cron) : "Once"}${x.enabled ? `. Next: ${when(x.next)}` : ""}${x.made_by === "agent" ? ". Made by Lampkeeper" : ""}</span></button><${Switch} label=${`${x.name} on`} on=${!!x.enabled} set=${(v) => act("edit_schedule", { id: x.id, enabled: v })}/></div>`)}</div>` : html`<p class="none">Add something to do every morning, or just ask in Talk: “Remind me on Friday at 3 to call the bank.”</p>`}`;
}
function ScheduleSheet({ x, close, load }) {
  const p = x.cron?.split(" "), simple = p && /^\d+$/.test(p[0]) && /^\d+$/.test(p[1]) && p[2] === "*" && p[3] === "*", pad = (n) => String(n).padStart(2, "0");
  const [f, setF] = useState(() => ({ name: x.name ?? "", instruction: x.instruction ?? "", kind: !x.cron ? (x.id ? "once" : "daily") : simple ? (p[4] === "*" ? "daily" : p[4] === "1-5" ? "weekdays" : "weekly") : "custom", time: simple ? `${pad(p[1])}:${pad(p[0])}` : "08:00", days: simple && /^[\d,]+$/.test(p[4]) ? p[4].split(",") : ["1"], cron: x.cron ?? "0 */4 * * *", at: "" }));
  const [act, busy, err] = useAct(load), on = (k) => (e) => setF((o) => ({ ...o, [k]: e.target.value })), [h, m] = f.time.split(":").map(Number);
  const save = async (e) => { e.preventDefault(); const cron = { daily: `${m} ${h} * * *`, weekdays: `${m} ${h} * * 1-5`, weekly: `${m} ${h} * * ${[...f.days].sort().join(",")}`, custom: f.cron }[f.kind]; if (await act(x.id ? "edit_schedule" : "add_schedule", { id: x.id, name: f.name, instruction: f.instruction, ...(f.kind === "once" ? { at: f.at } : { cron }) })) close(); };
  return html`<${Sheet} title=${x.id ? "Edit schedule" : "New schedule"} close=${close}><form onSubmit=${save}>
    <label>Name<input required maxlength="80" value=${f.name} onInput=${on("name")} placeholder="Morning brief"/></label><label>What to do each time<textarea required rows="4" maxlength="4000" value=${f.instruction} onInput=${on("instruction")} placeholder="Check my calendar and tell me what needs preparing today."/></label>
    <label>Repeats<select value=${f.kind} onChange=${on("kind")}><option value="daily">Every day</option><option value="weekdays">Weekdays</option><option value="weekly">Chosen days</option><option value="once">Once</option><option value="custom">Custom pattern</option></select></label>
    ${f.kind === "weekly" && html`<div class="days">${["S", "M", "T", "W", "T", "F", "S"].map((d, i) => html`<button type="button" aria-label=${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][i]} aria-pressed=${f.days.includes(`${i}`)} onClick=${() => setF((o) => ({ ...o, days: o.days.includes(`${i}`) ? (o.days.length > 1 ? o.days.filter((y) => y !== `${i}`) : o.days) : [...o.days, `${i}`] }))}>${d}</button>`)}</div>`}
    ${f.kind === "once" ? html`<label>When<input required type="datetime-local" value=${f.at} onInput=${on("at")}/></label>` : f.kind === "custom" ? html`<label>Cron pattern<input required value=${f.cron} onInput=${on("cron")} spellcheck="false"/></label><p class="dim small">Minute, hour, day, month, weekday. ${cronWords(f.cron)}</p>` : html`<label>Time<input required type="time" value=${f.time} onInput=${on("time")}/></label>`}
    ${x.last_summary && html`<details><summary>Last result</summary><${Markdown} text=${x.last_summary}/></details>`}${err && html`<p class="err">${err}</p>`}
    <div class="acts">${x.id && html`<button type="button" class="btn quiet danger" onClick=${async () => { if (await act("delete_schedule", { id: x.id })) close(); }}>Delete</button><button type="button" class="btn quiet" onClick=${async () => { if (await act("run_schedule", { id: x.id })) close(); }}>Run now</button>`}<span class="grow"/><button class="btn main" disabled=${busy}>Save</button></div></form><//>`;
}

// ---------- Notes ----------
function Notes({ s, load, show }) {
  const [act, , err] = useAct(load), [t, setT] = useState("");
  return html`<${Head} title="Notes" sub="What it wrote for you, and what it remembers."/>
    <h2>Files</h2>${s.files.length ? html`<div class="list">${s.files.map((f) => html`<button class="item" onClick=${() => show({ file: f.id })}><${Icon} n="notes"/><span class="grow">${f.title}</span><span class="dim small nowrap">${when(f.updated)}</span></button>`)}</div>` : html`<p class="none">Reports, drafts and plans it writes are kept here.</p>`}
    <h2>Memory</h2><form class="add" onSubmit=${async (e) => { e.preventDefault(); if (await act("add_memory", { text: t })) setT(""); }}><input aria-label="Add something to remember" placeholder="Add something it should remember" maxlength="500" value=${t} onInput=${(e) => setT(e.target.value)}/><button class="btn" disabled=${!t.trim()}>Add</button></form>${err && html`<p class="err">${err}</p>`}
    ${s.memories.length > 0 && html`<div class="list">${s.memories.map((m) => html`<div class="item still" key=${m.id}><span class="grow two"><span>${m.text}</span>${m.source === "background" && html`<span class="dim small">Noted during background work. Treated as a guess.</span>`}</span><button class="tool" aria-label="Forget this" onClick=${() => act("delete_memory", { id: m.id })}><${Icon} n="x" s=${16}/></button></div>`)}</div>`}`;
}
function FileSheet({ id, close, load }) {
  const [f, setF] = useState(null), [act] = useAct(load), [note, setNote] = useState("");
  useEffect(() => { api("/api/do", { action: "file", id }).then(setF, (e) => setNote(e.message)); }, [id]);
  const save = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([f.body], { type: "text/markdown" })); a.download = `${f.title.replace(/[^\w -]+/g, "").trim() || "file"}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  return html`<${Sheet} wide title=${f?.title ?? "File"} close=${close}>${f && html`<${Markdown} text=${f.body}/><div class="acts"><button class="btn quiet danger" onClick=${async () => { if (confirm("Delete this file?") && await act("delete_file", { id })) close(); }}>Delete</button><span class="grow"/><button class="btn" onClick=${() => navigator.clipboard.writeText(f.body).then(() => setNote("Copied"))}>${note || "Copy"}</button><button class="btn" onClick=${save}>Download</button></div>`}<//>`;
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
render(html`<${App}/>`, document.getElementById("app"));

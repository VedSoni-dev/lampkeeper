import { html, useEffect, useRef, useState } from "/vendor/preact-htm.js";
import { Icon, api } from "/lib.js";

/** act("name", {...}) returns the answer, or null after setting the error text. */
export function useAct(load) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return [async (action, p = {}) => { setBusy(true); setErr(""); try { const r = await api("/api/do", { action, ...p }); await load(); return r; } catch (e) { setErr(e.message); if (e.status === 401) load(); return null; } finally { setBusy(false); } }, busy, err];
}
export const Switch = ({ on, set, label }) => html`<button type="button" class="switch" role="switch" aria-checked=${!!on} aria-label=${label} onClick=${() => set(!on)}><i/></button>`;
export function Sheet({ title, close, children, wide }) {
  const d = useRef();
  useEffect(() => { d.current.showModal(); }, []);
  const out = () => { const x = d.current; if (!x || matchMedia("(prefers-reduced-motion: reduce)").matches) return close(); x.classList.add("out"); setTimeout(close, 180); };
  return html`<dialog ref=${d} class=${wide ? "wide" : ""} aria-label=${title} onCancel=${(e) => { e.preventDefault(); out(); }} onClick=${(e) => { if (e.target === d.current) out(); }}><div class="sheet"><header><h2>${title}</h2><button class="tool" aria-label="Close" onClick=${out}><${Icon} n="x" s=${18}/></button></header><div class="sheet-body">${children}</div></div></dialog>`;
}

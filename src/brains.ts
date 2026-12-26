// One shape in, one shape out, for every AI provider. Only routes each provider allows (see research/cloudflare.md).
import { PUBLIK_API } from "./publik";
import type { Brain, Env, ProviderId, Reply, ToolCall, ToolSpec, Turn } from "./types";

export class BrainError extends Error {
  constructor(message: string, readonly kind: "credit" | "auth" | "busy" | "other", readonly status = 0) { super(message); }
}

export const PROVIDERS: Record<ProviderId, { name: string; model: string; base: string; needs: "publik" | "key" | "chatgpt" | "none" }> = {
  publik: { name: "publik", model: "publik-balanced", base: PUBLIK_API, needs: "publik" },
  chatgpt: { name: "ChatGPT plan", model: "gpt-6.1-sol", base: "https://api.openai.com/v1", needs: "chatgpt" },
  openai: { name: "OpenAI", model: "gpt-6.1-sol", base: "https://api.openai.com/v1", needs: "key" },
  anthropic: { name: "Claude", model: "claude-sonnet-5-5", base: "https://api.anthropic.com/v1", needs: "key" },
  gemini: { name: "Gemini", model: "gemini-flash-latest", base: "https://generativelanguage.googleapis.com/v1beta/openai", needs: "key" },
  openrouter: { name: "OpenRouter", model: "openrouter/auto", base: "https://openrouter.ai/api/v1", needs: "key" },
  workersai: { name: "Cloudflare Workers AI", model: "@cf/openai/gpt-oss-120b", base: "", needs: "none" },
  custom: { name: "Another provider", model: "", base: "", needs: "key" },
};

/** Which provider answers. A choice that cannot work is reported, never silently replaced by another account. */
export function pick(brain: Brain | null, has: { keys: ReadonlySet<ProviderId>; ai: boolean }): Brain | { missing: string } {
  if (!brain) {
    if (has.keys.has("publik")) return { provider: "publik", model: PROVIDERS.publik.model };
    return { missing: "Choose an AI account in Settings to start." };
  }
  const p = PROVIDERS[brain.provider];
  if (!p) return { missing: "Choose an AI account in Settings to start." };
  if (p.needs === "none" && !has.ai) return { missing: "Workers AI is not available in this installation." };
  if (p.needs !== "none" && !has.keys.has(brain.provider)) return { missing: `${p.name} is not connected. Add it in Settings.` };
  if (brain.provider === "custom" && !brain.baseUrl) return { missing: "Add the address of your AI provider in Settings." };
  if (!brain.model && !p.model) return { missing: "Enter a model name in Settings." };
  return { ...brain, model: brain.model || p.model };
}

export interface Request { system: string; turns: Turn[]; tools: ToolSpec[]; maxTokens: number }

export async function think(env: Env, brain: Brain, key: string, req: Request): Promise<Reply> {
  if (brain.provider === "workersai") return workersAi(env, brain, req);
  if (brain.provider === "anthropic") return anthropic(brain, key, req);
  if (brain.provider === "chatgpt") return responses(brain, key, req);
  return chatCompletions(brain, key, req);
}

function args(name: string, id: string, raw: unknown): ToolCall {
  if (raw && typeof raw === "object") return { id, name, args: raw as Record<string, any> };
  try { const a = JSON.parse(String(raw || "{}")); if (a && typeof a === "object" && !Array.isArray(a)) return { id, name, args: a }; } catch { /* below */ }
  return { id, name, args: {}, bad: "The arguments were not valid JSON." };
}
async function fail(res: Response, name: string): Promise<never> {
  const b = await res.json<any>().catch(() => null);
  const e = Array.isArray(b) ? b[0]?.error : b?.error;
  const msg = String(e?.message ?? `${name} answered ${res.status}.`).slice(0, 400);
  if (res.status === 402 || e?.code === "insufficient_quota" || /subscription_sharing_usage/.test(String(e?.code))) throw new BrainError(msg, "credit", res.status);
  if (res.status === 401 || res.status === 403) throw new BrainError(msg, "auth", res.status);
  throw new BrainError(msg, res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500 ? "busy" : "other", res.status);
}
async function post(url: string, headers: Record<string, string>, body: object): Promise<Response> {
  try { return await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) }); }
  catch (e) { throw new BrainError(`The AI provider could not be reached (${(e as Error).name}).`, "busy"); }
}

// ---------- OpenAI Chat Completions: publik, OpenAI, Gemini, OpenRouter and compatible servers ----------
export function chatMessages(brain: Brain, req: Request): object[] {
  const from = `${brain.provider}/${brain.model}`;
  return [{ role: "system", content: req.system }, ...req.turns.map((t) => {
    if (t.role === "tool") return { role: "tool", tool_call_id: t.callId, content: t.text };
    if (t.role === "user") return { role: "user", content: t.text };
    if (t.raw && t.rawFrom === from && brain.provider !== "workersai") return t.raw; // keeps the provider's own extra fields between steps
    return { role: "assistant", content: t.text || (brain.provider === "workersai" ? "" : null), // Workers AI wants text here, even when empty
      ...(t.calls?.length ? { tool_calls: t.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) };
  })];
}
async function chatCompletions(brain: Brain, key: string, req: Request): Promise<Reply> {
  const base = (brain.baseUrl && brain.provider === "custom" ? brain.baseUrl : PROVIDERS[brain.provider].base).replace(/\/$/, "");
  const res = await post(`${base}/chat/completions`, { authorization: `Bearer ${key}` }, {
    model: brain.model, messages: chatMessages(brain, req),
    ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function", function: t })) } : {}),
    [brain.provider === "openai" ? "max_completion_tokens" : "max_tokens"]: req.maxTokens,
    ...(brain.provider === "openrouter" ? { usage: { include: true } } : {}),
  });
  if (!res.ok) await fail(res, PROVIDERS[brain.provider].name);
  const b = await res.json<any>().catch(() => null), m = b?.choices?.[0]?.message;
  if (!m) throw new BrainError("The AI provider sent an empty answer.", "busy");
  const charged = Number(res.headers.get("x-publik-charge-micros"));
  return {
    text: typeof m.content === "string" ? m.content : "",
    calls: (m.tool_calls ?? []).map((c: any, i: number) => args(c.function?.name ?? "", c.id || `call_${i}_${crypto.randomUUID().slice(0, 8)}`, c.function?.arguments)),
    usage: { input: b.usage?.prompt_tokens ?? 0, output: b.usage?.completion_tokens ?? 0, micros: charged > 0 ? charged : typeof b.usage?.cost === "number" ? Math.ceil(b.usage.cost * 1e6) : undefined },
    raw: m.tool_calls?.every((c: any) => c.id) ? m : undefined,
  };
}

// ---------- Anthropic Messages ----------
export function claudeMessages(turns: Turn[]): { role: "user" | "assistant"; content: any[] }[] {
  const out: { role: "user" | "assistant"; content: any[] }[] = [];
  const add = (role: "user" | "assistant", block: object) => { const l = out.at(-1); if (l?.role === role) l.content.push(block); else out.push({ role, content: [block] }); };
  for (const t of turns) {
    if (t.role === "tool") add("user", { type: "tool_result", tool_use_id: t.callId, content: t.text || "(empty)" });
    else if (t.role === "user") add("user", { type: "text", text: t.text || "(empty)" });
    else { if (t.text.trim()) add("assistant", { type: "text", text: t.text }); for (const c of t.calls ?? []) add("assistant", { type: "tool_use", id: c.id, name: c.name, input: c.args }); }
  }
  return out;
}
async function anthropic(brain: Brain, key: string, req: Request): Promise<Reply> {
  const res = await post(`${PROVIDERS.anthropic.base}/messages`, { "x-api-key": key, "anthropic-version": "2023-06-01" }, {
    model: brain.model, max_tokens: req.maxTokens, system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }], messages: claudeMessages(req.turns),
    ...(req.tools.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
  });
  if (!res.ok) await fail(res, "Claude");
  const b = await res.json<any>();
  const blocks: any[] = b.content ?? [], u = b.usage ?? {};
  return { text: blocks.filter((x) => x.type === "text").map((x) => x.text).join(""), calls: blocks.filter((x) => x.type === "tool_use").map((x) => args(x.name, x.id, x.input)),
    usage: { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens ?? 0 } };
}

// ---------- OpenAI Responses with a ChatGPT plan session: store false, stream true, tools inside a namespace ----------
export function responsesInput(turns: Turn[]): object[] {
  return turns.flatMap((t): object[] => t.role === "tool" ? [{ type: "function_call_output", call_id: t.callId, output: t.text }]
    : t.role === "user" ? [{ role: "user", content: t.text }]
    : [...(t.text ? [{ role: "assistant", content: t.text }] : []), ...(t.calls ?? []).map((c) => ({ type: "function_call", call_id: c.id, namespace: "lampkeeper", name: c.name, arguments: JSON.stringify(c.args) }))]);
}
async function responses(brain: Brain, token: string, req: Request): Promise<Reply> {
  const res = await post(`${PROVIDERS.chatgpt.base}/responses`, { authorization: `Bearer ${token}` }, {
    model: brain.model, instructions: req.system, input: responsesInput(req.turns), store: false, stream: true,
    ...(req.tools.length ? { tools: [{ type: "namespace", name: "lampkeeper", description: "The tools of this personal agent.", tools: req.tools.map((t) => ({ type: "function", ...t, strict: false })) }] } : {}),
  });
  if (!res.ok) await fail(res, "ChatGPT");
  return readResponses(await res.text());
}
export function readResponses(sse: string): Reply {
  let done: any = null;
  const items: any[] = [];
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    let e: any; try { e = JSON.parse(line.slice(5)); } catch { continue; }
    if (e.type === "response.output_item.done") items.push(e.item);
    if (e.type === "response.failed" || e.type === "error") {
      const x = e.response?.error ?? e.error ?? e, code = String(x.code ?? "");
      throw new BrainError(x.message ?? "ChatGPT could not answer.", /usage_limit|usage_unavailable/.test(code) ? "credit" : "busy");
    }
    if (e.type === "response.completed" || e.type === "response.incomplete") done = e.response;
  }
  if (!done) throw new BrainError("The answer from ChatGPT stopped early.", "busy");
  const out: any[] = done.output?.length ? done.output : items;
  return { text: out.filter((i) => i.type === "message").flatMap((i) => i.content ?? []).filter((c: any) => c.type === "output_text").map((c: any) => c.text).join(""),
    calls: out.filter((i) => i.type === "function_call").map((i) => args(i.name, i.call_id, i.arguments)), usage: { input: done.usage?.input_tokens ?? 0, output: done.usage?.output_tokens ?? 0, micros: 0 } };
}

// ---------- Workers AI: the free daily allowance of the person's own Cloudflare account ----------
async function workersAi(env: Env, brain: Brain, req: Request): Promise<Reply> {
  let b: any;
  try { b = await env.AI!.run(brain.model, { messages: chatMessages(brain, req), max_tokens: req.maxTokens, ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function", function: t })) } : {}) }); }
  catch (e) {
    const m = (e as Error).message ?? "";
    if (/neuron|allocation|4006/i.test(m)) throw new BrainError("Today's free Workers AI allowance is used up. It resets at midnight UTC.", "credit");
    throw new BrainError(`Workers AI: ${m.slice(0, 300)}`, /\b50\d\d:/.test(m) ? "other" : "busy"); // 50xx: this model or request will never work
  }
  const m = b?.choices?.[0]?.message ?? { content: b?.response, tool_calls: b?.tool_calls };
  return { text: typeof m.content === "string" ? m.content : "", calls: (m.tool_calls ?? []).map((c: any, i: number) => args(c.function?.name ?? c.name, c.id || `call_${i}_${crypto.randomUUID().slice(0, 8)}`, c.function?.arguments ?? c.arguments)),
    usage: { input: b?.usage?.prompt_tokens ?? 0, output: b?.usage?.completion_tokens ?? 0, micros: 0 } };
}

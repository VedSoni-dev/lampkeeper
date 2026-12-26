// A small client for remote MCP servers over HTTP. This is how a person connects their own apps.
import { checkUrl } from "./web";

export interface AppTool { name: string; description: string; schema: Record<string, unknown>; readOnly: boolean }
type Rpc = { id?: number; result?: any; error?: { message?: string } };

export class McpClient {
  private session: string | null = null;
  private n = 0;
  constructor(private url: string, private token: string | null) { if (checkUrl(url).protocol !== "https:") throw new Error("Apps must use an https address."); }

  private async post(body: object): Promise<Response> {
    const res = await fetch(this.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(45_000), body: JSON.stringify(body), headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18",
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.session ? { "mcp-session-id": this.session } : {}) } });
    this.session = res.headers.get("mcp-session-id") ?? this.session;
    return res;
  }
  private async ask(method: string, params: object): Promise<any> {
    const id = ++this.n, res = await this.post({ jsonrpc: "2.0", id, method, params });
    if (res.status === 401 || res.status === 403) throw new Error("The app refused the access token.");
    if (!res.ok) throw new Error(`The app answered ${res.status}.`);
    const text = (await res.text()).slice(0, 2_000_000);
    const lines = (res.headers.get("content-type") ?? "").includes("event-stream") ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)) : [text];
    for (const l of lines) {
      let m: Rpc; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== id) continue;
      if (m.error) throw new Error(m.error.message ?? "The app reported an error.");
      return m.result;
    }
    throw new Error("The app gave no answer.");
  }
  async start(): Promise<void> {
    await this.ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Lampkeeper", version: "1.0.0" } });
    await (await this.post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel();
  }
  async tools(): Promise<AppTool[]> {
    const out: AppTool[] = []; let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await this.ask("tools/list", cursor ? { cursor } : {});
      for (const t of r.tools ?? []) out.push({ name: String(t.name), description: String(t.description ?? "").slice(0, 800), schema: t.inputSchema ?? { type: "object" }, readOnly: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true });
      if (!(cursor = r.nextCursor)) break;
    }
    return out.slice(0, 60);
  }
  async call(name: string, args: object): Promise<string> {
    const r = await this.ask("tools/call", { name, arguments: args });
    const text = (r.content ?? []).map((c: any) => c.type === "text" ? c.text : `[${c.type}]`).join("\n") || JSON.stringify(r.structuredContent ?? {});
    if (r.isError) throw new Error(text.slice(0, 2000));
    return text.slice(0, 20_000);
  }
}

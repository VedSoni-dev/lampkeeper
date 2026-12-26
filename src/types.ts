export interface Env {
  KEEPER: DurableObjectNamespace<import("./keeper").Keeper>;
  DOOR: DurableObjectNamespace<import("./door").Door>;
  /** One random secret for this installation. Encrypts keys and signs sessions. */
  LAMP_SECRET?: string;
  /** Set for a moment by `lampkeeper passphrase`: lets the owner choose a new passphrase once. */
  RESET_CODE?: string;
  /** Optional: a publik key set by the person who runs this copy. Only the owner's agent uses it. */
  PUBLIK_API_KEY?: string;
  AI?: { run(model: string, input: unknown): Promise<any> };
  COMPUTER?: { getByName(name: string): { exec(command: string): Promise<string> } };
  /** Local development only: shortens the first round so it can be watched. */
  DEV_ROUND_SECONDS?: string;
}

export type RunKind = "chat" | "task" | "routine" | "round";
export type RunStatus = "queued" | "running" | "waiting" | "limited" | "done" | "failed" | "stopped";
/** What a tool can do to the world. "read": looks. "self": changes only this agent. "outward": anything else. */
export type Reach = "read" | "self" | "outward";
export type Rule = "allow" | "ask" | "never";

export interface ToolCall { id: string; name: string; args: Record<string, any>; bad?: string }
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export interface Turn { role: "user" | "assistant" | "tool"; text: string; calls?: ToolCall[]; callId?: string; name?: string; raw?: any; rawFrom?: string }
export interface Usage { input: number; output: number; micros?: number }
export interface Reply { text: string; calls: ToolCall[]; usage: Usage; raw?: any }

export type ProviderId = "publik" | "chatgpt" | "openai" | "anthropic" | "gemini" | "openrouter" | "workersai" | "custom";
export interface Brain { provider: ProviderId; model: string; baseUrl?: string }

export interface Settings {
  name: string;
  about: string;
  timezone: string;
  paused: boolean;
  quiet: { on: boolean; from: string; to: string };
  rounds: { on: boolean; hours: number };
  effort: "light" | "steady" | "heavy";
  brain: Brain | null;
  ready: boolean;
}

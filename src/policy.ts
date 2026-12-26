// Every tool call passes through decide(). The model has no say in the answer: it never sees this code,
// cannot change a rule and cannot approve its own request.
import type { Reach, Rule, RunKind } from "./types";

export interface Ask {
  tool: string; reach: Reach; rule?: Rule; run: RunKind;
  /** The model had already read something written by somebody else (a web page, a calendar, an app) when it decided this. */
  tainted: boolean;
  /** For create_schedule: it happens one time only. */
  once?: boolean;
  /** The tool belongs to an app the person connected. */
  app?: boolean;
  /** For tools that open an address: was this exact address given by the person, a search result or a page link? */
  knownUrl?: boolean;
}
export type Verdict = { go: "allow" } | { go: "ask"; why: string } | { go: "deny"; why: string };

/** Money, deletion, accounts and passwords: always asked, whatever the rule says. */
const SERIOUS = /(?:^|[_\-\s.])(?:buy|purchase|pay|payment|checkout|order|transfer|refund|subscribe|delete|remove|destroy|drop|purge|erase|trash|cancel|password|credential|permission|share|invite)(?:$|[_\-\s.])/i;
export const isSerious = (tool: string) => SERIOUS.test(tool.replace(/([a-z])([A-Z])/g, "$1_$2"));

/** Tools a round may use although they are not plain reading: they only speak to the person. */
const ROUND_OK = new Set(["message_owner", "suggest", "remember", "finish_quietly"]);

export function decide(a: Ask): Verdict {
  if (a.rule === "never") return { go: "deny", why: "The owner has blocked this tool." };
  if (a.run === "round" && a.reach !== "read" && !ROUND_OK.has(a.tool)) return { go: "deny", why: "Rounds are read-only. Use suggest to offer this to the owner instead." };
  if (a.knownUrl === false && a.tainted) {
    if (a.run === "round") return { go: "deny", why: "This address did not come from the owner, a search result or a page link." };
    return { go: "ask", why: "It made up this address after reading outside content." };
  }
  if (a.reach === "outward") {
    if (isSerious(a.tool)) return { go: "ask", why: "Payments, deletions and account changes always need you." };
    if (a.rule === "allow" && a.app) return { go: "allow" };
    return { go: "ask", why: "It reaches someone or something outside Lampkeeper." };
  }
  if (a.rule === "ask") return { go: "ask", why: "You asked to be asked." };
  if (a.reach === "self" && (a.tool === "create_schedule" || a.tool === "start_task")) {
    if (a.run !== "chat") return a.tool === "start_task" ? { go: "deny", why: "Background work cannot start more background work." } : { go: "ask", why: "It would add repeating work." };
    if (a.tainted && !a.once) return { go: "ask", why: "It decided this after reading outside content." };
  }
  return { go: "allow" };
}

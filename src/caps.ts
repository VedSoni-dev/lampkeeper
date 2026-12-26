// The daily limit. Two counters, whichever fills first: steps (model calls) and estimated spending.
import type { Settings } from "./types";

export const EFFORT = {
  light: { steps: 60, micros: 250_000 },
  steady: { steps: 150, micros: 1_000_000 },
  heavy: { steps: 400, micros: 4_000_000 },
} as const;
/** Background work stops here, so there is always room left to talk to it. */
export const BACKGROUND_SHARE = 0.8;
export const MAX_STEPS_PER_RUN = { chat: 24, task: 40, routine: 24, round: 10 } as const;

export interface Spent { steps: number; micros: number }
export function room(effort: Settings["effort"], spent: Spent, background: boolean, nextMicros: number): boolean {
  const cap = EFFORT[effort], share = background ? BACKGROUND_SHARE : 1;
  return spent.steps + 1 <= cap.steps * share && spent.micros + nextMicros <= cap.micros * share;
}
export function percent(effort: Settings["effort"], spent: Spent): number {
  const cap = EFFORT[effort];
  return Math.min(100, Math.round(100 * Math.max(spent.steps / cap.steps, spent.micros / cap.micros)));
}

/** US dollars per million tokens, input and output. Unknown models use the last row, which is high on purpose. */
const PRICES: [RegExp, number, number][] = [
  [/publik-fast/, 1, 5], [/publik-balanced|publik-default/, 1, 4], [/publik-smart/, 5, 25],
  [/haiku/, 1, 5], [/sonnet/, 3, 15], [/opus/, 5, 25],
  [/^@cf\//, 0, 0], [/gemini.*flash/, 0.5, 3], [/gemini/, 2.5, 15],
  [/gpt.*(?:nano|mini|luna)/, 0.5, 3], [/./, 5, 25],
];
export function estimate(model: string, input: number, output: number): number {
  const [, i, o] = PRICES.find(([re]) => re.test(model))!;
  return Math.ceil(input * i + output * o);
}

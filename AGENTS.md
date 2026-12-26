# Lampkeeper

A proactive agent in one Worker with two Durable Objects. No cron triggers, no paid Cloudflare features, no build step for the page.

| File | Job |
|---|---|
| `src/index.ts` | Router, page files, sessions, headers |
| `src/door.ts` | People, passphrases, invitations. Knows nothing about agents |
| `src/keeper.ts` | One person's agent: storage, API actions, the loop, the alarm |
| `src/policy.ts` | Allow, ask or deny for every tool call. Pure function |
| `src/tools.ts`, `src/prompt.ts` | What the model can do, and what it is told |
| `src/brains.ts` | AI providers, one shape in and out |
| `src/caps.ts`, `src/when.ts`, `src/vault.ts` | Daily limit, time, encryption and sessions |
| `src/web.ts`, `src/calendar.ts`, `src/mcp.ts`, `src/push.ts` | The outside world |
| `src/publik.ts` | Sign in with publik, usage counting |
| `ui/` | The page: Preact with htm, no build. `scripts/embed-ui.mjs` puts it in the Worker |
| `scripts/` | Setup and the ChatGPT sign-in helper. Must work on Windows: no shell, no `.cmd` |

Rules
- Run `npm run check` and `npm test`. Test through the public actions in `test/help.ts`, not by reaching into the loop.
- A tool that touches anything outside the agent has `reach: "outward"`. If its answer contains other people's text, set `outside: true`.
- Free plan: at most 50 outside requests for each wake-up, 10 ms CPU in the Worker (heavy work goes in the Durable Object).
- `rearm()` is the only place that sets the alarm.
- Never send a key or token to the page, a log or a URL.

## publik API
- Base URL: https://publikhq.com/api/v1 (OpenAI Chat Completions, Responses, Anthropic Messages)
- Models: publik-fast, publik-balanced, publik-smart or a vendor/model name from GET /models; never a bare model name
- Sign in with publik: the gate runs before the first screen when the build has an app token; it also sends usage telemetry. The sign-in runs inside the page (embed_url)
- Key: per-person `pk_` from POST /installs, encrypted in that person's Durable Object
- App token: `src/publik-app-token.ts` (public by design, committed)
- 402: show error.message; Get a plan shows plan_embed_url inside the page
- Show use as a share, never money
- Never print or log a key
- Docs: https://publikhq.com/llms.txt, https://publikhq.com/developers, https://publikhq.com/skills/api.md

# What is free on Cloudflare, and what is not

Read from Cloudflare's documentation on 25 December 2026.

| Piece | Workers Free | Used here |
|---|---|---|
| [Worker requests](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 a day, 10 ms CPU each, 50 external subrequests per invocation | Yes |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), SQLite only | 100,000 requests and 13,000 GB-s a day, 5 GB in total, 100,000 rows written a day | Yes, the agent lives in one |
| [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) | Included, counted as requests | Yes, this is what wakes it |
| [Cron triggers](https://developers.cloudflare.com/workers/platform/limits/) | 5 per account | **Not used** |
| [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 10,000 Neurons a day | Optional AI provider with no key |
| [Browser Run](https://developers.cloudflare.com/browser-run/pricing/) | 10 minutes a day | Not used |
| [Workflows](https://developers.cloudflare.com/workflows/reference/pricing/) | 3,000 steps a day | Not needed: one alarm, a step at a time, does the job |
| [Containers](https://developers.cloudflare.com/containers/pricing/) and [Sandboxes](https://developers.cloudflare.com/sandbox/) | **Not available.** Needs Workers Paid, $5 a month plus use | Opt-in "computer" |

**So:** the always-on agent is free. A real Linux computer is not.

13,000 GB-s a day is about 28 hours of one 128 MB object being awake. An object that sleeps between alarms uses a small part of it.

If the free allowance runs out, Cloudflare returns errors until 00:00 UTC. It does not charge.

## Ways to put it in a person's own account

| Way | State |
|---|---|
| `npm run setup`: signs in to Cloudflare in the browser with Wrangler, then deploys | Built |
| [Deploy to Cloudflare button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) | Ready, works only once the repository is public. Also needs a GitHub or GitLab account |
| A web page with "Sign in with Cloudflare" that installs it with no terminal | Not built. It needs a [public OAuth client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/), which needs a DNS record on a domain and cannot be made private again |

# Which AI accounts can be used

| Account | Allowed? | Source |
|---|---|---|
| publik | Yes, Sign in with publik or a key | [publik API](https://publikhq.com/llms.txt) |
| ChatGPT plan | Yes for open-source and self-hosted apps, through Sign in with ChatGPT. The sign-in must finish on `127.0.0.1`, so a small local helper does it and hands the session to the agent, as OpenAI describes for self-hosted VMs | [Overview](https://developers.openai.com/siwc/token-sharing-open-source), [Self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) |
| Claude plan | **No.** "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications" | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| Claude, OpenAI, Gemini API keys | Yes | Provider documentation |
| OpenRouter | Yes, official one-click sign-in (PKCE), or a key | [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth) |
| Any OpenAI-compatible server | Yes | |

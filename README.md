<img src="ui/icon-192.png" width="72" alt="">

# Lampkeeper

Your own always-on agent, in your own free Cloudflare account.

Give it something to look after. It wakes up by itself, checks things, does work, and tells you when something matters. When nothing does, it stays quiet. Before it sends, posts, buys or deletes anything, it asks.

It is a free, open-source alternative to ChatGPT dots. It is not made or endorsed by OpenAI.

![Talk, on a computer](media/desktop-talk.png)

<img src="media/phone-talk.png" width="260" alt="Talk, on a phone"> <img src="media/phone-schedule.png" width="260" alt="Schedule"> <img src="media/phone-talk-dark.png" width="260" alt="Dark mode">

## What it does

- **Rounds.** Every few hours it looks for ways to help, based on what you told it. Rounds can only read. The most it can do is send you a message or suggest a piece of work.
- **Schedules.** "Every weekday at 8, tell me what changed on this page." Or a reminder in two minutes.
- **Longer work.** It works in the background while you keep talking, and saves reports and drafts as files.
- **Your calendar and apps.** Add a private calendar link, or any app with a remote MCP address.
- **Your AI account.** publik, a ChatGPT Plus or Pro plan, an OpenAI, Claude, Gemini or OpenRouter key, Cloudflare Workers AI, or any OpenAI-compatible server.
- **You can see all of it.** Every step, every page it opened, every yes and no.

## Set it up

You need [Node.js 22 or newer](https://nodejs.org) and a free Cloudflare account. The command is the same in Terminal on a Mac and in PowerShell on Windows:

```
npx -y https://github.com/VedSoni-dev/lampkeeper/archive/main.tar.gz
```

It opens Cloudflare for you to sign in, installs Lampkeeper in your account, and opens a private link that makes it yours. Run it again later to update. Your data stays. Forgot your passphrase? Run it with `passphrase` at the end.

From a copy of this repository, use `npm install` and `npm run setup`. Options: `--name my-lamp`, `--no-open`, `--dry-run`.

**No terminal?** Use the button. It also needs a GitHub or GitLab account, because Cloudflare makes a copy of the code there. When it asks for `LAMP_SECRET`, type a long random text and save it: it is your setup code.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/VedSoni-dev/lampkeeper)

**On a phone**, open the address, then Share, Add to Home Screen. On an iPhone, notifications work only from the Home Screen.

## What it costs

| | |
|---|---|
| Lampkeeper | Free |
| Cloudflare | Free plan. It uses a Worker and Durable Objects with alarms. It uses none of your cron triggers. If you pass the free limits, Cloudflare returns errors until midnight UTC. It does not charge. |
| AI | Your own account. Workers AI has a [free daily allowance](https://developers.cloudflare.com/workers-ai/platform/pricing/). |
| A real Linux computer for it | **Not free.** Cloudflare Containers need [Workers Paid](https://developers.cloudflare.com/containers/pricing/), $5 a month plus use. Off by default. |

The sources are in [research/cloudflare.md](research/cloudflare.md).

## How it stays safe

- **It runs in your account.** There is no Lampkeeper server. Each person you invite gets a separate object with its own database, keys and alarm.
- **The rules are code, not a prompt.** Every tool call goes through [`src/policy.ts`](src/policy.ts). The model cannot change a rule or approve itself.
- **Outside text is only information.** Web pages, calendars and app answers are marked as outside content. After reading any, it cannot open an address it made up, or set up repeating work, without your yes. This makes a trick page much less useful, but no agent is immune, so read what you approve.
- **Some things always ask.** Payments, deletions, password and sharing changes, even for an app you allowed.
- **Sent once.** A request is written down before it goes out. If it is cut off, it tells you to check, and never sends it again.
- **Limits.** A daily limit on steps and estimated spending, with a fifth kept for talking to you. Pause stops everything at once.
- **Quiet hours.** No rounds, and your phone stays silent until morning. Things you scheduled still run.
- **Keys** are encrypted with a Worker secret and never sent to the page. Notifications are empty; the words come from your own Worker.

Limits of this: whoever controls the Cloudflare account can reach the storage. The AI provider you choose sees what the agent sends it. Spending is an estimate for keys whose provider does not report it, so set a limit there too.

## Use your ChatGPT plan

OpenAI lets open-source and self-hosted apps use a ChatGPT plan through [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source). The sign-in has to finish on your own computer, so Settings gives you one command to run there. It hands the session to your agent and keeps nothing.

Claude plans cannot be used: [Anthropic does not allow it](https://code.claude.com/docs/en/legal-and-compliance). Use an API key.

## Give it a computer

`npm run deploy:computer` adds a private Debian machine with Node.js, no internet and no keys. It needs Workers Paid. It builds, but nobody has run it yet. If you try it, please open an issue.

## What was tested

| | |
|---|---|
| 66 automated tests in Cloudflare's own runtime | Schedules and daylight saving, waking, approvals, isolation, limits, pause, quiet hours, provider choice, tricks in web pages |
| By hand, with real models | Waking by itself, a round, a timed reminder, a background report, an approved request, web search, a calendar, an MCP app, publik, Workers AI |
| Windows | Not yet. A Windows job for GitHub Actions is ready (install, all tests, a dry run of the setup command) but has not run. Nobody has used it on a Windows PC |
| A real Cloudflare deploy | Once, from a Mac, onto a free account with `npm run setup`. The page and its API answered every one of 75 checks. A new address can show errors for the first minute. The agent has not yet run there for days at a time |
| Not tested with a real account | ChatGPT plan, OpenAI, Gemini and OpenRouter keys, notifications on a phone, the Linux computer. The Claude and OpenAI Responses formats were checked against a compatible server |

It has no Slack, Teams, voice or email, and it reads web pages as text, so pages that need JavaScript or a sign-in do not work.

## Change it

```
npm install
npm run check
npm test
npm run dev        # needs LAMP_SECRET in .dev.vars, see .dev.vars.example
```

`src/keeper.ts` is the agent: one Durable Object, one alarm. It sleeps until the alarm rings or you write, does a step or two, sets the next alarm and sleeps again. [AGENTS.md](AGENTS.md) has the map.

MIT licence. [Third-party notices](THIRD-PARTY-NOTICES.md).

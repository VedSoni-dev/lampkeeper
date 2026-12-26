# What the original product is

Checked 25 December 2026. "ChatGPT dots" is a real OpenAI product, called **dots** ("your dot").

| Question | Answer | Source |
|---|---|---|
| What is it? | An always-on, proactive personal agent inside ChatGPT, with its own cloud computer and browser | [Introducing dots](https://openai.com/index/introducing-dots/) |
| When did it launch? | 29 September 2026 (Pro, Business Premium, Enterprise beta). 2 December 2026: Plus, worldwide, plus EEA, UK and Switzerland | [Bringing dots to more people](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/) |
| What does it cost? | Included in ChatGPT Plus and above, with a daily limit on work. One personal dot per person | [Help Center](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) |
| How do you talk to it? | One ongoing conversation, in ChatGPT, Slack, Teams, email. It messages you first when it has something | Introducing dots; Help Center |
| What makes it proactive? | "Proactive research": when you are not using it, it looks for ways to help. The tools it can use then are read-only | Introducing dots |
| How is it controlled? | Built-in rules, Custom Rules (allow, ask, block), an action review, Activity view, Scheduled list, pause | Introducing dots; Help Center |
| How did OpenAI describe the idea? | One entity and one conversation, instead of many chats | [TechCrunch, 26 Oct 2026](https://techcrunch.com/2026/10/26/how-openai-turned-its-coding-tools-into-dots-an-always-on-personal-assistant/) |

## Function matched here

| Dots | Lampkeeper |
|---|---|
| One conversation with one agent | Yes |
| Works between conversations | Yes, on Durable Object alarms |
| Proactive research, read-only | Yes, "Rounds". Read-only is enforced in code, not by the prompt |
| Scheduled tasks and reminders | Yes |
| Several tasks at once, with a timeline | Yes |
| Allow, ask, never rules | Yes, for each tool |
| Approval before sending, posting, buying | Yes, and purchases, deletions and passwords can never be set to "allow" |
| Memory you can read and delete | Yes |
| Pause | Yes |
| Connected apps (4,000+) | Partly: any remote MCP server with a URL and an optional token, and calendars by private link. No app directory, no OAuth for MCP servers |
| Own cloud computer | Opt-in, needs Cloudflare's paid plan. See `cloudflare.md` |
| Own cloud browser, "take over" | No. It reads pages as text |
| Slack, Teams, email, voice, meeting notes, 1Password | No |

## What we did not copy

Name, characters, avatars, artwork, layout, colours and wording are original. The factual comparison "a free alternative to ChatGPT dots" is the only use of the name.
Lampkeeper is not made or endorsed by OpenAI.

#!/usr/bin/env node
// lampkeeper            put your agent in your own Cloudflare account (or update it)
// lampkeeper passphrase  choose a new passphrase, if you forgot yours
// lampkeeper connect-chatgpt <address> <code> <host>    use your ChatGPT plan
// Works on macOS, Windows and Linux: only Node.js, no shell commands.
import { fail } from "./run.mjs";
const [cmd = "setup", ...rest] = process.argv.slice(2);
if (cmd === "setup" || cmd.startsWith("--")) await (await import("./setup.mjs")).setup(cmd === "setup" ? rest : [cmd, ...rest]);
else if (cmd === "connect-chatgpt") await (await import("./connect-chatgpt.mjs")).connect(rest);
else if (cmd === "passphrase") await (await import("./setup.mjs")).passphrase(rest);
else fail(`Unknown command: ${cmd}. Use setup, passphrase or connect-chatgpt.`);

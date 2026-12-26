// Opt-in: a private Linux computer in a Cloudflare container. Needs Workers Paid. Not part of the free installation.
// Follows https://developers.cloudflare.com/sandbox/get-started/. It holds no keys and has no internet.
import { DurableObject } from "cloudflare:workers";

export class Computer extends DurableObject {
  async exec(command: string): Promise<string> {
    const c = this.ctx.container as any;
    if (!c) throw new Error("No computer is set up in this installation.");
    if (!c.running) c.start({ image: "cloudflare/debian-trixie", entrypoint: ["sleep", "infinity"], enableInternet: false });
    await this.ctx.storage.setAlarm(Date.now() + 10 * 60_000);
    const p = await c.exec(["timeout", "90", "bash", "-lc", command]);
    const o = await p.output(), d = new TextDecoder();
    return `exit code ${o.exitCode}\n${d.decode(o.stdout).slice(0, 12_000)}${o.stderr?.byteLength ? `\nstderr:\n${d.decode(o.stderr).slice(0, 4000)}` : ""}`;
  }
  /** Ten idle minutes: switch it off, so it stops costing. */
  async alarm(): Promise<void> { const c = this.ctx.container as any; if (c?.running) await c.destroy(); }
}

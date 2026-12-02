// belay-trigger: post an event to an automation's webhook from a script, a git hook or a forwarder.
//   BELAY_TRIGGER_SECRET=... belay-trigger au-abc123 --event deploy.finished --data '{"env":"prod"}'
// The socket comes from BELAY_TRIGGER_SOCKET or --socket (default: Belay's hooks.sock). The secret is read from the environment so it
// never shows up in `ps`; --secret exists for quick tries. Exit 0 when accepted, 1 when refused, 2 for bad use.
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const id = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const secret = process.env.BELAY_TRIGGER_SECRET ?? flag("secret");
const socket = flag("socket") ?? process.env.BELAY_TRIGGER_SOCKET ?? join(homedir(), "Library/Application Support/Belay/hooks.sock");
if (!id || !secret) {
  console.error("usage: BELAY_TRIGGER_SECRET=<secret> belay-trigger <automation id> [--event type] [--data json|-] [--socket path]");
  process.exit(2);
}
let data = flag("data") ?? "{}";
if (data === "-") data = await Bun.stdin.text();
const headers: Record<string, string> = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
const ev = flag("event");
if (ev) headers["x-belay-event"] = ev;
try {
  const res = await fetch(`http://localhost/hook/${id}`, { method: "POST", headers, body: data, unix: socket } as RequestInit);
  console.log(await res.text());
  process.exit(res.status < 300 ? 0 : 1);
} catch (e) {
  console.error(`could not reach Belay at ${socket}: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}

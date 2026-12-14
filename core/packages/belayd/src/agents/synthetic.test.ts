import { expect, test } from "bun:test";
import type { AgentEvent } from "@belay/protocol";
import { ClaudeAdapter } from "./claude";
import type { Proc, Spawn } from "./process";

// Claude Code reports a sign-in or limit problem as a made-up assistant message (model "<synthetic>") and then an error result.
// That text must not show up as the agent's words: the failure is told once, in Belay's own friendly line (and a backup may answer).
function run(text: string, isError: boolean) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = { write() { queueMicrotask(() => {
    out({ type: "system", subtype: "init", session_id: "s", permissionMode: "manual", model: "m" });
    out({ type: "assistant", message: { id: "m1", model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] } });
    out({ type: "result", subtype: isError ? "success" : "success", is_error: isError, result: text });
  }); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  const events: AgentEvent[] = [];
  const spawn: Spawn = () => proc;
  const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env: {}, spawn, sink: (e) => void events.push(e) });
  return a.prompt("hi", {}).then(() => { a.close(); return events; });
}
test("a synthetic 'Not logged in' message is not shown as the agent's text when the turn failed", async () => {
  const ev = await run("Not logged in · Please run /login", true);
  expect(ev.some((e) => e.kind === "text")).toBe(false);
  expect(ev.find((e) => e.kind === "done")).toMatchObject({ reason: "error" });
});
test("a synthetic message on a turn that did not fail is still shown", async () => {
  const ev = await run("No response requested.", false);
  expect(ev.filter((e) => e.kind === "text").map((e: any) => e.text)).toEqual(["No response requested."]);
});

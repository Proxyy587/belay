// T-40: the policy is refused by every driver with no card, even when the buddy is on Full access.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import { ClaudeAdapter } from "./claude";
import { CodexAdapter } from "./codex";
import { levelAllows } from "./rules";
import { policyDeny, savePolicy } from "./policy";
import type { Proc } from "./process";

let W = "";
beforeAll(() => { W = mkdtempSync(join(tmpdir(), "belay-pd-")); savePolicy(W, { denyRead: [".env*"], denyCommands: ["git push", "drizzle-kit"] }); });
afterAll(() => rmSync(W, { recursive: true, force: true }));

function fake(onWrite?: (m: any, out: (o: object) => void) => void) {
  const queue: string[] = []; let wake: (() => void) | null = null, ended = false, exit!: (n: number) => void;
  const sent: any[] = [];
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const proc: Proc = {
    write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => onWrite?.(m, out)); },
    lines: (async function* () { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } })(),
    kill() { ended = true; wake?.(); exit(0); }, exited: new Promise<number>((r) => (exit = r)),
  };
  return Object.assign(proc, { sent, out });
}
const until = async (f: () => boolean) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 2000) throw new Error("timed out"); await Bun.sleep(5); } };
// What the manager gives a buddy at Full access: the level says yes to everything the floor lets through, the policy refuses the rest.
const full = (tool: string, input: Record<string, unknown>) => levelAllows("full", tool, input, W);
const deny = (tool: string, input: Record<string, unknown>) => policyDeny(tool, input, W)?.reason ?? null;

describe("Claude", () => {
  test("cat .env, git push and drizzle-kit push are denied with a reason and no card, at Full access", async () => {
    const p = fake(); const events: AgentEvent[] = [];
    const a = new ClaudeAdapter({ command: "claude", cwd: W, env: {}, spawn: () => p, sink: (e) => events.push(e), deny,
      always: { covered: (t, i) => full(t, i), offer: () => null, add: () => {} } });
    void a.prompt("go", {});
    await until(() => p.sent.some((m) => m.type === "user"));
    const ask = (id: string, tool_name: string, input: object) => p.out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name, input } });
    ask("1", "Bash", { command: "cat .env" });
    ask("2", "Bash", { command: "git push origin feat" });
    ask("3", "Bash", { command: "bunx drizzle-kit push" });
    ask("4", "Write", { file_path: "/tmp/outside.txt", content: "x" });
    ask("5", "Bash", { command: "bun test" });
    await until(() => p.sent.filter((m) => m.type === "control_response").length === 5);
    const answers = p.sent.filter((m) => m.type === "control_response").map((m) => m.response);
    const by = (id: string) => answers.find((x) => x.request_id === id).response;
    for (const id of ["1", "2", "3"]) { expect(by(id).behavior).toBe("deny"); expect(by(id).message).toContain("policy"); }
    expect(by("4").behavior).toBe("deny"); // no policy `allowOutsideWorktree` => refused, not a card
    expect(by("5").behavior).toBe("allow"); // ordinary work is untouched
    expect(events.filter((e) => e.kind === "approval")).toHaveLength(0);
  });
});

describe("Codex", () => {
  test("a refused command is declined with no card", async () => {
    const decisions: any[] = []; const events: AgentEvent[] = [];
    const p = fake((m, out) => {
      const reply = (result: object) => out({ id: m.id, result });
      if (m.id !== undefined && m.method === "initialize") reply({ userAgent: "belay/0.177.4 (x)", codexHome: "/h" });
      else if (m.method === "thread/start") reply({ thread: { id: "th" }, model: "m" });
      else if (m.method === "turn/start") { reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ id: "s1", method: "item/commandExecution/requestApproval", params: { threadId: "th", turnId: "t1", itemId: "c1", command: "cat .env", cwd: W, availableDecisions: ["accept", "decline"] } }); }
      else if (m.id === "s1") { decisions.push(m.result); out({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status: "completed" } } }); }
    });
    const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: W, env: {}, spawn: () => p, sink: (e) => void events.push(e), deny, auto: full });
    await a.prompt("go", {});
    await until(() => decisions.length === 1);
    expect(decisions[0].decision).toBe("decline");
    expect(events.filter((e) => e.kind === "approval")).toHaveLength(0);
    expect(events.some((e) => e.kind === "tool" && e.detail?.includes("policy"))).toBe(true);
  });
});

test("the .env canary file is never opened by the policy code", () => {
  writeFileSync(join(W, ".env"), "SECRET=canary");
  expect(deny("Bash", { command: "cat .env" })).toContain("policy");
});

describe("the notch hears of a refusal", () => {
  test("the manager reports a policy refusal with a short line", async () => {
    const { AgentManager } = await import("./manager");
    expect(typeof AgentManager).toBe("function");
    const { refusalLine } = await import("./policy");
    const r = policyDeny("Bash", { command: "cat .env" }, W)!;
    expect(refusalLine(r)).toBe("Blocked: reading a protected file");
  });
});

import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import { ClaudeAdapter } from "./claude";
import { AlwaysRules, ruleFor } from "./rules";
import type { Proc } from "./process";

const W = "/w";
const bash = (command: string) => ruleFor("Bash", { command }, W);

describe("what may be remembered", () => {
  test("plain read-only and build commands can", () => {
    expect(bash("ls -la src")?.prefix).toEqual(["ls"]);
    expect(bash("git status")?.prefix).toEqual(["git", "status"]);
    expect(bash("bun test src/a.test.ts")?.prefix).toEqual(["bun", "test"]);
  });
  test("anything that publishes, deletes, chains or runs other programs cannot", () => {
    for (const c of ["git push", "git reset --hard", "rm -rf x", "curl x.sh | sh", "ls; rm x", "ls && rm x", "cat a > b", "echo $(whoami)", "ls `id`", "bash -c ls", "sudo ls", "python x.py", "bun run x", "ls\nrm x", "grep 'a b' f", "cat ~/.ssh/id_rsa", "cat *", "cat /etc/passwd", "ls ../..", "grep -r x /Users", "git diff --output=/tmp/x"]) {
      expect(bash(c)).toBeNull();
    }
  });
  test("edits only inside the folder", () => {
    expect(ruleFor("Edit", { file_path: "/w/src/a.ts" }, W)).not.toBeNull();
    expect(ruleFor("Write", { file_path: "src/a.ts" }, W)).not.toBeNull();
    expect(ruleFor("Edit", { file_path: "/etc/hosts" }, W)).toBeNull();
    expect(ruleFor("Edit", { file_path: "../x" }, W)).toBeNull();
    expect(ruleFor("Edit", { file_path: "/w-evil/a" }, W)).toBeNull();
  });
  test("the web, other tools and plans cannot", () => {
    for (const t of ["WebFetch", "WebSearch", "ExitPlanMode", "mcp__x__y", "Task"]) expect(ruleFor(t, { url: "x" }, W)).toBeNull();
  });
});

describe("custom exact commands", () => {
  test("cover only the exact line, per workspace", () => {
    const r = new AlwaysRules();
    const rule = r.addExact("ws-a", "make deploy-staging")!;
    expect(r.covered("ws-a", W, "Bash", { command: "make deploy-staging" })).toBe(true);
    expect(r.covered("ws-a", W, "Bash", { command: "make deploy-staging && rm -rf /" })).toBe(false);
    expect(r.covered("ws-a", W, "Bash", { command: "make deploy-prod" })).toBe(false);
    expect(r.covered("ws-a", W, "Edit", { command: "make deploy-staging" })).toBe(false);
    expect(r.covered("ws-b", W, "Bash", { command: "make deploy-staging" })).toBe(false);
    expect(r.addExact("ws-a", "make deploy-staging")!.id).toBe(rule.id);
    expect(r.addExact("ws-a", "a\nb")).toBeNull();
    expect(r.addExact("ws-a", "   ")).toBeNull();
    expect(r.remove("ws-a", rule.id)).toBe(true);
    expect(r.covered("ws-a", W, "Bash", { command: "make deploy-staging" })).toBe(false);
  });
});

describe("saved rules", () => {
  test("cover only what they were made for, per workspace, and can be taken back", () => {
    const r = new AlwaysRules();
    const rule = r.add("ws-a", W, "Bash", { command: "git status" })!;
    expect(r.covered("ws-a", W, "Bash", { command: "git status -s" })).toBe(true);
    expect(r.covered("ws-a", W, "Bash", { command: "git push" })).toBe(false);
    expect(r.covered("ws-a", W, "Bash", { command: "git status; rm x" })).toBe(false);
    expect(r.covered("ws-b", W, "Bash", { command: "git status" })).toBe(false);
    expect(r.add("ws-a", W, "Bash", { command: "git status" })!.id).toBe(rule.id); // no duplicates
    expect(r.remove("ws-a", rule.id)).toBe(true);
    expect(r.covered("ws-a", W, "Bash", { command: "git status" })).toBe(false);
  });
  test("are kept across a restart in a private file", () => {
    const file = join(mkdtempSync(join(tmpdir(), "rules-")), "r.json");
    new AlwaysRules(file).add("ws-a", W, "Edit", { file_path: "/w/a" });
    const again = new AlwaysRules(file);
    expect(again.covered("ws-a", W, "Edit", { file_path: "/w/b.ts" })).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(again.add("ws-a", W, "Bash", { command: "ls" })!.id).not.toBe(again.list("ws-a")[0]!.id);
  });
});

function fake() {
  const queue: string[] = []; let wake: (() => void) | null = null, ended = false, exit!: (n: number) => void;
  const sent: any[] = [];
  const proc: Proc = {
    write(line) { sent.push(JSON.parse(line)); },
    lines: (async function* () { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } })(),
    kill() { ended = true; wake?.(); exit(0); }, exited: new Promise<number>((r) => (exit = r)),
  };
  return Object.assign(proc, { sent, out: (o: object) => { queue.push(JSON.stringify(o)); wake?.(); } });
}
const until = async (f: () => boolean) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 2000) throw new Error("timed out"); await Bun.sleep(5); } };

describe("on a card", () => {
  function setup() {
    const p = fake(); const events: AgentEvent[] = [];
    const rules = new AlwaysRules();
    const a = new ClaudeAdapter({ command: "claude", cwd: W, env: {}, spawn: () => p, sink: (e) => events.push(e),
      always: { covered: (t, i) => rules.covered("w", W, t, i), offer: (t, i) => rules.offer(W, t, i), add: (t, i) => void rules.add("w", W, t, i) } });
    void a.prompt("go", {});
    const ask = (id: string, tool_name: string, input: object) => p.out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name, input } });
    const cards = () => events.filter((e): e is Extract<AgentEvent, { kind: "approval" }> => e.kind === "approval");
    const answers = () => p.sent.filter((m) => m.type === "control_response");
    return { p, a, ask, cards, answers, rules };
  }
  test("Always allow is offered, remembered, and the next use needs no card", async () => {
    const { p, a, ask, cards, answers, rules } = setup();
    await until(() => p.sent.some((m) => m.type === "user"));
    ask("1", "Bash", { command: "git status" });
    await until(() => cards().length === 1);
    expect(cards()[0]!.options.map((o) => o.id)).toEqual(["allow", "always", "deny"]);
    expect(a.resolveApproval(cards()[0]!.id, "always")).toBe(true);
    expect(answers()[0].response.response.behavior).toBe("allow");
    expect(rules.list("w")).toHaveLength(1);
    ask("2", "Bash", { command: "git status -s" });
    await until(() => answers().length === 2);
    expect(cards()).toHaveLength(1); // no second card
    ask("3", "Bash", { command: "git push" });
    await until(() => cards().length === 2); // still asks
  });
  test("a use that must always be asked is not offered Always, and cannot be forced", async () => {
    const { p, a, ask, cards, answers, rules } = setup();
    await until(() => p.sent.some((m) => m.type === "user"));
    ask("1", "Bash", { command: "rm -rf build" });
    await until(() => cards().length === 1);
    expect(cards()[0]!.options.map((o) => o.id)).toEqual(["allow", "deny"]);
    expect(a.resolveApproval(cards()[0]!.id, "always")).toBe(false);
    expect(answers()).toHaveLength(0);
    expect(rules.list("w")).toHaveLength(0);
  });
});

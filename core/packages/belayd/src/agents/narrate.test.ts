import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "@belay/protocol";
import { Narrator, narrate } from "./narrate";

const tool = (id: string, title: string, status: "running" | "done" | "failed" = "running", detail?: string): AgentEvent => ({ kind: "tool", id, title, status, ...(detail ? { detail } : {}) });
const done = (id: string): AgentEvent => ({ kind: "tool", id, title: "", status: "done" });

describe("narrate: one plain sentence from recent tool events", () => {
  const table: [string, AgentEvent[], string | null][] = [
    ["nothing yet says nothing", [], null],
    ["one read", [tool("1", "Read src/a.ts")], "reading a file"],
    ["three reads in a row are counted", [tool("1", "Read a.ts"), tool("2", "Read b.ts"), tool("3", "Read c.ts")], "reading 3 files"],
    ["reads that finished still count as the run", [tool("1", "Read a.ts"), done("1"), tool("2", "Read b.ts"), done("2")], "reading 2 files"],
    ["the same file twice is still one tool call each", [tool("1", "Read a.ts"), tool("1", "Read a.ts", "done")], "reading a file"],
    ["edits", [tool("1", "Edited a.ts"), tool("2", "Wrote b.ts")], "editing 2 files"],
    ["tests, whatever the runner", [tool("1", "Ran bun test")], "running the tests"],
    ["tests: pytest", [tool("1", "Ran pytest -x tests/")], "running the tests"],
    ["tests: swift test", [tool("1", "Ran swift test --filter A")], "running the tests"],
    ["tests: cargo and go and npm", [tool("1", "Ran cargo test")], "running the tests"],
    ["build", [tool("1", "Ran swift build")], "building the project"],
    ["typecheck is a check, not a build", [tool("1", "Ran tsc --noEmit")], "checking the types"],
    ["install", [tool("1", "Ran npm install")], "installing packages"],
    ["git", [tool("1", "Ran git status")], "checking the git state"],
    ["any other command", [tool("1", "Ran ls -la")], "running a command"],
    ["search the code", [tool("1", "Searched TODO")], "searching the code"],
    ["search the web", [tool("1", "Searched the web for swift testing")], "searching the web"],
    ["browse", [tool("1", "Browsed https://example.com/x")], "reading a web page"],
    ["a sub-agent", [tool("1", "Started a sub-agent: review")], "handing a piece to a helper"],
    ["a connector", [tool("1", "Connector slack: post (untrusted)")], "asking a connected app"],
    ["something unknown", [tool("1", "Used Mystery")], "working on the next step"],
    ["the latest kind wins; an earlier different kind is not mixed in", [tool("1", "Read a.ts"), tool("2", "Read b.ts"), tool("3", "Ran bun test")], "running the tests"],
    ["a run is only the trailing same-kind tools", [tool("1", "Read a.ts"), tool("2", "Ran bun test"), tool("3", "Read b.ts")], "reading a file"],
    ["thinking after tools", [tool("1", "Read a.ts"), { kind: "thought", text: "hmm" }], "thinking it through"],
    ["writing the answer after tools", [tool("1", "Read a.ts"), { kind: "text", text: "Here" }], "writing the answer"],
    ["waiting for you beats everything", [tool("1", "Ran bun test"), { kind: "approval", id: "a", title: "Run rm", detail: null, options: [{ id: "allow", label: "Allow", allow: true }] }], "waiting for your answer"],
    ["once answered it goes back to the work", [{ kind: "approval", id: "a", title: "x", detail: null, options: [{ id: "allow", label: "Allow", allow: true }] }, { kind: "approval.resolved", id: "a", allowed: true }, tool("1", "Ran bun test")], "running the tests"],
    ["a new turn starts clean", [tool("1", "Read a.ts"), { kind: "done", reason: "end", message: null }], null],
    ["compacting", [{ kind: "compacted" }], "tidying up its memory of the chat"],
  ];
  for (const [name, events, want] of table) test(name, () => expect(narrate(events)).toBe(want));

  test("it never carries file names, commands, output or secrets", () => {
    const evs = [tool("1", "Ran curl -H 'Authorization: Bearer sk-SECRET123' https://x.test/token.txt", "done", "output: password=hunter2"), tool("2", "Read /Users/me/.ssh/id_rsa", "done", "-----BEGIN PRIVATE KEY-----")];
    for (let i = 0; i <= evs.length; i++) {
      const s = narrate(evs.slice(0, i)) ?? "";
      for (const bad of ["sk-", "SECRET", "hunter2", "id_rsa", "curl", "/Users", "PRIVATE", "token.txt"]) expect(s).not.toContain(bad);
    }
  });
});

/** A clock and a timer list the test drives by hand. */
function rig(intervalMs = 1000) {
  let now = 0;
  const timers: { at: number; fn: () => void; dead: boolean }[] = [];
  const out: [string, string][] = [];
  const n = new Narrator({ emit: (ws, text) => out.push([ws, text]), now: () => now, intervalMs, after: (ms, fn) => { const t = { at: now + ms, fn, dead: false }; timers.push(t); return () => { t.dead = true; }; } });
  const advance = (ms: number) => { now += ms; for (const t of timers.filter((x) => !x.dead && x.at <= now)) { t.dead = true; t.fn(); } };
  return { n, out, advance, at: () => now };
}

describe("Narrator: at most one line a second, only when it changes", () => {
  test("the first line goes at once; changes inside the second wait and only the newest is sent", () => {
    const { n, out, advance } = rig();
    n.event("w", tool("1", "Read a.ts"));
    expect(out).toEqual([["w", "reading a file"]]);
    advance(100); n.event("w", tool("2", "Read b.ts"));
    advance(100); n.event("w", tool("3", "Read c.ts"));
    advance(100); n.event("w", tool("4", "Ran bun test"));
    expect(out).toHaveLength(1);
    advance(800);
    expect(out).toEqual([["w", "reading a file"], ["w", "running the tests"]]);
  });
  test("the same sentence is not sent twice", () => {
    const { n, out, advance } = rig();
    n.event("w", tool("1", "Ran bun test")); advance(1500);
    n.event("w", tool("2", "Ran pytest")); advance(1500);
    expect(out).toHaveLength(1);
  });
  test("never more than one per second over a long burst", () => {
    const { n, out, advance } = rig();
    const kinds = ["Read a", "Ran bun test", "Edited b", "Searched x", "Ran git status"];
    const stamps: number[] = [];
    const orig = out.push.bind(out);
    out.push = (...a: [string, string][]) => { stamps.push(0); return orig(...a); };
    let t = 0;
    for (let i = 0; i < 100; i++) { n.event("w", tool(String(i), kinds[i % kinds.length]!)); advance(50); t += 50; }
    advance(2000);
    expect(out.length).toBeLessThanOrEqual(Math.ceil(t / 1000) + 2);
    expect(out.length).toBeGreaterThan(1);
  });
  test("threads are separate", () => {
    const { n, out } = rig();
    n.event("a", tool("1", "Read x")); n.event("b", tool("1", "Ran bun test"));
    expect(out).toEqual([["a", "reading a file"], ["b", "running the tests"]]);
  });
  test("the end of a turn cancels the pending line and the next turn starts fresh", () => {
    const { n, out, advance } = rig();
    n.event("w", tool("1", "Read a.ts"));
    advance(10); n.event("w", tool("2", "Ran bun test"));
    n.event("w", { kind: "done", reason: "end", message: null });
    advance(2000);
    expect(out).toEqual([["w", "reading a file"]]);
    n.event("w", tool("3", "Read z"));
    expect(out.at(-1)).toEqual(["w", "reading a file"]);
  });
  test("close drops every timer", () => {
    const { n, out, advance } = rig();
    n.event("w", tool("1", "Read a.ts")); advance(10); n.event("w", tool("2", "Ran bun test"));
    n.close(); advance(2000);
    expect(out).toHaveLength(1);
  });
});

describe("through the manager", () => {
  test("a turn with a read and a test run pushes plain narration lines, none carrying the work", async () => {
    const { AgentManager } = await import("./manager");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "narr-"));
    const pushed: [string, AgentEvent][] = [];
    let wake: (() => void) | null = null, ended = false, resolveExit!: (n: number) => void;
    const queue: string[] = [];
    const exited = new Promise<number>((r) => (resolveExit = r));
    const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
    async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
    const proc = {
      lines: lines(), exited, kill() { ended = true; wake?.(); resolveExit(0); },
      write(line: string) {
        const m = JSON.parse(line);
        if (m.type !== "user") return;
        out({ type: "system", subtype: "init", session_id: "s", permissionMode: "default", model: "m" });
        out({ type: "assistant", message: { id: "1", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: `${dir}/secret-plan.txt` } }] } });
        out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "TOP-SECRET-CONTENT" }] } });
        out({ type: "assistant", message: { id: "2", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "bun test" } }] } });
        setTimeout(() => out({ type: "result", subtype: "success", is_error: false, result: "ok" }), 1200);
      },
    };
    const m = new AgentManager({
      workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null),
      engine: async (id) => ({ id: id as any, name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true }),
      push: (ws, e) => pushed.push([ws, e]), env: { PATH: "/usr/bin", USER: "u" }, home: "/h", spawn: () => proc as any,
    });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "go" });
    const t0 = Date.now();
    while (!pushed.some(([, e]) => e.kind === "done") && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 10));
    const lines_ = pushed.filter(([, e]) => e.kind === "narration").map(([, e]) => (e as any).text as string);
    expect(lines_).toEqual(["reading a file", "running the tests"]);
    for (const l of lines_) { expect(l).not.toContain("secret"); expect(l).not.toContain("SECRET"); }
    m.closeAll();
  });
});

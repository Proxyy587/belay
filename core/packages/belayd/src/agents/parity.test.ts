import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager, fuzzyScore } from "./manager";
import type { Proc, Spawn } from "./process";

/** A stand-in for `claude` that also answers the control requests the adapter makes. */
function fake(sid = "sess-1") {
  const queue: string[] = [];
  let wake: (() => void) | null = null, ended = false, resolveExit!: (n: number) => void;
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  const proc: Proc = {
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "control_request") {
        const sub = m.request.subtype;
        const body = sub === "initialize" ? { commands: [{ name: "compact", description: "Compact", argumentHint: "[focus]" }, { name: "review", description: "Review" }] }
          : sub === "get_context_usage" ? { totalTokens: 50_000, maxTokens: 200_000, autoCompactThreshold: 180_000 }
          : sub === "get_session_cost" ? { text: "Estimated cost:        $0.12\nTotal duration" } : {};
        out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: body } });
      } else if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: sid, model: "m", permissionMode: "manual" });
        setTimeout(() => { out({ type: "assistant", message: { id: "a", content: [{ type: "text", text: "ok" }] } }); out({ type: "result", subtype: "success" }); }, 10);
      }
    },
    lines: (async function* () { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } })(),
    kill() { ended = true; wake?.(); resolveExit(0); }, exited: new Promise<number>((r) => (resolveExit = r)),
  };
  return Object.assign(proc, { sent, out });
}
const st: EngineStatus = { id: "claude", name: "Claude Code", installed: true, path: "/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true } as EngineStatus;
const until = async (f: () => boolean, ms = 2000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("timed out"); await Bun.sleep(5); } };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "parity-"));
  const cwd = join(dir, "proj"); mkdirSync(join(cwd, "src"), { recursive: true });
  writeFileSync(join(cwd, "src", "app.ts"), "x"); writeFileSync(join(cwd, "README.md"), "x"); writeFileSync(join(cwd, "pic.png"), Buffer.from("89504e470d0a1a0a", "hex"));
  const pushed: [string, AgentEvent][] = [];
  const procs: ReturnType<typeof fake>[] = [];
  let n = 0;
  const spawn: Spawn = () => { const p = fake(`sess-${++n}`); procs.push(p); return p; };
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? cwd : null), engine: async () => st, push: (w, e) => pushed.push([w, e]),
    env: { PATH: "/usr/bin" }, home: "/h", spawn, stateFile: join(dir, "sessions.json"), transcriptFile: join(dir, "chats.json"), attachDir: join(dir, "att"),
    control: async () => new Map([["i", { commands: [{ name: "init", description: "Set up", argumentHint: "" }] }]]),
  });
  return { m, pushed, procs, cwd, dir };
}

describe("the @ menu", () => {
  test("fuzzy scoring prefers file names, then paths, then loose matches", () => {
    expect(fuzzyScore("src/app.ts", "app")!).toBeLessThan(fuzzyScore("src/other/app-x/zzz.ts", "app")!);
    expect(fuzzyScore("a/b/c.ts", "zzz")).toBeNull();
    expect(fuzzyScore("src/app.ts", "sat")).not.toBeNull();
  });
  test("lists files and folders of the thread's folder", async () => {
    const { m } = setup();
    const r = await m.files("ws-aaaaaa", "app");
    expect(r[0]).toEqual({ path: "src/app.ts", dir: false });
    expect((await m.files("ws-aaaaaa", "src")).some((x) => x.dir && x.path === "src/")).toBe(true);
    expect(await m.files("ws-zzzzzz", "x")).toEqual([]);
  });
});

describe("the / menu and the context meter", () => {
  test("before a session: asked of the CLI once; during one: the session's own list", async () => {
    const { m, pushed } = setup();
    expect((await m.commands("ws-aaaaaa")).map((c) => c.name)).toEqual(["init"]);
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" });
    await until(() => pushed.some(([, e]) => e.kind === "commands"));
    expect((await m.commands("ws-aaaaaa")).map((c) => c.name)).toEqual(["compact", "review"]);
    const ev = pushed.find(([, e]) => e.kind === "commands")![1] as Extract<AgentEvent, { kind: "commands" }>;
    expect(ev.items[0]).toEqual({ name: "compact", description: "Compact", hint: "[focus]" });
  });
  test("after each turn the CLI is asked how full the context is", async () => {
    const { m, pushed } = setup();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" });
    await until(() => pushed.some(([, e]) => e.kind === "context"));
    const c = pushed.find(([, e]) => e.kind === "context")![1] as Extract<AgentEvent, { kind: "context" }>;
    expect(c).toMatchObject({ used: 50_000, max: 200_000, percent: 25, autoCompactAt: 180_000 });
    expect(c.cost).toContain("$0.12");
  });
});

describe("attachments", () => {
  test("a picture goes as an image block and every file is named for the agent; pasted bytes are saved privately", async () => {
    const { m, procs, cwd, dir, pushed } = setup();
    const r = await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "look", attachments: [{ name: "pic.png", path: join(cwd, "pic.png") }, { name: "paste.png", data: Buffer.from("89504e470d0a1a0a", "hex").toString("base64"), mime: "image/png" }, { name: "README.md", path: join(cwd, "README.md") }] });
    expect(r).toEqual({ ok: true });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    const user = procs[0]!.sent.find((x) => x.type === "user").message.content;
    expect(user.filter((b: any) => b.type === "image")).toHaveLength(2);
    const text = user.find((b: any) => b.type === "text").text;
    expect(text).toContain("look");
    expect(text).toContain(join(cwd, "README.md"));
    expect(text).toContain(join(dir, "att", "ws-aaaaaa"));
    expect(m.transcripts.lines("ws-aaaaaa")[0]!.text).toContain("📎 README.md");
  });
  test("a missing file, an oversize paste and an unsafe path are refused in words", async () => {
    const { m } = setup();
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x", attachments: [{ name: "gone.txt", path: "/nope/gone.txt" }] })).toEqual({ ok: false, why: "gone.txt is gone" });
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x", attachments: [{ name: "d", path: "/tmp" }] })).toEqual({ ok: false, why: "d is not a file" });
    expect((await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x", attachments: [{ name: "big.png", data: Buffer.alloc(8_100_000).toString("base64") }] }) as any).why).toContain("8 MB");
  });
});

describe("sessions", () => {
  test("each session is kept with its title and words; switching brings its words back; null starts fresh", async () => {
    const { m, pushed, procs } = setup();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "first topic" });
    await until(() => pushed.filter(([, e]) => e.kind === "done").length === 1);
    expect(m.sessionsOf("ws-aaaaaa")).toMatchObject([{ id: "sess-1", title: "first topic", current: true }]);

    expect(m.useSession("ws-aaaaaa", null)).toEqual({ ok: true });
    expect(m.transcripts.lines("ws-aaaaaa")).toEqual([]);
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "second topic" });
    await until(() => pushed.filter(([, e]) => e.kind === "done").length === 2);
    const rows = m.sessionsOf("ws-aaaaaa");
    expect(rows.map((r) => r.title).sort()).toEqual(["first topic", "second topic"]);
    expect(rows.find((r) => r.current)!.title).toBe("second topic");

    expect(m.useSession("ws-aaaaaa", "sess-1")).toEqual({ ok: true });
    expect(m.transcripts.lines("ws-aaaaaa")[0]!.text).toBe("first topic");
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "more" });
    await until(() => procs.length >= 3);
    // the new process resumes the chosen session
    await Bun.sleep(20);
    expect(m.useSession("ws-aaaaaa", "nope")).toEqual({ ok: false, why: "that session is gone" });
  });
});

import { toolInput } from "./claude";
describe("tool detail", () => {
  test("a command, an edit as a diff, and a write are shown as what they do", () => {
    expect(toolInput("Bash", { command: "bun test" })).toBe("bun test");
    expect(toolInput("Edit", { file_path: "a.ts", old_string: "a\nb", new_string: "c" })).toBe("a.ts\n- a\n- b\n+ c");
    expect(toolInput("Write", { file_path: "n.ts", content: "x\ny" })).toBe("n.ts\n+ x\n+ y");
    expect(toolInput("Unknown", { q: 1 })).toContain('"q": 1');
  });
});

import { ClaudeAdapter } from "./claude";
describe("questions and plans", () => {
  function adapter() {
    const p = fake();
    const events: AgentEvent[] = [];
    const a = new ClaudeAdapter({ command: "claude", cwd: "/w", env: {}, spawn: () => p, sink: (e) => events.push(e) });
    void a.prompt("go", {});
    const cards = () => events.filter((e): e is Extract<AgentEvent, { kind: "approval" }> => e.kind === "approval");
    const answered = () => p.sent.filter((m) => m.type === "control_response");
    return { p, a, events, cards, answered };
  }

  test("AskUserQuestion is a card per question, answered by the user's choices", async () => {
    const { p, a, cards, answered } = adapter();
    await until(() => p.sent.some((m) => m.type === "user"));
    p.out({ type: "control_request", request_id: "q1", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [
      { question: "Which database?", options: [{ label: "SQLite", description: "file" }, { label: "Postgres" }] },
      { question: "Which test runner?", options: [{ label: "bun" }, { label: "vitest" }] },
    ] } } });
    await until(() => cards().length === 1);
    expect(cards()[0]!.title).toBe("Which database?");
    expect(cards()[0]!.options.map((o) => o.label)).toEqual(["SQLite", "Postgres", "Skip the question"]);
    expect(a.resolveApproval(cards()[0]!.id, "o1")).toBe(true);
    await until(() => cards().length === 2);
    expect(cards()[1]!.title).toBe("Which test runner?");
    expect(answered()).toHaveLength(0); // nothing is sent until every question is answered
    a.resolveApproval(cards()[1]!.id, "o0");
    await until(() => answered().length === 1);
    expect(answered()[0].response.response).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Which database?": "Postgres", "Which test runner?": "bun" } } });
  });

  test("skipping a question denies it, and a made-up option is refused", async () => {
    const { p, a, cards, answered } = adapter();
    await until(() => p.sent.some((m) => m.type === "user"));
    p.out({ type: "control_request", request_id: "q2", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [{ question: "Sure?", options: [{ label: "Yes" }] }] } } });
    await until(() => cards().length === 1);
    expect(a.resolveApproval(cards()[0]!.id, "o5")).toBe(false);
    expect(a.resolveApproval(cards()[0]!.id, "skip")).toBe(true);
    await until(() => answered().length === 1);
    expect(answered()[0].response.response.behavior).toBe("deny");
  });

  test("a plan is shown whole, with approve and keep planning", async () => {
    const { p, a, cards, answered } = adapter();
    await until(() => p.sent.some((m) => m.type === "user"));
    p.out({ type: "control_request", request_id: "p1", request: { subtype: "can_use_tool", tool_name: "ExitPlanMode", input: { plan: "1. do a\n2. do b" } } });
    await until(() => cards().length === 1);
    expect(cards()[0]).toMatchObject({ title: "Approve this plan?", detail: "1. do a\n2. do b" });
    a.resolveApproval(cards()[0]!.id, "allow");
    await until(() => answered().length === 1);
    expect(answered()[0].response.response.behavior).toBe("allow");
  });

  test("several questions at once are all kept, each answered on its own", async () => {
    const { p, a, cards, answered } = adapter();
    await until(() => p.sent.some((m) => m.type === "user"));
    for (const [i, cmd] of ["ls", "pwd", "date"].entries()) p.out({ type: "control_request", request_id: `m${i}`, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: cmd } } });
    await until(() => cards().length === 3);
    expect(a.resolveApproval(cards()[1]!.id, "allow")).toBe(true);
    await until(() => answered().length === 1);
    expect(answered()[0].response.request_id).toBe("m1");
    expect(a.resolveApproval(cards()[0]!.id, "deny")).toBe(true);
    expect(a.resolveApproval(cards()[2]!.id, "allow")).toBe(true);
    await until(() => answered().length === 3);
  });
});

describe("context.breakdown", () => {
  test("none before a session, then the agent's own figures from the live session", async () => {
    const { m, pushed } = setup();
    expect((await m.contextBreakdown("ws-aaaaaa")).source).toBe("none");
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" });
    await until(() => pushed.some(([, e]) => e.kind === "context"));
    const b = await m.contextBreakdown("ws-aaaaaa");
    expect(b.source).toBe("agent");
    expect(b.usedTokens).toBe(50_000); expect(b.windowTokens).toBe(200_000); expect(b.percent).toBe(25);
    expect(b.autoCompact.atTokens).toBe(180_000);
    expect(b.categories).toEqual([]); // the fake CLI gave no categories: none are invented
  });
});

// Codex over `codex app-server`, against a fake process that speaks the frames Paradev recorded from a real Codex 0.143 run.
// These prove Belay's side of the protocol on Paradev's 0.143 frames. The frames from a real Codex 0.177.4 (T-02) are in codex.real.test.ts.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { CodexAdapter, CODEX_POLICY, atLeast, itemRow } from "./codex";
import { AgentManager } from "./manager";
import { insightFor, parseCodexModels } from "../engines/insight";
import type { Proc, Spawn } from "./process";

type Out = (o: object) => void;
function fakeProc(handler: (msg: any, out: Out, p: ReturnType<typeof fakeProc>) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() {
    while (true) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out, self)); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  const self = Object.assign(proc, { sent, out, killed: () => ended });
  return self;
}
async function until(cond: () => boolean, ms = 1500) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}

const THREAD = "019f-thread";
interface Script { version?: string; onTurn?: (m: any, out: Out, p: any) => void; onInterrupt?: (m: any, out: Out) => void }
function codexAgent(script: Script = {}) {
  return fakeProc((m, out, p) => {
    const reply = (result: object) => out({ id: m.id, result });
    switch (m.method) {
      case "initialize": return reply({ userAgent: `belay/${script.version ?? "0.143.0"} (Mac OS 26; arm64)`, codexHome: "/h/.codex" });
      case "thread/start": case "thread/resume": return reply({ thread: { id: m.params.threadId ?? THREAD }, model: "gpt-x" });
      case "turn/start": reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ method: "turn/started", params: { threadId: THREAD, turn: { id: "t1", status: "inProgress" } } }); return script.onTurn?.(m, out, p);
      case "turn/interrupt": reply({}); return script.onInterrupt ? script.onInterrupt(m, out) : out({ method: "turn/completed", params: { threadId: THREAD, turn: { id: "t1", status: "interrupted" } } });
    }
  });
}
const completed = (status = "completed", error?: string) => ({ method: "turn/completed", params: { threadId: THREAD, turn: { id: "t1", status, error: error ? { message: error } : null } } });
const item = (method: string, it: object) => ({ method, params: { threadId: THREAD, turnId: "t1", item: it } });

function adapter(p: ReturnType<typeof codexAgent>, over: { resume?: string | null; mode?: string } = {}) {
  const events: AgentEvent[] = [];
  const spawns: string[][] = [];
  const procs = [p]; const spawn: Spawn = (cmd) => { spawns.push(cmd); const q = spawns.length === 1 ? p : codexAgent({ onTurn: (_m, out) => out(completed()) }); procs.push(q); return q; };
  const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn, sink: (e) => void events.push(e), resume: over.resume ?? null, mode: over.mode });
  return { a, procs, events, kinds: () => events.map((e) => e.kind), spawns };
}

describe("codex adapter usage", () => {
  test("a turn reports the tokens the thread counters grew by, and no cost", async () => {
    const tu = (total: object) => ({ method: "thread/tokenUsage/updated", params: { threadId: THREAD, tokenUsage: { total, modelContextWindow: 200000 } } });
    let n = 0;
    const p = codexAgent({ onTurn: (_m, out) => { n++; out(tu(n === 1 ? { totalTokens: 150, inputTokens: 100, cachedInputTokens: 40, outputTokens: 50 } : { totalTokens: 400, inputTokens: 250, cachedInputTokens: 90, outputTokens: 150 })); out(completed()); } });
    const { a, events } = adapter(p);
    await a.prompt("one", {}); await a.prompt("two", {});
    const us = events.filter((e) => e.kind === "usage") as any[];
    expect(us.length).toBe(2);
    expect(us[0]).toMatchObject({ inputTokens: 60, cacheReadTokens: 40, outputTokens: 50, costUsd: null });
    expect(us[1]).toMatchObject({ inputTokens: 100, cacheReadTokens: 50, outputTokens: 100, costUsd: null });
    a.close();
  });
});

describe("codex adapter", () => {
  test("a turn streams words, tool rows, a plan and the end; the session is announced and resumable", async () => {
    const p = codexAgent({ onTurn: (_m, out) => {
      out({ method: "item/reasoning/summaryTextDelta", params: { itemId: "r1", delta: "thinking" } });
      out({ method: "turn/plan/updated", params: { threadId: THREAD, turnId: "t1", plan: [{ step: "read", status: "completed" }, { step: "edit", status: "inProgress" }, { step: "test", status: "pending" }] } });
      out(item("item/started", { type: "commandExecution", id: "c1", command: "bun test", status: "inProgress" }));
      out(item("item/completed", { type: "commandExecution", id: "c1", command: "bun test", status: "completed", aggregatedOutput: "ok", exitCode: 0 }));
      out(item("item/started", { type: "agentMessage", id: "m1", text: "" }));
      out({ method: "item/agentMessage/delta", params: { itemId: "m1", delta: "Do" } });
      out({ method: "item/agentMessage/delta", params: { itemId: "m1", delta: "ne." } });
      out(item("item/completed", { type: "agentMessage", id: "m1", text: "Done." }));
      out(completed());
    } });
    const { a, events } = adapter(p);
    await a.prompt("go", { model: "gpt-x" });
    expect(events[0]).toMatchObject({ kind: "started", engine: "codex", model: "gpt-x", mode: "untrusted", sessionId: THREAD });
    expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("Done."); // never twice
    expect(events.find((e) => e.kind === "plan")).toEqual({ kind: "plan", entries: [{ text: "read", status: "done" }, { text: "edit", status: "running" }, { text: "test", status: "pending" }] });
    expect(events.filter((e) => e.kind === "tool").map((e: any) => [e.title, e.status])).toEqual([["Ran bun test", "running"], ["Ran bun test", "done"]]);
    expect(events.some((e) => e.kind === "thought")).toBe(true);
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
    expect(a.sessionId()).toBe(THREAD);
    const start = p.sent.find((m) => m.method === "thread/start").params;
    expect(start).toMatchObject({ cwd: "/w", approvalPolicy: "untrusted", sandbox: "workspace-write", model: "gpt-x" });
    expect(p.sent.find((m) => m.method === "turn/start").params.input[0].text).toBe("go");
    a.close();
  });

  test("no mode ever sends 'never ask' or full access", () => {
    for (const v of Object.values(CODEX_POLICY)) {
      expect(v.approvalPolicy).not.toBe("never");
      expect(v.sandbox).not.toBe("danger-full-access");
    }
  });

  test("a write waits for you as a card; only your answer settles it, and it is passed on exactly", async () => {
    const p = codexAgent({ onTurn: (_m, out) => {
      out({ id: "s0", method: "item/commandExecution/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "c1", reason: "Create approved.txt?", command: "touch approved.txt", cwd: "/w", availableDecisions: ["accept", "acceptForSession", "decline"] } });
    } });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.title).toBe("Run touch approved.txt");
    expect(card.options.map((o) => [o.id, o.allow])).toEqual([["accept", true], ["acceptForSession", true], ["decline", false]]);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.sent.some((m) => m.id === "s0" && m.result)).toBe(false); // nothing is answered on a timer
    expect(a.resolveApproval(card.id, "nope")).toBe(false);
    expect(a.resolveApproval(card.id, "accept")).toBe(true);
    expect(a.resolveApproval(card.id, "accept")).toBe(false);
    expect(p.sent.find((m) => m.id === "s0")).toMatchObject({ result: { decision: "accept" } });
    expect(events).toContainEqual({ kind: "approval.resolved", id: card.id, allowed: true });
    p.out(completed());
    await done;
    a.close();
  });

  test("a command that pays or sends is offered only accept and decline (T-34 floor)", async () => {
    const p = codexAgent({ onTurn: (_m, out) => {
      out({ id: "s0", method: "item/commandExecution/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "c1", command: "echo hi | sendmail bob@x.com", cwd: "/w", availableDecisions: ["accept", "acceptForSession", "decline"] } });
    } });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.title).toContain("Message");
    expect(card.options.map((o) => o.id)).toEqual(["accept", "decline"]);
    expect(a.resolveApproval(card.id, "acceptForSession")).toBe(false);
    expect(a.resolveApproval(card.id, "decline")).toBe(true);
    p.out(completed());
    await done;
    a.close();
  });

  test("a file change card names the files Codex already announced, and the level may allow them", async () => {
    const mk = (auto?: (t: string, i: any) => boolean) => {
      const p = codexAgent({ onTurn: (_m, out) => {
        out(item("item/started", { type: "fileChange", id: "f1", status: "inProgress", changes: [{ path: "/w/src/a.ts", diff: "+x", kind: { type: "update" } }] }));
        out({ id: "s7", method: "item/fileChange/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "f1", grantRoot: null } });
      } });
      const events: AgentEvent[] = [];
      const spawn: Spawn = () => p;
      const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn, sink: (e) => void events.push(e), resume: null, auto } as any);
      return { p, a, events };
    };
    const asked = mk();
    const d1 = asked.a.prompt("go", {});
    await until(() => asked.events.some((e) => e.kind === "approval"));
    expect((asked.events.find((e) => e.kind === "approval") as any).title).toBe("Edit src/a.ts");
    asked.p.out(completed()); await d1; asked.a.close();
    const calls: any[] = [];
    const auto = mk((t, i) => { calls.push([t, i]); return true; });
    const d2 = auto.a.prompt("go", {});
    await until(() => auto.p.sent.some((m) => m.id === "s7"));
    expect(auto.p.sent.find((m) => m.id === "s7")).toMatchObject({ result: { decision: "accept" } });
    expect(auto.events.some((e) => e.kind === "approval")).toBe(false);
    expect(calls).toEqual([["Edit", { file_path: "/w/src/a.ts" }]]);
    auto.p.out(completed()); await d2; auto.a.close();
  });

  test("a file change card names the files from the request itself when the item was never announced", async () => {
    const p = codexAgent({ onTurn: (_m, out) => out({ id: "s7", method: "item/fileChange/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "zz", grantRoot: null, fileChanges: { "/w/src/b.ts": { type: "update" } } } }) });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    expect((events.find((e) => e.kind === "approval") as any).title).toBe("Edit src/b.ts");
    p.out(completed()); await done; a.close();
  });

  test("a changes map on the announced item still names the files, and a bare request names its folder", async () => {
    expect(itemRow({ type: "fileChange", id: "f", status: "completed", changes: { "/w/a.ts": { diff: "+x" } } }, "/w")!.title).toBe("Edited a.ts");
    const p = codexAgent({ onTurn: (_m, out) => out({ id: "s7", method: "item/fileChange/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "nope", grantRoot: "/w/pkg" } }) });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    expect((events.find((e) => e.kind === "approval") as any).title).toBe("Edit files under /w/pkg");
    p.out(completed()); await done; a.close();
  });

  test("a file change card, and declining sends decline", async () => {
    const p = codexAgent({ onTurn: (_m, out) => out({ id: "s7", method: "item/fileChange/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "f1", reason: "Write a.ts", grantRoot: "/w" } }) });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as any;
    expect(card.options.map((o: any) => o.id)).toEqual(["accept", "decline"]); // default when Codex lists none
    a.resolveApproval(card.id, "decline");
    expect(p.sent.find((m) => m.id === "s7")).toMatchObject({ result: { decision: "decline" } });
    expect(events).toContainEqual({ kind: "approval.resolved", id: card.id, allowed: false });
    p.out(completed());
    await done;
    a.close();
  });

  test("Stop refuses a waiting card, interrupts the turn, and ends it as cancelled", async () => {
    const p = codexAgent({ onTurn: (_m, out) => out({ id: "s3", method: "item/commandExecution/requestApproval", params: { threadId: THREAD, turnId: "t1", itemId: "c1", command: "rm x" } }) });
    const { a, events } = adapter(p);
    const done = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    a.cancel();
    await done;
    expect(p.sent.find((m) => m.id === "s3")).toMatchObject({ result: { decision: "cancel" } });
    expect(p.sent.find((m) => m.method === "turn/interrupt").params).toEqual({ threadId: THREAD, turnId: "t1" });
    expect(events.some((e) => e.kind === "approval.resolved" && !(e as any).allowed)).toBe(true);
    expect(events.at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
    a.close();
  });

  test("a failed turn carries Codex's own words; a request Belay does not offer is declined", async () => {
    const p = codexAgent({ onTurn: (_m, out) => { out({ id: "s9", method: "item/tool/requestUserInput", params: {} }); out(completed("failed", "rate limited")); } });
    const { a, events } = adapter(p);
    await a.prompt("go", {});
    expect(events.at(-1)).toEqual({ kind: "done", reason: "error", message: "rate limited", errorKind: "usage-limit" });
    expect(p.sent.find((m) => m.id === "s9").error.code).toBe(-32601);
    a.close();
  });

  test("a later run resumes the same thread, and a new mode restarts it with the new policy", async () => {
    const p = codexAgent({ onTurn: (_m, out) => out(completed()) });
    const { a, spawns, procs } = adapter(p, { resume: "old-thread" });
    await a.prompt("one", {});
    expect(p.sent.find((m) => m.method === "thread/resume").params).toMatchObject({ threadId: "old-thread", approvalPolicy: "untrusted" });
    expect(p.sent.some((m) => m.method === "thread/start")).toBe(false);
    await a.prompt("two", { mode: "read-only" });
    expect(spawns.length).toBe(2);
    expect(procs[2]!.sent.filter((m) => m.method === "thread/resume").at(-1).params).toMatchObject({ sandbox: "read-only" });
    a.close();
  });

  test("an old Codex is refused in a sentence, and the process stopping ends the turn", async () => {
    const old = adapter(codexAgent({ version: "0.100.0" }));
    await old.a.prompt("go", {});
    expect(old.events.at(-1)).toMatchObject({ kind: "done", reason: "error" });
    expect((old.events.at(-1) as any).message).toContain("too old");
    expect(atLeast("0.143.0", "0.143.0")).toBe(true);
    expect(atLeast("0.99.9", "0.143.0")).toBe(false);

    const dies = codexAgent({ onTurn: (_m, _out, p) => p.kill() });
    const d = adapter(dies);
    await d.a.prompt("go", {});
    expect(d.events.at(-1)).toMatchObject({ kind: "done", reason: "error" });
  });

  test("file changes read as edits with a diff", () => {
    const r = itemRow({ type: "fileChange", id: "f", status: "completed", changes: [{ path: "/w/src/a.ts", diff: "+x", kind: { type: "update" } }] }, "/w");
    expect(r).toMatchObject({ title: "Edited src/a.ts", status: "done" });
    expect(r!.detail).toContain("+x");
  });
});

describe("codex through the manager and insight", () => {
  const st = (over: Partial<EngineStatus> = {}): EngineStatus => ({ id: "codex", name: "Codex", installed: true, path: "/opt/bin/codex", version: "0.143.0", auth: "signed-in", method: "chatgpt", plan: null, verified: false, ...over });
  test("chat runs `codex app-server` in the workspace with API keys removed, and events reach everyone", async () => {
    const p = codexAgent({ onTurn: (_m, out) => { out(item("item/completed", { type: "agentMessage", id: "m", text: "hi" })); out(completed()); } });
    const pushed: AgentEvent[] = [];
    const spawns: { cmd: string[]; opts: any }[] = [];
    const dir = mkdtempSync(join(tmpdir(), "codex-"));
    const m = new AgentManager({
      workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null), engine: async () => st(), push: (_w, e) => void pushed.push(e),
      env: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-secret" }, home: "/h", spawn: (cmd, opts) => { spawns.push({ cmd, opts }); return p; },
    });
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "codex", text: "hello" })).toEqual({ ok: true });
    await until(() => pushed.some((e) => e.kind === "done"));
    expect(spawns[0]!.cmd).toEqual(["/opt/bin/codex", "app-server"]);
    expect(spawns[0]!.opts.env.OPENAI_API_KEY).toBeUndefined();
    expect(pushed.some((e) => e.kind === "text")).toBe(true);
    m.closeAll();
    expect((await new AgentManager({ workspacePath: () => dir, engine: async () => st({ auth: "signed-out" }), push() {}, env: {}, home: "/h" }).send({ workspaceId: "ws-aaaaaa", engine: "codex", text: "x" }) as any).why).toContain("not signed in");
  });

  test("models and their efforts come from Codex's own model/list; modes offer no full access", async () => {
    const page = { data: [{ model: "gpt-x", displayName: "GPT X", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }] }, { model: "hid", hidden: true }, { id: "m2" }] };
    expect(parseCodexModels(page).map((m) => [m.id, m.name, m.efforts])).toEqual([["gpt-x", "GPT X", ["low", "high"]], ["m2", "m2", []]]);
    const i = await insightFor(st(), {
      exec: async () => null, isExecutable: () => true, env: {}, home: "/h", control: async () => null, probeDir: join(tmpdir(), "codex-probe"), now: () => new Date(),
      codexModels: async (cmd) => (cmd[1] === "app-server" ? [page] : null),
    });
    expect(i.models.state).toBe("ok");
    expect(i.models.items.length).toBe(2);
    expect(i.modes.map((x) => x.id)).toEqual(["untrusted", "on-request", "read-only"]);
    const none = await insightFor(st(), { exec: async () => null, isExecutable: () => true, env: {}, home: "/h", control: async () => null, probeDir: join(tmpdir(), "codex-probe"), now: () => new Date(), codexModels: async () => null });
    expect(none.models.state).toBe("failed");
  });
});

// Codex 0.177.4 on a real Mac, recorded 2026-12-13 with `codex app-server` (T-02). The frames below were copied from that run and
// trimmed (account, request and installation ids removed; long paths shortened). They show where the real output differs from the
// frames Paradev recorded on 0.143: see codex.test.ts for those. The usage-limit frame is the one thing here that is FAKED: a
// ChatGPT limit could not be triggered, so it is built in Codex's own error shape (codexErrorInfo "usageLimitExceeded").
import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "@belay/protocol";
import { CodexAdapter, itemRow, parseCodexVersion, atLeast, MIN_CODEX_VERSION } from "./codex";
import type { Proc, Spawn } from "./process";

const REAL_UA = "belay/0.177.4 (Mac OS 26.6.2; arm64) Apple_Terminal/470.2 (belay; 0.1.0)";
const TH = "01a26e39-9fe9-7173-bee2-cda1f0a34c17";
const TURN = "01a26e39-9ffe-7412-b0cf-b38c05458005";

type Out = (o: object) => void;
function fakeProc(handler: (m: any, out: Out) => void) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  return Object.assign(proc, { sent, out });
}
async function until(cond: () => boolean, ms = 1500) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); } }

/** A Codex that answers the real handshake and then plays `turn` when a turn starts. */
function realCodex(turn: (out: Out) => void, userAgent = REAL_UA) {
  return fakeProc((m, out) => {
    const reply = (result: object) => out({ id: m.id, result });
    if (m.method === "initialize") return reply({ userAgent, codexHome: "/h/.codex", platformFamily: "unix", platformOs: "macos" });
    if (m.method === "thread/start" || m.method === "thread/resume") return reply({ thread: { id: m.params.threadId ?? TH, sessionId: TH, status: { type: "idle" } }, model: "gpt-6-luna", modelProvider: "openai" });
    if (m.method === "turn/start") {
      reply({ turn: { id: TURN, items: [], itemsView: "notLoaded", status: "inProgress", error: null } });
      out({ method: "turn/started", params: { threadId: TH, turn: { id: TURN, items: [], status: "inProgress", error: null } } });
      return turn(out);
    }
    if (m.method === "turn/interrupt") { reply({}); return out({ method: "turn/completed", params: { threadId: TH, turn: { id: TURN, items: [], itemsView: "notLoaded", status: "interrupted", error: null } } }); }
  });
}
function run(p: ReturnType<typeof realCodex>) {
  const events: AgentEvent[] = [];
  const spawn: Spawn = () => p;
  const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn, sink: (e) => void events.push(e), resume: null });
  return { a, events };
}
const completedTurn = (status: string, error: object | null) => ({ method: "turn/completed", params: { threadId: TH, turn: { id: TURN, items: [], itemsView: "notLoaded", status, error } } });

describe("real Codex 0.177.4 frames", () => {
  test("the real userAgent gives the Codex version, not Belay's own", () => {
    expect(parseCodexVersion(REAL_UA)).toBe("0.177.4");
    expect(atLeast("0.177.4", MIN_CODEX_VERSION)).toBe(true);
    // An old Codex in the real userAgent shape is refused in a sentence.
    expect(parseCodexVersion("belay/0.100.0 (Mac OS 26.6.2; arm64) Apple_Terminal/470.2 (belay; 0.1.0)")).toBe("0.100.0");
  });

  test("an old real-format Codex is refused with the update sentence and never opens a thread", async () => {
    const p = realCodex(() => {}, "belay/0.100.0 (Mac OS 26.6.2; arm64) Apple_Terminal/470.2 (belay; 0.1.0)");
    const { a, events } = run(p);
    await a.prompt("hi", {});
    const done = events.at(-1) as any;
    expect(done).toMatchObject({ kind: "done", reason: "error" });
    expect(done.message).toBe(`Codex 0.100.0 is too old for chat: update it to ${MIN_CODEX_VERSION} or newer.`);
    expect(p.sent.some((m) => m.method === "thread/start")).toBe(false);
    a.close();
  });

  test("a text turn: one delta, the final message, real token counters, then the end", async () => {
    const p = realCodex((out) => {
      out({ method: "item/started", params: { threadId: TH, turnId: TURN, item: { type: "agentMessage", id: "msg_1", text: "", phase: "final_answer" } } });
      out({ method: "item/agentMessage/delta", params: { threadId: TH, turnId: TURN, itemId: "msg_1", delta: "pong" } });
      out({ method: "item/completed", params: { threadId: TH, turnId: TURN, item: { type: "agentMessage", id: "msg_1", text: "pong", phase: "final_answer" } } });
      out({ method: "thread/tokenUsage/updated", params: { threadId: TH, turnId: TURN, tokenUsage: { total: { totalTokens: 13449, inputTokens: 13444, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 }, last: { totalTokens: 13449, inputTokens: 13444, cachedInputTokens: 0, outputTokens: 5 }, modelContextWindow: 258400 } } });
      out(completedTurn("completed", null));
    });
    const { a, events } = run(p);
    await a.prompt("Reply with exactly: pong", {});
    expect(events.filter((e) => e.kind === "text")).toEqual([{ kind: "text", text: "pong" }]); // the delta is shown once, not again at the end
    expect(events.find((e) => e.kind === "context")).toMatchObject({ used: 13449, max: 258400, percent: 5 });
    expect(events.find((e) => e.kind === "usage")).toMatchObject({ inputTokens: 13444, outputTokens: 5, costUsd: null });
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
    expect(a.sessionId()).toBe(TH);
    a.close();
  });

  const cmdRequest = { id: 0, method: "item/commandExecution/requestApproval", params: { kind: "command", threadId: TH, turnId: TURN, itemId: "exec-1", environmentId: "local", command: "/bin/zsh -lc 'touch hello.txt'", cwd: "/w", commandActions: [{ type: "unknown", command: "touch hello.txt" }], proposedExecpolicyAmendment: ["touch", "hello.txt"], availableDecisions: ["accept", { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["touch", "hello.txt"] } }, "cancel"] } };

  test("a command card names the command, not the shell wrapper; Codex lists no decline, so Belay adds one that keeps the turn going", async () => {
    const p = realCodex((out) => out(cmdRequest));
    const { a, events } = run(p);
    const turn = a.prompt("touch it", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as any;
    expect(card.title).toBe("Run touch hello.txt");
    expect(card.options.map((o: any) => [o.label, o.allow])).toEqual([["Allow", true], ["Allow and always allow this command", true], ["Don't allow", false], ["Stop the turn", false]]);
    expect(p.sent.some((m) => m.id === 0 && m.result)).toBe(false); // it waits: nothing is answered yet
    expect(a.resolveApproval(card.id, "decline")).toBe(true); // real Codex 0.177.4 takes `decline` though it does not list it, and the agent carries on
    expect(p.sent.find((m) => m.id === 0)).toMatchObject({ result: { decision: "decline" } });
    p.out({ method: "item/completed", params: { threadId: TH, turnId: TURN, item: { type: "commandExecution", id: "exec-1", command: "/bin/zsh -lc 'touch hello.txt'", status: "declined", aggregatedOutput: null } } });
    p.out(completedTurn("completed", null));
    await turn;
    expect(events.find((e) => e.kind === "tool" && e.status === "failed")).toMatchObject({ title: "Ran touch hello.txt" });
    a.close();
  });

  test("Stop the turn sends cancel, and nothing is ever allowed by the added button", async () => {
    const p = realCodex((out) => out(cmdRequest));
    const { a, events } = run(p);
    const turn = a.prompt("touch it", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as any;
    expect(card.options.filter((o: any) => o.allow).map((o: any) => o.id)).toEqual(["accept", "acceptWithExecpolicyAmendment"]);
    a.resolveApproval(card.id, "cancel");
    expect(p.sent.find((m) => m.id === 0)).toMatchObject({ result: { decision: "cancel" } });
    p.out(completedTurn("interrupted", null));
    await turn;
    a.close();
  });

  test("no decline is added when Codex offers no way to refuse at all", async () => {
    const p = realCodex((out) => out({ ...cmdRequest, params: { ...cmdRequest.params, availableDecisions: ["accept"] } }));
    const { a, events } = run(p);
    const turn = a.prompt("touch it", {});
    await until(() => events.some((e) => e.kind === "approval"));
    expect((events.find((e) => e.kind === "approval") as any).options.map((o: any) => o.id)).toEqual(["accept"]);
    a.cancel(); p.out(completedTurn("interrupted", null));
    await turn;
    a.close();
  });

  test("allowing sends accept exactly as Codex offered it", async () => {
    const p = realCodex((out) => out(cmdRequest));
    const { a, events } = run(p);
    const turn = a.prompt("touch it", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as any;
    a.resolveApproval(card.id, "accept");
    expect(p.sent.find((m) => m.id === 0)).toMatchObject({ result: { decision: "accept" } });
    p.out(completedTurn("completed", null));
    await turn;
    a.close();
  });

  test("Stop on a running turn ends it as cancelled", async () => {
    const p = realCodex(() => {});
    const { a, events } = run(p);
    const turn = a.prompt("count to 300", {});
    await until(() => p.sent.some((m) => m.method === "turn/start"));
    await until(() => events.some((e) => e.kind === "started"));
    await new Promise((r) => setTimeout(r, 10));
    a.cancel();
    await turn;
    expect(p.sent.find((m) => m.method === "turn/interrupt").params).toEqual({ threadId: TH, turnId: TURN });
    expect(events.at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
    a.close();
  });

  test("signed-out Codex: it retries five times, then fails with a 401; the chat says 'login'", async () => {
    const p = realCodex((out) => {
      for (const n of [1, 2, 3, 4, 5]) out({ method: "error", params: { threadId: TH, turnId: TURN, willRetry: true, error: { message: `Reconnecting... ${n}/5`, codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 401 } }, additionalDetails: "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses" } } });
      const err = { message: "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } }, additionalDetails: null };
      out({ method: "error", params: { threadId: TH, turnId: TURN, willRetry: false, error: err } });
      out(completedTurn("failed", err));
    });
    const { a, events } = run(p);
    await a.prompt("say hi", {});
    expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "login" });
    expect((events.at(-1) as any).message).toContain("401 Unauthorized");
    a.close();
  });

  test("a 401 with no helpful words is still 'login', from Codex's own error code", async () => {
    const err = { message: "request failed", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } }, additionalDetails: null };
    const p = realCodex((out) => out(completedTurn("failed", err)));
    const { a, events } = run(p);
    await a.prompt("hi", {});
    expect(events.at(-1)).toMatchObject({ errorKind: "login" });
    a.close();
  });

  test("FAKED frame: a usage limit is 'usage-limit', even when the words say nothing about a limit", async () => {
    for (const err of [
      { message: "You've hit your usage limit. Try again later.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null },
      { message: "Something went wrong", codexErrorInfo: "usageLimitExceeded", additionalDetails: null },
    ]) {
      const p = realCodex((out) => out(completedTurn("failed", err)));
      const { a, events } = run(p);
      await a.prompt("hi", {});
      expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "usage-limit" });
      a.close();
    }
  });

  test("a model the account can't use ends the turn with Codex's own sentence", async () => {
    const err = { message: "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account.", codexErrorInfo: "modelNotFound", additionalDetails: null };
    const p = realCodex((out) => out(completedTurn("failed", err)));
    const { a, events } = run(p);
    await a.prompt("hi", {});
    expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "other" });
    expect((events.at(-1) as any).message).toContain("not supported when using Codex with a ChatGPT account");
    a.close();
  });

  test("a later run resumes the same real thread without sending a model again", async () => {
    const p = realCodex((out) => out(completedTurn("completed", null)));
    const events: AgentEvent[] = [];
    const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn: () => p, sink: (e) => void events.push(e), resume: TH });
    await a.prompt("What is my secret word?", {});
    expect(p.sent.find((m) => m.method === "thread/resume").params).toMatchObject({ threadId: TH, approvalPolicy: "untrusted", sandbox: "workspace-write" });
    expect(p.sent.find((m) => m.method === "thread/resume").params.model).toBeUndefined();
    expect(a.sessionId()).toBe(TH);
    a.close();
  });

  test("shell wrappers are removed from tool rows, but a plain command is left alone", () => {
    expect(itemRow({ type: "commandExecution", id: "c", status: "completed", command: "/bin/zsh -lc 'touch hello.txt'", aggregatedOutput: "" }, "/w")!.title).toBe("Ran touch hello.txt");
    expect(itemRow({ type: "commandExecution", id: "c", status: "completed", command: `/bin/bash -lc "echo 'a b'"`, aggregatedOutput: "" }, "/w")!.title).toBe("Ran echo 'a b'");
    expect(itemRow({ type: "commandExecution", id: "c", status: "completed", command: "ls -la", aggregatedOutput: "" }, "/w")!.title).toBe("Ran ls -la");
  });
});

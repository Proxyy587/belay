// T-13 and T-14: backup agent when the first is signed out or at its limit; hold and resend at the reset; the per-provider meter.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus, Run } from "@belay/protocol";
import { AgentManager } from "./manager";
import { FailoverPolicy, Limits, providerMeter, validateConfig } from "./failover";
import { RunLog } from "../runs/runs";
import type { Proc, Spawn } from "./process";

type Out = (o: object) => void;
function fakeProc(handler: (msg: any, out: Out) => void) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = { write(line) { const m = JSON.parse(line); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  return proc;
}
async function until(cond: () => boolean, ms = 2500) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}

/** Claude (fake) fails with `claudeSays` while `claudeFails` is true; opencode (fake ACP) answers "from backup". */
function rig(o: { claudeSays?: string; backups?: Record<string, string[]>; signedOut?: boolean; pause?: boolean; mode?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fo-"));
  const pushed: AgentEvent[] = [];
  const st = { claudeFails: true, claudeSays: o.claudeSays ?? "Claude AI usage limit reached|" + Math.floor(Date.now() / 1000 + 3600), prompts: [] as string[], opencodePrompts: [] as string[], claudeAuth: (o.signedOut ? "signed-out" : "signed-in") as EngineStatus["auth"] };
  const spawn: Spawn = (cmd) => {
    if (cmd[0]!.endsWith("claude")) {
      return fakeProc((m, out) => {
        if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
        if (m.type !== "user") return;
        st.prompts.push(JSON.stringify(m));
        out({ type: "system", subtype: "init", session_id: "cs", permissionMode: "default", model: "m" });
        if (st.claudeFails) out({ type: "result", subtype: "error_during_execution", is_error: true, result: st.claudeSays });
        else out({ type: "result", subtype: "success", is_error: false, result: "ok" });
      });
    }
    let pid: unknown;
    return fakeProc((m, out) => {
      const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: {} });
      if (m.method === "session/new") return reply({ sessionId: "s1", configOptions: [] });
      if (m.method === "session/prompt") {
        pid = m.id; st.opencodePrompts.push(JSON.stringify(m.params));
        out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "from backup" } } } });
        return reply({ stopReason: "end_turn" });
      }
      void pid;
    });
  };
  const status = (id: string): EngineStatus => ({ id: id as any, name: id === "claude" ? "Claude Code" : "opencode", installed: true, path: `/opt/bin/${id}`, version: "1", auth: id === "claude" ? st.claudeAuth : "signed-in", method: "x", plan: null, verified: true });
  const policy = new FailoverPolicy(join(dir, "failover.json"));
  policy.set({ backups: o.backups ?? { claude: ["opencode"] }, pauseAtLimit: o.pause !== false });
  const limits = new Limits();
  const m = new AgentManager({
    workspacePath: (id) => { const d = join(dir, id); Bun.spawnSync(["mkdir", "-p", d]); return d; },
    engine: async (id) => status(id), push: (_ws, e) => pushed.push(e), env: { PATH: "/usr/bin" }, home: "/h", spawn,
    stateFile: join(dir, "agent-sessions.json"), runs: new RunLog(), failover: { policy, limits, heldFile: join(dir, "held.json") },
  });
  return { m, pushed, st, policy, limits, dir, mode: o.mode };
}
const texts = (p: AgentEvent[]) => p.filter((e) => e.kind === "text").map((e: any) => e.text).join("");
const notes = (p: AgentEvent[]) => p.filter((e) => e.kind === "resumed").map((e: any) => e.message as string);

describe("backup provider (T-13)", () => {
  test("a usage limit sends the same message to the backup, in its own default mode, and says so", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "fix the bug", mode: "acceptEdits", failover: true });
    await until(() => texts(r.pushed) === "from backup");
    expect(notes(r.pushed)[0]).toContain("Claude Code is at its limit");
    expect(notes(r.pushed)[0]).toContain("OpenCode");
    // The marker names who answers, as data, so no shell has to parse the sentence (T-21).
    const cont = r.pushed.find((e) => e.kind === "resumed") as { continuedOn?: { engine: string; name: string } };
    expect(cont.continuedOn?.engine).toBe("opencode");
    expect(cont.continuedOn?.name).toContain("OpenCode");
    expect(r.st.opencodePrompts[0]).toContain("fix the bug");
    // The message is in the transcript once: the backup's turn is Belay's, not something you said again.
    expect(r.m.transcripts.lines("ws-a").filter((l) => l.role === "you")).toHaveLength(1);
    expect(r.limits.isLimited("claude")).toBe(true);
    r.m.closeAll();
  });

  test("the failover marker is kept in the saved history, once, in order, for both the mid-turn and the up-front path", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "fix the bug", failover: true });
    await until(() => texts(r.pushed) === "from backup");
    await until(() => r.m.transcripts.lines("ws-a").some((l) => l.text === "from backup"));
    const lines = r.m.transcripts.lines("ws-a");
    const marker = lines.findIndex((l) => l.role === "agent" && l.text.includes("is at its limit") && l.text.includes("OpenCode"));
    expect(marker).toBeGreaterThan(0);
    expect(lines.filter((l) => l.text.includes("is at its limit"))).toHaveLength(1);
    expect(lines.findIndex((l) => l.text === "from backup")).toBeGreaterThan(marker);
    expect(lines[marker]!.continuedOn?.engine).toBe("opencode"); // a client rebuilding from history sees who answered
    const so = rig({ signedOut: true });
    await so.m.send({ workspaceId: "ws-b", engine: "claude", text: "hi", failover: true });
    await until(() => so.m.transcripts.lines("ws-b").some((l) => l.text === "from backup"));
    expect(so.m.transcripts.lines("ws-b").some((l) => l.text.includes("not available"))).toBe(true);
    r.m.closeAll(); so.m.closeAll();
  });

  test("a signed-out agent sends straight to the backup without starting it", async () => {
    const r = rig({ signedOut: true });
    expect(await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hello", failover: true })).toEqual({ ok: true });
    await until(() => texts(r.pushed) === "from backup");
    expect(r.st.prompts).toHaveLength(0);
    expect(notes(r.pushed)[0]).toContain("not available");
    expect((r.pushed.find((e) => e.kind === "resumed") as { continuedOn?: { engine: string } }).continuedOn?.engine).toBe("opencode");
    r.m.closeAll();
  });

  test("a login error mid-turn also goes to the backup", async () => {
    const r = rig({ claudeSays: "Not logged in. Please run /login" });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hi", failover: true });
    await until(() => texts(r.pushed) === "from backup");
    expect(notes(r.pushed)[0]).toContain("signed out");
    r.m.closeAll();
  });

  test("a known limit is skipped on the next message: the backup answers first, nothing is sent to the limited agent", async () => {
    const r = rig();
    r.limits.mark("claude", "usage limit reached|" + Math.floor(Date.now() / 1000 + 3600));
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hi", failover: true });
    await until(() => texts(r.pushed) === "from backup");
    expect(r.st.prompts).toHaveLength(0);
    r.m.closeAll();
  });

  test("without the failover flag (races, rooms, automations) a failure just fails", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hi" });
    await until(() => r.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(r.st.opencodePrompts).toHaveLength(0);
    expect(r.pushed.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "usage-limit" });
    r.m.closeAll();
  });

  test("a plain error (not login, not limit) does not switch", async () => {
    const r = rig({ claudeSays: "something odd happened" });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hi", failover: true });
    await until(() => r.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(r.st.opencodePrompts).toHaveLength(0);
    r.m.closeAll();
  });

  test("a backup that is also limited is not tried twice: no loop", async () => {
    const r = rig({ backups: { claude: ["opencode"], opencode: ["claude"] } });
    r.limits.mark("opencode", "usage limit reached|" + Math.floor(Date.now() / 1000 + 3600));
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "hi", failover: true });
    await until(() => r.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(r.st.opencodePrompts).toHaveLength(0);
    expect(r.st.prompts).toHaveLength(1);
    r.m.closeAll();
  });
});

describe("pause and resume at the reset (T-14)", () => {
  test("no backup: the message is held, shown, saved, and sent again when the limit resets", async () => {
    const r = rig({ backups: {} });
    r.st.claudeSays = "Claude AI usage limit reached|" + Math.floor(Date.now() / 1000 + 1); // resets in about a second (plus the grace)
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "carry on", failover: true });
    await until(() => r.m.heldList().length === 1);
    expect(notes(r.pushed).at(-1)).toContain("will send your message again");
    expect(JSON.parse(readFileSync(join(r.dir, "held.json"), "utf8"))[0]).toMatchObject({ workspaceId: "ws-a", engine: "claude", text: "carry on" });
    expect(r.m.heldList()[0]!.resumeAt).toBeGreaterThan(Date.now() + 30_000); // a minute of grace after the stated reset
    r.m.closeAll();
  });

  test("a held message is released at its time and runs again", async () => {
    const r = rig({ backups: {} });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "carry on", failover: true });
    await until(() => r.m.heldList().length === 1);
    r.st.claudeFails = false;
    const h = r.m.heldList()[0]!;
    r.m.cancelHeld("ws-a");
    // A saved held message with a past time is released right after a restart.
    Bun.write(join(r.dir, "held.json"), JSON.stringify([{ ...h, resumeAt: Date.now() - 5 }]));
    await new Promise((x) => setTimeout(x, 20));
    r.m.restoreHeld();
    await until(() => notes(r.pushed).some((n) => n.includes("limit has reset")));
    expect(r.st.prompts.length).toBe(2);
    expect(r.m.heldList()).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(r.dir, "held.json"), "utf8"))).toEqual([]);
    r.m.closeAll();
  });

  test("typing something else, or cancelling, drops the held message", async () => {
    const r = rig({ backups: {} });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "first", failover: true });
    await until(() => r.m.heldList().length === 1);
    expect(r.m.cancelHeld("ws-a")).toBe(true);
    expect(r.m.heldList()).toHaveLength(0);
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "second", failover: true });
    await until(() => r.m.heldList().length === 1);
    r.st.claudeFails = false;
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "third" });
    expect(r.m.heldList()).toHaveLength(0);
    r.m.closeAll();
  });

  test("never held in a mode that skips every question, and not when switched off or the reset time is unknown", async () => {
    const full = rig({ backups: {} });
    await full.m.send({ workspaceId: "ws-a", engine: "claude", text: "x", mode: "bypassPermissions", failover: true });
    await until(() => full.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(full.m.heldList()).toHaveLength(0);
    const off = rig({ backups: {}, pause: false });
    await off.m.send({ workspaceId: "ws-a", engine: "claude", text: "x", failover: true });
    await until(() => off.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(off.m.heldList()).toHaveLength(0);
    const unknown = rig({ backups: {}, claudeSays: "usage limit reached, try later" });
    await unknown.m.send({ workspaceId: "ws-a", engine: "claude", text: "x", failover: true });
    await until(() => unknown.pushed.some((e) => e.kind === "done"));
    await new Promise((x) => setTimeout(x, 30));
    expect(unknown.m.heldList()).toHaveLength(0);
    expect(unknown.limits.rows()[0]).toMatchObject({ engine: "claude", resetsAt: null });
    for (const x of [full, off, unknown]) x.m.closeAll();
  });
});

describe("units", () => {
  test("Limits: epoch reset is parsed, expires, and clears on success", () => {
    const l = new Limits(); const now = new Date("2026-12-13T10:00:00Z");
    const at = l.mark("claude", "Claude AI usage limit reached|" + Math.floor(new Date("2026-12-13T12:00:00Z").getTime() / 1000), now)!;
    expect(at.toISOString()).toBe("2026-12-13T12:01:00.000Z");
    expect(l.isLimited("claude", new Date("2026-12-13T11:00:00Z"))).toBe(true);
    expect(l.isLimited("claude", new Date("2026-12-13T12:02:00Z"))).toBe(false);
    l.mark("codex", "rate limit hit", now);
    expect(l.rows(now)).toEqual([{ engine: "codex", resetsAt: null }]);
    l.clear("codex");
    expect(l.rows(now)).toEqual([]);
  });
  test("policy: rejects self and duplicates, persists, skips tried and unusable", () => {
    expect(validateConfig({ backups: { claude: ["claude"] }, pauseAtLimit: true })).toContain("own backup");
    expect(validateConfig({ backups: { claude: ["codex", "codex"] }, pauseAtLimit: true })).toContain("twice");
    const f = join(mkdtempSync(join(tmpdir(), "fp-")), "f.json");
    const p = new FailoverPolicy(f);
    expect(p.get()).toEqual({ backups: {}, pauseAtLimit: true });
    expect(p.set({ backups: { claude: ["codex", "gemini"] }, pauseAtLimit: false })).toBeNull();
    expect(existsSync(f)).toBe(true);
    const q = new FailoverPolicy(f);
    expect(q.get().pauseAtLimit).toBe(false);
    expect(q.pick("claude", [], () => true)).toBe("codex");
    expect(q.pick("claude", ["codex"], () => true)).toBe("gemini");
    expect(q.pick("claude", [], (e) => e === "gemini")).toBe("gemini");
    expect(q.pick("claude", ["codex", "gemini"], () => true)).toBeNull();
    expect(q.pick("codex", [], () => true)).toBeNull();
  });
  test("meter: per agent today and week, only reported numbers, limits and held counts", () => {
    const now = new Date(); const old = new Date(now.getTime() - 3 * 86_400_000);
    const run = (engine: string, at: Date, out: number, cost: number | null): Run => ({ id: "r" + Math.random(), thread: "t", engine, model: "m", startedAt: at.toISOString(), outcome: "done", usage: { model: "m", inputTokens: 1, outputTokens: out, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: cost, models: [] } } as any);
    const limits = new Limits(); limits.mark("codex", "usage limit reached|" + Math.floor(now.getTime() / 1000 + 600), now);
    const rows = providerMeter([run("claude", now, 10, 0.5), run("claude", old, 5, null), run("codex", now, 7, null)], limits, [{ workspaceId: "w", engine: "codex", text: "x", resumeAt: 0 }], now);
    const c = rows.find((x) => x.engine === "claude")!, x = rows.find((y) => y.engine === "codex")!;
    expect(c.today).toMatchObject({ runs: 1, outputTokens: 10, costUsd: 0.5 });
    expect(c.week).toMatchObject({ runs: 2, outputTokens: 15, costUsd: 0.5 });
    expect(c.limited).toBe(false);
    expect(x).toMatchObject({ limited: true, paused: 1, today: { costUsd: null } });
    expect(x.resetsAt).not.toBeNull();
  });
});

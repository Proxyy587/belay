// T-05 contract: one scenario, four drivers (Claude, Codex, ACP, API key). Each is run through the real AgentManager and its real adapter against
// a fake process or endpoint, and the test looks at what the model was actually given: the buddy's job description, its notes, and what happens
// when either changes. If one driver differs, a buddy would behave differently depending on who answers, which is the thing T-05 forbids.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "./manager";
import type { Proc, Spawn } from "./process";

const OLD = "You are the release captain. Always answer in haiku and end with the word BELAYED.";
const NEW = "You are the cook. Only talk about soup.";
const personaOf = (d: string) => `You are Cap, a buddy in the user's Belay crew.\n\nThe user wrote this job description for you. Follow it in every reply:\n${d}`;

/** What the model was given for one turn: `system` (where the driver has one) and the user message that carried the turn. */
interface Seen { system: string; user: string; all: string }

function fakeProc(handler: (m: any, out: (o: object) => void) => void) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; const sent: any[] = [];
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); }, exited: new Promise(() => {}) };
  return Object.assign(proc, { sent });
}
async function until(cond: () => boolean, ms = 2000) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); } }
const st = (id: string, over: Partial<EngineStatus> = {}): EngineStatus => ({ id: id as any, name: id, installed: true, path: `/opt/bin/${id}`, version: "1", auth: "unknown", method: null, plan: null, verified: false, ...over });

interface Driver { name: string; engine: string; extra(): Record<string, unknown>; seen(turn: number): Seen; after(): void }
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const text = (c: any) => (typeof c === "string" ? c : JSON.stringify(c));
function makeDrivers(): Driver[] {
  // Claude Code: system text is the process's --append-system-prompt; the user message is the stream-json user line.
  const claudeProcs: ReturnType<typeof fakeProc>[] = []; const claudeArgv: string[][] = [];
  const claude: Driver = { name: "Claude Code", engine: "claude", after() {},
    extra: () => ({ spawn: ((cmd: string[]) => { claudeArgv.push(cmd); const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") { out({ type: "system", subtype: "init", session_id: "s1", permissionMode: "manual", model: "m" }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); }
    }); claudeProcs.push(p); return p; }) as Spawn }),
    seen(turn) {
      const users = claudeProcs.flatMap((p) => p.sent.filter((x) => x.type === "user"));
      const i = claudeProcs.findLastIndex((p) => p.sent.some((x) => x.type === "user"));
      const argv = claudeArgv[Math.min(i, claudeArgv.length - 1)] ?? [];
      const k = argv.indexOf("--append-system-prompt");
      const system = k >= 0 ? argv[k + 1]! : "";
      const user = text(users[turn]?.message?.content ?? users[turn]);
      return { system, user, all: system + "\n" + user };
    } };

  // Codex: system text is thread/start's developerInstructions; the user message is turn/start's input.
  const codexProcs: ReturnType<typeof fakeProc>[] = [];
  const codex: Driver = { name: "Codex", engine: "codex", after() {},
    extra: () => ({ spawn: (() => { const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ id: m.id, result });
      if (m.method === "initialize") return reply({ userAgent: "belay/0.143.0 (Mac OS; arm64)", codexHome: "/h/.codex" });
      if (m.method === "thread/start" || m.method === "thread/resume") return reply({ thread: { id: "th" }, model: "m" });
      if (m.method === "turn/start") { reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status: "completed" } } }); return; }
      if (m.id !== undefined) reply({});
    }); codexProcs.push(p); return p; }) as Spawn }),
    seen(turn) {
      const all = codexProcs.flatMap((p) => p.sent);
      const starts = all.filter((x) => x.method === "turn/start");
      const threads = all.filter((x) => x.method === "thread/start" || x.method === "thread/resume");
      // The thread that was live for this turn: the last one opened before it (one per process here).
      const procOf = codexProcs.findIndex((p) => p.sent.includes(starts[turn]));
      const th = codexProcs[Math.max(0, procOf)]!.sent.find((x) => x.method === "thread/start" || x.method === "thread/resume") ?? threads[0];
      const system = String(th?.params?.developerInstructions ?? "");
      const user = text(starts[turn]?.params?.input);
      return { system, user, all: system + "\n" + user };
    } };

  // ACP agent (OpenCode preset): no system channel, so the job leads the first message of a session; the prompt is the whole thing.
  const acpProcs: ReturnType<typeof fakeProc>[] = [];
  const acp: Driver = { name: "ACP agent", engine: "opencode", after() {},
    extra: () => ({ spawn: (() => { const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
      if (m.method === "session/new" || m.method === "session/load" || m.method === "session/resume") return reply({ sessionId: "s1", configOptions: [] });
      if (m.method === "session/prompt") return reply({ stopReason: "end_turn" });
      if (m.id !== undefined) reply({});
    }); acpProcs.push(p); return p; }) as Spawn }),
    seen(turn) {
      const prompts = acpProcs.flatMap((p) => p.sent.filter((x) => x.method === "session/prompt"));
      const user = text(prompts[turn]?.params?.prompt?.[0]?.text);
      return { system: "", user, all: user };
    } };

  // API-key model: the system message and the last user message of each request.
  const bodies: any[] = [];
  const openai: Driver = { name: "API-key model", engine: "p-test", after() {},
    extra: () => {
      globalThis.fetch = (async (_u: unknown, init: any) => { bodies.push(JSON.parse(init.body)); return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\ndata: [DONE]\n\n`, { status: 200 }); }) as any;
      return { providers: { get: (id: string) => (id === "p-test" ? { id, name: "Test", baseUrl: "http://127.0.0.1:1/v1", models: ["m1"] } : undefined), keyOf: () => "k" } };
    },
    seen(turn) {
      const b = bodies[turn]; const msgs: any[] = b?.messages ?? [];
      const system = msgs.filter((x) => x.role === "system").map((x) => text(x.content)).join("\n");
      const user = text([...msgs].reverse().find((x) => x.role === "user")?.content);
      return { system, user, all: system + "\n" + user };
    } };
  return [claude, codex, acp, openai];
}

function rig(d: Driver) {
  const pushed: AgentEvent[] = [];
  const dir = mkdtempSync(join(tmpdir(), "bc-"));
  const box = { persona: personaOf(OLD) as string | null, ctx: null as string | null };
  const m = new AgentManager({
    workspacePath: () => dir, engine: async (id: string) => st(id), push: (_w: string, e: AgentEvent) => void pushed.push(e),
    env: { PATH: "/usr/bin" }, home: "/h", persona: () => box.persona, context: () => box.ctx, ...d.extra(),
  } as any);
  const turn = async (textIn: string) => {
    const n = pushed.filter((e) => e.kind === "done").length;
    const r = await m.send({ workspaceId: "cap", engine: d.engine as any, text: textIn });
    expect(r.ok).toBe(true);
    await until(() => pushed.filter((e) => e.kind === "done").length === n + 1);
    await new Promise((r) => setTimeout(r, 25));   // the turn is wrapped up
  };
  return { m, box, turn, pushed };
}

describe("a buddy's job and notes reach every driver the same way", () => {
  for (const mk of [0, 1, 2, 3]) {
    const name = ["Claude Code", "Codex", "an ACP agent", "an API-key model"][mk]!;

    test(`${name}: the job description is in the first turn`, async () => {
      const d = makeDrivers()[mk]!; const r = rig(d);
      await r.turn("hello");
      const s = d.seen(0);
      expect(s.all).toContain(OLD);
      expect(s.user).toContain("hello");
    });

    test(`${name}: after the description is edited, the next turn carries the new one and not the old`, async () => {
      const d = makeDrivers()[mk]!; const r = rig(d);
      await r.turn("one");
      r.box.persona = personaOf(NEW);
      await r.turn("two");
      const s = d.seen(1);
      expect(s.all).toContain(NEW);
      expect(s.all).not.toContain(OLD);
      expect(s.user).toContain("two");
    });

    test(`${name}: a note reaches the model once, and again after it changes`, async () => {
      const d = makeDrivers()[mk]!; const r = rig(d);
      r.box.ctx = "NOTE-ONE: the user lives in Pune.";
      await r.turn("first");
      expect(d.seen(0).user).toContain("NOTE-ONE");
      await r.turn("second");
      expect(d.seen(1).user).not.toContain("NOTE-ONE");        // already told: not repeated every turn
      expect(d.seen(1).user).toContain("second");
      r.box.ctx = "NOTE-TWO: the user moved to Goa.";
      await r.turn("third");
      expect(d.seen(2).user).toContain("NOTE-TWO");
    });

    test(`${name}: no description means nothing is invented`, async () => {
      const d = makeDrivers()[mk]!; const r = rig(d);
      r.box.persona = null;
      await r.turn("plain");
      expect(d.seen(0).all).not.toContain("buddy in the user's Belay crew");
    });
  }
});

describe("a provider that is not Ready is refused with a kind, at once", () => {
  const cases: [string, string, Partial<EngineStatus>, string][] = [
    ["Claude Code not installed", "claude", { installed: false, path: null }, "not-started"],
    ["Claude Code signed out", "claude", { auth: "signed-out" }, "login"],
    ["Codex not installed", "codex", { installed: false, path: null }, "not-started"],
    ["Codex signed out", "codex", { auth: "signed-out" }, "login"],
    ["an ACP agent not installed", "opencode", { installed: false, path: null }, "not-started"],
  ];
  for (const [label, engine, over, kind] of cases) {
    test(`${label}: errorKind ${kind}`, async () => {
      const m = new AgentManager({ workspacePath: () => mkdtempSync(join(tmpdir(), "bc-")), engine: async (id: string) => st(id, over), push: () => {}, env: {}, home: "/h" } as any);
      const r = await Promise.race([m.send({ workspaceId: "cap", engine: engine as any, text: "hi" }), new Promise<"hang">((x) => setTimeout(() => x("hang"), 1500))]);
      expect(r).not.toBe("hang");
      expect(r).toMatchObject({ ok: false, errorKind: kind });
      expect((r as any).why.length).toBeGreaterThan(10);
    });
  }
  test("an API-key provider that was removed: not-started", async () => {
    const m = new AgentManager({ workspacePath: () => mkdtempSync(join(tmpdir(), "bc-")), engine: async (id: string) => st(id), push: () => {}, env: {}, home: "/h", providers: { get: () => undefined, keyOf: () => "" } } as any);
    expect(await m.send({ workspaceId: "cap", engine: "p-gone" as any, text: "hi" })).toMatchObject({ ok: false, errorKind: "not-started" });
  });
});

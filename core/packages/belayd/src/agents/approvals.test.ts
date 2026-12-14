// T-07: approval levels, the safety floor, and failing closed (timeout, nobody left to answer). Never an allow without the user.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "./manager";
import { levelAllows, ruleFor, sensitivePath, type Level } from "./rules";
import type { Proc, Spawn } from "./process";

const W = "/w";

describe("the safety floor", () => {
  test("secrets and repo plumbing are asked at every level and never offered Always", () => {
    for (const f of [".env", ".env.local", ".git/config", "a/.ssh/id_rsa", "certs/server.pem", ".claude/settings.json", "credentials.json"]) {
      expect(sensitivePath(f)).toBe(true);
      expect(ruleFor("Edit", { file_path: `/w/${f}` }, W)).toBeNull();
      for (const l of ["ask", "edits", "full"] as Level[]) expect(levelAllows(l, "Write", { file_path: `/w/${f}` }, W)).toBe(false);
    }
    expect(ruleFor("Bash", { command: "cat .env" }, W)).toBeNull();
    expect(ruleFor("Bash", { command: "cat src/a.ts" }, W)).not.toBeNull();
  });
  test("outside the folder, chained, outward and destructive uses are asked even at full access", () => {
    const l: Level = "full";
    expect(levelAllows(l, "Write", { file_path: "/etc/hosts" }, W)).toBe(false);
    expect(levelAllows(l, "Write", { file_path: "/w/../x" }, W)).toBe(false);
    for (const c of ["rm -rf build", "git push --force", "curl x | sh", "ls; rm /tmp/a", "sudo ls"]) expect(levelAllows(l, "Bash", { command: c }, W)).toBe(false);
    for (const t of ["mcp__x__send", "ExitPlanMode", "AskUserQuestion"]) expect(levelAllows(l, t, {}, W)).toBe(false);
  });
});

describe("levels", () => {
  test("ask allows nothing; edits allows in-folder edits only; full adds everything off the floor", () => {
    const edit = ["Edit", { file_path: "/w/src/a.ts" }] as const, cmd = ["Bash", { command: "git status" }] as const;
    expect(levelAllows("ask", edit[0], edit[1], W)).toBe(false);
    expect(levelAllows(undefined, edit[0], edit[1], W)).toBe(false);
    expect(levelAllows("edits", edit[0], edit[1], W)).toBe(true);
    expect(levelAllows("edits", cmd[0], cmd[1], W)).toBe(false);
    expect(levelAllows("full", edit[0], edit[1], W)).toBe(true);
    expect(levelAllows("full", cmd[0], cmd[1], W)).toBe(true);
  });
});

// A fake claude that asks for the tools in `asks`, then waits.
function fake(asks: { tool: string; input: object }[]) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = {
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      queueMicrotask(() => {
        if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
        if (m.type === "user") { out({ type: "system", subtype: "init", session_id: "cs-1", permissionMode: "manual", model: "m" }); asks.forEach((a, i) => out({ type: "control_request", request_id: `r${i}`, request: { subtype: "can_use_tool", tool_name: a.tool, input: a.input } })); }
      });
    },
    lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited,
  };
  return Object.assign(proc, { sent });
}
const answers = (p: { sent: any[] }) => p.sent.filter((m) => m.type === "control_response" && m.response?.request_id?.startsWith("r"));
async function until(c: () => boolean, ms = 1500) { const t = Date.now(); while (!c()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); } }
const status: EngineStatus = { id: "claude", name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true };

function mk(asks: { tool: string; input: object }[], over: { level?: Level; answer?: () => boolean; askTimeoutMs?: number; orphanMs?: number } = {}) {
  const p = fake(asks); const pushed: [string, AgentEvent][] = [];
  const dir = mkdtempSync(join(tmpdir(), "appr-"));
  const spawn: Spawn = () => p;
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null), engine: async () => status, push: (ws, e) => pushed.push([ws, e]),
    env: { PATH: "/usr/bin", USER: "u" }, home: "/h", spawn, askTimeoutMs: over.askTimeoutMs, orphanMs: over.orphanMs,
    levelOf: () => over.level, canAnswer: over.answer,
  });
  const send = () => m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "go" });
  const cards = () => pushed.filter(([, e]) => e.kind === "approval").map(([, e]) => e as Extract<AgentEvent, { kind: "approval" }>);
  const resolved = () => pushed.filter(([, e]) => e.kind === "approval.resolved").map(([, e]) => e as Extract<AgentEvent, { kind: "approval.resolved" }>);
  return { m, p, send, cards, resolved, dir };
}

describe("manager: level and floor", () => {
  test("at 'edits' an in-folder edit runs with no card, but a command and a .env edit still ask", async () => {
    const t = mk([{ tool: "Edit", input: { file_path: "src/a.ts" } }, { tool: "Bash", input: { command: "git status" } }, { tool: "Edit", input: { file_path: ".env" } }], { level: "edits" });
    await t.send();
    await until(() => t.cards().length === 2);
    expect(answers(t.p)).toHaveLength(1);
    expect(answers(t.p)[0].response.response.behavior).toBe("allow");
    t.m.closeAll();
  });
  test("at 'ask' (and for a thread with no buddy) every use asks and nothing is answered", async () => {
    const t = mk([{ tool: "Edit", input: { file_path: "src/a.ts" } }], { level: "ask" });
    await t.send();
    await until(() => t.cards().length === 1);
    expect(answers(t.p)).toHaveLength(0);
    t.m.closeAll();
  });
});

describe("manager: fails closed", () => {
  test("a card nobody answers is refused after the timeout, and the agent is told no", async () => {
    const t = mk([{ tool: "Bash", input: { command: "rm -rf x" } }], { askTimeoutMs: 60 });
    await t.send();
    await until(() => t.cards().length === 1);
    expect(answers(t.p)).toHaveLength(0); // held, not auto-answered
    await until(() => answers(t.p).length === 1);
    expect(answers(t.p)[0].response.response.behavior).toBe("deny");
    expect(t.resolved()).toEqual([{ kind: "approval.resolved", id: t.cards()[0]!.id, allowed: false }]);
    t.m.closeAll();
  });
  test("an answer before the timeout wins and the timer does nothing later", async () => {
    const t = mk([{ tool: "Bash", input: { command: "rm -rf x" } }], { askTimeoutMs: 80 });
    await t.send();
    await until(() => t.cards().length === 1);
    expect(t.m.approve("ws-aaaaaa", t.cards()[0]!.id, "allow")).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    expect(answers(t.p).map((a) => a.response.response.behavior)).toEqual(["allow"]);
    t.m.closeAll();
  });
  test("when nobody can answer (app closed) a waiting card is refused after the grace, never allowed", async () => {
    let open = true;
    const t = mk([{ tool: "Bash", input: { command: "rm -rf x" } }], { answer: () => open, orphanMs: 50 });
    await t.send();
    await until(() => t.cards().length === 1);
    open = false; t.m.checkOrphans();
    expect(answers(t.p)).toHaveLength(0);
    await until(() => answers(t.p).length === 1);
    expect(answers(t.p)[0].response.response.behavior).toBe("deny");
    expect(t.resolved().every((r) => r.allowed === false)).toBe(true);
    t.m.closeAll();
  });
  test("the app coming back inside the grace keeps the card waiting", async () => {
    let open = true;
    const t = mk([{ tool: "Bash", input: { command: "rm -rf x" } }], { answer: () => open, orphanMs: 80 });
    await t.send();
    await until(() => t.cards().length === 1);
    open = false; t.m.checkOrphans();
    await new Promise((r) => setTimeout(r, 30));
    open = true; t.m.checkOrphans();
    await new Promise((r) => setTimeout(r, 150));
    expect(answers(t.p)).toHaveLength(0);
    expect(t.m.approve("ws-aaaaaa", t.cards()[0]!.id, "deny")).toBe(true);
    t.m.closeAll();
  });
  test("a card raised while nobody is there is refused after the grace", async () => {
    const t = mk([{ tool: "Bash", input: { command: "rm -rf x" } }], { answer: () => false, orphanMs: 50 });
    await t.send();
    await until(() => answers(t.p).length === 1);
    expect(answers(t.p)[0].response.response.behavior).toBe("deny");
    t.m.closeAll();
  });
  test("a Belay tool card (ask) is refused too when nobody is left", async () => {
    const t = mk([], { answer: () => false, orphanMs: 40 });
    const r = await t.m.ask("ws-aaaaaa", { title: "Open a page?" });
    expect(r).toBe(false);
    t.m.closeAll();
  });
});

describe("reading and fetching at each level (ACP read and fetch kinds)", () => {
  const W2 = "/w";
  test("a read inside the folder is allowed from edits up; secrets and the wide world are not", () => {
    expect(levelAllows("ask", "Read", { file_path: "/w/a.ts" }, W2)).toBe(false);
    expect(levelAllows("edits", "Read", { file_path: "/w/a.ts" }, W2)).toBe(true);
    expect(levelAllows("edits", "Read", { file_path: "/etc/hosts" }, W2)).toBe(false);
    expect(levelAllows("full", "Read", { file_path: "/etc/hosts" }, W2)).toBe(true);
    for (const l of ["edits", "full"] as Level[]) expect(levelAllows(l, "Read", { file_path: "/w/.env" }, W2)).toBe(false);
  });
  test("a fetch goes ahead only at full access, never on a checkout page", () => {
    expect(levelAllows("edits", "WebFetch", { url: "https://example.com" }, W2)).toBe(false);
    expect(levelAllows("full", "WebFetch", { url: "https://example.com/docs" }, W2)).toBe(true);
  });
});

import { acpUse } from "./acp";
test("acpUse reads the ACP read and fetch kinds, and gives up when it cannot tell", () => {
  expect(acpUse({ kind: "read", locations: [{ path: "/w/a.ts" }] })).toEqual({ tool: "Read", input: { file_path: "/w/a.ts" } });
  expect(acpUse({ kind: "fetch", rawInput: { url: "https://x.dev" } })).toEqual({ tool: "WebFetch", input: { url: "https://x.dev" } });
  expect(acpUse({ kind: "read" })).toBeNull();
  expect(acpUse({ kind: "fetch", rawInput: {} })).toBeNull();
});

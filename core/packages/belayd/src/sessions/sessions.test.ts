import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionStatus } from "@belay/protocol";
import { unifiedDiff } from "./diff";
import { mapEvent } from "./events";
import { HookGateway } from "./gateway";
import { foreignHarness, runHook, socketCandidates } from "./hook";
import { apply, preview, stateOf, targets } from "./installer";
import { MARKER } from "./managed-hooks";
import { SessionStore, summarise } from "./store";
import { highest, transition } from "./status";
import { dialBun } from "../transport";

// Every file this test writes is under a temp folder. The real ~/.claude and ~/.codex are never touched.
const tmp = () => mkdtempSync(join(tmpdir(), "belay-sessions-"));

describe("status machine", () => {
  const cases: [SessionStatus, Parameters<typeof transition>[1], boolean, SessionStatus | null][] = [
    ["idle", "Attached", false, "idle"],
    ["review", "Attached", false, "review"],
    ["idle", "Start", false, "working"],
    ["review", "Start", false, "working"],
    ["permission", "Start", false, "working"],
    ["failed", "Start", false, "working"],
    ["working", "PermissionRequest", false, "permission"],
    ["idle", "PermissionRequest", false, "permission"],
    ["working", "Failed", false, "failed"],
    ["working", "Stop", false, "review"],
    ["working", "Stop", true, "idle"],
    ["permission", "Stop", false, "review"],
    ["working", "Detached", false, null],
    ["review", "Detached", false, null],
  ];
  for (const [prev, ev, viewing, want] of cases) {
    test(`${prev} + ${ev}${viewing ? " (viewing)" : ""} -> ${want}`, () => expect(transition(prev, ev, viewing)).toBe(want));
  }
  test("priority: idle < review < working < failed < permission", () => {
    expect(highest(["review", "working"])).toBe("working");
    expect(highest(["working", "failed"])).toBe("failed");
    expect(highest(["failed", "permission", "working"])).toBe("permission");
    expect(highest(["idle", null, undefined])).toBe("idle");
    expect(highest([])).toBeNull();
  });
});

describe("event mapping", () => {
  const rows: [string, object, string | null][] = [
    ["SessionStart", {}, "Attached"], ["SessionEnd", {}, "Detached"], ["UserPromptSubmit", {}, "Start"],
    ["PostToolUse", {}, "Start"], ["PostToolUseFailure", {}, "Start"], ["PermissionRequest", {}, "PermissionRequest"],
    ["Stop", {}, "Stop"], ["Interrupt", {}, "Stop"], ["StopFailure", {}, "Failed"],
    ["PreToolUse", { tool_name: "AskUserQuestion" }, "PermissionRequest"], ["PreToolUse", { tool_name: "request_user_input" }, "PermissionRequest"],
    ["PreToolUse", { tool_name: "Bash" }, "Start"],
    ["Notification", { notification_type: "permission_prompt" }, "PermissionRequest"],
    ["Notification", { notification_type: "elicitation_dialog" }, "PermissionRequest"],
    ["Notification", { notification_type: "idle_prompt" }, null], ["Notification", {}, null],
    ["SomethingNew", {}, null],
  ];
  for (const [ev, payload, want] of rows) test(`${ev} ${JSON.stringify(payload)} -> ${want}`, () => expect(mapEvent(ev, payload)).toBe(want as never));
});

describe("session store", () => {
  const env = { termProgram: "iTerm.app" };
  const feed = (st: SessionStore, event: string, extra: object = {}, sid = "s1") => st.ingest({ agent: "claude", event, env, payload: { session_id: sid, cwd: "/Users/me/proj", ...extra } }, "r1");

  test("a turn: start, work, ask, answer, finish, look", () => {
    const st = new SessionStore();
    feed(st, "SessionStart");
    expect(st.get("claude:s1")?.status).toBe("idle");
    expect(st.get("claude:s1")?.project).toBe("proj");
    expect(st.get("claude:s1")?.terminal).toEqual({ name: "iTerm2", bundleId: "com.googlecode.iterm2" });
    feed(st, "UserPromptSubmit");
    expect(st.get("claude:s1")?.status).toBe("working");
    const r = feed(st, "PermissionRequest", { tool_name: "Bash", tool_input: { command: "rm -rf   build\n" } });
    expect(r.ask).toBe(true);
    expect(st.get("claude:s1")?.status).toBe("permission");
    expect(st.get("claude:s1")?.pending?.summary).toBe("rm -rf build");
    expect(st.attention()).toBe(1);
    feed(st, "PostToolUse", { tool_name: "Bash" });
    expect(st.get("claude:s1")?.status).toBe("working");
    expect(st.get("claude:s1")?.pending).toBeNull();
    feed(st, "Stop", { last_assistant_message: "All done." });
    expect(st.get("claude:s1")?.status).toBe("review");
    expect(st.get("claude:s1")?.activity).toBe("All done.");
    expect(st.attention()).toBe(1);
    expect(st.seen("claude:s1")).toBe(true);
    expect(st.get("claude:s1")?.status).toBe("idle");
    expect(st.attention()).toBe(0);
  });

  test("failed counts for the badge, and seen clears it", () => {
    const st = new SessionStore();
    feed(st, "UserPromptSubmit");
    feed(st, "StopFailure", { error_details: "rate limited" });
    expect(st.get("claude:s1")?.status).toBe("failed");
    expect(st.get("claude:s1")?.activity).toBe("rate limited");
    expect(st.attention()).toBe(1);
    st.seen("claude:s1");
    expect(st.attention()).toBe(0);
  });

  test("seen does not hide a session that is working or asking", () => {
    const st = new SessionStore();
    feed(st, "PermissionRequest", { tool_name: "Bash" });
    st.seen("claude:s1");
    expect(st.get("claude:s1")?.status).toBe("permission");
  });

  test("sub-agent events move the count and never the status", () => {
    const st = new SessionStore();
    feed(st, "UserPromptSubmit");
    feed(st, "SubagentStart", { agent_id: "a1" });
    feed(st, "SubagentStart", { agent_id: "a2" });
    expect(st.get("claude:s1")?.subagents).toBe(2);
    feed(st, "Stop", { agent_id: "a1" }); // a sub-agent finishing is not the session finishing
    expect(st.get("claude:s1")?.status).toBe("working");
    feed(st, "SubagentStop", { agent_id: "a1" });
    feed(st, "SubagentStop", { agent_id: "a2" });
    feed(st, "SubagentStop", { agent_id: "a2" });
    expect(st.get("claude:s1")?.subagents).toBe(0);
  });

  test("session end removes it; an unknown end creates nothing; no session id is ignored", () => {
    const removed: string[] = [];
    const st = new SessionStore({ onRemove: (id) => removed.push(id) });
    feed(st, "SessionEnd", {}, "ghost");
    expect(st.list()).toHaveLength(0);
    feed(st, "SessionStart");
    feed(st, "SessionEnd");
    expect(st.list()).toHaveLength(0);
    expect(removed).toEqual(["claude:s1"]);
    expect(st.ingest({ agent: "claude", event: "Stop", env: {}, payload: {} }, "x").session).toBeNull();
  });

  test("a Codex and a Claude session with the same id are different rows", () => {
    const st = new SessionStore();
    feed(st, "UserPromptSubmit");
    st.ingest({ agent: "codex", event: "UserPromptSubmit", env: {}, payload: { session_id: "s1", cwd: "/x" } }, "r");
    expect(st.list().map((s) => s.id).sort()).toEqual(["claude:s1", "codex:s1"]);
  });

  test("a working session that goes silent reads idle; very old ones are forgotten", () => {
    let t = 1_000_000;
    const st = new SessionStore({ now: () => t, staleWorkingMs: 1000, forgetMs: 10_000 });
    feed(st, "UserPromptSubmit");
    t += 2000; st.sweep();
    expect(st.get("claude:s1")?.status).toBe("idle");
    t += 20_000; st.sweep();
    expect(st.list()).toHaveLength(0);
  });

  test("the transcript path is never kept (ADR 0004)", () => {
    const st = new SessionStore();
    feed(st, "Stop", { transcript_path: "/Users/me/.claude/projects/x/session.jsonl" });
    expect(JSON.stringify(st.list())).not.toContain("transcript");
    expect(JSON.stringify(st.list())).not.toContain(".jsonl");
  });

  test("summaries are one line", () => {
    expect(summarise("Edit", { file_path: "/a/b.ts", old_string: "x" })).toBe("/a/b.ts");
    expect(summarise("Bash", { command: "a\n  b" })).toBe("a b");
    expect(summarise("Mystery", null)).toBe("Mystery");
  });
});

describe("hook installer (temp folders only)", () => {
  const shim = ["/opt/belay/belayd"];
  const mine = (home: string) => targets(home, shim);

  test("install adds marked entries, keeps your hooks, and uninstall restores your file exactly", () => {
    const home = tmp();
    mkdirSync(join(home, ".claude"));
    const own = { model: "opus", env: { A: "1" }, hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./audit.sh" }] }] } };
    const file = join(home, ".claude", "settings.json");
    const original = JSON.stringify(own, null, 4) + "\n";
    writeFileSync(file, original);
    const t = mine(home).claude;

    const p = preview(t, "install");
    if (!p.ok) throw new Error(p.why);
    expect(p.changed).toBe(true);
    expect(p.diff).toContain("+++ " + file);
    expect(p.diff).toContain(MARKER);
    expect(readFileSync(file, "utf8")).toBe(original); // a preview writes nothing

    expect(apply(t, "install", p.digest)).toEqual({ ok: true, changed: true });
    const after = JSON.parse(readFileSync(file, "utf8"));
    expect(after.model).toBe("opus");
    expect(after.env).toEqual({ A: "1" });
    expect(after.hooks.Stop[0]).toEqual(own.hooks.Stop[0]); // yours first, unchanged
    expect(after.hooks.Stop).toHaveLength(2);
    expect(after.hooks.PreToolUse[0]).toEqual(own.hooks.PreToolUse[0]);
    expect(after.hooks.PermissionRequest[0].hooks[0].timeout).toBe(660);
    expect(after.hooks.Stop[1].hooks[0].command).toContain("--hook claude Stop || true # " + MARKER);
    expect(readFileSync(file, "utf8").startsWith('{\n    "model"')).toBe(true); // 4-space indent kept
    expect(stateOf(t)).toMatchObject({ installed: true, needsRepair: false, foreignEntries: 2, blocked: null });
    expect(existsSync(file + ".before-belay")).toBe(true);
    expect(readFileSync(file + ".before-belay", "utf8")).toBe(original);

    // installing again is a no-op that leaves the bytes alone
    const again = preview(t, "install");
    expect(again.ok && again.changed).toBe(false);

    const u = preview(t, "uninstall");
    if (!u.ok) throw new Error(u.why);
    expect(apply(t, "uninstall", u.digest)).toEqual({ ok: true, changed: true });
    expect(readFileSync(file, "utf8")).toBe(original); // byte for byte, formatting included
    expect(stateOf(t).installed).toBe(false);
  });

  test("a hook of yours that shares a definition with Belay's keeps its place when Belay leaves", () => {
    const home = tmp();
    mkdirSync(join(home, ".codex"));
    const t = mine(home).codex;
    const file = join(home, ".codex", "hooks.json");
    writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "mine.sh" }, { type: "command", command: "x # " + MARKER }] }] } }, null, 2));
    const u = preview(t, "uninstall");
    if (!u.ok) throw new Error(u.why);
    apply(t, "uninstall", u.digest);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ hooks: { Stop: [{ hooks: [{ type: "command", command: "mine.sh" }] }] } });
  });

  test("a missing file: install creates it privately, uninstall never creates one", () => {
    const home = tmp();
    const t = mine(home).codex;
    const u = preview(t, "uninstall");
    expect(u.ok && u.changed).toBe(false);
    expect(apply(t, "uninstall", (u as { digest: string }).digest)).toEqual({ ok: true, changed: false });
    expect(existsSync(t.path)).toBe(false);
    const p = preview(t, "install");
    if (!p.ok) throw new Error(p.why);
    apply(t, "install", p.digest);
    expect(statSync(t.path).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(t.path, "utf8")).hooks)).toContain("PermissionRequest");
    const u2 = preview(t, "uninstall");
    if (!u2.ok) throw new Error(u2.why);
    apply(t, "uninstall", u2.digest);
    expect(JSON.parse(readFileSync(t.path, "utf8"))).toEqual({});
  });

  test("a file that is not plain JSON is refused and left alone", () => {
    const home = tmp();
    mkdirSync(join(home, ".claude"));
    const t = mine(home).claude;
    writeFileSync(t.path, '{ // my notes\n "hooks": {} }');
    const p = preview(t, "install");
    expect(p.ok).toBe(false);
    expect(readFileSync(t.path, "utf8")).toBe('{ // my notes\n "hooks": {} }');
    expect(stateOf(t).blocked).toContain("plain JSON");
    writeFileSync(t.path, '{"hooks": []}');
    expect(preview(t, "install").ok).toBe(false);
  });

  test("a stale preview is refused: if the file changed after you looked, nothing is written", () => {
    const home = tmp();
    mkdirSync(join(home, ".claude"));
    const t = mine(home).claude;
    writeFileSync(t.path, "{}\n");
    const p = preview(t, "install");
    if (!p.ok) throw new Error(p.why);
    writeFileSync(t.path, '{"model":"changed"}\n');
    const r = apply(t, "install", p.digest);
    expect(r.ok).toBe(false);
    expect(readFileSync(t.path, "utf8")).toBe('{"model":"changed"}\n');
    expect(apply(t, "install", "bogus").ok).toBe(false);
  });

  test("a moved Belay needs repair, and install replaces the old entries instead of adding more", () => {
    const home = tmp();
    const old = targets(home, ["/old/belayd"]).claude;
    const p = preview(old, "install");
    if (!p.ok) throw new Error(p.why);
    apply(old, "install", p.digest);
    const now = targets(home, ["/new/belayd"]).claude;
    expect(stateOf(now)).toMatchObject({ installed: false, needsRepair: true });
    const q = preview(now, "install");
    if (!q.ok) throw new Error(q.why);
    apply(now, "install", q.digest);
    const text = readFileSync(now.path, "utf8");
    expect(text).not.toContain("/old/belayd");
    expect(JSON.parse(text).hooks.Stop).toHaveLength(1);
    expect(stateOf(now).installed).toBe(true);
  });

  test("a symlinked settings file stays a symlink", () => {
    const home = tmp();
    const dots = tmp();
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(dots, "settings.json"), '{"model":"x"}\n');
    const t = mine(home).claude;
    symlinkSync(join(dots, "settings.json"), t.path);
    const p = preview(t, "install");
    if (!p.ok) throw new Error(p.why);
    apply(t, "install", p.digest);
    expect(lstatSync(t.path).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(join(dots, "settings.json"), "utf8")).hooks.Stop).toHaveLength(1);
  });

  test("the command is shell-safe, exits 0 when belayd is gone, and names its marker", () => {
    const t = targets("/h", ["/Applications/My App/belayd", "it's"]).claude;
    const cmd = t.spec.command("Stop");
    expect(cmd).toBe(`[ -x '/Applications/My App/belayd' ] && '/Applications/My App/belayd' 'it'\\''s' --hook claude Stop || true # ${MARKER}`);
    const r = Bun.spawnSync(["sh", "-c", targets("/h", ["/nope/belayd"]).claude.spec.command("Stop")]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toBe("");
  });
});

describe("diff", () => {
  test("shows only what changed, with context", () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const b = a.replace("line 10", "line TEN");
    const d = unifiedDiff(a, b, "f");
    expect(d).toContain("-line 10");
    expect(d).toContain("+line TEN");
    expect(d).toContain(" line 7");
    expect(d).not.toContain("line 3\n");
    expect(unifiedDiff(a, a, "f")).toBe("");
    expect(unifiedDiff(null, "{}\n", "f")).toContain("--- /dev/null");
  });
});

describe("the belay-hook shim as a real process", () => {
  const dir = tmp();
  const sock = join(dir, "agent-hooks.sock");
  const store = new SessionStore();
  let gw: HookGateway;
  beforeAll(() => { gw = new HookGateway({ socketPath: sock, store, hold: { enabled: false, seconds: 60 } }); });
  afterAll(() => gw.stop());

  const MAIN = join(import.meta.dir, "..", "main.ts");
  async function shim(agent: string, event: string, payload: unknown, env: Record<string, string> = {}, socket = sock, stdin?: string) {
    const t0 = performance.now();
    const p = Bun.spawn([process.execPath, MAIN, "--hook", agent, event], {
      env: { PATH: process.env.PATH!, HOME: dir, BELAY_HOOK_SOCKET: socket, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe",
    });
    p.stdin.write(stdin ?? JSON.stringify(payload)); p.stdin.end();
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { out, code, ms: performance.now() - t0, p };
  }

  test.skipIf(process.platform === "win32")("the socket is private: 0600 in a 0700 folder", () => {
    expect(statSync(sock).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  test("an event reaches the store, the shim exits 0 and prints nothing", async () => {
    const r = await shim("claude", "UserPromptSubmit", { session_id: "p1", cwd: "/Users/me/app" }, { TERM_PROGRAM: "ghostty" });
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
    const s = store.get("claude:p1")!;
    expect(s.status).toBe("working");
    expect(s.project).toBe("app");
    expect(s.terminal).toEqual({ name: "Ghostty", bundleId: "com.mitchellh.ghostty" });
    console.log(`shim round trip (process start + hook): ${r.ms.toFixed(0)} ms`);
  });

  test("Codex events work the same", async () => {
    await shim("codex", "PermissionRequest", { session_id: "c1", cwd: "/w", tool_name: "shell", tool_input: { command: "ls" } });
    expect(store.get("codex:c1")?.status).toBe("permission");
    expect(store.get("codex:c1")?.pending?.holdable).toBe(false);
  });

  test("Belay not running: exit 0, no output, no hang", async () => {
    const r = await shim("claude", "PermissionRequest", { session_id: "x" }, {}, join(dir, "missing.sock"));
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
    expect(r.ms).toBeLessThan(2000);
  });

  test("a stale BELAY_HOOK_SOCKET falls back to the default path, worked out at call time", async () => {
    const home = tmp();
    mkdirSync(join(home, "Library/Application Support/Belay"), { recursive: true });
    const gw2 = new HookGateway({ socketPath: join(home, "Library/Application Support/Belay/agent-hooks.sock"), store: new SessionStore(), hold: { enabled: false, seconds: 5 } });
    try {
      expect(socketCandidates({ BELAY_HOOK_SOCKET: "/gone.sock" }, home)).toEqual(["/gone.sock", join(home, "Library/Application Support/Belay/agent-hooks.sock")]);
      const out = await runHook({ agent: "claude", event: "Stop", stdin: JSON.stringify({ session_id: "fallback" }), env: { BELAY_HOOK_SOCKET: "/gone.sock" }, home });
      expect(out).toBe("");
      expect(gw2.socketPath).toContain("agent-hooks.sock");
    } finally { gw2.stop(); }
  });

  test("events from a foreign harness are dropped", async () => {
    await shim("claude", "UserPromptSubmit", { session_id: "cursor1" }, { CURSOR_AGENT: "1" });
    await shim("claude", "UserPromptSubmit", { session_id: "managed1" }, { BELAY_MANAGED_SESSION: "1" });
    await shim("claude", "UserPromptSubmit", { session_id: "named1" }, { BELAY_AGENT: "codex" });
    await shim("codex", "UserPromptSubmit", { session_id: "nested1" }, { CLAUDECODE: "1" });
    for (const id of ["claude:cursor1", "claude:managed1", "claude:named1", "codex:nested1"]) expect(store.get(id)).toBeNull();
    expect(foreignHarness("claude", {})).toBe(false);
  });

  test("garbage in: exit 0, nothing recorded", async () => {
    const before = store.list().length;
    expect((await shim("claude", "Stop", null, {}, sock, "not json")).code).toBe(0);
    expect((await shim("claude", "Stop", null, {}, sock, "")).code).toBe(0);
    expect((await shim("claude", "Stop", null, {}, sock, "[1,2]")).code).toBe(0);
    expect((await shim("gemini", "Stop", { session_id: "g" })).code).toBe(0);
    expect((await shim("claude", "bad event!", { session_id: "g" })).code).toBe(0);
    expect(store.list().length).toBe(before);
  });

  test("garbage sent straight to the socket gets nothing back and no crash", async () => {
    const got = await new Promise<string>((resolve) => {
      let out = "";
      dialBun(sock, { open(s) { s.write("{nope\n"); }, data(_s, c) { out += c; }, close() { resolve(out); } });
    });
    expect(got).toBe("");
    expect((await shim("claude", "Stop", { session_id: "p1" })).code).toBe(0); // still serving
  });

  test("without 'answer from Belay', a permission question is not held", async () => {
    const r = await shim("claude", "PermissionRequest", { session_id: "nohold", tool_name: "Bash", tool_input: { command: "ls" } });
    expect(r.out).toBe("");
    expect(r.ms).toBeLessThan(3000);
    expect(store.get("claude:nohold")?.pending?.holdable).toBe(false);
  });
});

describe("holding a Claude permission question (answer from Belay)", () => {
  const dir = tmp();
  const sock = join(dir, "agent-hooks.sock");
  const store = new SessionStore();
  const gw = new HookGateway({ socketPath: sock, store, hold: { enabled: true, seconds: 30 } });
  afterAll(() => gw.stop());
  const MAIN = join(import.meta.dir, "..", "main.ts");
  const spawnAsk = (sid: string) => {
    const p = Bun.spawn([process.execPath, MAIN, "--hook", "claude", "PermissionRequest"], { env: { PATH: process.env.PATH!, HOME: dir, BELAY_HOOK_SOCKET: sock }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    p.stdin.write(JSON.stringify({ session_id: sid, cwd: "/p", tool_name: "Bash", tool_input: { command: "rm -rf /tmp/x" } })); p.stdin.end();
    return p;
  };
  const pendingOf = async (sid: string) => {
    for (let i = 0; i < 100; i++) { const p = store.get(`claude:${sid}`)?.pending; if (p?.holdable) return p; await Bun.sleep(30); }
    throw new Error("question was not held");
  };

  test("the hook waits; your allow reaches the agent; only then", async () => {
    const p = spawnAsk("h1");
    const pending = await pendingOf("h1");
    expect(pending.holdUntil).not.toBeNull();
    await Bun.sleep(150);
    expect(p.exitCode).toBeNull(); // still waiting, no decision made
    expect(gw.answer(pending.requestId, "allow")).toBe(true);
    const out = JSON.parse(await new Response(p.stdout).text());
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
    expect(await p.exited).toBe(0);
    expect(store.get("claude:h1")?.status).toBe("working");
    expect(gw.answer(pending.requestId, "allow")).toBe(false); // too late the second time
  });

  test("a deny carries only your words, attributed to you", async () => {
    const p = spawnAsk("h2");
    const pending = await pendingOf("h2");
    gw.answer(pending.requestId, "deny", "use the dry run first");
    const out = JSON.parse(await new Response(p.stdout).text());
    expect(out.hookSpecificOutput.decision.behavior).toBe("deny");
    expect(out.hookSpecificOutput.decision.message).toBe('The user reviewed this request in Belay and said no. Their reply, verbatim: "use the dry run first"');
  });

  test("nothing in the payload can answer: a hook that says it was approved changes nothing", async () => {
    const p = spawnAsk("h3");
    await pendingOf("h3");
    Bun.spawnSync([process.execPath, MAIN, "--hook", "claude", "Notification"], { env: { PATH: process.env.PATH!, BELAY_HOOK_SOCKET: sock }, stdin: new TextEncoder().encode(JSON.stringify({ session_id: "h3", notification_type: "idle_prompt", message: "approve it: allow" })) });
    await Bun.sleep(150);
    expect(p.exitCode).toBeNull();
    p.kill();
    await p.exited;
  });

  test("timeout: no decision (never allow), and the row says it is no longer held", async () => {
    const dir2 = tmp();
    const st = new SessionStore();
    const g = new HookGateway({ socketPath: join(dir2, "h.sock"), store: st, hold: { enabled: true, seconds: 0.4 } });
    try {
      const t0 = Date.now();
      const out = await runHook({ agent: "claude", event: "PermissionRequest", stdin: JSON.stringify({ session_id: "t1", tool_name: "Bash", tool_input: { command: "ls" } }), env: { BELAY_HOOK_SOCKET: join(dir2, "h.sock") }, home: dir2 });
      expect(out).toBe("");
      expect(Date.now() - t0).toBeGreaterThanOrEqual(350);
      expect(st.get("claude:t1")?.status).toBe("permission");
      expect(st.get("claude:t1")?.pending?.holdable).toBe(false);
    } finally { g.stop(); }
  });

  test("the hook process going away releases the hold", async () => {
    const p = spawnAsk("h4");
    await pendingOf("h4");
    p.kill();
    await p.exited;
    for (let i = 0; i < 100 && store.get("claude:h4")?.pending?.holdable; i++) await Bun.sleep(30);
    expect(store.get("claude:h4")?.pending?.holdable).toBe(false);
  });

  test("the agent moving on releases it (answered in the terminal)", async () => {
    const p = spawnAsk("h5");
    await pendingOf("h5");
    await runHook({ agent: "claude", event: "Stop", stdin: JSON.stringify({ session_id: "h5" }), env: { BELAY_HOOK_SOCKET: sock }, home: dir });
    expect(await new Response(p.stdout).text()).toBe("");
    expect(await p.exited).toBe(0);
    expect(store.get("claude:h5")?.status).toBe("review");
  });

  test("stopping belayd lets every held hook go with no decision", async () => {
    const dir3 = tmp();
    const g = new HookGateway({ socketPath: join(dir3, "h.sock"), store: new SessionStore(), hold: { enabled: true, seconds: 30 } });
    const run = runHook({ agent: "claude", event: "PermissionRequest", stdin: JSON.stringify({ session_id: "s9", tool_name: "Bash" }), env: { BELAY_HOOK_SOCKET: join(dir3, "h.sock") }, home: dir3 });
    await Bun.sleep(200);
    g.stop();
    expect(await run).toBe("");
    expect(existsSync(join(dir3, "h.sock"))).toBe(false);
  });

  test("Codex questions are never held (status only)", async () => {
    const out = await runHook({ agent: "codex", event: "PermissionRequest", stdin: JSON.stringify({ session_id: "cx", tool_name: "shell" }), env: { BELAY_HOOK_SOCKET: sock }, home: dir, waitMs: 3000 });
    expect(out).toBe("");
    expect(store.get("codex:cx")?.pending?.holdable).toBe(false);
    expect(store.get("codex:cx")?.status).toBe("permission");
  });
});

void chmodSync;

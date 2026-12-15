import { afterAll, beforeAll, expect, test } from "bun:test";
import { statSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "./engines/detect";
import { startServer } from "./server";
import { dialBun } from "./transport";

const dir = mkdtempSync(join(tmpdir(), "belayd-"));
const sock = join(dir, "run", "b.sock");
let signedIn = false;
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" }
    : { code: 0, stdout: JSON.stringify({ loggedIn: signedIn, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};
let server: ReturnType<typeof startServer>;
let controlCalls = 0;
const control = async () => { controlCalls++; return new Map<string, unknown>([["init", { models: [{ value: "opus", displayName: "Opus 5.5" }], agents: [{ name: "Plan" }] }], ["usage", { rate_limits_available: true, rate_limits: { five_hour: { utilization: 20, resets_at: null } } }]]); };
beforeAll(() => { server = startServer({ socketPath: sock, deps, control, insightTtlMs: 60_000, watch: { intervalMs: 20, timeoutMs: 3000 } }); });
afterAll(() => server.stop());

/** A tiny client: send one request, collect lines until `until` matches. */
async function ask(type: string, data: object = {}, until: (m: any) => boolean = () => true): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const got: any[] = [];
    let buf = "";
    const timer = setTimeout(() => reject(new Error("timeout " + type)), 4000);
    dialBun(sock, {
        open(s) { s.write(JSON.stringify({ v: 1, id: "1", type, data }) + "\n"); },
        data(s, c) {
          buf += c.toString();
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); got.push(m);
            if (until(m)) { clearTimeout(timer); s.end(); resolve(got); }
          }
        },
    });
  });
}

test.skipIf(process.platform === "win32")("the socket is private: mode 0600, in a 0700 folder", () => {
  expect(statSync(sock).mode & 0o777).toBe(0o600);
  expect(statSync(join(dir, "run")).mode & 0o777).toBe(0o700);
});

test("ping answers pong; garbage and unknown requests get an error, not a crash", async () => {
  expect((await ask("ping"))[0].type).toBe("pong");
  expect((await ask("nope"))[0].type).toBe("error");
  expect((await ask("engines.signin", { id: "bogus" }))[0].type).toBe("error");
});

test("notify.reply is a valid request: with no agent installed it is refused in words, never lost", async () => {
  const got = await ask("notify.reply", { workspaceId: "ws-abc123", text: "go on" }, (m) => m.type === "agent.refused" || m.type === "error" || m.type === "pong");
  expect(got.at(-1).type).not.toBe("error");
  expect((await ask("notify.reply", { workspaceId: "", text: "x" }))[0].type).toBe("error");
});

test("doctor.run answers with the same checks as `belay doctor`, in groups, with the fix beside each problem", async () => {
  const [m] = await ask("doctor.run", {}, (x) => x.type === "doctor.result");
  expect(m.type).toBe("doctor.result");
  expect(m.data.checks.length).toBeGreaterThan(0);
  for (const c of m.data.checks) { expect(["agents", "providers", "ports", "data"]).toContain(c.group); expect(["ok", "warn", "fail"]).toContain(c.level); }
  // This engine is the one answering, so it is up.
  expect(m.data.checks.some((c: any) => c.group === "ports" && c.level === "ok" && /answers/.test(c.what))).toBe(true);
  expect(m.data.failed).toBe(m.data.checks.filter((c: any) => c.level === "fail").length);
  expect(m.data.summary.length).toBeGreaterThan(5);
});

test("notify.get answers the policy and notify.set keeps it", async () => {
  const [g] = await ask("notify.get");
  expect(g.type).toBe("notify.settings");
  expect(g.data.settings.silenceWhenFocused).toBe(true);
  expect(g.data.settings.quiet.enabled).toBe(false);
  const next = { ...g.data.settings, quiet: { ...g.data.settings.quiet, enabled: true }, mutedBuddies: ["porter"] };
  await ask("notify.set", { settings: next });
  const [h] = await ask("notify.get");
  expect(h.data.settings.quiet.enabled).toBe(true);
  expect(h.data.settings.mutedBuddies).toEqual(["porter"]);
  expect((await ask("notify.set", { settings: { quiet: { range: { start: "99:00", end: "x" } } } }))[0].type).toBe("error");
});

test("engines.list reports each engine with its status and next step", async () => {
  const [m] = await ask("engines.list");
  expect(m.type).toBe("engines.list.result");
  const claude = m.data.engines.find((e: any) => e.status.id === "claude");
  expect(claude.status).toMatchObject({ installed: true, version: "9.9", auth: "signed-out" });
  expect(claude.step.kind).toBe("signin");
  expect(m.data.engines.find((e: any) => e.status.id === "codex").step.kind).toBe("install");
});

test("signin returns the command, then pushes engines.updated once the CLI says signed in", async () => {
  signedIn = false;
  const pending = ask("engines.signin", { id: "claude" }, (m) => m.type === "engines.updated");
  await Bun.sleep(150);
  signedIn = true; // the user finished the vendor's sign-in in Terminal
  const msgs = await pending;
  expect(msgs[0].type).toBe("engines.signin.result");
  expect(msgs[0].data.row.step).toEqual({ kind: "signin", command: "/bin/claude auth login", certain: true });
  expect(msgs[0].data.watching).toBe(true);
  const updated = msgs.at(-1);
  expect(updated.data.engines.find((e: any) => e.status.id === "claude").step.kind).toBe("ready");
});

test("an existing file at the socket path is never deleted", () => {
  const f = join(dir, "not-a-socket");
  writeFileSync(f, "x");
  expect(() => startServer({ socketPath: f, deps })).toThrow(/not a socket/);
});

test("the crew is beepo alone until you make a buddy; a buddy can make a buddy", async () => {
  const first = await ask("crew.list", {}, (m) => m.type === "crew.roster");
  expect(first.find((m) => m.type === "crew.roster").data.buddies.map((b: any) => b.id)).toEqual(["beepo"]);
  const made = await ask("crew.buddy.create", { spec: { name: "sprout", sprite: "sprout", job: "code" } }, (m) => m.type === "crew.roster");
  expect(made.at(-1).data.buddies.map((b: any) => b.id)).toEqual(["beepo", "sprout"]);
  const kid = await ask("crew.buddy.create", { by: "sprout", spec: { name: "tester", sprite: "toby", job: "tests" } }, (m) => m.type === "crew.roster");
  expect(kid.some((m) => m.type === "crew.created" && m.data.by === "sprout")).toBe(true);
});

test("a refused crew request says why", async () => {
  const r = await ask("crew.buddy.remove", { id: "beepo" }, (m) => m.type === "crew.refused");
  expect(r.at(-1).data.why).toContain("beepo");
});

test("a trading task is blocked, never planned", async () => {
  const r = await ask("task.create", { buddy: "beepo", goal: "start trading with my money", limits: { maxSteps: 10, maxMinutes: 10, maxMoney: 100 } }, (m) => m.type === "task.updated");
  expect(r.at(-1).data.task.status).toBe("blocked");
});

test("a routine is made on request, and 'run now' really runs it and records the run (T-08)", async () => {
  const made = await ask("crew.routine.create", { buddy: "beepo", goal: "summarise my inbox", schedule: { kind: "daily", time: "08:30", days: [] } }, (m) => m.type === "crew.routines");
  const r = made.at(-1).data;
  expect(r.routines.length).toBe(1);
  expect(r.when[r.routines[0].id]).toContain("08:30");
  const ran = await ask("crew.routine.runNow", { id: r.routines[0].id }, (m) => m.type === "crew.routine.run");
  expect(ran.find((m: any) => m.type === "crew.routine.run").data.run).toMatchObject({ routineId: r.routines[0].id, buddy: "beepo", goal: "summarise my inbox", trigger: "manual" });
  const hist = await ask("crew.routine.history", { id: r.routines[0].id }, (m) => m.type === "crew.routine.runs");
  expect(hist.at(-1).data.runs).toHaveLength(1);
  const parsed = await ask("crew.routine.parse", { text: "every 2 minutes" }, (m) => m.type === "crew.routine.parsed");
  expect(parsed.at(-1).data).toMatchObject({ ok: true, schedule: { kind: "every", minutes: 2 } });
  expect(parsed.at(-1).data.next).toHaveLength(3);
  const nope = await ask("crew.routine.parse", { text: "sometimes" }, (m) => m.type === "crew.routine.parsed");
  expect(nope.at(-1).data).toMatchObject({ ok: false, why: expect.stringContaining("don't understand") });
  const bad = await ask("crew.routine.create", { buddy: "ghost", goal: "x", schedule: { kind: "every", minutes: 60 } }, (m) => m.type === "crew.refused");
  expect(bad.at(-1).data.why).toContain("ghost");
});

test("a routine takes a cost cap and a daily run budget, and they can be changed and cleared (T-24)", async () => {
  const made = await ask("crew.routine.create", { buddy: "beepo", goal: "watch the logs", schedule: { kind: "every", minutes: 30 }, costCapUsd: 2.5, maxRunsPerDay: 20 }, (m) => m.type === "crew.routines");
  const mine = made.at(-1).data.routines.find((x: any) => x.goal === "watch the logs");
  expect(mine).toMatchObject({ costCapUsd: 2.5, maxRunsPerDay: 20 });
  const upd = await ask("crew.routine.update", { id: mine.id, costCapUsd: null, maxRunsPerDay: 5 }, (m) => m.type === "crew.routines");
  expect(upd.at(-1).data.routines.find((x: any) => x.id === mine.id)).toMatchObject({ costCapUsd: null, maxRunsPerDay: 5 });
  const bad = await ask("crew.routine.create", { buddy: "beepo", goal: "x", schedule: { kind: "every", minutes: 30 }, maxRunsPerDay: 0 }, (m) => m.type === "error" || m.type === "crew.refused");
  expect(bad.at(-1).type).not.toBe("crew.routines");
  await ask("crew.routine.remove", { id: mine.id }, (m) => m.type === "crew.routines");
});

test("the safety floor is listed in plain sentences for the profile screen (T-07F)", async () => {
  const r = await ask("crew.floor", {}, (m) => m.type === "crew.floor.result");
  const lines = r.find((m: any) => m.type === "crew.floor.result").data.lines;
  expect(lines.map((l: any) => l.id)).toContain("send-message");
  expect(lines.every((l: any) => l.plain.length > 10)).toBe(true);
});

test("workspace.list answers, and a non-repo is refused with a reason", async () => {
  const [l] = await ask("workspace.list");
  expect(l.type).toBe("workspace.list.result");
  expect(l.data.projects).toEqual([]);
  const [r] = await ask("workspace.project.add", { path: dir });
  expect(r.type).toBe("workspace.refused");
  expect(r.data.why).toContain("not a git repository");
});

test("engines.insight answers from the CLI, keeps it briefly, and refresh asks again", async () => {
  signedIn = true;
  const before = controlCalls;
  const a = await ask("engines.insight", { id: "claude" }, (m) => m.type === "engines.insight.result");
  expect(a.at(-1).data.insight.usage.windows[0]).toMatchObject({ label: "5-hour", percent: 20 });
  expect(a.at(-1).data.insight.models.items[0].name).toBe("Opus 5.5");
  await ask("engines.insight", { id: "claude" }, (m) => m.type === "engines.insight.result");
  expect(controlCalls).toBe(before + 1);
  await ask("engines.insight", { id: "claude", refresh: true }, (m) => m.type === "engines.insight.result");
  expect(controlCalls).toBe(before + 2);
});

test("engines.insight for an agent that is not installed answers without starting anything", async () => {
  const before = controlCalls;
  const r = await ask("engines.insight", { id: "codex" }, (m) => m.type === "engines.insight.result");
  expect(r.at(-1).data.insight.usage.note).toBe("Not installed.");
  expect(controlCalls).toBe(before);
});

test("engines.insight rejects an unknown engine id", async () => {
  const r = await ask("engines.insight", { id: "nope" }, (m) => m.type === "error");
  expect(r.at(-1).type).toBe("error");
});

// ---- agents over the socket ----

test("agent.send for a workspace that does not exist is refused in words", async () => {
  const r = await ask("agent.send", { workspaceId: "ws-nope00", engine: "claude", text: "hi" }, (m) => m.type === "agent.refused");
  expect(r.at(-1).data.why).toBe("that workspace is gone or archived");
});

test("agent.send validates its input like every request", async () => {
  expect((await ask("agent.send", { workspaceId: "ws-a", engine: "claude", text: "" }, (m) => m.type === "error")).at(-1).type).toBe("error");
  expect((await ask("agent.send", { workspaceId: "ws-a", engine: "nope", text: "x" }, (m) => m.type === "error")).at(-1).type).toBe("error");
});

test("agent.approve for a question that is not waiting is refused", async () => {
  const r = await ask("agent.approve", { workspaceId: "ws-nope00", approvalId: "ap-1", optionId: "allow" }, (m) => m.type === "agent.refused");
  expect(r.at(-1).data.why).toContain("no longer waiting");
});

test("plugin.*: the list starts empty and a preview of a missing folder is refused in words (nothing written)", async () => {
  expect((await ask("plugin.list", {}, (m) => m.type === "plugin.state")).at(-1).data.plugins).toEqual([]);
  const r = (await ask("plugin.preview", { source: "/definitely/not/here", agents: ["claude"] }, (m) => m.type === "plugin.refused")).at(-1);
  expect(r.data.why).toContain("does not exist");
});

test("remote.*: off by default; a pairing code and a revoke come back as remote.state on the local socket", async () => {
  const st = (await ask("remote.state.get", {}, (m) => m.type === "remote.state")).at(-1).data;
  expect(st.enabled).toBe(false);
  expect(st.listening).toBeNull();
  expect(st.pairing).toBeNull();
  const p = (await ask("remote.pair.start", {}, (m) => m.type === "remote.state")).at(-1).data;
  expect(p.pairing.code).toMatch(/^\d{8}$/);
  expect((await ask("remote.device.revoke", { id: "nope" }, (m) => m.type === "remote.state")).at(-1).data.devices).toEqual([]);
});

test("a refused workspace.ports also clears the list: the app is never left showing ports that were there before", async () => {
  const got = await ask("workspace.ports", { id: "ws-nope" }, (m) => m.type === "workspace.ports.result");
  expect(got.map((m) => m.type)).toEqual(["workspace.refused", "workspace.ports.result"]);
  expect(got[1].data).toMatchObject({ id: "ws-nope", ports: [] });
});

// The `belay` command as a real process against a real belayd on a temp socket, with a fake claude and a simulated person who
// answers the cards. Nothing here touches the user's own Belay, home folder or agents.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import type { Proc, Spawn } from "../agents/process";
import { startServer } from "../server";
import { CliService } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-cli-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const MAIN = join(import.meta.dir, "main.ts");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude: "hang" never answers, "ask" raises its own permission question, anything else finishes at once. */
function fakeClaude(): Proc & { sent: any[] } {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    sent, lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "user") {
        const text = m.message.content[0].text as string;
        out({ type: "system", subtype: "init", session_id: "cs-" + Math.random(), permissionMode: "manual", model: "fake" });
        if (text.includes("hang")) return;
        if (text.includes("ask")) out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
        else out({ type: "result", subtype: "success", is_error: false, result: "ok" });
      }
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}

const agents: ReturnType<typeof fakeClaude>[] = [];
let server: ReturnType<typeof startServer>;
/** The simulated person: sees every card and answers per `decision`. Agent cards of its own are left alone (those wait for it). */
let decision: "allow" | "deny" | "ignore" = "allow";
const cards: { title: string; detail: string | null; where: string }[] = [];
let person: { write(s: string): void };

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => { const a = fakeClaude(); agents.push(a); return a; };
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
  // The project is added in the app, as a person would; the CLI never adds projects.
  const added = await Bun.connect({ unix: sock, socket: { data() {} } });
  added.write(JSON.stringify({ v: 1, id: "x", type: "workspace.project.add", data: { path: repo } }) + "\n");
  await Bun.sleep(400); added.end();
  let buf = "";
  person = await Bun.connect({
    unix: sock,
    socket: {
      data(s, c) {
        buf += c.toString();
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
          if (m.type === "cli.approval") {
            cards.push({ title: m.data.title, detail: m.data.detail, where: "app" });
            if (decision !== "ignore") s.write(JSON.stringify({ v: 1, id: "p", type: "cli.answer", data: { id: m.data.id, allow: decision === "allow" } }) + "\n");
          }
          const ev = m.type === "agent.event" ? m.data.event : null;
          if (ev?.kind === "approval" && ev.title.startsWith("A command-line tool")) {
            cards.push({ title: ev.title, detail: ev.detail, where: m.data.workspaceId });
            if (decision !== "ignore") s.write(JSON.stringify({ v: 1, id: "p", type: "agent.approve", data: { workspaceId: m.data.workspaceId, approvalId: ev.id, optionId: decision === "allow" ? "once" : "deny" } }) + "\n");
          }
        }
      },
    },
  });
});
afterAll(() => server.stop());

async function belay(args: string[], env: Record<string, string> = {}, stdin?: string) {
  const p = Bun.spawn(["bun", MAIN, ...args], { env: { PATH: process.env.PATH!, BELAY_SOCKET: sock, ...env }, stdout: "pipe", stderr: "pipe", stdin: stdin === undefined ? "ignore" : new Blob([stdin]) });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}
const json = (r: { out: string }) => JSON.parse(r.out);

test("Belay not running: a clear message and exit 5, plain and --json", async () => {
  const none = join(tmp, "nothing.sock");
  const a = await belay(["status", "--socket", none]);
  expect(a.code).toBe(5);
  expect(a.err).toContain("Belay is not running");
  const b = await belay(["status", "--json", "--socket", none]);
  expect(b.code).toBe(5);
  expect(json(b)).toEqual({ ok: false, error: { kind: "not-running", message: "Belay is not running. Open the Belay app, then try again." } });
});

test("bad use is exit 2 and never reaches the socket", async () => {
  expect((await belay(["nonsense"])).code).toBe(2);
  expect((await belay(["wait", "ws-aaaaaa"])).code).toBe(2);
  expect((await belay(["wait", "ws-aaaaaa", "--until", "soon"])).code).toBe(2);
  expect((await belay(["status", "--nope"])).code).toBe(2);
  expect((await belay(["--version"])).out).toContain("protocol 1");
});

test("reads answer with no card: status, agents list, workspaces list", async () => {
  const before = cards.length;
  const s = await belay(["status", "--json"]);
  expect(s.code).toBe(0);
  expect(json(s)).toMatchObject({ ok: true, running: true, protocol: 1, workspaces: 0, working: 0, blocked: 0 });
  const a = json(await belay(["agents", "list", "--json"]));
  expect(a.agents.find((x: any) => x.id === "claude")).toMatchObject({ installed: true, auth: "signed-in" });
  expect(json(await belay(["workspaces", "list", "--json"])).workspaces).toEqual([]);
  expect((await belay(["status"])).out).toContain("Belay is running");
  expect(cards.length).toBe(before);
});

let ws = "";
test("create asks first: a no makes nothing (exit 6), a yes makes a worktree workspace", async () => {
  decision = "deny";
  const no = await belay(["workspaces", "create", "repo", "First try", "--json"]);
  expect(no.code).toBe(6);
  expect(json(no).error.kind).toBe("denied");
  expect(json(await belay(["workspaces", "list", "--json"])).workspaces).toEqual([]);
  expect(cards.at(-1)!.title).toContain("start a workspace: First try");

  decision = "allow";
  const ok = await belay(["workspaces", "create", "repo", "First try", "--json"]);
  expect(ok.code).toBe(0);
  ws = json(ok).workspace.id;
  expect(ws).toMatch(/^ws-/);
  expect(json(ok).workspace.branch).toContain("belay/");
  expect(json(await belay(["workspaces", "list", "--json"])).workspaces.map((w: any) => w.id)).toEqual([ws]);
});

test("send asks first: a no sends nothing; a yes sends, and wait --until settled returns 0 over the real state", async () => {
  decision = "deny";
  const no = await belay(["send", ws, "do the thing", "--json"]);
  expect(no.code).toBe(6);
  expect(agents.flatMap((a) => a.sent).some((m) => m.type === "user")).toBe(false);

  decision = "allow";
  const sent = await belay(["send", "First try", "do the thing", "--json"]);
  expect(sent.code).toBe(0);
  expect(sent.out).not.toContain("do the thing"); // the text is never echoed back
  expect(cards.at(-1)!.where).toBe(ws);
  expect(cards.at(-1)!.detail).toBe("do the thing");
  const w = await belay(["wait", ws, "--until", "settled", "--timeout", "10", "--json"]);
  expect(w.code).toBe(0);
  expect(json(w)).toMatchObject({ ok: true, outcome: "settled", state: "idle", workspaceId: ws });
  expect(agents.flatMap((a) => a.sent).find((m) => m.type === "user").message.content[0].text).toBe("do the thing");
});

test("an agent that stops to ask a person is blocked: wait exits 3 and never answers for them; send is refused meanwhile", async () => {
  const sent = await belay(["send", ws, "please ask first", "-"].slice(0, 3));
  expect(sent.code).toBe(0);
  const w = await belay(["wait", ws, "--until", "blocked", "--timeout", "10", "--json"]);
  expect(w.code).toBe(3);
  expect(json(w)).toMatchObject({ outcome: "blocked", state: "blocked" });
  expect(json(w).waiting).toContain("ls");
  expect(agents.flatMap((a) => a.sent).some((m) => m.type === "control_response")).toBe(false);
  const again = await belay(["send", ws, "more", "--json"]);
  expect(again.code).toBe(1);
  expect(json(again).error.kind).toBe("busy");
  // Also in agents list and status, from the same real state.
  expect(json(await belay(["status", "--json"])).blocked).toBe(1);
  expect(json(await belay(["agents", "list", "--json"])).sessions[0]).toMatchObject({ workspaceId: ws, state: "blocked" });
});

test("a turn that never ends times out: wait exits 4", async () => {
  // A second workspace whose agent never answers.
  decision = "allow";
  await belay(["workspaces", "create", "repo", "Second", "--json"]).then(async (r) => {
    const id = json(r).workspace.id;
    expect((await belay(["send", id, "hang forever", "--json"])).code).toBe(0);
    const w = await belay(["wait", id, "--until", "settled", "--timeout", "1", "--json"]);
    expect(w.code).toBe(4);
    expect(json(w)).toMatchObject({ outcome: "timeout", state: "working" });
  });
});

test("unknown workspace and an unanswered card are clear failures; archive asks first", async () => {
  const m = await belay(["wait", "ws-zzzzzz", "--until", "settled", "--json"]);
  expect(m.code).toBe(2);
  expect(json(m).error.kind).toBe("missing");

  decision = "deny";
  expect((await belay(["workspaces", "archive", ws, "--json"])).code).toBe(6);
  expect(json(await belay(["workspaces", "list", "--json"])).workspaces.find((w: any) => w.id === ws).archived).toBe(false);
  decision = "allow";
  const ok = await belay(["workspaces", "archive", ws, "--json"]);
  expect(ok.code).toBe(0);
  expect(json(ok).workspace.archived).toBe(true);
});

test("output carries no secrets: environment values never appear", async () => {
  const r = await belay(["status", "--json"], { ANTHROPIC_API_KEY: "sk-secret-123", GITHUB_TOKEN: "ghp_secret" });
  const all = (await belay(["workspaces", "list", "--archived", "--json"], { ANTHROPIC_API_KEY: "sk-secret-123" })).out + r.out + r.err;
  expect(all).not.toContain("secret");
});

test("a card nobody answers is a no (service level, short clock)", async () => {
  const pushed: string[] = [];
  const svc = new CliService({
    workspaces: { list: () => ({ projects: [{ id: "p", name: "p", path: "/p", defaultBranch: "main", branches: [] }], workspaces: [] }), project: () => ({ name: "p" }), createWorkspace: async () => { throw new Error("must not run"); } } as any,
    agents: {} as any, engines: async () => [], archive: async () => { throw new Error("must not run"); }, created: () => {}, push: (t) => { pushed.push(t); }, askMs: 30,
  });
  const r = await svc.create("p", "t");
  expect(r).toMatchObject({ ok: false, code: "denied" });
  expect(pushed).toEqual(["cli.approval", "cli.approval.resolved"]);
});

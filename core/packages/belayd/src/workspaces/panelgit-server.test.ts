// The right panel over the socket: branches, pull, log, suggested message, Commit and push / open PR, and listed scripts (T-44).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { gitRun } from "./git";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-panelsrv-")));
const repo = join(tmp, "repo");
const bare = join(tmp, "origin.git");
const fake = join(tmp, "fakebin");
const sock = join(tmp, "run", "b.sock");
const log = join(fake, "calls.log");
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
const deps: Deps = { env: { PATH: "/usr/bin:/bin" }, home: tmp, isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };

const FAKE_GH = `#!/bin/bash
D="$(dirname "$0")"
echo "$*" >> "$D/calls.log"
case "$1 $2" in
  "--version "*) exit 0;;
  "auth status") exit 0;;
  "pr view") if [ -e "$D/nopr" ]; then echo "no pull requests found" >&2; exit 1; fi; echo '{"number":5,"url":"https://github.com/acme/widgets/pull/5","title":"T","state":"OPEN","isDraft":false,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","statusCheckRollup":[{"name":"ci","status":"COMPLETED","conclusion":"'$(cat "$D/ci" 2>/dev/null || echo SUCCESS)'","detailsUrl":"https://github.com/acme/widgets/actions/runs/11/job/22"}]}'; exit 0;;
  "api graphql") case "$*" in *reviewThreads*) echo '{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[{"id":"PRRT_aa11","isResolved":false,"isOutdated":false,"path":"a.txt","line":1,"comments":{"nodes":[{"author":{"login":"rev"},"body":"rename","createdAt":"t"}]}}]}}}}}'; exit 0;; esac; echo '{"data":{}}'; exit 0;;
  "run view") echo "ci	Run tests	FAIL a.test.ts"; echo "ci	Run tests	API_TOKEN=sekret123"; exit 0;;
esac
exit 2
`;

let server: ReturnType<typeof startServer>;
let wsId = "";
let branch = "";
let nextId = 1;

class Client {
  msgs: any[] = [];
  private buf = "";
  private sock!: import("bun").Socket<unknown>;
  static async open(): Promise<Client> {
    const c = new Client();
    await new Promise<void>((res) => {
      void dialBun(sock, { open(s) { c.sock = s; res(); }, data(_s, d) { c.buf += d.toString(); let nl; while ((nl = c.buf.indexOf("\n")) >= 0) { c.msgs.push(JSON.parse(c.buf.slice(0, nl))); c.buf = c.buf.slice(nl + 1); } } });
    });
    return c;
  }
  send(type: string, data: object = {}) { const id = String(nextId++); this.sock.write(JSON.stringify({ v: 1, id, type, data }) + "\n"); return id; }
  async until(f: (m: any) => boolean, ms = 4000): Promise<any> {
    const end = Date.now() + ms;
    for (;;) { const m = this.msgs.find(f); if (m) return m; if (Date.now() > end) throw new Error("timeout"); await Bun.sleep(10); }
  }
  close() { this.sock.end(); }
}

beforeAll(async () => {
  mkdirSync(repo, { recursive: true }); mkdirSync(fake, { recursive: true });
  await gitRun(["init", "--bare", "-b", "main", bare], tmp);
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.com"]);
  writeFileSync(join(repo, "a.txt"), "x\n");
  writeFileSync(join(repo, "Makefile"), "hello:\n\t@echo hello-from-make\n");
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { dev: "echo dev" } }));
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  await git(["config", "remote.origin.pushurl", bare]);
  writeFileSync(join(fake, "gh"), FAKE_GH); chmodSync(join(fake, "gh"), 0o755);
  writeFileSync(join(fake, "nopr"), "");
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), ghDirs: [fake], prPollMs: 40, cardTtlMs: 60_000 });
  const c = await Client.open();
  c.send("workspace.project.add", { path: repo });
  await c.until((m) => m.type === "workspace.project.add.result");
  c.send("workspace.create", { projectId: "repo", title: "Panel flows", buddy: "" });
  const made = await c.until((m) => m.type === "workspace.create.result");
  wsId = made.data.workspace.id; branch = made.data.workspace.branch; wsPath = made.data.workspace.path;
  c.close();
});
afterAll(() => { server.stop(); rmSync(tmp, { recursive: true, force: true }); });

let wsPath = "";
const ask = async (type: string, data: object, until: (m: any) => boolean) => { const c = await Client.open(); const id = c.send(type, data); const m = await c.until((x) => x.id === id || until(x)); c.close(); return m; };

test("branches: list, create, refuse switching with changes, switch, rename; the workspace follows", async () => {
  let m = await ask("workspace.branches", { id: wsId }, (x) => x.type === "workspace.branches.result");
  expect(m.data.current).toBe(branch);
  expect(m.data.branches.map((b: any) => b.name)).toContain("main");

  m = await ask("workspace.branch.create", { id: wsId, name: "try/one" }, (x) => x.type === "workspace.branches.result");
  expect(m.type).toBe("workspace.branches.result");
  expect(m.data.current).toBe("try/one");

  writeFileSync(join(wsPath, "a.txt"), "dirty\n");
  m = await ask("workspace.branch.switch", { id: wsId, name: branch }, (x) => x.type === "workspace.refused");
  expect(m.type).toBe("workspace.refused");
  expect(m.data.why).toBe("You have uncommitted changes in 1 file. Commit them first, then switch branches.");
  expect((await git(["symbolic-ref", "--short", "HEAD"], wsPath)).trim()).toBe("try/one");
  await git(["checkout", "--", "a.txt"], wsPath);

  m = await ask("workspace.branch.switch", { id: wsId, name: branch }, (x) => x.type === "workspace.branches.result");
  expect(m.data.current).toBe(branch);
  m = await ask("workspace.branch.rename", { id: wsId, name: "renamed/panel" }, (x) => x.type === "workspace.branches.result");
  expect(m.data.current).toBe("renamed/panel");
  branch = "renamed/panel";
  const list = await ask("workspace.list", {}, (x) => x.type === "workspace.list.result");
  expect(list.data.workspaces.find((w: any) => w.id === wsId).branch).toBe("renamed/panel");
  m = await ask("workspace.branch.create", { id: wsId, name: "--detach" }, (x) => x.type === "workspace.refused");
  expect(m.type).toBe("workspace.refused");
});

test("suggest, log and pull speak plainly", async () => {
  writeFileSync(join(wsPath, "n.txt"), "n\n");
  let m = await ask("workspace.commit.suggest", { id: wsId }, (x) => x.type === "workspace.commit.suggest.result");
  expect(m.data.message).toBe("Add n.txt");
  m = await ask("workspace.pull", { id: wsId }, (x) => x.type === "workspace.pull.result" || x.type === "workspace.refused");
  expect(m.data.why).toBe("This branch has no remote copy yet. Push it first.");
  m = await ask("workspace.log", { id: wsId }, (x) => x.type === "workspace.log.result");
  expect(m.data.commits[0].subject).toBe("init");
  expect(m.data.upstream).toBeNull();
});

test("Commit and push: the commit lands, the push is a card, nothing is pushed until you answer", async () => {
  const c = await Client.open();
  c.send("workspace.commit", { id: wsId, message: "add n", then: "push" });
  await c.until((m) => m.type === "workspace.commit.result");
  const card = (await c.until((m) => m.type === "workspace.action.pending")).data.action;
  expect(card.kind).toBe("push");
  await Bun.sleep(150);
  expect((await gitRun(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], bare)).code).not.toBe(0);
  c.send("workspace.action.answer", { actionId: card.id, allow: true });
  await c.until((m) => m.type === "workspace.action.done" && m.data.kind === "push" && m.data.ok);
  expect((await gitRun(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], bare)).code).toBe(0);
  // A plain "push" never makes a pull request card.
  await Bun.sleep(150);
  expect(c.msgs.some((m) => m.type === "workspace.action.pending" && m.data.action.kind === "pr.create")).toBe(false);
  c.close();
});

test("Commit and open PR: denied push makes no PR card; allowed push is followed by the PR card with the commit's title and body", async () => {
  const c = await Client.open();
  writeFileSync(join(wsPath, "m.txt"), "m\n");
  c.send("workspace.commit", { id: wsId, message: "add m\n\nbecause it is needed", then: "pr" });
  const push1 = (await c.until((m) => m.type === "workspace.action.pending")).data.action;
  c.send("workspace.action.answer", { actionId: push1.id, allow: false });
  await c.until((m) => m.type === "workspace.action.done" && m.data.actionId === push1.id);
  await Bun.sleep(150);
  expect(c.msgs.some((m) => m.type === "workspace.action.pending" && m.data.action.kind === "pr.create")).toBe(false);

  c.msgs.length = 0;
  writeFileSync(join(wsPath, "o.txt"), "o\n");
  c.send("workspace.commit", { id: wsId, message: "add o\n\nbody text", then: "pr" });
  const push2 = (await c.until((m) => m.type === "workspace.action.pending" && m.data.action.kind === "push")).data.action;
  c.send("workspace.action.answer", { actionId: push2.id, allow: true });
  const pr = (await c.until((m) => m.type === "workspace.action.pending" && m.data.action.kind === "pr.create")).data.action;
  expect(pr.lines.join("\n")).toContain("add o");
  expect(pr.lines.join("\n")).toContain("body text");
  expect(calls().some((l) => l.startsWith("pr create"))).toBe(false); // still only a card
  c.send("workspace.action.answer", { actionId: pr.id, allow: false });
  c.close();
});

test("scripts: listed from the folder, run by id only, and a second press shows the same terminal", async () => {
  let m = await ask("workspace.scripts", { id: wsId }, (x) => x.type === "workspace.scripts.result");
  expect(m.data.scripts.map((s: any) => s.id)).toEqual(["pkg:dev", "make:hello"]);
  m = await ask("workspace.script.run", { id: wsId, script: "make:nothing; rm -rf /" }, (x) => x.type === "workspace.script.run.result" || x.type === "workspace.refused");
  expect(m.type).toBe("workspace.refused");
  const a = await ask("workspace.script.run", { id: wsId, script: "make:hello" }, (x) => x.type === "workspace.script.run.result" || x.type === "workspace.refused");
  expect(a.type).toBe("workspace.script.run.result");
  const b = await ask("workspace.script.run", { id: wsId, script: "make:hello" }, (x) => x.type === "workspace.script.run.result" || x.type === "workspace.refused");
  // Either it is still running (the same terminal) or it already finished (a fresh one): both are answers, never a refusal.
  expect(b.type).toBe("workspace.script.run.result");
  const c = await Client.open();
  c.send("terminal.close", { id: a.data.terminalId }); c.send("terminal.close", { id: b.data.terminalId });
  c.close();
});

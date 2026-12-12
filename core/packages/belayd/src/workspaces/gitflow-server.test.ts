// The socket side of the git flow: cards are pushed, only workspace.action.answer runs them, PR polling runs only while watched.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { gitRun } from "./git";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-flowsrv-")));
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
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  await git(["config", "remote.origin.pushurl", bare]);
  writeFileSync(join(fake, "gh"), FAKE_GH); chmodSync(join(fake, "gh"), 0o755);
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), ghDirs: [fake], prPollMs: 40, cardTtlMs: 60_000 });
  const c = await Client.open();
  c.send("workspace.project.add", { path: repo });
  await c.until((m) => m.type === "workspace.project.add.result");
  c.send("workspace.create", { projectId: "repo", title: "Gate me", buddy: "" });
  const made = await c.until((m) => m.type === "workspace.create.result");
  wsId = made.data.workspace.id; branch = made.data.workspace.branch;
  writeFileSync(join(made.data.workspace.path, "f.txt"), "f\n");
  c.send("workspace.commit", { id: wsId, message: "add f" });
  await c.until((m) => m.type === "workspace.commit.result");
  c.close();
});
afterAll(() => { server.stop(); rmSync(tmp, { recursive: true, force: true }); });

const remoteHas = async () => (await gitRun(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], bare)).code === 0;

test("propose pushes a card and runs nothing; deny runs nothing; allow pushes", async () => {
  const c = await Client.open();
  c.send("workspace.action.propose", { id: wsId, action: "push" });
  const card = (await c.until((m) => m.type === "workspace.action.pending")).data.action;
  expect(card).toMatchObject({ kind: "push", origin: "you", workspaceId: wsId });
  await Bun.sleep(150);
  expect(await remoteHas()).toBe(false);

  c.send("workspace.action.answer", { actionId: card.id, allow: false });
  const no = await c.until((m) => m.type === "workspace.action.done");
  expect(no.data.ok).toBe(false);
  expect(await remoteHas()).toBe(false);

  c.msgs.length = 0;
  c.send("workspace.action.propose", { id: wsId, action: "push" });
  const card2 = (await c.until((m) => m.type === "workspace.action.pending")).data.action;
  c.send("workspace.action.answer", { actionId: card2.id, allow: true });
  const yes = await c.until((m) => m.type === "workspace.action.done");
  expect(yes.data).toMatchObject({ ok: true, kind: "push" });
  expect(await remoteHas()).toBe(true);
  c.close();
});

test("an answer needs a real card id; a guess or a replay does nothing; the agent tool path cannot answer", async () => {
  const c = await Client.open();
  c.send("workspace.action.answer", { actionId: "act-0000000000000000", allow: true });
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("no longer waiting");
  // the agent's tool makes a card (origin agent) and is told to wait
  writeFileSync(join(fake, "nopr"), "");
  const reply = await server.agentGit.git_pr(wsId, { title: "From the agent" });
  expect(reply.status).toBe("needs-user");
  const card = (await c.until((m) => m.type === "workspace.action.pending" && m.data.action.origin === "agent")).data.action;
  expect(card.kind).toBe("pr.create");
  expect(calls().some((l) => l.startsWith("pr create"))).toBe(false);
  c.send("workspace.action.answer", { actionId: card.id, allow: false });
  await c.until((m) => m.type === "workspace.action.done" && m.data.actionId === card.id);
  expect(calls().some((l) => l.startsWith("pr create"))).toBe(false);
  rmSync(join(fake, "nopr"));
  c.close();
});

test("status over the socket reports a clean tree after the commit", async () => {
  const c = await Client.open();
  c.send("workspace.status", { id: wsId });
  const path = (await c.until((m) => m.type === "workspace.status.result")).data.status;
  expect(path.files).toEqual([]);
  c.close();
});

test("PR status is polled only while a pane watches, and only changes are pushed", async () => {
  const c = await Client.open();
  const n0 = calls().filter((l) => l.startsWith("pr view")).length;
  await Bun.sleep(200);
  expect(calls().filter((l) => l.startsWith("pr view")).length).toBe(n0); // nobody watching: no polling at all

  c.send("workspace.pr.watch", { id: wsId, open: true });
  const first = await c.until((m) => m.type === "workspace.pr.status.result");
  expect(first.data.pr).toMatchObject({ number: 5, review: "approved", checksState: "pass" });
  await Bun.sleep(250); // several poll ticks, nothing changed: no further pushes
  expect(c.msgs.filter((m) => m.type === "workspace.pr.status.result").length).toBe(1);
  expect(calls().filter((l) => l.startsWith("pr view")).length).toBeGreaterThan(n0 + 1);

  writeFileSync(join(fake, "ci"), "FAILURE");
  await c.until((m) => m.type === "workspace.pr.status.result" && m.data.pr.checksState === "fail");

  c.send("workspace.pr.watch", { id: wsId, open: false });
  await c.until((m) => m.type === "pong" && m.id !== "x");
  await Bun.sleep(120);
  const n1 = calls().filter((l) => l.startsWith("pr view")).length;
  await Bun.sleep(250);
  expect(calls().filter((l) => l.startsWith("pr view")).length).toBe(n1); // pane closed: polling stopped
  c.close();
});

test("closing the connection stops its watch", async () => {
  const c = await Client.open();
  c.send("workspace.pr.watch", { id: wsId, open: true });
  await c.until((m) => m.type === "workspace.pr.status.result");
  c.close();
  await Bun.sleep(150);
  const n = calls().filter((l) => l.startsWith("pr view")).length;
  await Bun.sleep(250);
  expect(calls().filter((l) => l.startsWith("pr view")).length).toBe(n);
});

test("review comments over the socket: add, resolve, list, send refuses with none open", async () => {
  const c = await Client.open();
  c.send("workspace.review.add", { id: wsId, path: "f.txt", line: 1, text: "use a better name", lineText: "f" });
  const added = await c.until((m) => m.type === "workspace.review.result" && m.data.comments.length === 1);
  const cid = added.data.comments[0].id;
  c.msgs.length = 0;
  c.send("workspace.review.update", { id: wsId, commentId: cid, resolved: true });
  await c.until((m) => m.type === "workspace.review.result" && m.data.comments[0].resolved);
  c.send("workspace.review.send", { id: wsId, engine: "claude" });
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("no open comments");
  c.send("workspace.review.update", { id: wsId, commentId: cid, resolved: false });
  await c.until((m) => m.type === "workspace.review.result" && !m.data.comments[0].resolved);
  // Claude is not installed in this fake environment: the send is refused by the normal agent path, and the comment stays unsent.
  c.msgs.length = 0;
  c.send("workspace.review.send", { id: wsId, engine: "claude" });
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("not installed");
  c.send("workspace.review.list", { id: wsId });
  expect((await c.until((m) => m.type === "workspace.review.result")).data.comments[0].sentAt).toBeNull();
  c.close();
});

test("watching a PR: toggle, list, refuse unknown, and a failing check becomes a notice through the policy", async () => {
  rmSync(join(fake, "nopr"), { force: true }); rmSync(join(fake, "ci"), { force: true });
  const c = await Client.open();
  c.send("workspace.pr.notify", { id: "ws-zzzzzz", on: true });
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toBe("no such workspace");
  c.send("workspace.pr.notify", { id: wsId, on: true });
  expect((await c.until((m) => m.type === "workspace.pr.notify.state" && m.data.ids.includes(wsId))).data.ids).toEqual([wsId]);
  c.msgs.length = 0;
  c.send("workspace.pr.notify.list");
  expect((await c.until((m) => m.type === "workspace.pr.notify.state")).data.ids).toEqual([wsId]);
  // baseline look (passing), then the check fails
  await Bun.sleep(1300);
  writeFileSync(join(fake, "ci"), "FAILURE");
  try {
    const n = await c.until((m) => m.type === "notify.show", 6000);
    expect(n.data.notice).toMatchObject({ kind: "failed", link: { workspaceId: wsId } });
    expect(n.data.notice.title).toContain("#5");
  } finally { rmSync(join(fake, "ci"), { force: true }); }
  c.send("workspace.pr.notify", { id: wsId, on: false });
  await c.until((m) => m.type === "workspace.pr.notify.state" && m.data.ids.length === 0);
  c.close();
}, 15_000);

test("CI watch: prepare shows the scrubbed log tail and sends nothing; send needs its own request", async () => {
  writeFileSync(join(fake, "ci"), "FAILURE");
  try {
    const c = await Client.open();
    c.send("workspace.pr.ci.prepare", { id: wsId });
    const r = (await c.until((m) => m.type === "workspace.pr.ci.result")).data;
    expect(r).toMatchObject({ id: wsId, prNumber: 5, check: "ci", truncated: false });
    expect(r.text).toContain("FAIL a.test.ts");
    expect(r.text).not.toContain("sekret123");
    // Watching a failing PR never sends anything by itself.
    c.msgs.length = 0;
    c.send("workspace.pr.watch", { id: wsId, open: true });
    await c.until((m) => m.type === "workspace.pr.status.result");
    await Bun.sleep(200);
    expect(c.msgs.some((m) => m.type === "workspace.pr.ci.sent" || m.type.startsWith("agent."))).toBe(false);
    c.send("workspace.pr.watch", { id: wsId, open: false });
    // The press goes through the normal agent path (claude is not installed here, so it is refused there and nothing is marked sent).
    c.msgs.length = 0;
    c.send("workspace.pr.ci.send", { id: wsId, check: "ci", engine: "claude" });
    expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("not installed");
    expect(c.msgs.some((m) => m.type === "workspace.pr.ci.sent")).toBe(false);
    // A check that is not failing is refused before any agent is asked.
    c.send("workspace.pr.ci.send", { id: wsId, check: "other", engine: "claude" });
    expect((await c.until((m) => m.type === "workspace.refused" && m.data.why.includes("not failing"))).data.why).toBe("That check is not failing.");
    c.close();
  } finally { rmSync(join(fake, "ci"), { force: true }); }
});

test("B-088: fix checks sends only through the agent path; threads list, and reply is a card that posts nothing until allowed", async () => {
  writeFileSync(join(fake, "ci"), "FAILURE");
  try {
    const c = await Client.open();
    c.send("pr.fixchecks", { id: wsId, engine: "claude" });
    expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("not installed");
    expect(c.msgs.some((m) => m.type === "pr.fixchecks.sent")).toBe(false);
    c.send("pr.threads.list", { id: wsId });
    const t = (await c.until((m) => m.type === "pr.threads.result")).data;
    expect(t).toMatchObject({ id: wsId, prNumber: 5 });
    expect(t.threads[0]).toMatchObject({ id: "PRRT_aa11", path: "a.txt", resolved: false });
    const n = () => calls().filter((x) => x.includes("addPullRequestReviewThreadReply")).length;
    const before = n();
    c.msgs.length = 0;
    c.send("pr.thread.reply", { id: wsId, threadId: "PRRT_aa11", body: "done" });
    const card = (await c.until((m) => m.type === "workspace.action.pending")).data.action;
    expect(card.kind).toBe("pr.thread.reply");
    expect(n()).toBe(before);
    c.send("workspace.action.answer", { actionId: card.id, allow: true });
    const done = (await c.until((m) => m.type === "workspace.action.done")).data;
    expect(done).toMatchObject({ ok: true, kind: "pr.thread.reply" });
    expect(n()).toBe(before + 1);
    c.send("pr.thread.resolve", { id: wsId, threadId: "PRRT_zz99" });
    expect((await c.until((m) => m.type === "workspace.refused" && m.data.why.includes("gone"))).data.why).toContain("gone");
    c.close();
  } finally { rmSync(join(fake, "ci"), { force: true }); }
});

test("B-085: git host tokens go in and never come out; the state lists hosts without them", async () => {
  const c = await Client.open();
  const secret = "glpat-NEVER-ECHO-9876";
  c.send("host.token.set", { kind: "gitlab", hostname: "gitlab.example.com", token: secret });
  const st = await c.until((m) => m.type === "host.state");
  expect(st.data.hosts).toContainEqual({ kind: "gitlab", hostname: "gitlab.example.com", connected: true, projects: 0 });
  expect(JSON.stringify(c.msgs)).not.toContain(secret);
  const file = join(tmp, "state", "git-host-tokens.json");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  c.send("host.token.set", { kind: "gitlab", hostname: "bad host!", token: secret });
  await Bun.sleep(100);
  expect(JSON.stringify(c.msgs)).not.toContain(secret);
  c.msgs.length = 0;
  c.send("host.token.clear", { kind: "gitlab", hostname: "gitlab.example.com" });
  expect((await c.until((m) => m.type === "host.state")).data.hosts.some((h: any) => h.hostname === "gitlab.example.com")).toBe(false);
  c.close();
});

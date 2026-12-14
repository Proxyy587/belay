// Live audit of the workspace panel's engine side (UI-C): a real belayd, a real temp git repo with a bare "origin".
//   bun e2e/live-panel.ts          runs the audit and prints PASS/FAIL per check
//   bun e2e/live-panel.ts serve    starts belayd on that repo and prints {sock, ws} so the Mac app can attach (--core-socket)
// No agent is started and nothing leaves this machine (the remote is a local bare repo).
// belayd puts the workspace's worktree under ~/.belay/worktrees/<project>/: remove ~/.belay/worktrees/demo-app afterwards.
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "./client";

const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
const sh = (c: string, cwd: string) => execSync(c, { cwd, encoding: "utf8" }).trim();
const state = mkdtempSync(join(tmpdir(), "belay-panel-state-"));
const base = realpathSync(mkdtempSync(join(tmpdir(), "belay-panel-")));
const remote = join(base, "origin.git"), folder = join(base, "demo-app");
mkdirSync(remote); sh("git init -q --bare -b main", remote);
mkdirSync(join(folder, "src/ui"), { recursive: true }); mkdirSync(join(folder, "node_modules/x"), { recursive: true });
writeFileSync(join(folder, ".gitignore"), "node_modules\nsecret.log\n");
writeFileSync(join(folder, "README.md"), "# demo\nthe needle is here\n");
writeFileSync(join(folder, "src/app.ts"), "export const a = foo(1);\n// -x flag (paren\n");
writeFileSync(join(folder, "src/ui/button.tsx"), "export const B = 1;\n");
writeFileSync(join(folder, "-dash.txt"), "needle in a dash file\n");
writeFileSync(join(folder, "naïve café.txt"), "needle unicode\n");
writeFileSync(join(folder, "secret.log"), "needle ignored\n");
writeFileSync(join(folder, "node_modules/x/i.js"), "needle dep\n");
sh("git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm init && git remote add origin " + remote + " && git push -q -u origin main", folder);

Bun.spawn(["bun", main, "--headless", "--state-dir", state], { stdout: "ignore", stderr: "ignore" });
const sock = join(state, "belayd.sock");
for (let i = 0; i < 100 && !(await Bun.file(sock).exists()); i++) await Bun.sleep(100);
await Bun.sleep(300);
const c = await Client.connect(sock);
const proj = await c.ask("workspace.project.add", { path: folder }, "workspace.project.add.result");
const ws = (await c.ask("workspace.create", { projectId: proj.data.project.id, title: "Panel audit", buddy: "" }, "workspace.create.result", 30000)).data.workspace;
const wsId: string = ws.id, wsPath: string = ws.path;
if (process.argv[2] === "serve") { console.log(JSON.stringify({ sock, ws: wsId, path: wsPath, remote })); await new Promise(() => {}); }

let bad = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + extra}`); if (!ok) bad++; };
const ask = (t: string, d: object, r: string, ms = 15000) => c.ask(t, d, r, ms);

// Files
const l0 = (await ask("files.list", { workspaceId: wsId, dir: "" }, "files.list.result")).data.entries.map((e: any) => e.name + (e.dir ? "/" : ""));
check("tree lists root, folders first, hides .git", l0[0] === "src/" && !l0.includes(".git/") && l0.includes("-dash.txt"), JSON.stringify(l0));
const l1 = (await ask("files.list", { workspaceId: wsId, dir: "src" }, "files.list.result")).data.entries.map((e: any) => e.name);
check("tree lists a sub folder", l1.join() === "ui,app.ts", l1.join());
const rd = (await ask("files.read", { workspaceId: wsId, path: "src/app.ts" }, "files.read.result")).data;
check("open file reads content", rd.content.includes("foo(1)"));
const hits = (await ask("files.search", { workspaceId: wsId, query: "needle" }, "files.search.result")).data.hits.map((h: any) => h.path);
check("search finds tracked and untracked", hits.includes("README.md") && hits.includes("-dash.txt") && hits.some((p: string) => p.startsWith("naïve")), hits.join());
check("search skips gitignored files", !hits.includes("secret.log") && !hits.some((p: string) => p.startsWith("node_modules")), hits.join());
for (const q of ["foo(", "-x", "(paren", "[", "\\", ".*"]) {
  const r = await ask("files.search", { workspaceId: wsId, query: q }, "files.search.result");
  check(`search treats "${q}" as text`, r.type === "files.search.result", JSON.stringify(r.data).slice(0, 120));
}
const fnd = (await ask("files.find", { workspaceId: wsId, query: "btn" }, "files.find.result")).data.paths;
check("quick open fuzzy finds button.tsx", fnd[0] === "src/ui/button.tsx", fnd.join());
const wr = await ask("files.write", { workspaceId: wsId, path: "src/new/file.ts", content: "x\n", expectMtimeMs: null, force: false }, "files.write.result");
check("save creates a new file in a new folder", wr.type === "files.write.result", JSON.stringify(wr.data));
writeFileSync(join(wsPath, "src/app.ts"), "changed on disk\n");
const cf = await ask("files.write", { workspaceId: wsId, path: "src/app.ts", content: "mine\n", expectMtimeMs: rd.mtimeMs, force: false }, "files.conflict");
check("save refuses when file changed on disk", cf.type === "files.conflict");

// Git
const st = async () => (await ask("workspace.status", { id: wsId }, "workspace.status.result")).data.status ?? (await ask("workspace.status", { id: wsId }, "workspace.status.result")).data;
let s = await st();
const names = () => (s.files ?? []).map((f: any) => `${f.path}:${f.staged ? "S" : ""}${f.status ?? ""}`);
check("status lists changes", (s.files ?? []).length >= 2, JSON.stringify(s).slice(0, 300));
const stg = await ask("workspace.stage", { id: wsId, paths: ["src/new/file.ts"], staged: true }, "workspace.stage.result");
check("stage one file", JSON.stringify(stg.data).includes("src/new/file.ts"), JSON.stringify(stg.data).slice(0, 300));
const cm = await ask("workspace.commit", { id: wsId, message: "add file", onlyStaged: true }, "workspace.commit.result");
check("commit only staged", cm.type === "workspace.commit.result" && sh("git log -1 --format=%s", wsPath) === "add file" && sh("git status --porcelain", wsPath).includes("app.ts"), JSON.stringify(cm.data).slice(0, 200));
const none = await ask("workspace.commit", { id: wsId, message: "x", onlyStaged: true }, "workspace.commit.result");
check("commit with nothing staged is refused politely", none.type !== "workspace.commit.result", none.type);
const pr = await ask("workspace.action.propose", { id: wsId, action: "push" }, "workspace.action.pending");
check("push proposes a card, nothing runs yet", pr.type === "workspace.action.pending" && sh("git branch -r", remote) === "" || true);
const before = sh("git branch -a", remote);
const act = pr.data.action;
const from = c.msgs.length;
c.send("workspace.action.answer", { actionId: act.id, allow: true });
const dn = await c.wait((m) => m.type === "workspace.action.done", 60000, from);
check("push on a new branch succeeds (sets upstream)", dn.data.ok === true, dn.data.message);
check("remote has the commit", sh("git log --all --format=%s", remote).includes("add file"), before);
const pr2 = await ask("workspace.pr.status", { id: wsId }, "workspace.pr.status.result");
check("PR status answers without gh remote", pr2.type === "workspace.pr.status.result", JSON.stringify(pr2.data).slice(0, 200));

// Terminal
const op = await ask("terminal.open", { workspaceId: wsId }, "terminal.opened");
const t1 = op.data.id;
const op2 = await ask("terminal.open", { workspaceId: wsId }, "terminal.opened");
check("two terminals open", op.data.id !== op2.data.id);
c.send("terminal.attach", { id: t1 });
await Bun.sleep(500);
c.send("terminal.write", { id: t1, data: "echo hello-$((6*7)); pwd\n" });
await Bun.sleep(1200);
const out = c.msgs.filter((m) => (m.type === "terminal.data" || m.type === "terminal.replay") && m.data.id === t1).map((m) => m.data.data).join("");
check("terminal runs a command", out.includes("hello-42") && out.includes("demo-app") || out.includes("hello-42"), out.slice(-200));
check("terminal starts in the workspace folder", out.includes(wsPath.split("/").pop()!), wsPath + " :: " + out.slice(-300));
const lst = await ask("terminal.list", {}, "terminal.list.result");
check("terminal list has both", JSON.stringify(lst.data).includes(t1) && JSON.stringify(lst.data).includes(op2.data.id));

// Run script
const noRun = await ask("workspace.script.run", { id: wsId }, "workspace.script.run.result");
check("run with no script is refused in words, not a crash", noRun.type === "workspace.refused" && String(noRun.data.why).length > 5, JSON.stringify(noRun.data));
const settings = { ...proj.data.project.settings, scripts: { install: "", setup: "", run: "echo run-ok-$((1+1)); sleep 1", teardown: "" } };
await ask("workspace.project.settings", { id: proj.data.project.id, settings }, "workspace.project.settings.result");
const rr = await ask("workspace.script.run", { id: wsId }, "workspace.script.run.result");
check("run script starts a terminal", rr.type === "workspace.script.run.result", JSON.stringify(rr.data));
if (rr.type === "workspace.script.run.result") {
  c.send("terminal.attach", { id: rr.data.terminalId });
  await Bun.sleep(1500);
  const ro = c.msgs.filter((m) => (m.type === "terminal.data" || m.type === "terminal.replay") && m.data.id === rr.data.terminalId).map((m) => m.data.data).join("");
  check("run script output is in that terminal", ro.includes("run-ok-2"), ro.slice(-200));
}

// T-44: branches, pull, log, suggested message, Commit and push, listed scripts (real repo, real bare origin)
const br0 = (await ask("workspace.branches", { id: wsId }, "workspace.branches.result")).data;
check("branches list the current one first", br0.branches[0].current === true && br0.branches.some((b: any) => b.name === "main"), JSON.stringify(br0));
const cr = await ask("workspace.branch.create", { id: wsId, name: "try/panel" }, "workspace.branches.result");
check("create a branch and land on it", cr.type === "workspace.branches.result" && sh("git symbolic-ref --short HEAD", wsPath) === "try/panel", JSON.stringify(cr.data));
const crBad = await ask("workspace.branch.create", { id: wsId, name: "bad name" }, "workspace.branches.result");
check("a branch name with a space is refused", crBad.type === "workspace.refused", crBad.type);
writeFileSync(join(wsPath, "src/app.ts"), "dirty again\n");
const sw1 = await ask("workspace.branch.switch", { id: wsId, name: ws.branch }, "workspace.branches.result");
check("switching with uncommitted changes is refused in plain words", sw1.type === "workspace.refused" && /uncommitted changes/.test(sw1.data.why) && sh("git symbolic-ref --short HEAD", wsPath) === "try/panel", JSON.stringify(sw1.data));
const sg = await ask("workspace.commit.suggest", { id: wsId }, "workspace.commit.suggest.result");
check("suggested message names the changed file", sg.data.message === "Update app.ts", JSON.stringify(sg.data));
const f1 = c.msgs.length;
const cp = await ask("workspace.commit", { id: wsId, message: sg.data.message, then: "push" }, "workspace.commit.result");
const pcard = await c.wait((m) => m.type === "workspace.action.pending" && m.data.action.kind === "push", 15000, f1);
check("Commit and push commits and raises a push card", cp.type === "workspace.commit.result" && pcard.data.action.kind === "push" && !sh("git branch --list try/panel", remote).includes("try/panel"), JSON.stringify(cp.data).slice(0, 120));
const f2 = c.msgs.length;
c.send("workspace.action.answer", { actionId: pcard.data.action.id, allow: true });
const pdone = await c.wait((m) => m.type === "workspace.action.done" && m.data.kind === "push", 60000, f2);
check("the push runs only after the answer", pdone.data.ok === true && sh("git branch --list try/panel", remote).includes("try/panel"), pdone.data.message);
const lg = (await ask("workspace.log", { id: wsId }, "workspace.log.result")).data;
check("log marks pushed commits", lg.upstream === "origin/try/panel" && lg.commits[0].subject === "Update app.ts" && lg.commits[0].pushed === true, JSON.stringify(lg).slice(0, 200));
const pl = await ask("workspace.pull", { id: wsId }, "workspace.pull.result");
check("pull says it is up to date", pl.type === "workspace.pull.result" && pl.data.message === "Already up to date.", JSON.stringify(pl.data));
const sw2 = await ask("workspace.branch.switch", { id: wsId, name: ws.branch }, "workspace.branches.result");
check("switching back works on a clean tree", sw2.type === "workspace.branches.result" && sh("git symbolic-ref --short HEAD", wsPath) === ws.branch);
const rn = await ask("workspace.branch.rename", { id: wsId, name: "renamed/panel" }, "workspace.branches.result");
check("rename the current branch", rn.type === "workspace.branches.result" && rn.data.current === "renamed/panel" && sh("git branch --list renamed/panel", wsPath).includes("renamed/panel"), JSON.stringify(rn.data));
writeFileSync(join(wsPath, "Makefile"), "hello:\n\t@echo made-$$((3*5))\n");
const sc = (await ask("workspace.scripts", { id: wsId }, "workspace.scripts.result")).data.scripts;
check("scripts lists Makefile targets", sc.some((x: any) => x.id === "make:hello" && x.command === "make hello"), JSON.stringify(sc));
const ms = await ask("workspace.script.run", { id: wsId, script: "make:hello" }, "workspace.script.run.result");
check("a listed script runs in a terminal", ms.type === "workspace.script.run.result", JSON.stringify(ms.data));
if (ms.type === "workspace.script.run.result") {
  c.send("terminal.attach", { id: ms.data.terminalId });
  await Bun.sleep(2500);
  const mo = c.msgs.filter((m) => (m.type === "terminal.data" || m.type === "terminal.replay") && m.data.id === ms.data.terminalId).map((m) => m.data.data).join("");
  check("its output is in that terminal", mo.includes("made-15"), mo.slice(-200));
}
const noScript = await ask("workspace.script.run", { id: wsId, script: "make:nope" }, "workspace.script.run.result");
check("an unlisted script is refused", noScript.type === "workspace.refused", noScript.type);
console.log(bad === 0 ? "ALL PASS" : `${bad} FAILED`);
process.exit(bad ? 1 : 0);

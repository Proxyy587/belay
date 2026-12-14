// T-41: one-click worktree: branch + worktree, detected install (asked, never guessed), env profile (copied as files), list, safe remove.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { Workspaces } from "./service";
import { WorktreeKit, detectInstall, envPlan, type Exec } from "./kit";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-kit-")));
const repo = join(tmp, "app");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
let ws: Workspaces, kit: WorktreeKit, pid = "";
const execs: { argv: string[]; cwd: string }[] = [];
const fakeExec: Exec = async (argv, cwd) => { execs.push({ argv, cwd }); return argv[0] === "bun" && process.env.KIT_FAIL ? { code: 1, out: "boom" } : { code: 0, out: "installed" }; };
let running = false;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@x.y"]);
  writeFileSync(join(repo, "package.json"), "{}"); writeFileSync(join(repo, "bun.lock"), ""); writeFileSync(join(repo, ".env.example"), "KEY=placeholder\n");
  writeFileSync(join(repo, ".gitignore"), ".env\n");
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  writeFileSync(join(repo, ".env"), "KEY=real-secret-canary\n"); // untracked and ignored, like a real project's
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "worktrees"), run: gitRun });
  const p = await ws.addProject(repo);
  pid = p.ok ? p.value.id : "";
  kit = new WorktreeKit({ ws, git: gitRun, exec: fakeExec, agentOf: () => ({ buddy: "ada", running }), archive: (id, rm, force) => ws.archive(id, rm, force) });
});
afterAll(() => { delete process.env.KIT_FAIL; });

describe("detection", () => {
  const dir = (files: string[]) => { const d = mkdtempSync(join(tmp, "d-")); for (const f of files) writeFileSync(join(d, f), ""); return d; };
  test("each supported manager, and unknown means no command", () => {
    expect(detectInstall(dir(["bun.lock"]))?.command).toBe("bun install");
    expect(detectInstall(dir(["bun.lockb"]))?.manager).toBe("bun");
    expect(detectInstall(dir(["pnpm-lock.yaml", "package.json"]))?.command).toBe("pnpm install");
    expect(detectInstall(dir(["yarn.lock", "package.json"]))?.command).toBe("yarn install");
    expect(detectInstall(dir(["package-lock.json"]))?.command).toBe("npm install");
    expect(detectInstall(dir(["package.json"]))?.because).toBe("package.json");
    expect(detectInstall(dir(["requirements.txt"]))?.command).toBe("pip install -r requirements.txt");
    expect(detectInstall(dir(["Cargo.toml"]))?.manager).toBe("cargo");
    expect(detectInstall(dir(["Makefile", "build.sh"]))).toBeNull();
  });
  test("plan reads file names only", () => {
    const p = kit.plan(pid);
    expect(p.ok && p.value.install?.command).toBe("bun install");
    expect(p.ok && p.value.env).toEqual({ example: ".env.example", hasEnv: true });
    expect(JSON.stringify(p)).not.toContain("canary");
  });
});

describe("create", () => {
  test("a worktree under the managed root, installed only when the user said yes, with a placeholder env", async () => {
    execs.length = 0;
    const r = await kit.create({ projectId: pid, title: "fix login", buddy: "", runInstall: true, env: "placeholder", confirmCopyEnv: false });
    expect(r.ok).toBe(true); if (!r.ok) return;
    const w = r.value.workspace;
    expect(w.path.startsWith(join(tmp, "worktrees"))).toBe(true);
    expect(w.branch).toContain("fix-login");
    expect(existsSync(join(w.path, "package.json"))).toBe(true);
    expect(execs).toEqual([{ argv: ["bun", "install"], cwd: w.path }]);
    expect(r.value.install.state).toBe("ran");
    expect(r.value.env.state).toBe("placeholder");
    expect(readFileSync(join(w.path, ".env"), "utf8")).toBe("KEY=placeholder\n");
    expect(statSync(join(w.path, ".env")).mode & 0o777).toBe(0o600);
  });
  test("without runInstall nothing runs", async () => {
    execs.length = 0;
    const r = await kit.create({ projectId: pid, title: "no install", buddy: "", runInstall: false, env: "none", confirmCopyEnv: false });
    expect(r.ok && r.value.install.state).toBe("skipped");
    expect(execs).toEqual([]);
    expect(r.ok && existsSync(join(r.value.workspace.path, ".env"))).toBe(false);
  });
  test("copy needs a confirmation, then copies the file without reading it", async () => {
    expect((await kit.create({ projectId: pid, title: "c1", buddy: "", runInstall: false, env: "copy", confirmCopyEnv: false })).ok).toBe(false);
    const r = await kit.create({ projectId: pid, title: "c2", buddy: "", runInstall: false, env: "copy", confirmCopyEnv: true });
    expect(r.ok && r.value.env.state).toBe("copied");
    expect(r.ok && readFileSync(join(r.value.workspace.path, ".env"), "utf8")).toBe("KEY=real-secret-canary\n");
    expect(JSON.stringify(r)).not.toContain("canary");
  });
  test("an unknown project gets a plain note, never a guessed command", async () => {
    const other = join(tmp, "other"); mkdirSync(other);
    await git(["init", "-b", "main"], other); await git(["config", "user.name", "T"], other); await git(["config", "user.email", "t@x.y"], other);
    writeFileSync(join(other, "Makefile"), "all:\n"); await git(["add", "-A"], other); await git(["commit", "-m", "i"], other);
    const p = await ws.addProject(other);
    execs.length = 0;
    const r = await kit.create({ projectId: p.ok ? p.value.id : "", title: "x", buddy: "", runInstall: true, env: "placeholder", confirmCopyEnv: false });
    expect(r.ok && r.value.install).toMatchObject({ state: "none" });
    expect(r.ok && r.value.env.state).toBe("skipped");
    expect(execs).toEqual([]);
  });
  test("a failed install is reported with its output tail, the worktree is kept", async () => {
    process.env.KIT_FAIL = "1";
    const r = await kit.create({ projectId: pid, title: "fails", buddy: "", runInstall: true, env: "none", confirmCopyEnv: false });
    delete process.env.KIT_FAIL;
    expect(r.ok && r.value.install).toMatchObject({ state: "failed", tail: "boom" });
    expect(r.ok && existsSync(r.value.workspace.path)).toBe(true);
  });
});

describe("list and remove", () => {
  test("rows show dirty count and the agent; a dirty worktree is warned about, then removed on force; the branch is kept", async () => {
    const rows = await kit.list(pid);
    expect(rows.ok).toBe(true); if (!rows.ok) return;
    const row = rows.value.find((x) => x.title === "no install")!;
    expect(row).toMatchObject({ dirty: 0, agent: "ada", running: false });
    writeFileSync(join(row.path, "new.txt"), "x");
    expect((await kit.list(pid)).ok && (await kit.list(pid) as any).value.find((x: any) => x.title === "no install").dirty).toBe(1);
    const warn = await kit.remove(row.workspaceId, false);
    expect(warn.ok && warn.value).toMatchObject({ removed: false, dirty: 1 });
    expect(existsSync(row.path)).toBe(true);
    running = true;
    expect((await kit.remove(row.workspaceId, true)).ok).toBe(false); // an agent is working in it
    running = false;
    const gone = await kit.remove(row.workspaceId, true);
    expect(gone.ok && gone.value).toMatchObject({ removed: true });
    expect(existsSync(row.path)).toBe(false);
    expect(await git(["branch", "--list", row.branch])).toContain(row.branch);
  });
  test("a clean worktree is removed without a warning", async () => {
    const rows = await kit.list(pid);
    const row = rows.ok ? rows.value.find((x) => x.title === "c2")! : null;
    expect(row!.dirty).toBe(0); // the copied .env is git-ignored, so it does not count as work
    const r = await kit.remove(row!.workspaceId, false);
    expect(r.ok && r.value).toMatchObject({ removed: true });
  });
  test("the project folder itself can never be removed", async () => {
    const m = await ws.createWorkspace(pid, "here", "", undefined, true);
    expect(m.ok && (await kit.remove(m.value.id, true)).ok).toBe(false);
  });
});

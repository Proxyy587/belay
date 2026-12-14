// One-click worktree (T-41): a branch and a worktree under ~/.belay/worktrees, the project's install command, an env profile, a list of what
// exists, and a safe remove. Product logic lives here; the app only asks and renders.
//
// Safety, in short:
//  - The install command is never typed by a client. Belay looks at lockfiles and manifests and picks one of six fixed commands (below); the
//    app shows it and sends only "yes". A project whose manager we do not know gets no install and a plain note (never a guess).
//  - Commands run as an argv array, never through a shell.
//  - Env files are COPIED as files, never read: Belay never opens a .env, so no secret value passes through it, a log or the database.
//  - Remove keeps the branch, and a worktree with uncommitted work is refused with a warning until the user says "remove anyway".
import { chmodSync, constants, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { EnvChoice, EnvPlan, InstallPlan, Workspace, WorktreeRow } from "@belay/protocol";
import type { Run } from "./git";
import type { Result, Workspaces } from "./service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

const EXAMPLES = [".env.example", ".env.sample", ".env.template"];

/** Which install command fits this folder, from file names only. Unknown manager: null (nothing is guessed, nothing runs). */
export function detectInstall(dir: string): (InstallPlan & { argv: string[] }) | null {
  const has = (f: string) => existsSync(join(dir, f));
  const plan = (manager: InstallPlan["manager"], argv: string[], because: string) => ({ manager, argv, command: argv.join(" "), because });
  if (has("bun.lock") || has("bun.lockb")) return plan("bun", ["bun", "install"], has("bun.lock") ? "bun.lock" : "bun.lockb");
  if (has("pnpm-lock.yaml")) return plan("pnpm", ["pnpm", "install"], "pnpm-lock.yaml");
  if (has("yarn.lock")) return plan("yarn", ["yarn", "install"], "yarn.lock");
  if (has("package-lock.json")) return plan("npm", ["npm", "install"], "package-lock.json");
  if (has("package.json")) return plan("npm", ["npm", "install"], "package.json");
  if (has("requirements.txt")) return plan("pip", ["pip", "install", "-r", "requirements.txt"], "requirements.txt");
  if (has("pyproject.toml")) return plan("pip", ["pip", "install", "-e", "."], "pyproject.toml");
  if (has("Cargo.toml")) return plan("cargo", ["cargo", "fetch"], "Cargo.toml");
  return null;
}

export function envPlan(dir: string): EnvPlan {
  return { example: EXAMPLES.find((f) => existsSync(join(dir, f))) ?? null, hasEnv: existsSync(join(dir, ".env")) };
}

export type Exec = (argv: string[], cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;
/** Run an argv in a folder with no shell and no stdin; the output is kept (its tail is shown), a time limit stops a hang. */
export const execArgv: Exec = async (argv, cwd, timeoutMs) => {
  try {
    const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, CI: "1" } });
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    try {
      const [o, e, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      return { code, out: `${o}\n${e}`.trim() };
    } finally { clearTimeout(timer); }
  } catch (e) { return { code: 127, out: String(e instanceof Error ? e.message : e) }; }
};

const tail = (s: string, n = 1500) => (s.length > n ? `…${s.slice(-n)}` : s);

export interface KitOptions {
  ws: Workspaces;
  git: Run;
  exec?: Exec;
  /** Which buddy is on this workspace and whether it is working now. */
  agentOf: (workspaceId: string) => { buddy: string; running: boolean };
  /** Archive, with or without removing the folder (the server's version also runs the teardown script and closes terminals). */
  archive: (id: string, removeWorktree: boolean, force: boolean) => Promise<Result<Workspace>>;
  installTimeoutMs?: number;
}

export interface CreateRequest { projectId: string; title: string; buddy: string; base?: string; runInstall: boolean; env: EnvChoice; confirmCopyEnv: boolean }
export interface CreateResult {
  workspace: Workspace;
  install: { state: "none" | "skipped" | "ran" | "failed"; command: string; tail: string };
  env: { state: "none" | "placeholder" | "copied" | "skipped"; note: string };
}

export class WorktreeKit {
  private exec: Exec;
  constructor(private o: KitOptions) { this.exec = o.exec ?? execArgv; }

  plan(projectId: string): Result<{ install: InstallPlan | null; env: EnvPlan }> {
    const p = this.o.ws.project(projectId);
    if (!p) return no("no such project");
    const d = detectInstall(p.path);
    return ok({ install: d ? { manager: d.manager, command: d.command, because: d.because } : null, env: envPlan(p.path) });
  }

  async create(req: CreateRequest): Promise<Result<CreateResult>> {
    const p = this.o.ws.project(req.projectId);
    if (!p) return no("no such project");
    if (req.env === "copy" && !req.confirmCopyEnv) return no("copying the project's .env needs your confirmation first");
    const made = await this.o.ws.createWorkspace(req.projectId, req.title, req.buddy, req.base, false);
    if (!made.ok) return made;
    const w = made.value;
    const env = this.applyEnv(w, p.path, req.env);
    if (env.state === "placeholder" || env.state === "copied") {
      const ig = await this.o.git(["check-ignore", "-q", ".env"], w.path);
      if (ig.code !== 0) env.note += " Warning: .env is not in .gitignore, so it could be committed.";
    }
    // The worktree has its own checkout, so it is what we look at for the install command.
    const d = detectInstall(w.path);
    let install: CreateResult["install"] = { state: "none", command: "", tail: d ? "" : "No known package manager here, so nothing was installed." };
    if (d) {
      if (!req.runInstall) install = { state: "skipped", command: d.command, tail: "" };
      else {
        const r = await this.exec(d.argv, w.path, this.o.installTimeoutMs ?? 600_000);
        install = { state: r.code === 0 ? "ran" : "failed", command: d.command, tail: tail(r.out) };
      }
    }
    return ok({ workspace: w, install, env });
  }

  /** Put an env file in the new worktree by copying a FILE; its contents are never read here. An existing `.env` is never overwritten. */
  private applyEnv(w: Workspace, projectPath: string, choice: EnvChoice): CreateResult["env"] {
    if (choice === "none") return { state: "none", note: "" };
    const dest = join(w.path, ".env");
    const put = (src: string, state: "placeholder" | "copied", what: string): CreateResult["env"] => {
      try {
        copyFileSync(src, dest, constants.COPYFILE_EXCL);
        chmodSync(dest, 0o600);
        return { state, note: what };
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        return { state: "skipped", note: code === "EEXIST" ? ".env already exists in the worktree, so it was left alone." : "could not copy the env file." };
      }
    };
    if (choice === "placeholder") {
      const ex = EXAMPLES.find((f) => existsSync(join(w.path, f))) ?? EXAMPLES.find((f) => existsSync(join(projectPath, f)));
      if (!ex) return { state: "skipped", note: "This project has no .env.example, so no env file was made." };
      return put(existsSync(join(w.path, ex)) ? join(w.path, ex) : join(projectPath, ex), "placeholder", `Copied ${ex} to .env (placeholder values).`);
    }
    const src = join(projectPath, ".env");
    if (!existsSync(src)) return { state: "skipped", note: "The project has no .env to copy." };
    return put(src, "copied", "Copied the project's .env (real values) into this worktree. Keep it out of commits.");
  }

  /** Belay's worktrees for a project (never the project folder itself), with what is uncommitted and which agent is on each. */
  async list(projectId: string): Promise<Result<WorktreeRow[]>> {
    if (!this.o.ws.project(projectId)) return no("no such project");
    const mine = this.o.ws.list().workspaces.filter((w) => w.projectId === projectId && !w.archived && !w.local);
    const rows = await Promise.all(mine.map(async (w): Promise<WorktreeRow> => {
      const st = await this.o.ws.status(w.id);
      const a = this.o.agentOf(w.id);
      return { workspaceId: w.id, title: w.title, branch: w.branch, path: w.path, dirty: st.ok ? st.value.files.length : 0, ahead: st.ok ? st.value.ahead : 0, agent: a.buddy, running: a.running };
    }));
    return ok(rows);
  }

  /** Remove the folder, keep the branch. Dirty and not forced: a warning (counted) instead of removal. */
  async remove(id: string, force: boolean): Promise<Result<{ removed: true; branch: string } | { removed: false; dirty: number; message: string }>> {
    const w = this.o.ws.workspace(id);
    if (!w || w.archived) return no("no such worktree");
    if (w.local) return no("that is your own project folder, not a Belay worktree");
    if (this.o.agentOf(id).running) return no("its agent is working right now: stop it first");
    const st = await this.o.ws.status(id);
    const dirty = st.ok ? st.value.files.length : 0;
    if (dirty > 0 && !force) return ok({ removed: false, dirty, message: `${dirty} file${dirty === 1 ? " has" : "s have"} uncommitted changes. Removing the worktree deletes them for good; the branch is kept.` });
    const r = await this.o.archive(id, true, force);
    return r.ok ? ok({ removed: true, branch: w.branch }) : r;
  }
}

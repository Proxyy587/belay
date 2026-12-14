// Workspaces: a git worktree + branch for one task. Swift renders it; this decides. Never pushes (gitflow.ts does, behind a card), never reads credentials.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, isAbsolute, sep } from "node:path";
import { homedir } from "node:os";
import { Project, ProjectSettings, Workspace, type FileChange, type ParadevImport, type ProjectScripts, type RepoConfig, type WorkspaceStatus, type WorktreeEntry } from "@belay/protocol";
import { noRepoConfig, readRepoConfig, scriptsHash } from "./repoconfig";
import { readParadevImport } from "./paradevimport";
import { gitRun, type Run } from "./git";
import { randomAlnum, slug, validBranch, validProjectId, validRef, validRelPath, validWorkspaceId } from "./names";
import { countLines, parseNumstat, parsePorcelain, parseWorktrees } from "./parse";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

export interface WorkspaceOptions {
  /** Where projects.json-style state lives (workspaces.json). Default ~/.belay. */
  stateDir?: string;
  /** Managed worktree root. Default ~/.belay/worktrees. */
  root?: string;
  run?: Run;
  /** The user's home, where Paradev keeps per-user overrides. Default: the real one. */
  home?: string;
}

const MAX_DIFF = 400 * 1024;
const MAX_FILE = 1024 * 1024;
const MAX_BRANCHES = 50;

const firstLine = (s: string) => s.trim().split("\n")[0]?.slice(0, 300) || "git failed";

export class Workspaces {
  readonly root: string;
  private file: string;
  private dir: string;
  private run: Run;
  private home: string;
  private projects: Project[] = [];
  private workspaces: Workspace[] = [];
  private chain: Promise<unknown> = Promise.resolve();

  constructor(o: WorkspaceOptions = {}) {
    this.dir = o.stateDir ?? join(homedir(), ".belay");
    this.root = o.root ?? join(homedir(), ".belay", "worktrees");
    this.file = join(this.dir, "workspaces.json");
    this.run = o.run ?? gitRun;
    this.home = o.home ?? homedir();
    this.load();
  }

  /** Run one operation at a time so two creates can't pick the same branch. */
  exclusive<T>(f: () => Promise<T>): Promise<T> { return this.serial(f); }
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const p = this.chain.then(f, f);
    this.chain = p.catch(() => {});
    return p;
  }

  private load() {
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      this.projects = (Array.isArray(j?.projects) ? j.projects : []).flatMap((p: unknown) => { const r = Project.safeParse(p); return r.success ? [r.data] : []; });
      this.workspaces = (Array.isArray(j?.workspaces) ? j.workspaces : []).flatMap((w: unknown) => { const r = Workspace.safeParse(w); return r.success ? [r.data] : []; });
    } catch { this.projects = []; this.workspaces = []; }
  }

  private save() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ projects: this.projects, workspaces: this.workspaces }, null, 1), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }

  /** A project as the shell sees it: with what the repository's own `.belay/config.toml` says right now (read fresh, never stored). */
  private shown(p: Project): Project { return { ...p, repo: this.repoView(p, p.approvedHash) }; }

  /**
   * The repository's scripts as Belay sees them: `.belay/config.toml` if it sets any, else what the user imported from Paradev.
   * Either way it is the repository's text, so it runs only when `approved` (the same fingerprint) is true.
   */
  private repoView(p: Project, approvedHash: string): RepoConfig {
    const own = readRepoConfig(p.path, approvedHash);
    const im = p.imported;
    if (!im || (own.found && Object.values(own.scripts).some(Boolean))) return own;
    const any = Object.values(im.scripts).some(Boolean);
    const hash = any ? scriptsHash(im.scripts) : "";
    return { ...noRepoConfig(), found: true, scripts: im.scripts, ports: im.ports.map((x) => x.port).slice(0, 16), hash, approved: any && hash === approvedHash, source: "imported", sources: im.sources };
  }

  /** Read Paradev/Superset files for a project. Reads only; stores nothing. */
  importPreview(id: string): Result<ParadevImport> {
    const p = this.project(id);
    if (!p) return no("no such project");
    return ok(readParadevImport(p.path, this.home));
  }

  /** Keep what the preview showed (`hash` must match what is on disk now). "" forgets the import. It still needs the user's approval to run. */
  importApply(id: string, hash: string): Result<Project> {
    const p = this.project(id);
    if (!p) return no("no such project");
    if (hash === "") {
      const was = p.imported?.hash;
      delete p.imported;
      if (was && p.approvedHash === was) p.approvedHash = "";
      this.save();
      return ok(this.shown(p));
    }
    const r = readParadevImport(p.path, this.home);
    if (!r.found || !r.hash || r.hash !== hash) return no("the Paradev files changed since you looked, or there is nothing to import; review them again");
    p.imported = { from: "paradev", sources: r.sources, scripts: r.scripts, ports: r.ports, hash: r.hash, importedAt: new Date().toISOString() };
    p.approvedHash = ""; // a new import always asks, even if the same text was allowed before
    this.save();
    return ok(this.shown(p));
  }
  list() { return { projects: this.projects.map((p) => this.shown(p)), workspaces: [...this.workspaces] }; }
  shownProject(id: string): Project | undefined { const p = this.project(id); return p && this.shown(p); }

  /** A branch prefix git will accept: lowercase words joined by dashes, ending in one slash, or empty. */
  static cleanPrefix(raw: string): string {
    const parts = raw.toLowerCase().split("/").map((x) => x.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")).filter(Boolean);
    const out = parts.length ? `${parts.join("/")}/`.slice(0, 40) : "";
    return out && !out.endsWith("/") ? out.slice(0, out.lastIndexOf("/") + 1) : out;
  }

  updateSettings(id: string, input: unknown): Result<Project> {
    const p = this.project(id);
    if (!p) return no("no such project");
    const r = ProjectSettings.safeParse(input);
    if (!r.success) return no("those settings are not valid");
    const s = r.data;
    const icon = [...s.icon.trim()].slice(0, 2).join("");
    const base = s.baseBranch.trim();
    if (base && !validRef(base)) return no("that base branch name is not allowed");
    const agent = s.agent.trim();
    if (agent && !/^[a-z0-9][a-z0-9._-]{0,39}$/.test(agent)) return no("that is not an agent id");
    const scripts = Object.fromEntries(Object.entries(s.scripts).map(([k, v]) => [k, v.replace(/\0/g, "").trim()])) as ProjectScripts;
    p.settings = { icon, baseBranch: base, agent, branchPrefix: Workspaces.cleanPrefix(s.branchPrefix), scripts };
    this.save();
    return ok(this.shown(p));
  }

  /** The user's answer to the approval card. Only the fingerprint that is on disk right now can be approved; "" revokes. */
  trust(id: string, hash: string): Result<Project> {
    const p = this.project(id);
    if (!p) return no("no such project");
    if (hash === "") p.approvedHash = "";
    else {
      const repo = this.repoView(p, "");
      if (!repo.hash || repo.hash !== hash) return no("the repository's scripts changed since you looked; review them again");
      p.approvedHash = hash;
    }
    this.save();
    return ok(this.shown(p));
  }

  /** The scripts that may run for this project, slot by slot: the user's own if set, else the repository's if the user approved exactly them. */
  effectiveScripts(projectId: string): { scripts: ProjectScripts; fromRepo: (keyof ProjectScripts)[] } {
    const p = this.project(projectId);
    const none: ProjectScripts = { install: "", setup: "", run: "", teardown: "" };
    if (!p) return { scripts: none, fromRepo: [] };
    const repo = this.repoView(p, p.approvedHash);
    const out = { ...none };
    const fromRepo: (keyof ProjectScripts)[] = [];
    for (const k of Object.keys(none) as (keyof ProjectScripts)[]) {
      if (p.settings.scripts[k]) out[k] = p.settings.scripts[k];
      else if (repo.approved && repo.scripts[k]) { out[k] = repo.scripts[k]; fromRepo.push(k); }
    }
    return { scripts: out, fromRepo };
  }
  workspace(id: string) { return this.workspaces.find((w) => w.id === id); }
  project(id: string) { return this.projects.find((p) => p.id === id); }
  /** Helpers started by this workspace's agent, oldest first. */
  childrenOf(id: string) { return this.workspaces.filter((w) => w.parent === id && !w.archived); }
  /** How many helpers deep this workspace is (0: you started it). */
  depth(id: string): number { let n = 0; for (let w = this.workspace(id); w?.parent && n < 10; w = this.workspace(w.parent)) n++; return n; }

  private git(argv: string[], cwd: string) { return this.run(argv, cwd); }

  private async branches(repo: string): Promise<string[]> {
    const r = await this.git(["for-each-ref", "--format=%(refname:short)", "--", "refs/heads"], repo);
    return r.code === 0 ? r.stdout.split("\n").filter(Boolean).slice(0, MAX_BRANCHES) : [];
  }

  private async defaultBranch(repo: string): Promise<string> {
    const o = await this.git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repo);
    if (o.code === 0 && o.stdout.trim()) return o.stdout.trim().replace(/^origin\//, "");
    const h = await this.git(["symbolic-ref", "--short", "HEAD"], repo);
    if (h.code === 0 && h.stdout.trim()) return h.stdout.trim();
    for (const b of ["main", "master"]) if ((await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], repo)).code === 0) return b;
    return "main";
  }

  addProject(path: string): Promise<Result<Project>> {
    return this.serial(async () => {
      if (!isAbsolute(path)) return no("give the full path to the folder");
      let real: string;
      try { real = realpathSync(path); if (!statSync(real).isDirectory()) return no("that is not a folder"); } catch { return no("that folder does not exist"); }
      const top = await this.git(["rev-parse", "--show-toplevel"], real);
      if (top.code !== 0 || !top.stdout.trim()) return no("that folder is not a git repository");
      let toplevel = top.stdout.trim();
      try { toplevel = realpathSync(toplevel); } catch { /* keep git's answer */ }
      const dup = this.projects.find((p) => p.path === toplevel);
      if (dup) {
        const refreshed = { ...dup, defaultBranch: await this.defaultBranch(toplevel), branches: await this.branches(toplevel) };
        this.projects = this.projects.map((p) => (p.id === dup.id ? refreshed : p));
        this.save();
        return ok(this.shown(refreshed));
      }
      const base = slug(basename(toplevel), 40, "project");
      let id = base;
      for (let n = 2; this.projects.some((p) => p.id === id); n++) id = `${base}-${n}`;
      const project: Project = { id, name: basename(toplevel), path: toplevel, defaultBranch: await this.defaultBranch(toplevel), branches: await this.branches(toplevel), settings: ProjectSettings.parse({}), approvedHash: "" };
      this.projects.push(project);
      this.save();
      return ok(this.shown(project));
    });
  }

  removeProject(id: string): Result<string> {
    if (!validProjectId(id) || !this.projects.some((p) => p.id === id)) return no("no such project");
    if (this.workspaces.some((w) => w.projectId === id && !w.archived)) return no("archive this project's workspaces first");
    this.projects = this.projects.filter((p) => p.id !== id);
    this.workspaces = this.workspaces.filter((w) => w.projectId !== id);
    this.save();
    return ok(id);
  }

  private inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(sep);
  }

  /** realpath-checked: is `p` strictly inside the managed root? */
  insideRoot(p: string): boolean {
    try { return this.inside(realpathSync(this.root), realpathSync(p)); } catch { return false; }
  }

  createWorkspace(projectId: string, title: string, buddy: string, base?: string, local = false, parent?: string, autoTitle = false): Promise<Result<Workspace>> {
    return this.serial(async () => {
      const project = this.projects.find((p) => p.id === projectId);
      if (!project) return no("no such project");
      if (!title.trim()) return no("give the workspace a title");
      if (buddy && !/^[a-z][a-z0-9-]{1,23}$/.test(buddy)) return no("that is not a Crew buddy id");
      const repo = project.path;
      if (local) {
        // Local: the agent works in the project folder itself, on the branch it is on. No worktree, nothing to delete later.
        if (!existsSync(repo)) return no("the project folder is missing");
        const cur = await this.git(["rev-parse", "--abbrev-ref", "HEAD"], repo);
        const here = cur.code === 0 && cur.stdout.trim() && cur.stdout.trim() !== "HEAD" ? cur.stdout.trim() : project.defaultBranch;
        let lid = `ws-${randomAlnum(6)}`;
        while (this.workspaces.some((w) => w.id === lid)) lid = `ws-${randomAlnum(6)}`;
        let lreal = repo;
        try { lreal = realpathSync(repo); } catch { /* keep */ }
        const lws: Workspace = { id: lid, projectId, title: title.trim().slice(0, 200), branch: here, base: here, path: lreal, buddy, createdAt: new Date().toISOString(), archived: false, local: true, ...(parent ? { parent } : {}), ...(autoTitle ? { autoTitle: true } : {}) };
        this.workspaces.push(lws);
        this.save();
        return ok(lws);
      }
      const from = base?.trim() || project.settings.baseBranch || project.defaultBranch;
      if (!validRef(from)) return no("that base branch name is not allowed");
      const baseOk = await this.git(["rev-parse", "--verify", "--quiet", `${from}^{commit}`], repo);
      if (baseOk.code !== 0) return no(`base branch ${from} does not exist (or the repo has no commits yet)`);

      // Forget worktrees whose folders vanished, like a crashed earlier run left behind.
      await this.git(["worktree", "prune"], repo);

      const stem = slug(title);
      let branchSlug = stem;
      const prefix = project.settings.branchPrefix;
      const taken = async (s: string) =>
        (await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/${prefix}${s}`], repo)).code === 0 ||
        this.workspaces.some((w) => w.projectId === projectId && !w.archived && w.path === join(this.root, projectId, `belay-${s}`)) ||
        (existsSync(join(this.root, projectId, `belay-${s}`)) && !this.emptyDir(join(this.root, projectId, `belay-${s}`)));
      while (await taken(branchSlug)) branchSlug = `${stem}-${randomAlnum(4)}`;
      const branch = `${prefix}${branchSlug}`;
      if (!validBranch(branch)) return no("could not make a safe branch name from that title");
      const path = join(this.root, projectId, `belay-${branchSlug}`);

      mkdirSync(join(this.root, projectId), { recursive: true, mode: 0o700 });
      if (existsSync(path)) try { rmdirSync(path); } catch { /* not empty: taken() would have caught it */ }
      const add = await this.git(["worktree", "add", "-b", branch, "--", path, from], repo);
      if (add.code !== 0) {
        // Tolerate a half-made worktree: drop what we made, and only inside the managed root.
        await this.git(["worktree", "remove", "--force", "--", path], repo);
        if (existsSync(path) && this.insideRoot(path)) rmSync(path, { recursive: true, force: true });
        await this.git(["worktree", "prune"], repo);
        await this.git(["branch", "-D", "--", branch], repo);
        return no(firstLine(add.stderr));
      }
      let id = `ws-${randomAlnum(6)}`;
      while (this.workspaces.some((w) => w.id === id)) id = `ws-${randomAlnum(6)}`;
      let real = path;
      try { real = realpathSync(path); } catch { /* keep */ }
      const ws: Workspace = { id, projectId, title: title.trim().slice(0, 200), branch, base: from, path: real, buddy, createdAt: new Date().toISOString(), archived: false, local: false, ...(parent ? { parent } : {}), ...(autoTitle ? { autoTitle: true } : {}) };
      this.workspaces.push(ws);
      project.branches = await this.branches(repo);
      this.save();
      return ok(ws);
    });
  }

  /**
   * Open someone's pull request as a workspace you can review. Reads from the remote only: it fetches the PR's head into
   * refs/belay/pr/N and the base branch, makes a worktree on `belay/pr-N`, then moves HEAD back to the merge base while keeping
   * the PR's files, so the Changes tab shows the whole PR as a diff and review comments work as they do on your own work.
   * Nothing is sent anywhere. (Fetching writes a ref inside the project's .git.)
   */
  createFromPull(projectId: string, remote: string, number: number, baseRef: string, title: string): Promise<Result<Workspace>> {
    return this.serial(async () => {
      const project = this.projects.find((p) => p.id === projectId);
      if (!project) return no("no such project");
      if (!Number.isInteger(number) || number < 1) return no("that is not a pull request number");
      if (!validRef(baseRef) || !/^[A-Za-z0-9._-]+$/.test(remote) || remote.startsWith("-")) return no("that branch or remote name is not allowed");
      const repo = project.path;
      if (!existsSync(repo)) return no("the project folder is missing");
      const f1 = await this.run(["fetch", "--no-tags", "--", remote, `+refs/pull/${number}/head:refs/belay/pr/${number}`], repo, 60_000);
      if (f1.code !== 0) return no(firstLine(f1.stderr));
      const f2 = await this.run(["fetch", "--no-tags", "--", remote, baseRef], repo, 60_000);
      if (f2.code !== 0) return no(firstLine(f2.stderr));
      const baseSha = (await this.git(["rev-parse", "FETCH_HEAD"], repo)).stdout.trim();
      const mb = await this.git(["merge-base", `refs/belay/pr/${number}`, baseSha], repo);
      if (mb.code !== 0 || !mb.stdout.trim()) return no("could not find where this pull request branches off");
      await this.git(["worktree", "prune"], repo);
      let leaf = `pr-${number}`;
      const inUse = async (l: string) => (await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/belay/${l}`], repo)).code === 0 || existsSync(join(this.root, projectId, `belay-${l}`));
      while (await inUse(leaf)) leaf = `pr-${number}-${randomAlnum(4)}`;
      const branch = `belay/${leaf}`;
      const path = join(this.root, projectId, `belay-${leaf}`);
      mkdirSync(join(this.root, projectId), { recursive: true, mode: 0o700 });
      const add = await this.git(["worktree", "add", "-b", branch, "--", path, `refs/belay/pr/${number}`], repo);
      if (add.code !== 0) return no(firstLine(add.stderr));
      const soft = await this.git(["reset", "--soft", mb.stdout.trim()], path);
      if (soft.code !== 0) {
        await this.git(["worktree", "remove", "--force", "--", path], repo);
        await this.git(["branch", "-D", "--", branch], repo);
        return no(firstLine(soft.stderr));
      }
      let id = `ws-${randomAlnum(6)}`;
      while (this.workspaces.some((w) => w.id === id)) id = `ws-${randomAlnum(6)}`;
      let real = path;
      try { real = realpathSync(path); } catch { /* keep */ }
      const ws: Workspace = { id, projectId, title: `Review #${number}: ${title}`.slice(0, 200), branch, base: baseRef, path: real, buddy: "", createdAt: new Date().toISOString(), archived: false, local: false };
      this.workspaces.push(ws);
      project.branches = await this.branches(repo);
      this.save();
      return ok(ws);
    });
  }

  private real(p: string): string { try { return realpathSync(p); } catch { return p; } }

  /** The workspace (not archived) that already works in this folder. */
  private workspaceAt(projectId: string, path: string): Workspace | undefined {
    const r = this.real(path);
    return this.workspaces.find((w) => w.projectId === projectId && !w.archived && !w.local && this.real(w.path) === r);
  }

  /** Every worktree git knows for a project, marked with the workspace that uses it and whether it can be adopted. Read only. */
  async worktrees(projectId: string): Promise<Result<WorktreeEntry[]>> {
    const project = this.projects.find((p) => p.id === projectId);
    if (!project) return no("no such project");
    if (!existsSync(project.path)) return no("the project folder is missing");
    const r = await this.git(["worktree", "list", "--porcelain"], project.path);
    if (r.code !== 0) return no(firstLine(r.stderr));
    return ok(parseWorktrees(r.stdout).slice(0, 200).map((w, i): WorktreeEntry => {
      const have = i === 0 ? undefined : this.workspaceAt(projectId, w.path);
      const note = i === 0 ? "your project folder: start a Local workspace for it" : have ? "already a workspace" : w.bare ? "a bare repository" : w.prunable || !existsSync(w.path) ? "the folder is gone (git worktree prune clears it)" : "";
      return { path: w.path, branch: w.branch, head: w.head.slice(0, 7), main: i === 0, workspaceId: have?.id ?? null, adoptable: !note, note };
    }));
  }

  /**
   * Turn a worktree that already exists (made by Paradev, Superset, or by hand) into a workspace, where it is. Nothing moves and
   * nothing runs: its setup is already done, so no scripts start. Archiving it later only hides it: Belay deletes folders
   * only inside its own workspace folder.
   */
  adoptWorktree(projectId: string, path: string): Promise<Result<Workspace>> {
    return this.serial(async () => {
      const project = this.projects.find((p) => p.id === projectId);
      if (!project) return no("no such project");
      if (!isAbsolute(path)) return no("give the full path to the worktree");
      const list = await this.worktrees(projectId);
      if (!list.ok) return list;
      const want = this.real(path);
      const entry = list.value.find((w) => this.real(w.path) === want);
      if (!entry) return no("git does not list that folder as a worktree of this project");
      if (!entry.adoptable) return no(entry.note);
      const branch = entry.branch || entry.head || "detached";
      const subject = (await this.git(["log", "-1", "--format=%s"], want)).stdout.trim();
      let id = `ws-${randomAlnum(6)}`;
      while (this.workspaces.some((w) => w.id === id)) id = `ws-${randomAlnum(6)}`;
      const ws: Workspace = { id, projectId, title: (entry.branch || subject || basename(want)).slice(0, 200), branch, base: project.settings.baseBranch || project.defaultBranch, path: want, buddy: "", createdAt: new Date().toISOString(), archived: false, local: false };
      this.workspaces.push(ws);
      this.save();
      return ok(ws);
    });
  }

  /**
   * A workspace on a branch that already exists: a local one, or one only the remote has (made local, tracking it). It gets its own
   * worktree in Belay's folder. A branch already checked out somewhere else is refused with where, since git allows only one.
   * Reads the refs it already has; fetches nothing.
   */
  openBranch(projectId: string, branch: string): Promise<Result<{ workspace: Workspace; created: boolean }>> {
    return this.serial(async () => {
      const project = this.projects.find((p) => p.id === projectId);
      if (!project) return no("no such project");
      if (!validRef(branch)) return no("that branch name is not allowed");
      const repo = project.path;
      if (!existsSync(repo)) return no("the project folder is missing");
      const have = this.workspaces.find((w) => w.projectId === projectId && !w.archived && !w.local && w.branch === branch && existsSync(w.path));
      if (have) return ok({ workspace: have, created: false });
      await this.git(["worktree", "prune"], repo);
      const local = (await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], repo)).code === 0;
      let remoteRef = "";
      if (!local) {
        const refs = (await this.git(["for-each-ref", "--format=%(refname:short)", "--", "refs/remotes"], repo)).stdout.split("\n").map((s) => s.trim());
        remoteRef = refs.find((r) => r.endsWith(`/${branch}`) && r.split("/").length === branch.split("/").length + 1) ?? "";
        if (!remoteRef) return no(`no branch called ${branch}, here or on a remote Belay has already fetched`);
      }
      const where = parseWorktrees((await this.git(["worktree", "list", "--porcelain"], repo)).stdout).find((w) => w.branch === branch);
      if (where) return no(`${branch} is already checked out at ${where.path}: adopt that worktree instead`);
      const leaf = slug(branch, 50, "branch");
      let dir = `belay-${leaf}`;
      while (existsSync(join(this.root, projectId, dir))) dir = `belay-${leaf}-${randomAlnum(4)}`;
      const path = join(this.root, projectId, dir);
      mkdirSync(join(this.root, projectId), { recursive: true, mode: 0o700 });
      const add = await this.git(local ? ["worktree", "add", "--", path, branch] : ["worktree", "add", "--track", "-b", branch, "--", path, remoteRef], repo);
      if (add.code !== 0) return no(firstLine(add.stderr));
      let id = `ws-${randomAlnum(6)}`;
      while (this.workspaces.some((w) => w.id === id)) id = `ws-${randomAlnum(6)}`;
      const ws: Workspace = { id, projectId, title: branch.slice(0, 200), branch, base: project.settings.baseBranch || project.defaultBranch, path: this.real(path), buddy: "", createdAt: new Date().toISOString(), archived: false, local: false };
      this.workspaces.push(ws);
      project.branches = await this.branches(repo);
      this.save();
      return ok({ workspace: ws, created: true });
    });
  }

  private emptyDir(p: string): boolean { try { return readdirSync(p).length === 0; } catch { return false; } }

  /** The workspace now stands on another branch (switched, created or renamed in its folder): remember it. */
  setBranch(id: string, branch: string): Workspace | null {
    const ws = this.workspace(id);
    if (!ws || ws.branch === branch) return ws ?? null;
    ws.branch = branch;
    this.save();
    return ws;
  }

  /** The workspace if it can be worked on (exists, not archived, folder present). */
  live(id: string): Result<Workspace> {
    if (!validWorkspaceId(id)) return no("no such workspace");
    const ws = this.workspace(id);
    if (!ws) return no("no such workspace");
    if (ws.archived) return no("that workspace is archived");
    if (!existsSync(ws.path)) return no("the workspace folder is missing");
    return ok(ws);
  }

  async status(id: string): Promise<Result<WorkspaceStatus>> {
    const w = this.live(id);
    if (!w.ok) return w;
    return ok(await this.statusOf(w.value));
  }

  private async statusOf(ws: Workspace): Promise<WorkspaceStatus> {
    const cwd = ws.path;
    const [st, ns, head, br, ab] = await Promise.all([
      this.git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd),
      this.git(["diff", "--numstat", "-z", "HEAD", "--"], cwd),
      this.git(["rev-parse", "--short=7", "HEAD"], cwd),
      this.git(["symbolic-ref", "--short", "HEAD"], cwd),
      this.git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"], cwd),
    ]);
    const nums = ns.code === 0 ? parseNumstat(ns.stdout) : new Map();
    const files: FileChange[] = st.code === 0 ? parsePorcelain(st.stdout).map((e) => {
      const flags = { staged: e.staged, unstaged: e.unstaged };
      if (e.status === "untracked") return { path: e.path, status: e.status, additions: this.untrackedLines(cwd, e.path), deletions: 0, ...flags };
      const n = nums.get(e.path);
      return { path: e.path, status: e.status, additions: n?.additions ?? 0, deletions: n?.deletions ?? 0, ...flags };
    }) : [];
    let ahead = 0, behind = 0;
    if (ab.code === 0) { const [b, a] = ab.stdout.trim().split(/\s+/).map(Number); behind = b || 0; ahead = a || 0; }
    return {
      workspaceId: ws.id,
      branch: br.code === 0 ? br.stdout.trim() : ws.branch,
      head: head.code === 0 ? head.stdout.trim().slice(0, 7) : "",
      files,
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      ahead, behind,
    };
  }

  /** Lines in an untracked text file; 0 for binary, huge or unreadable files, and for anything that escapes the worktree. */
  private untrackedLines(cwd: string, p: string): number {
    try {
      const full = join(cwd, p);
      if (!this.inside(realpathSync(cwd), realpathSync(full))) return 0;
      const s = statSync(full);
      if (!s.isFile() || s.size > MAX_FILE) return 0;
      return countLines(readFileSync(full)) ?? 0;
    } catch { return 0; }
  }

  async diff(id: string, path?: string): Promise<Result<{ id: string; path: string; diff: string; truncated: boolean }>> {
    const w = this.live(id);
    if (!w.ok) return w;
    if (path !== undefined && path !== "" && !validRelPath(path)) return no("that file path is not allowed");
    const cwd = w.value.path;
    const target = path || "";
    const st = await this.git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd);
    const entries = st.code === 0 ? parsePorcelain(st.stdout) : [];
    const untracked = entries.filter((e) => e.status === "untracked" && (!target || e.path === target)).map((e) => e.path);
    const tracked = target && untracked.includes(target) ? undefined : await this.git(["diff", "--no-color", "--no-ext-diff", "HEAD", "--", ...(target ? [target] : [])], cwd);
    let out = tracked?.code === 0 ? tracked.stdout : "";
    for (const u of untracked) {
      if (out.length > MAX_DIFF) break;
      if (!this.untrackedOk(cwd, u)) { out += `diff --git a/${u} b/${u}\nnew file (skipped: too large or not a regular file)\n`; continue; }
      const r = await this.git(["diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", u], cwd);
      if (r.code === 0 || r.code === 1) out += r.stdout;
    }
    const truncated = out.length > MAX_DIFF;
    return ok({ id, path: target, diff: truncated ? out.slice(0, MAX_DIFF) : out, truncated });
  }

  private untrackedOk(cwd: string, p: string): boolean {
    try {
      const full = join(cwd, p);
      return this.inside(realpathSync(cwd), realpathSync(full)) && statSync(full).isFile() && statSync(full).size <= MAX_FILE;
    } catch { return false; }
  }

  /** Stage or unstage files: the index only, never the working tree. Paths are checked, passed after `--`. */
  stage(id: string, paths: string[], staged: boolean): Promise<Result<WorkspaceStatus>> {
    return this.serial(async () => {
      const w = this.live(id);
      if (!w.ok) return w;
      if (paths.length === 0 || paths.some((p) => !validRelPath(p))) return no("that file path is not allowed");
      const cwd = w.value.path;
      // A repo with no commit yet has no HEAD to restore from: `rm --cached` unstages there.
      const hasHead = (await this.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd)).code === 0;
      const argv = staged ? ["add", "--", ...paths] : hasHead ? ["restore", "--staged", "--", ...paths] : ["rm", "--cached", "-r", "--quiet", "--", ...paths];
      const r = await this.git(argv, cwd);
      if (r.code !== 0) return no(firstLine(r.stderr));
      return ok(await this.statusOf(w.value));
    });
  }

  commit(id: string, message: string, onlyStaged = false): Promise<Result<{ id: string; sha: string; status: WorkspaceStatus }>> {
    return this.serial(async () => {
      const w = this.live(id);
      if (!w.ok) return w;
      const msg = message.trim();
      if (!msg) return no("write a commit message");
      const cwd = w.value.path;
      const name = await this.git(["config", "user.name"], cwd);
      const email = await this.git(["config", "user.email"], cwd);
      if (!name.stdout.trim() || !email.stdout.trim()) return no("git has no name or email set; run git config --global user.name and user.email, then try again");
      if ((await this.statusOf(w.value)).files.length === 0) return no("there is nothing to commit");
      if (onlyStaged) {
        const staged = await this.git(["diff", "--cached", "--quiet"], cwd);
        const unborn = (await this.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd)).code !== 0;
        const anyStaged = unborn ? (await this.statusOf(w.value)).files.some((f) => f.staged) : staged.code === 1;
        if (!anyStaged) return no("nothing is staged: tick the files to commit");
      } else {
        const add = await this.git(["add", "-A"], cwd);
        if (add.code !== 0) return no(firstLine(add.stderr));
      }
      // Never pushes: pushing speaks for you and needs the rope.
      const c = await this.git(["commit", "-m", msg], cwd);
      if (c.code !== 0) return no(firstLine(c.stderr || c.stdout));
      const sha = (await this.git(["rev-parse", "--short=7", "HEAD"], cwd)).stdout.trim().slice(0, 7);
      return ok({ id, sha, status: await this.statusOf(w.value) });
    });
  }

  /** A new title (one line, trimmed, 80 characters). It also ends the automatic retitle: the words are the user's now. Works on archived ones too. */
  rename(id: string, title: string): Promise<Result<Workspace>> {
    return this.serial(async () => {
      if (!validWorkspaceId(id)) return no("no such workspace");
      const ws = this.workspace(id);
      if (!ws) return no("no such workspace");
      const t = (title.split(/\r?\n/)[0] ?? "").trim().slice(0, 80).trim();
      if (!t) return no("give the workspace a title");
      ws.title = t;
      delete ws.autoTitle;
      this.save();
      return ok(ws);
    });
  }

  archive(id: string, removeWorktree: boolean, force = false): Promise<Result<Workspace>> {
    return this.serial(async () => {
      if (!validWorkspaceId(id)) return no("no such workspace");
      const ws = this.workspace(id);
      if (!ws) return no("no such workspace");
      if (ws.archived) return ok(ws);
      // A local workspace is the project folder itself: archiving only hides it, whatever was asked.
      if (removeWorktree && !ws.local && existsSync(ws.path)) {
        if (!this.insideRoot(ws.path)) return no("that folder is outside Belay's workspace folder, so Belay will not delete it");
        const project = this.projects.find((p) => p.id === ws.projectId);
        if (!project) return no("the project for this workspace is gone");
        // No --force unless the user saw the dirty warning (worktree.remove): otherwise git refuses a worktree with uncommitted work.
        const r = await this.git(["worktree", "remove", ...(force ? ["--force"] : []), "--", ws.path], project.path);
        if (r.code !== 0) return no(firstLine(r.stderr));
        await this.git(["worktree", "prune"], project.path);
      }
      ws.archived = true; // the branch is kept
      this.save();
      return ok(ws);
    });
  }

  /**
   * Drop an archived workspace's record (the bulk Delete). Its folder must already be gone. The branch is deleted only when git
   * itself says it is fully merged (`branch -d`), so a branch with commits nobody else has is always kept. A Local workspace's
   * branch is the user's own and is never touched.
   */
  forget(id: string): Promise<Result<{ branchDeleted: boolean }>> {
    return this.serial(async () => {
      const ws = this.workspace(id);
      if (!ws) return no("no such workspace");
      if (!ws.archived) return no("archive it first");
      const project = this.projects.find((p) => p.id === ws.projectId);
      if (!ws.local && existsSync(ws.path)) return no("its folder is still there");
      let branchDeleted = false;
      if (!ws.local && project && validBranch(ws.branch) && ws.branch !== ws.base && ws.branch !== project.defaultBranch && !this.workspaces.some((w) => w.id !== id && !w.archived && w.branch === ws.branch)) {
        branchDeleted = (await this.git(["branch", "-d", "--", ws.branch], project.path)).code === 0;
      }
      this.workspaces = this.workspaces.filter((w) => w.id !== id);
      this.save();
      return ok({ branchDeleted });
    });
  }

  // ---- race support: everything below works only on Belay's own worktrees (never a Local workspace, never outside the managed root)

  /** A live worktree workspace whose folder is inside the managed root: the only kind a race touches. */
  managed(id: string): Result<Workspace> {
    const w = this.live(id);
    if (!w.ok) return w;
    if (w.value.local) return no("that is your own project folder, not a Belay worktree");
    if (!this.insideRoot(w.value.path)) return no("that folder is outside Belay's workspace folder");
    return w;
  }

  /** The commit a base branch points at now, so every contender of a race starts from the very same one. */
  async resolveBase(projectId: string, base?: string): Promise<Result<{ base: string; sha: string }>> {
    const project = this.projects.find((p) => p.id === projectId);
    if (!project) return no("no such project");
    const from = base?.trim() || project.defaultBranch;
    if (!validRef(from)) return no("that base branch name is not allowed");
    const r = await this.git(["rev-parse", "--verify", "--quiet", `${from}^{commit}`], project.path);
    const sha = r.stdout.trim();
    if (r.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) return no(`base branch ${from} does not exist (or the repo has no commits yet)`);
    return ok({ base: from, sha });
  }

  /** What a worktree changed against a base commit: committed and uncommitted work together, plus new files. */
  async changesSince(id: string, baseSha: string): Promise<Result<{ files: FileChange[]; additions: number; deletions: number }>> {
    const w = this.managed(id);
    if (!w.ok) return w;
    if (!/^[0-9a-f]{7,64}$/.test(baseSha)) return no("that is not a commit");
    const cwd = w.value.path;
    const [ns, nm, un] = await Promise.all([
      this.git(["diff", "--numstat", "-z", "--no-renames", baseSha, "--"], cwd),
      this.git(["diff", "--name-status", "-z", "--no-renames", baseSha, "--"], cwd),
      this.git(["ls-files", "--others", "--exclude-standard", "-z"], cwd),
    ]);
    if (nm.code !== 0) return no(firstLine(nm.stderr));
    const nums = ns.code === 0 ? parseNumstat(ns.stdout) : new Map();
    const files: FileChange[] = [];
    const parts = nm.stdout.split("\0");
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const letter = parts[i]!, path = parts[i + 1]!;
      if (!letter || !path) continue;
      const n = nums.get(path);
      files.push({ path, status: letter === "A" ? "added" : letter === "D" ? "deleted" : "modified", additions: n?.additions ?? 0, deletions: n?.deletions ?? 0 });
    }
    for (const p of un.code === 0 ? un.stdout.split("\0").filter(Boolean).slice(0, 500) : []) {
      if (validRelPath(p)) files.push({ path: p, status: "untracked", additions: this.untrackedLines(cwd, p), deletions: 0 });
    }
    return ok({ files, additions: files.reduce((s, f) => s + f.additions, 0), deletions: files.reduce((s, f) => s + f.deletions, 0) });
  }

  /** One worktree's diff against a base commit (committed and uncommitted together), capped like `diff`. */
  async diffSince(id: string, baseSha: string, path?: string): Promise<Result<{ id: string; path: string; diff: string; truncated: boolean }>> {
    const w = this.managed(id);
    if (!w.ok) return w;
    if (!/^[0-9a-f]{7,64}$/.test(baseSha)) return no("that is not a commit");
    if (path !== undefined && path !== "" && !validRelPath(path)) return no("that file path is not allowed");
    const cwd = w.value.path, target = path || "";
    const un = await this.git(["ls-files", "--others", "--exclude-standard", "-z"], cwd);
    const untracked = (un.code === 0 ? un.stdout.split("\0").filter(Boolean) : []).filter((p) => validRelPath(p) && (!target || p === target)).slice(0, 500);
    const tracked = target && untracked.includes(target) ? undefined : await this.git(["diff", "--no-color", "--no-ext-diff", "--no-renames", baseSha, "--", ...(target ? [target] : [])], cwd);
    let out = tracked?.code === 0 ? tracked.stdout : "";
    for (const u of untracked) {
      if (out.length > MAX_DIFF) break;
      if (!this.untrackedOk(cwd, u)) { out += `diff --git a/${u} b/${u}\nnew file (skipped: too large or not a regular file)\n`; continue; }
      const r = await this.git(["diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", u], cwd);
      if (r.code === 0 || r.code === 1) out += r.stdout;
    }
    const truncated = out.length > MAX_DIFF;
    return ok({ id, path: target, diff: truncated ? out.slice(0, MAX_DIFF) : out, truncated });
  }

  /** A fingerprint of one file as it is now: "" when it does not exist, "?" when it is not a plain file inside the worktree. */
  async fingerprint(id: string, path: string): Promise<string> {
    const w = this.managed(id);
    if (!w.ok || !validRelPath(path)) return "?";
    const full = join(w.value.path, path);
    if (!existsSync(full)) return "";
    if (!this.untrackedOk(w.value.path, path)) return "?";
    const r = await this.git(["hash-object", "--", path], w.value.path);
    return r.code === 0 ? r.stdout.trim() : "?";
  }

  /** Save everything in a worktree as one commit on its own branch, so nothing is lost when its folder goes. Never pushes, skips hooks and signing. */
  snapshot(id: string, message: string): Promise<Result<{ committed: boolean }>> {
    return this.serial(async () => {
      const w = this.managed(id);
      if (!w.ok) return w;
      const cwd = w.value.path;
      const st = await this.git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd);
      if (st.code !== 0) return no(firstLine(st.stderr));
      if (!st.stdout.trim()) return ok({ committed: false });
      const add = await this.git(["add", "-A"], cwd);
      if (add.code !== 0) return no(firstLine(add.stderr));
      const name = (await this.git(["config", "user.name"], cwd)).stdout.trim() || "Belay";
      const email = (await this.git(["config", "user.email"], cwd)).stdout.trim() || "belay@localhost";
      const c = await this.git(["-c", `user.name=${name}`, "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", "commit", "--no-verify", "-m", message], cwd);
      if (c.code !== 0) return no(firstLine(c.stderr || c.stdout));
      return ok({ committed: true });
    });
  }

  /** Copy files as they are on another worktree's branch into this worktree (a plain checkout, no force). A file the branch deleted is removed. */
  takeFiles(id: string, fromBranch: string, paths: string[]): Promise<Result<{ taken: number }>> {
    return this.serial(async () => {
      const w = this.managed(id);
      if (!w.ok) return w;
      if (!validBranch(fromBranch)) return no("that branch name is not allowed");
      const cwd = w.value.path;
      const plan: { path: string; remove: boolean }[] = [];
      for (const p of paths) {
        if (!validRelPath(p)) return no(`the file path ${p.slice(0, 80)} is not allowed`);
        const there = await this.git(["cat-file", "-e", `refs/heads/${fromBranch}:${p}`], cwd);
        if (there.code === 0) { plan.push({ path: p, remove: false }); continue; }
        const here = await this.git(["cat-file", "-e", `HEAD:${p}`], cwd);
        if (here.code === 0) plan.push({ path: p, remove: true });
      }
      for (const s of plan) {
        const r = s.remove ? await this.git(["rm", "-q", "--", s.path], cwd) : await this.git(["checkout", `refs/heads/${fromBranch}`, "--", s.path], cwd);
        if (r.code !== 0) return no(firstLine(r.stderr));
      }
      return ok({ taken: plan.length });
    });
  }
}

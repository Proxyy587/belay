// Plugins (B-057, ADR 0040): a plugin is a folder or git repository of skills. Belay copies it into its own cache, plans exactly which files it would
// write into an agent's skills folder, shows that plan as a diff, and writes only when the person confirms that same plan. Nothing in a plugin is run.
// Removal deletes only folders carrying Belay's marker. Never reads an agent's credentials: it lists and writes inside the skills folders only.
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { InstalledPlugin, PluginAgent, PluginPlan } from "@belay/protocol";

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MARKER = ".belay-plugin.json";
const MAX_FILES = 200, MAX_BYTES = 5_000_000, MAX_DIFF = 55_000;

export interface PluginDeps {
  stateDir: string;
  /** Whose skills folders are written (the user's home; tests pass a temp folder). */
  home: string;
  /** Runs `git clone`. Injected by tests. */
  clone?: (url: string, dest: string) => Promise<{ ok: boolean; why: string }>;
}
export const SKILLS_DIR: Record<PluginAgent, string> = { claude: ".claude/skills", codex: ".codex/skills" };

type Skill = { name: string; dir: string; files: { path: string; bytes: number; executable: boolean }[] };
type Pkg = { name: string; version: string | null; description: string; skills: Skill[]; warnings: string[] };
type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const no = (why: string): { ok: false; why: string } => ({ ok: false, why });

/** git is the only program run, and only to fetch: no hooks, no submodules, no other transports. */
export async function gitClone(url: string, dest: string, env: Record<string, string | undefined> = process.env) {
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn(["git", "-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=never", "clone", "--depth", "1", "--no-recurse-submodules", "--", url, dest],
      { stdout: "ignore", stderr: "pipe", stdin: "ignore", env: { ...env, GIT_TERMINAL_PROMPT: "0" } });
  } catch { return { ok: false, why: "git is not installed or could not be started, so the plugin cannot be fetched. Install git, or point Belay at a folder instead." }; }
  let killed = false;
  const timer = setTimeout(() => { killed = true; p.kill(); }, 120_000);
  const err = await new Response(p.stderr as ReadableStream).text();
  const code = await p.exited;
  clearTimeout(timer);
  if (killed) return { ok: false, why: "git clone took more than two minutes and was stopped. Check the address and your connection." };
  return { ok: code === 0, why: code === 0 ? "" : `git clone failed: ${err.trim().split("\n").pop()?.slice(0, 200) ?? ""}` };
}

export const isGitUrl = (s: string) => /^(https:\/\/|ssh:\/\/|git@[\w.-]+:)/.test(s);

/** Every regular file under a folder, relative, refusing symlinks and anything past the limits. `.git` is skipped. */
function walk(root: string, out: { path: string; bytes: number; executable: boolean }[] = [], dir = root, state = { total: 0 }): Result<typeof out> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".git" || e.name === MARKER) continue;
    const p = join(dir, e.name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return no(`${relative(root, p)} is a symbolic link; plugins may not contain links`);
    if (st.isDirectory()) { const r = walk(root, out, p, state); if (!r.ok) return r; continue; }
    if (!st.isFile()) continue;
    state.total += st.size;
    if (out.length >= MAX_FILES || state.total > MAX_BYTES) return no("the plugin is too big (200 files or 5 MB at most)");
    out.push({ path: relative(root, p).split(sep).join("/"), bytes: st.size, executable: (st.mode & 0o111) !== 0 });
  }
  return { ok: true, value: out };
}

/** Read a snapshot: `belay-plugin.json` {name, version, description, skills: [{name?, path}]}, else `skills/*` or the folder itself as one skill. */
function readPackage(root: string, fallbackName: string): Result<Pkg> {
  const warnings: string[] = [];
  let meta: any = {};
  const mf = join(root, "belay-plugin.json");
  if (existsSync(mf)) { try { meta = JSON.parse(readFileSync(mf, "utf8")); } catch { return no("belay-plugin.json is not valid JSON"); } }
  const dirs: { name: string; rel: string }[] = [];
  if (Array.isArray(meta.skills)) {
    for (const s of meta.skills) {
      if (!s || typeof s.path !== "string") return no("belay-plugin.json: every skill needs a path");
      const abs = resolve(root, s.path);
      if (abs !== root && !abs.startsWith(root + sep)) return no(`skill path ${s.path} leaves the plugin folder`);
      dirs.push({ name: String(s.name ?? s.path.split("/").filter(Boolean).pop() ?? ""), rel: relative(root, abs) });
    }
  } else if (existsSync(join(root, "SKILL.md"))) dirs.push({ name: fallbackName, rel: "" });
  else if (existsSync(join(root, "skills"))) {
    for (const e of readdirSync(join(root, "skills"), { withFileTypes: true })) if (e.isDirectory()) dirs.push({ name: e.name, rel: join("skills", e.name) });
  }
  if (!dirs.length) return no("no skills found: expected belay-plugin.json, a SKILL.md, or skills/<name>/SKILL.md");
  const skills: Skill[] = [];
  for (const d of dirs) {
    if (!NAME.test(d.name)) return no(`"${d.name}" is not a valid skill name (lowercase letters, digits, . _ -)`);
    if (skills.some((s) => s.name === d.name)) return no(`two skills are called ${d.name}`);
    const abs = join(root, d.rel);
    // A folder reached through a symbolic link (or itself one) could pull in files from outside the plugin.
    try { const rr = realpathSync(root), ra = realpathSync(abs); if (ra !== rr && !ra.startsWith(rr + sep)) return no(`skill ${d.name} is outside the plugin folder (symbolic link)`); } catch { return no(`skill ${d.name} is not readable`); }
    if (!existsSync(join(abs, "SKILL.md"))) return no(`skill ${d.name} has no SKILL.md`);
    const files = walk(abs);
    if (!files.ok) return files;
    skills.push({ name: d.name, dir: abs, files: files.value.sort((a, b) => a.path.localeCompare(b.path)) });
    if (files.value.some((f) => f.executable)) warnings.push(`${d.name} contains executable files; Belay never runs them, but the agent may`);
  }
  const name = typeof meta.name === "string" ? meta.name : fallbackName;
  if (!NAME.test(name)) return no(`"${name}" is not a valid plugin name`);
  return { ok: true, value: { name, version: typeof meta.version === "string" ? meta.version.slice(0, 40) : null, description: typeof meta.description === "string" ? meta.description.slice(0, 400) : "", skills, warnings } };
}

export class Plugins {
  private file: string;
  private cacheRoot: string;
  private list: (InstalledPlugin & { cache: string })[] = [];
  private clone: NonNullable<PluginDeps["clone"]>;

  constructor(private d: PluginDeps) {
    this.file = join(d.stateDir, "plugins.json");
    this.cacheRoot = join(d.stateDir, "plugins-cache");
    this.clone = d.clone ?? gitClone;
    if (existsSync(this.file)) { try { const raw = JSON.parse(readFileSync(this.file, "utf8")); this.list = Array.isArray(raw) ? raw.filter((p) => p && typeof p.id === "string" && typeof p.cache === "string" && p.agents && Array.isArray(p.skills)) : []; } catch { this.list = []; } }
  }

  private save() { mkdirSync(this.d.stateDir, { recursive: true }); writeFileSync(this.file, JSON.stringify(this.list, null, 2), { mode: 0o600 }); }
  state(): InstalledPlugin[] { return this.list.map(({ cache: _c, ...p }) => p); }
  private skillsDir(a: PluginAgent) { return join(this.d.home, SKILLS_DIR[a]); }

  /** Copy a folder, or clone a git URL, into Belay's cache, so what is shown is what is installed. */
  private async snapshot(source: string): Promise<Result<string>> {
    const key = createHash("sha256").update(source).digest("hex").slice(0, 16);
    const dest = join(this.cacheRoot, key);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(this.cacheRoot, { recursive: true });
    if (isGitUrl(source)) {
      const r = await this.clone(source, dest);
      if (!r.ok) return no(r.why);
      return { ok: true, value: dest };
    }
    const abs = resolve(source.replace(/^~(?=\/|$)/, this.d.home));
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return no("that folder does not exist (use a folder path, an https:// or ssh:// git URL, or git@host:repo)");
    cpSync(abs, dest, { recursive: true, filter: (s) => !s.split(sep).includes(".git"), verbatimSymlinks: true });
    return { ok: true, value: dest };
  }

  private plan(source: string, root: string, agents: PluginAgent[], fallbackName: string): Result<{ plan: PluginPlan; pkg: Pkg }> {
    try { return this.planUnsafe(source, root, agents, fallbackName); }
    catch (e) { return no(`could not read the plugin's files: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`); }
  }

  private planUnsafe(source: string, root: string, agents: PluginAgent[], fallbackName: string): Result<{ plan: PluginPlan; pkg: Pkg }> {
    const pkg = readPackage(root, fallbackName);
    if (!pkg.ok) return pkg;
    const p = pkg.value;
    const targets = agents.map((agent) => {
      const dir = this.skillsDir(agent);
      const writes: string[] = [], conflicts: string[] = [];
      for (const s of p.skills) {
        const at = join(dir, s.name);
        if (existsSync(at) && !this.ours(at)) conflicts.push(s.name);
        for (const f of s.files) writes.push(join(at, f.path));
        writes.push(join(at, MARKER));
      }
      return { agent, dir, writes, conflicts };
    });
    let diff = "";
    for (const s of p.skills) for (const f of s.files) {
      if (diff.length > MAX_DIFF) { diff += "\n… (diff truncated; every file is still installed)\n"; break; }
      const text = (() => { try { const b = readFileSync(join(s.dir, f.path)); return b.includes(0) ? null : b.toString("utf8"); } catch { return null; } })();
      diff += `+++ ${s.name}/${f.path}${f.executable ? "  (executable)" : ""}\n`;
      if (text === null) { diff += `  binary file, ${f.bytes} bytes\n`; continue; }
      const lines = text.split("\n");
      diff += lines.slice(0, 120).map((l) => "+" + l).join("\n") + (lines.length > 120 ? `\n  … ${lines.length - 120} more lines\n` : "\n");
    }
    const h = createHash("sha256");
    h.update(source);
    for (const s of p.skills) for (const f of s.files) h.update(`${s.name}/${f.path}\0`).update(readFileSync(join(s.dir, f.path))).update("\0");
    for (const t of targets) h.update(t.writes.join("\n"));
    const planId = h.digest("hex").slice(0, 32);
    const warnings = [...p.warnings, ...targets.flatMap((t) => t.conflicts.map((c) => `${t.agent}: ${c} already exists and was not installed by Belay; it will not be touched, so install is refused`)),
      ...(agents.includes("codex") ? ["Codex skills folder (~/.codex/skills) is UNVERIFIED: Belay has not checked that Codex reads it"] : [])];
    return { ok: true, value: { pkg: p, plan: { planId, source, name: p.name, version: p.version, description: p.description, skills: p.skills.map((s) => ({ name: s.name, files: s.files })), targets, diff, warnings } } };
  }

  /** True when a folder is one Belay installed. */
  private ours(dir: string): boolean { try { return JSON.parse(readFileSync(join(dir, MARKER), "utf8")).by === "belay"; } catch { return false; } }

  async preview(arg: { source?: string; id?: string; agents: PluginAgent[] }): Promise<Result<PluginPlan>> {
    if (arg.id) {
      const rec = this.list.find((p) => p.id === arg.id);
      if (!rec) return no("that plugin is not installed");
      const r = this.plan(rec.source, rec.cache, arg.agents, rec.name);
      return r.ok ? { ok: true, value: r.value.plan } : r;
    }
    if (!arg.source) return no("give a folder or a git URL");
    const snap = await this.snapshot(arg.source.trim()).catch((e): Result<string> => no(`could not fetch the plugin: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`));
    if (!snap.ok) return snap;
    const fallback = arg.source.replace(/\.git$/, "").replace(/\/+$/, "").split(/[/:]/).pop()!.toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z0-9]+/, "") || "plugin";
    const r = this.plan(arg.source.trim(), snap.value, arg.agents, fallback);
    return r.ok ? { ok: true, value: r.value.plan } : r;
  }

  /** Write one agent's copy of a planned plugin. Refuses on any conflict; writes nothing outside the skills folder. */
  private write(pkg: Pkg, agent: PluginAgent, id: string, source: string, planId: string): Result<null> {
    const dir = this.skillsDir(agent);
    for (const s of pkg.skills) { const at = join(dir, s.name); if (existsSync(at) && !this.ours(at)) return no(`${agent}: ${s.name} already exists and is not Belay's; nothing was written`); }
    for (const s of pkg.skills) {
      const at = join(dir, s.name);
      rmSync(at, { recursive: true, force: true });
      mkdirSync(at, { recursive: true });
      for (const f of s.files) { const to = join(at, f.path); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(s.dir, f.path), to); }
      writeFileSync(join(at, MARKER), JSON.stringify({ by: "belay", plugin: id, source, planId }));
    }
    return { ok: true, value: null };
  }

  private erase(pkgSkills: string[], agent: PluginAgent, id: string) {
    for (const name of pkgSkills) {
      const at = join(this.skillsDir(agent), name);
      try { if (JSON.parse(readFileSync(join(at, MARKER), "utf8")).plugin === id) rmSync(at, { recursive: true, force: true }); } catch { /* not ours: leave it */ }
    }
  }

  async install(source: string, planId: string, agents: PluginAgent[]): Promise<Result<InstalledPlugin[]>> {
    const snap = await this.snapshot(source.trim()).catch((e): Result<string> => no(`could not fetch the plugin: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`));
    if (!snap.ok) return snap;
    const fallback = source.replace(/\.git$/, "").replace(/\/+$/, "").split(/[/:]/).pop()!.toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z0-9]+/, "") || "plugin";
    const r = this.plan(source.trim(), snap.value, agents, fallback);
    if (!r.ok) return r;
    if (r.value.plan.planId !== planId) return no("the plugin changed since you looked at it: preview it again");
    if (r.value.plan.targets.some((t) => t.conflicts.length)) return no("a skill with the same name already exists and is not Belay's; nothing was written");
    const pkg = r.value.pkg;
    const id = pkg.name;
    const existing = this.list.find((p) => p.id === id);
    if (existing && existing.source !== source.trim()) return no(`a plugin called ${id} is already installed from somewhere else; remove it first`);
    for (const a of agents) { const w = this.write(pkg, a, id, source.trim(), planId); if (!w.ok) return w; }
    const rec = existing ?? { id, name: pkg.name, version: pkg.version, description: pkg.description, source: source.trim(), skills: pkg.skills.map((s) => s.name), agents: { claude: false, codex: false }, installedAt: Date.now(), cache: snap.value };
    rec.version = pkg.version; rec.description = pkg.description; rec.skills = pkg.skills.map((s) => s.name); rec.cache = snap.value;
    for (const a of agents) rec.agents[a] = true;
    if (!existing) this.list.push(rec);
    this.save();
    return { ok: true, value: this.state() };
  }

  enable(id: string, agent: PluginAgent, planId: string): Result<InstalledPlugin[]> {
    const rec = this.list.find((p) => p.id === id);
    if (!rec) return no("that plugin is not installed");
    const r = this.plan(rec.source, rec.cache, [agent], rec.name);
    if (!r.ok) return r;
    if (r.value.plan.planId !== planId) return no("the files changed since you looked at them: preview again");
    if (r.value.plan.targets.some((t) => t.conflicts.length)) return no("a skill with the same name already exists and is not Belay's; nothing was written");
    const w = this.write(r.value.pkg, agent, id, rec.source, planId);
    if (!w.ok) return w;
    rec.agents[agent] = true;
    this.save();
    return { ok: true, value: this.state() };
  }

  disable(id: string, agent: PluginAgent): Result<InstalledPlugin[]> {
    const rec = this.list.find((p) => p.id === id);
    if (!rec) return no("that plugin is not installed");
    this.erase(rec.skills, agent, id);
    rec.agents[agent] = false;
    this.save();
    return { ok: true, value: this.state() };
  }

  remove(id: string): Result<InstalledPlugin[]> {
    const rec = this.list.find((p) => p.id === id);
    if (!rec) return no("that plugin is not installed");
    for (const a of ["claude", "codex"] as const) this.erase(rec.skills, a, id);
    rmSync(rec.cache, { recursive: true, force: true });
    this.list = this.list.filter((p) => p !== rec);
    this.save();
    return { ok: true, value: this.state() };
  }
}

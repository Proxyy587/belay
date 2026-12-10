// Reads a repository's Paradev (or older Superset) setup as an import source: `.paradev/` or `.superset/` with config.toml or
// config.json, a local overlay, ports.json, setup/teardown/run.sh, and the per-user override under ~/.paradev/projects/.
// Written from Paradev's public docs and config schema (setup-teardown-scripts, ports); no Paradev code is used here.
//
// Reading only. Nothing is executed and nothing is stored here: the result is a preview, and the scripts in it are the
// repository's text, so they are approved by fingerprint before the first run like `.belay/config.toml` (service.ts).
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { EnvAlias, ImportedPort, ParadevImport, ProjectScripts } from "@belay/protocol";
import { scriptsHash } from "./repoconfig";

const MAX_BYTES = 64 * 1024;
const MAX_SCRIPT = 4000;
const DIRS = [".paradev", ".superset"] as const;
const MAIN = ["config.toml", "config.json"];
const OTHER = ["config.local.toml", "config.local.json", "ports.json", "setup.sh", "teardown.sh", "run.sh", "start.sh"];

/** Paradev variables and what Belay provides for them (scripts.ts exports both spellings). */
const ENV_MAP: Record<string, string> = {
  ROOT_PATH: "BELAY_ROOT_PATH",
  WORKSPACE_PATH: "BELAY_WORKSPACE_PATH",
  WORKSPACE_NAME: "BELAY_WORKSPACE_NAME",
  WORKSPACE_ID: "BELAY_WORKSPACE_ID",
};

type Slot = "install" | "setup" | "run" | "teardown";
const SLOTS: Slot[] = ["install", "setup", "run", "teardown"];
/** A list of commands, or a local overlay that wraps the team's list. */
type Cmds = string[] | { before: string[]; after: string[] };
interface Layer { cmds: Partial<Record<Slot, Cmds>>; cwd: Partial<Record<Slot, string>>; ports: ImportedPort[]; notes: string[] }

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const strs = (v: unknown): string[] | null => {
  if (typeof v === "string") return [v];
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v as string[];
  return null;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const validPort = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;

/** Which folder Paradev would use: the main config file decides first, then any other config file (resolveProjectConfigDirName). */
export function configDir(root: string): string {
  for (const files of [MAIN, OTHER]) for (const d of DIRS) if (files.some((f) => existsSync(join(root, d, f)))) return d;
  return DIRS[0];
}

/** A file's text if it is a small regular file that stays inside `base` (a symlink must not lead anywhere else on the Mac). */
export function readInside(base: string, file: string): { text: string } | { error: string } | null {
  if (!existsSync(file)) return null;
  try {
    const real = realpathSync(file);
    const rel = relative(realpathSync(base), real);
    if (rel.startsWith("..") || isAbsolute(rel)) return { error: "points outside the repository, so Belay ignores it" };
    const st = statSync(real);
    if (!st.isFile()) return { error: "is not a file" };
    if (st.size > MAX_BYTES) return { error: "is larger than 64 KB, so Belay ignores it" };
    return { text: readFileSync(real, "utf8") };
  } catch (e) { return { error: `could not be read: ${String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 120)}` }; }
}

const toml = (s: string): unknown => (Bun as unknown as { TOML: { parse(s: string): unknown } }).TOML.parse(s);

/** `config.toml` (v2): [install]/[setup]/[archive] run + cwd, [terminals.*], [ports.*]. Cloud tables are not for a Mac. */
export function parseTomlLayer(text: string): Layer {
  const layer: Layer = { cmds: {}, cwd: {}, ports: [], notes: [] };
  const doc = toml(text);
  if (!isObj(doc)) return layer;
  for (const [key, slot] of [["install", "install"], ["setup", "setup"], ["archive", "teardown"]] as const) {
    const t = doc[key];
    if (!isObj(t)) continue;
    const local = isObj(t.local) ? t.local : {};
    const run = strs("run" in local ? local.run : t.run);
    if (run) layer.cmds[slot] = run;
    const cwd = "cwd" in local ? local.cwd : t.cwd;
    if (typeof cwd === "string" && cwd.trim()) layer.cwd[slot] = cwd.trim();
    if (isObj(t.cloud) && strs(t.cloud.run)?.length) layer.notes.push(`[${key}.cloud] is for cloud workspaces and was left out`);
  }
  const terms = isObj(doc.terminals) ? Object.entries(doc.terminals).filter((e): e is [string, Record<string, unknown>] => isObj(e[1])) : [];
  const withRun = terms.map(([name, t]) => {
    const local = isObj(t.local) ? t.local : {};
    return { name, run: strs("run" in local ? local.run : t.run) ?? [], def: ("default" in local ? local.default : t.default) === true, cwd: (("cwd" in local ? local.cwd : t.cwd) as unknown) };
  }).filter((t) => t.run.some((c) => c.trim()));
  const pick = withRun.find((t) => t.def) ?? withRun.find((t) => t.name === "dev") ?? withRun[0];
  if (pick) {
    layer.cmds.run = pick.run;
    if (typeof pick.cwd === "string" && pick.cwd.trim()) layer.cwd.run = pick.cwd.trim();
    const rest = withRun.filter((t) => t !== pick).map((t) => t.name);
    if (rest.length) layer.notes.push(`Only the run terminal "${pick.name}" became the Run script; not imported: ${rest.join(", ")}`);
  }
  if (isObj(doc.ports)) {
    for (const [name, p] of Object.entries(doc.ports)) {
      if (isObj(p) && validPort(p.default)) layer.ports.push({ port: p.default, label: typeof p.label === "string" && p.label ? p.label.slice(0, 200) : name });
    }
  }
  return layer;
}

/** `config.json` (v1, and `config.local.json` with before/after). `start` is the cloud boot list. */
export function parseJsonLayer(text: string, allowWrap: boolean): Layer {
  const layer: Layer = { cmds: {}, cwd: {}, ports: [], notes: [] };
  const doc: unknown = JSON.parse(text);
  if (!isObj(doc)) return layer;
  const cwd = typeof doc.cwd === "string" && doc.cwd.trim() ? doc.cwd.trim() : undefined;
  for (const slot of ["setup", "teardown", "run"] as const) {
    const v = doc[slot];
    const list = strs(v);
    if (list) layer.cmds[slot] = list;
    else if (allowWrap && isObj(v)) layer.cmds[slot] = { before: strs(v.before) ?? [], after: strs(v.after) ?? [] };
    else if (v !== undefined) layer.notes.push(`"${slot}" is not a list of commands, so it was left out`);
    if (cwd && v !== undefined && slot !== "run") layer.cwd[slot] = cwd;
  }
  if (cwd && doc.run !== undefined) layer.cwd.run = cwd;
  if (doc.start !== undefined && strs(doc.start)?.length) layer.notes.push(`"start" is the cloud boot list and was left out`);
  if (Array.isArray(doc.ports)) for (const p of doc.ports) if (validPort(p)) layer.ports.push({ port: p, label: "" });
  return layer;
}

/** `ports.json`: `{ ports: [{ port, label }] }`. Malformed: no labels, as Paradev does. */
export function parsePortLabels(text: string): ImportedPort[] {
  try {
    const j: unknown = JSON.parse(text);
    if (!isObj(j) || !Array.isArray(j.ports)) return [];
    return j.ports.flatMap((p) => (isObj(p) && validPort(p.port) ? [{ port: p.port, label: typeof p.label === "string" ? p.label.slice(0, 200) : "" }] : []));
  } catch { return []; }
}

const wrap = (cmds: string[], cwd?: string): string => {
  const lines = cmds.map((c) => c.trim()).filter(Boolean);
  if (!lines.length) return "";
  // A working directory applies to this slot only, so it is a subshell (install's `cd` must not leak into setup).
  return cwd ? `(\ncd -- ${sq(cwd)}\n${lines.join("\n")}\n)` : lines.join("\n");
};

/** The scripts that mention Paradev variables, as one list of what each becomes in Belay. */
export function envAliases(texts: string[]): EnvAlias[] {
  const seen = new Map<string, string>();
  for (const t of texts) for (const m of t.matchAll(/\b(?:SUPERSET|PARADEV)_[A-Z][A-Z0-9_]*\b/g)) {
    const name = m[0];
    const suffix = name.replace(/^(?:SUPERSET|PARADEV)_/, "");
    seen.set(name, ENV_MAP[suffix] ?? "");
  }
  return [...seen].map(([name, becomes]) => ({ name, becomes })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 24);
}

const tildeify = (p: string, home: string) => (home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);

/** Read everything Paradev would read for this repository. `home` is the user's home (a parameter so tests can use a fake one). */
export function readParadevImport(projectPath: string, home: string): ParadevImport {
  const out: ParadevImport = { found: false, sources: [], scripts: { install: "", setup: "", run: "", teardown: "" }, ports: [], hash: "", envVars: [], notes: [] };
  const dirName = configDir(projectPath);
  const dir = join(projectPath, dirName);

  const note = (s: string) => { if (!out.notes.includes(s)) out.notes.push(s); };
  const load = (base: string, file: string, shown: string, parse: (t: string) => Layer): Layer | null => {
    const r = readInside(base, file);
    if (!r) return null;
    if ("error" in r) { note(`${shown} ${r.error}`); return null; }
    try { const l = parse(r.text); out.sources.push(shown); l.notes.forEach((n) => note(`${shown}: ${n}`)); return l; }
    catch (e) { note(`${shown} could not be read: ${String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 120)}`); return null; }
  };
  const rel = (f: string) => `${dirName}/${f}`;

  // The team's file: config.toml wins over config.json (the main file the folder is judged by).
  const toml1 = load(projectPath, join(dir, "config.toml"), rel("config.toml"), parseTomlLayer);
  const json1 = load(projectPath, join(dir, "config.json"), rel("config.json"), (t) => parseJsonLayer(t, false));
  if (toml1 && json1) note(`Both ${rel("config.toml")} and ${rel("config.json")} exist; config.toml was used, as Paradev does`);
  const base = toml1 ?? json1;
  const localToml = load(projectPath, join(dir, "config.local.toml"), rel("config.local.toml"), parseTomlLayer);
  const localJson = load(projectPath, join(dir, "config.local.json"), rel("config.local.json"), (t) => parseJsonLayer(t, true));
  const local = localToml ?? localJson;

  // The per-user override, keyed by the repository's absolute path. It is the user's own file, outside the repo.
  let override: Layer | null = null;
  for (const root of [".paradev", ".superset"]) {
    if (override || !home) continue;
    const base2 = join(home, root, "projects", projectPath.replace(/^\/+/, ""));
    override = load(base2, join(base2, "config.json"), tildeify(join(base2, "config.json"), home), (t) => parseJsonLayer(t, false));
  }

  const portLabels = (() => { const r = readInside(projectPath, join(dir, "ports.json")); if (r && "text" in r) { out.sources.push(rel("ports.json")); return parsePortLabels(r.text); } if (r) note(`${rel("ports.json")} ${r.error}`); return []; })();

  const fallbackText: string[] = [];
  const scripts: ProjectScripts = { install: "", setup: "", run: "", teardown: "" };
  for (const slot of SLOTS) {
    let cmds: string[] | undefined;
    let cwd: string | undefined;
    for (const layer of [override, base]) {
      const c = layer?.cmds[slot];
      if (Array.isArray(c)) { cmds = c; cwd = layer!.cwd[slot]; break; }
    }
    if (!cmds && slot !== "install") {
      // Script fallback: <dir>/<slot>.sh, in the workspace first, then the main repository.
      const file = `${dirName}/${slot}.sh`;
      const r = readInside(projectPath, join(projectPath, file));
      if (r && "text" in r) {
        out.sources.push(file); fallbackText.push(r.text);
        // The file's own text goes into the script, so the fingerprint covers it: a later edit to the .sh asks again.
        cmds = [`bash -c ${sq(r.text)}`];
      } else if (r) note(`${file} ${r.error}`);
    }
    const wrapper = local?.cmds[slot];
    if (wrapper) {
      if (Array.isArray(wrapper)) { cmds = wrapper; cwd = local!.cwd[slot] ?? cwd; }
      else cmds = [...wrapper.before, ...(cmds ?? []), ...wrapper.after];
    }
    const text = wrap(cmds ?? [], cwd && !isAbsolute(cwd) && !cwd.split("/").includes("..") ? cwd : undefined);
    if (cwd && (isAbsolute(cwd) || cwd.split("/").includes(".."))) note(`The ${slot} working directory "${cwd}" is outside the workspace and was ignored`);
    if (text.length > MAX_SCRIPT) { note(`The ${slot} script is longer than ${MAX_SCRIPT} characters, so it was not imported (a cut-off script could do the wrong thing)`); continue; }
    scripts[slot] = text;
  }
  out.scripts = scripts;

  const ports = new Map<number, string>();
  for (const l of [base, override, local]) for (const p of l?.ports ?? []) if (p.label || !ports.has(p.port)) ports.set(p.port, p.label || ports.get(p.port) || "");
  for (const p of portLabels) ports.set(p.port, p.label || ports.get(p.port) || "");
  out.ports = [...ports].map(([port, label]) => ({ port, label })).slice(0, 32);

  out.sources = [...new Set(out.sources)];
  out.envVars = envAliases([...Object.values(scripts), ...fallbackText]);
  for (const v of out.envVars) if (!v.becomes) note(`${v.name} has no Belay equivalent; scripts that read it will see it empty`);
  const any = Object.values(scripts).some(Boolean);
  out.found = any || out.ports.length > 0;
  out.hash = any ? scriptsHash(scripts) : "";
  return out;
}

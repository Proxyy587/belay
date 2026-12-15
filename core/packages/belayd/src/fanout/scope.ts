// Scope alarm (T-47): an agent working in its own worktree should not read or write files outside it. This looks at one tool use and says
// whether it reaches outside the workspace folder. It does not block anything (the project policy refuses writes outside; this only tells
// the user, because a read of the main checkout or a sibling worktree means the agent is not working where you think).
//
// Not alarms: the system's own program folders, device files, and the OS temp folder (tools write scratch files there all the time).
// What it cannot see: a path built at run time (`$(...)`, a variable other than HOME) and what a program opens by itself.
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import { EDIT_TOOLS, editPath } from "../agents/floor";
import { WRITE_ALL, WRITE_LAST, insideReal, peel, shellCommands } from "../agents/policy";

type Json = Record<string, unknown>;
export interface Breach { access: "read" | "write"; path: string }

const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead", "read_file", "view"]);
const SYSTEM = /^(\/dev\/|\/usr\/|\/bin\/|\/sbin\/|\/opt\/homebrew\/|\/System\/|\/Library\/(Apple|Frameworks)\/|\/proc\/|\/sys\/|\/nix\/)/;

const home = (env: Record<string, string | undefined> = process.env) => env.HOME ?? env.USERPROFILE ?? "";

/** A command word that names a place on disk (as opposed to a flag, a pattern or a URL), made absolute; null when it is not one. */
function pathLike(arg: string, cwd: string, env: Record<string, string | undefined>): string | null {
  let a = arg.replace(/^--?[A-Za-z][\w-]*=/, "");
  if (!a || a.startsWith("-") || /^[a-z][a-z0-9+.-]*:\/\//i.test(a)) return null;
  if (a === "~" || a.startsWith("~/")) a = home(env) + a.slice(1);
  else if (/^\$\{?HOME\}?(\/|$)/.test(a)) a = home(env) + a.replace(/^\$\{?HOME\}?/, "");
  else if (a.startsWith("$") || a.includes("`")) return null;
  if (a === ".." || a.startsWith("../") || a.startsWith("..\\")) return resolve(cwd, a);
  return isAbsolute(a) ? resolve(a) : null;
}

export function scopeBreach(tool: string, input: Json, cwd: string, env: Record<string, string | undefined> = process.env): Breach | null {
  const inside = (p: string) => insideReal(cwd, p);
  const benign = (abs: string) => SYSTEM.test(abs) || abs === tmpdir() || abs.startsWith(tmpdir() + "/") || abs.startsWith("/private/tmp/") || abs.startsWith("/private/var/folders/");
  const p = editPath(input);
  if (EDIT_TOOLS.has(tool)) {
    if (!p) return null;
    const abs = resolve(cwd, p);
    return inside(abs) || benign(abs) ? null : { access: "write", path: abs };
  }
  if (READ_TOOLS.has(tool)) {
    for (const cand of [p, typeof input.path === "string" ? input.path : null, tool === "Glob" && typeof input.pattern === "string" && isAbsolute(input.pattern) ? input.pattern : null]) {
      if (!cand) continue;
      const abs = resolve(cwd, cand);
      if (!inside(abs) && !benign(abs)) return { access: "read", path: abs };
    }
    return null;
  }
  const command = tool === "Bash" && typeof input.command === "string" ? input.command : null;
  if (!command) return null;
  let dir = cwd;
  for (const c of shellCommands(command)) {
    for (const t of c.outs) { const abs = pathLike(t, dir, env); if (abs && !inside(abs) && !benign(abs)) return { access: "write", path: abs }; }
    const w = peel(c.w);
    if (!w.length) continue;
    const prog = w[0]!.replace(/^.*[\\/]/, "");
    const writes = WRITE_ALL.has(prog) || WRITE_LAST.has(prog);
    for (const a of w.slice(1)) {
      const abs = pathLike(a, dir, env);
      if (!abs || inside(abs) || benign(abs)) continue;
      // A read of something that is not there is not a read; a write needs a real parent folder (not just "/").
      if (writes ? dirname(abs) !== "/" && existsSync(dirname(abs)) : existsSync(abs)) return { access: writes ? "write" : "read", path: abs };
    }
    if (prog === "cd" || prog === "pushd") { const t = pathLike(w[1] ?? "", dir, env); if (t && !benign(t)) { if (!inside(t) && existsSync(t)) return { access: "read", path: t }; dir = t; } }
  }
  return null;
}

/** The last alarms for each workspace, newest last, so the panel can show them after a restart of the app (not of belayd). */
export class ScopeLog {
  private by = new Map<string, import("@belay/protocol").ScopeAlarm[]>();
  constructor(private max = 50, private now: () => number = Date.now) {}
  add(workspaceId: string, b: Breach, tool: string) {
    const a = { workspaceId, at: this.now(), access: b.access, tool: tool.slice(0, 40), path: b.path.slice(0, 500) };
    const l = this.by.get(workspaceId) ?? [];
    // The same place twice in a row is one alarm.
    const last = l.at(-1);
    if (last && last.path === a.path && last.access === a.access) return null;
    l.push(a);
    if (l.length > this.max) l.shift();
    this.by.set(workspaceId, l);
    return a;
  }
  list(workspaceId: string) { return [...(this.by.get(workspaceId) ?? [])]; }
  count(workspaceId: string) { return this.by.get(workspaceId)?.length ?? 0; }
  forget(workspaceId: string) { this.by.delete(workspaceId); }
}

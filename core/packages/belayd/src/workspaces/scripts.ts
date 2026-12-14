// Runs a project's scripts in a workspace's own terminal, so you can watch them (and stop them). Which scripts may run is decided in
// Workspaces.effectiveScripts: the user's own, or the repository's after the user approved exactly that text. Nothing here chooses.
import type { Workspace } from "@belay/protocol";
import type { Terminals, Term } from "../tools/terminal";
import type { Workspaces } from "./service";
import { scriptById } from "./panelgit";

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The one command a terminal runs for a script: workspace facts as variables, stop on the first failing line. */
export function scriptCommand(shell: string, script: string, ws: Workspace, rootPath: string): string[] {
  const facts: [string, string][] = [["WORKSPACE_PATH", ws.path], ["ROOT_PATH", rootPath], ["WORKSPACE_NAME", ws.title], ["WORKSPACE_ID", ws.id]];
  // The same facts under Paradev's names too, so scripts imported from Paradev (or Superset) keep working untouched.
  const env: [string, string][] = [...facts.map(([k, v]): [string, string] => [`BELAY_${k}`, v]), ["BELAY_BRANCH", ws.branch], ...facts.flatMap(([k, v]): [string, string][] => [[`PARADEV_${k}`, v], [`SUPERSET_${k}`, v]])];
  return [shell, "-c", `${env.map(([k, v]) => `export ${k}=${sq(v!)}`).join("\n")}\nset -e\n${script}`];
}

const shellOf = (env: Record<string, string | undefined>) => env.SHELL || "/bin/zsh";

/** On creation: install, then setup, in a terminal named "setup" inside the new worktree. A Local workspace is your own folder and gets none. */
export function runSetup(ws: Workspace, workspaces: Workspaces, terminals: Terminals, env: Record<string, string | undefined>): Term | null {
  if (ws.local) return null;
  const p = workspaces.project(ws.projectId);
  if (!p) return null;
  const { scripts } = workspaces.effectiveScripts(ws.projectId);
  const script = [scripts.install, scripts.setup].filter(Boolean).join("\n");
  if (!script) return null;
  try { return terminals.open(ws.id, ws.path, "setup", scriptCommand(shellOf(env), script, ws, p.path)); } catch { return null; }
}

/** The user pressed Run. */
export function runRun(ws: Workspace, workspaces: Workspaces, terminals: Terminals, env: Record<string, string | undefined>): Term | string {
  const p = workspaces.project(ws.projectId);
  if (!p) return "the project for this workspace is gone";
  const { scripts } = workspaces.effectiveScripts(ws.projectId);
  if (!scripts.run) return p.settings.scripts.run ? "no run script" : "this project has no run script, or its repository script is not approved yet";
  try { return terminals.open(ws.id, ws.path, "run", scriptCommand(shellOf(env), scripts.run, ws, p.path)); } catch (e) { return e instanceof Error ? e.message : "could not open a terminal"; }
}

/**
 * The user picked one of the folder's own scripts (a package.json script or a Makefile target) and pressed Run. The command is found
 * again here from the id, never taken from the request. It is repository text, run only on this press, in a terminal you can watch.
 * Pressing it again while it still runs shows that terminal instead of starting a second one.
 */
export function runListed(ws: Workspace, terminals: Terminals, env: Record<string, string | undefined>, id: string): Term | string {
  const found = scriptById(ws.path, id);
  if (!found) return "that script is not in this folder any more";
  const name = `run:${found.choice.name}`.slice(0, 40);
  const live = terminals.list(ws.id).find((t) => t.name === name && t.exit === null);
  if (live) return live;
  try { return terminals.open(ws.id, ws.path, name, [shellOf(env), "-ic", found.shell]); } catch (e) { return e instanceof Error ? e.message : "could not open a terminal"; }
}

/** Before the workspace is archived: run teardown and wait for it (up to a minute), so the folder is still there. A failure does not block archiving. */
export async function runTeardown(ws: Workspace, workspaces: Workspaces, terminals: Terminals, env: Record<string, string | undefined>, timeoutMs = 60_000): Promise<"none" | "ok" | "failed" | "timeout"> {
  if (ws.local) return "none";
  const p = workspaces.project(ws.projectId);
  const { scripts } = workspaces.effectiveScripts(ws.projectId);
  if (!p || !scripts.teardown) return "none";
  let t: Term;
  try { t = terminals.open(ws.id, ws.path, "teardown", scriptCommand(shellOf(env), scripts.teardown, ws, p.path)); } catch { return "failed"; }
  const r = await terminals.wait(t, { idleMs: Number.MAX_SAFE_INTEGER, timeoutMs });
  if (r === "timeout") return "timeout";
  return t.exit === 0 ? "ok" : "failed";
}

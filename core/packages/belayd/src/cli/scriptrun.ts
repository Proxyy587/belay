// `belay scripts run <workspace> <name>`: start one of the project's scripts in the workspace's own terminal, the way the Run button
// does. Which text may run is decided by Workspaces.effectiveScripts (the user's own, or the repository's once approved); this only picks it.
import type { CliScriptName, Workspace } from "@belay/protocol";
import type { Term, Terminals } from "../tools/terminal";
import { scriptCommand } from "../workspaces/scripts";
import type { Workspaces } from "../workspaces/service";

export function openScript(ws: Workspace, name: CliScriptName, workspaces: Workspaces, terminals: Terminals, env: Record<string, string | undefined>): Term | string {
  const p = workspaces.project(ws.projectId);
  if (!p) return "the project for this workspace is gone";
  if (ws.local && name !== "run") return `a Local workspace is your own folder: ${name} does not run there`;
  const { scripts } = workspaces.effectiveScripts(ws.projectId);
  const script = name === "setup" ? [scripts.install, scripts.setup].filter(Boolean).join("\n") : scripts[name];
  if (!script) return `no ${name} script`;
  try { return terminals.open(ws.id, ws.path, name, scriptCommand(env.SHELL || "/bin/zsh", script, ws, p.path)); } catch (e) { return e instanceof Error ? e.message : "could not open a terminal"; }
}

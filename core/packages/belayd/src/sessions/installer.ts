// The hook installer: previews, then applies, Belay's marker-tagged hook entries in an agent's own settings file.
// Rules: every function takes the file PATH as an argument (tests pass temp folders; the server passes the real ones);
// nothing is written without a preview digest that still matches the file; only Belay's marked entries are added or
// removed, the user's own hooks stay byte-for-byte as parsed; a file that is not plain JSON is never touched.
// This edits hook settings only. It never reads or writes a login or a session file (ADR 0004).
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { HookAgent, HookState } from "@belay/protocol";
import { unifiedDiff } from "./diff";
import { inspect, MARKER, planInstall, planRemove, type EventSpec, type HooksSpec, type Plan } from "./managed-hooks";

/** Claude Code's events. Status events run `async` so Belay never slows the agent; only the permission question may wait. */
const CLAUDE: Record<string, EventSpec> = {
  SessionStart: { async: true },
  SessionEnd: { async: true },
  UserPromptSubmit: { async: true },
  // Bypass mode asks its questions through PreToolUse, not PermissionRequest (a Perch finding, UNVERIFIED here).
  PreToolUse: { matcher: "AskUserQuestion", async: true },
  PostToolUse: { matcher: "*", async: true },
  PostToolUseFailure: { matcher: "*", async: true },
  // May be held while you answer from Belay (default off); 660 s is longer than the longest hold (600 s).
  PermissionRequest: { matcher: "*", timeout: 660 },
  Notification: { matcher: "permission_prompt|elicitation_dialog|elicitation_url_dialog", async: true },
  Stop: { async: true },
  StopFailure: { async: true },
  SubagentStart: { async: true },
  SubagentStop: { async: true },
};

/** Codex's events, from Paradev's installer table. Whether each fires, and the `async` field, are UNVERIFIED for Codex. */
const CODEX: Record<string, EventSpec> = {
  SessionStart: { timeout: 5 },
  SessionEnd: { timeout: 5 },
  UserPromptSubmit: { timeout: 5 },
  PreToolUse: { matcher: "^request_user_input$", timeout: 5 },
  PermissionRequest: { matcher: "*", timeout: 5 },
  PostToolUse: { matcher: "*", timeout: 5 },
  Stop: { timeout: 5 },
  Interrupt: { timeout: 5 },
  SubagentStart: { timeout: 5 },
  SubagentStop: { timeout: 5 },
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * The shell command for one hook: runs the shim if it still exists, otherwise does nothing, and always exits 0.
 * `shim` is the program and arguments that mean "belayd --hook" (a compiled belayd, or `bun main.ts`).
 */
export function hookCommand(shim: string[], agent: HookAgent, event: string): string {
  return `[ -x ${q(shim[0]!)} ] && ${shim.map(q).join(" ")} --hook ${agent} ${event} || true # ${MARKER}`;
}

export interface Target { agent: HookAgent; path: string; spec: HooksSpec }

/** Where each agent keeps its hook settings, under `home`, and the entries Belay would register. */
export function targets(home: string, shim: string[]): Record<HookAgent, Target> {
  const mk = (agent: HookAgent, path: string, events: Record<string, EventSpec>): Target => ({ agent, path, spec: { events, command: (e) => hookCommand(shim, agent, e) } });
  return {
    claude: mk("claude", join(home, ".claude", "settings.json"), CLAUDE),
    codex: mk("codex", join(home, ".codex", "hooks.json"), CODEX),
  };
}

function read(path: string): string | null {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

export interface Preview { path: string; changed: boolean; diff: string; digest: string; before: string | null; after: string | null }
export type PreviewResult = ({ ok: true } & Preview) | { ok: false; why: string };

/** The change Belay would make, as a diff. Writes nothing. */
export function preview(t: Target, action: "install" | "uninstall"): PreviewResult {
  const before = read(t.path);
  const plan: Plan = action === "install" ? planInstall(before, t.spec) : planRemove(before, t.spec);
  if (!plan.ok) return { ok: false, why: `${t.path}: ${plan.why}` };
  // The digest binds the file as it is now AND the result, so approving a diff approves exactly that change.
  const digest = createHash("sha256").update(`${action}\0${before ?? "\u0001none"}\0${plan.after ?? ""}`).digest("hex").slice(0, 16);
  return { ok: true, path: t.path, changed: plan.changed, diff: plan.changed ? unifiedDiff(before, plan.after, t.path) : "", digest, before, after: plan.after };
}

/** Writes the previewed change if, and only if, the file still produces the same digest. */
export function apply(t: Target, action: "install" | "uninstall", expect: string): { ok: true; changed: boolean } | { ok: false; why: string } {
  const p = preview(t, action);
  if (!p.ok) return p;
  if (p.digest !== expect) return { ok: false, why: "The file changed since you looked at the diff. Nothing was written; preview again." };
  if (!p.changed || p.after === null) return { ok: true, changed: false };
  // Follow a symlinked dotfile to the real file, so the link is kept.
  const target = existsSync(t.path) ? realpathSync(t.path) : t.path;
  mkdirSync(dirname(target), { recursive: true });
  let mode = 0o600; // a new file may hold env values, so it is private
  if (existsSync(target)) {
    mode = statSync(target).mode & 0o777;
    const backup = `${target}.before-belay`;
    if (!existsSync(backup)) copyFileSync(target, backup); // one copy of what was there before Belay first touched it
  }
  const tmp = `${target}.belay-${process.pid}.tmp`;
  writeFileSync(tmp, p.after, { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, target);
  return { ok: true, changed: true };
}

/** Where one agent's hooks stand. */
export function stateOf(t: Target): HookState {
  const raw = read(t.path);
  const i = inspect(raw, t.spec);
  return { agent: t.agent, path: t.path, fileExists: raw !== null, installed: i.installed, needsRepair: i.needsRepair, foreignEntries: i.foreignEntries, blocked: i.blocked };
}

// "Always allow" rules: a tool use the user said yes to for good, in one workspace (B-042). ADR 0005 allows `allow` only from a user
// action or a user-made "Always" rule: these are the second kind. A rule is narrow on purpose:
//   - file edits: that tool, on files inside the workspace folder;
//   - shell commands: a plain command (no pipes, redirects, substitutions or chaining) that starts with the same words, from a short
//     list of commands that cannot reach out of the folder or run other programs;
//   - nothing else (web, other MCP tools, plans, questions, anything outside the folder) is ever offered.
// Rules live in Belay's own file (0600), never in an agent's settings, and each can be revoked.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

type Json = Record<string, unknown>;
export interface Rule { id: string; tool: string; /** Shell words a command must start with. */ prefix?: string[]; /** A command the user typed in by hand (Custom level): only this exact line is covered. */ exact?: string; label: string }

const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
/** Commands that only read or report. The words after the first are free. */
const READ_ONLY = new Set(["ls", "pwd", "cat", "head", "tail", "wc", "grep", "rg", "echo", "date", "which", "tree", "stat", "file", "diff"]);
/** Programs whose listed subcommands stay inside the folder and do not publish anything. The first word plus the subcommand is the rule. */
const SUBCOMMANDS: Record<string, string[]> = {
  git: ["status", "diff", "log", "show", "branch", "add", "commit", "fetch", "blame"],
  bun: ["test", "typecheck", "build"],
  npm: ["test", "build", "lint", "typecheck"],
  pnpm: ["test", "build", "lint", "typecheck"],
  yarn: ["test", "build", "lint", "typecheck"],
  swift: ["build", "test"],
  cargo: ["build", "test", "check", "fmt", "clippy"],
  go: ["build", "test", "vet"],
  tsc: [],
};
/** Anything that chains, pipes, redirects, substitutes, escapes or spans lines can hide a second command. */
const SHELL_MAGIC = /[;&|<>`$(){}\\\n\r*?~!#]/;

function words(cmd: string): string[] | null {
  if (SHELL_MAGIC.test(cmd) || /["']/.test(cmd)) return null;
  const w = cmd.trim().split(/\s+/).filter(Boolean);
  if (w.slice(1).some(sensitivePath)) return null;
  // A path that is absolute or climbs out of the folder is a read outside it: that is always asked.
  if (w.slice(1).some((a) => a.startsWith("/") || a.split("/").includes("..") || /^-[^-]*[=/]/.test(a) || a.includes("="))) return null;
  return w.length ? w : null;
}

/** The safety floor: places that hold secrets or the repository's own plumbing. A use that names one is always asked, at every level, and is never offered as "Always". */
const SENSITIVE_DIRS = new Set([".git", ".ssh", ".gnupg", ".aws", ".belay", ".claude", ".codex", ".config"]);
const SENSITIVE_FILE = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|keychain)|credentials(\.json)?|secrets?(\.\w+)?)$/i;
export function sensitivePath(p: string): boolean {
  return p.split(/[\\/]+/).filter(Boolean).some((part) => SENSITIVE_DIRS.has(part) || SENSITIVE_FILE.test(part));
}

function insideFolder(cwd: string, p: unknown): boolean {
  if (typeof p !== "string" || !p || p.includes("\0")) return false;
  const root = resolve(cwd);
  const abs = resolve(root, p);
  if (!(abs === root || abs.startsWith(root + sep))) return false;
  return !sensitivePath(abs.slice(root.length));
}

/** The rule this tool use would create, or null when it must always be asked. */
export function ruleFor(tool: string, input: Json, cwd: string): Omit<Rule, "id"> | null {
  if (EDIT_TOOLS.has(tool)) {
    const path = input.file_path ?? input.notebook_path ?? input.path;
    return insideFolder(cwd, path) ? { tool, label: `${tool === "Write" ? "Writing" : "Editing"} files in this workspace` } : null;
  }
  if (tool === "Bash") {
    const w = words(String(input.command ?? ""));
    if (!w) return null;
    if (READ_ONLY.has(w[0]!)) return { tool, prefix: [w[0]!], label: `Running ${w[0]}` };
    const subs = SUBCOMMANDS[w[0]!];
    if (subs?.length && w[1] && subs.includes(w[1])) return { tool, prefix: [w[0]!, w[1]], label: `Running ${w[0]} ${w[1]}` };
    if (w[0] === "tsc" && w.length === 2 && w[1] === "--noEmit") return { tool, prefix: ["tsc", "--noEmit"], label: "Running tsc --noEmit" };
  }
  return null;
}

/** Whether a saved rule covers this tool use. A rule never covers more than `ruleFor` would offer now. */
export function covers(rule: Rule, tool: string, input: Json, cwd: string): boolean {
  if (rule.tool !== tool) return false;
  // A hand-typed command covers that exact line and nothing else. The user chose the whole line, so chaining inside it is theirs to own.
  if (rule.exact !== undefined) return tool === "Bash" && typeof input.command === "string" && input.command === rule.exact;
  const fresh = ruleFor(tool, input, cwd);
  if (!fresh) return false;
  if (!rule.prefix) return !fresh.prefix;
  const w = words(String(input.command ?? ""));
  return !!w && rule.prefix.every((p, i) => w[i] === p);
}

/** How much a buddy may do without a card (crew `autonomy`). The floor is `ruleFor`: whatever it refuses is asked at every level. */
export type Level = "ask" | "edits" | "routine";
export function levelAllows(level: Level | undefined, tool: string, input: Json, cwd: string): boolean {
  if (!level || level === "ask") return false;
  if (!ruleFor(tool, input, cwd)) return false;
  return level === "routine" || EDIT_TOOLS.has(tool);
}

export class AlwaysRules {
  private rules: Record<string, Rule[]> = {};
  private n = 0;
  constructor(private file?: string) {
    try {
      if (file && existsSync(file)) {
        const j = JSON.parse(readFileSync(file, "utf8")) as Record<string, Rule[]>;
        for (const [ws, list] of Object.entries(j)) if (Array.isArray(list)) this.rules[ws] = list.filter((r) => r && typeof r.id === "string" && typeof r.tool === "string" && typeof r.label === "string");
      }
    } catch { this.rules = {}; }
    for (const l of Object.values(this.rules)) for (const r of l) this.n = Math.max(this.n, Number(r.id.slice(1)) || 0);
  }

  list(ws: string): Rule[] { return this.rules[ws] ?? []; }
  covered(ws: string, cwd: string, tool: string, input: Json): boolean { return this.list(ws).some((r) => covers(r, tool, input, cwd)); }
  /** The words for the card's extra option, or null when nothing may be remembered for this use. */
  offer(cwd: string, tool: string, input: Json): string | null { return ruleFor(tool, input, cwd)?.label ?? null; }

  add(ws: string, cwd: string, tool: string, input: Json): Rule | null {
    const r = ruleFor(tool, input, cwd);
    if (!r) return null;
    const same = this.list(ws).find((x) => x.tool === r.tool && (x.prefix ?? []).join(" ") === (r.prefix ?? []).join(" "));
    if (same) return same;
    const rule = { ...r, id: `r${++this.n}` };
    (this.rules[ws] ??= []).push(rule);
    this.save();
    return rule;
  }

  /** Custom level: allow one exact command line the user typed. Refused when empty, multi-line or oversized. */
  addExact(ws: string, command: string): Rule | null {
    const c = command.trim();
    if (!c || c.length > 500 || /[\n\r\0]/.test(c)) return null;
    const same = this.list(ws).find((x) => x.exact === c);
    if (same) return same;
    const rule: Rule = { id: `r${++this.n}`, tool: "Bash", exact: c, label: `Running exactly: ${c.length > 80 ? c.slice(0, 77) + "..." : c}` };
    (this.rules[ws] ??= []).push(rule);
    this.save();
    return rule;
  }

  remove(ws: string, id: string): boolean {
    const l = this.rules[ws];
    if (!l?.some((r) => r.id === id)) return false;
    this.rules[ws] = l.filter((r) => r.id !== id);
    this.save();
    return true;
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.rules), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* a rule that could not be saved is forgotten on restart: it asks again, which is the safe direction */ }
  }
}

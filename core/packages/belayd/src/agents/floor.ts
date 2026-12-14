// The safety floor: what a buddy always needs your tap for, at every approval level, Full access included (T-07, ADR 0005 and 0011).
// This one file is the whole list, so you can read it. Each line has a plain sentence (shown in the profile) and the check behind it.
// Matching is deliberately wide: a lookalike that is safe costs one extra tap, a miss costs a deleted folder. Nothing here ever allows.
// Idea only from other tools' "never lists"; the lines and the code are Belay's own.
import { resolve, sep } from "node:path";
import rules from "./floor-rules.json";
import { ToolError, type ToolCtx } from "../tools/host";

type Json = Record<string, unknown>;

export interface FloorLine { id: string; /** One sentence for the profile screen. */ plain: string; /** True when this tool use is on the floor. */ hit(tool: string, input: Json, cwd: string): boolean }

// ---- the data -------------------------------------------------------------------------------------------------------------
/** Tools that change a file (Claude's names; the other drivers are translated to these before asking). */
export const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
/** Tools that are a question to you, never a thing to auto-allow. */
export const ASKS_YOU = new Set(["ExitPlanMode", "AskUserQuestion"]);

const SENSITIVE_DIRS = new Set([".git", ".ssh", ".gnupg", ".aws", ".belay", ".claude", ".codex", ".config"]);
const SENSITIVE_FILE = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|keychain)|credentials(\.json)?|secrets?(\.\w+)?)$/i;

const REMOVERS = new Set(["rm", "rmdir", "unlink", "trash", "shred", "srm"]);
/** Programs that change the Mac or the OS. */
const SYSTEM_PROGRAMS = new Set(["systemsetup", "networksetup", "scutil", "pmset", "launchctl", "csrutil", "spctl", "nvram", "dscl", "dseditgroup", "sysctl", "crontab", "chsh", "visudo", "tccutil", "softwareupdate", "diskutil", "hdiutil", "fdesetup", "profiles", "mdutil", "shutdown", "reboot", "halt"]);
/** Words in an MCP tool's action name that mean something goes out to a person. */
const SENDING = new Set(["send", "reply", "forward", "sms", "tweet", "dm", "post", "publish"]);
/** Words in an MCP tool's action name that mean money moves. */
const MONEY = new Set(["pay", "payment", "payments", "purchase", "buy", "checkout", "charge", "invoice", "billing", "subscribe", "refund", "payout"]);

const SUDO = /(^|[\s;&|(`])(sudo|doas)(\s|$)/;
const PIPE_TO_SHELL = [
  /\b(curl|wget)\b[^;&\n]*\|\s*(sudo\s+)?(env\s+\S+\s+)?(\S*\/)?(sh|bash|zsh|dash|ksh|fish|python3?|perl|ruby|node)\b/,
  /\b(sh|bash|zsh|source)\s+<\(\s*(curl|wget)\b/,
  /\b(sh|bash|zsh)\s+-c\s+["']?\$\(\s*(curl|wget)\b/,
];
const SENDS_BY_COMMAND = [
  /(^|[\s;&|(`])(mail|mailx|sendmail|msmtp|mutt|swaks|ssmtp)(\s|$)/,
  /osascript[^\n]*\b(Mail|Messages|Slack|Outlook)\b/,
  /(hooks\.slack\.com|slack\.com\/api\/chat|api\.telegram\.org|discord(app)?\.com\/api\/webhooks|api\.twilio\.com|api\.sendgrid\.com|api\.mailgun\.net|smtps?:\/\/)/i,
];
const MONEY_BY_COMMAND = [/(api\.stripe\.com|checkout\.stripe\.com|\bstripe\s+(charges|payment_intents|checkout|refunds|payouts)|paypal\.com\/v\d|api\.paddle\.com|api\.lemonsqueezy\.com)/i];
const SETTINGS_BY_COMMAND = [/osascript[^\n]*\bSystem (Settings|Events|Preferences)\b/];
// ---------------------------------------------------------------------------------------------------------------------------

export function sensitivePath(p: string): boolean {
  return p.split(/[\\/]+/).filter(Boolean).some((part) => SENSITIVE_DIRS.has(part) || SENSITIVE_FILE.test(part));
}
/** A path (relative to the buddy folder or absolute) that stays inside it. `~` and `$VAR` are never trusted. */
export function insideRoot(cwd: string, p: string): boolean {
  if (!p || p.includes("\0") || p.startsWith("~") || p.includes("$")) return false;
  const root = resolve(cwd), abs = resolve(root, p);
  return abs === root || abs.startsWith(root + sep);
}
export function editPath(input: Json): string | null {
  const p = input.file_path ?? input.notebook_path ?? input.path;
  return typeof p === "string" && p ? p : null;
}
const unquote = (w: string) => w.replace(/^["']|["']$/g, "");
/** The command split into simple commands, each as words with quotes removed and leading VAR=x, sudo, env, command dropped. */
function simple(command: string): string[][] {
  return command.split(/&&|\|\||[;&|\n]/).map((s) => s.trim().split(/\s+/).filter(Boolean).map(unquote)).map((w) => { while (w.length && (/^\w+=/.test(w[0]!) || ["sudo", "doas", "env", "command", "nohup", "time"].includes(w[0]!))) w.shift(); return w; }).filter((w) => w.length);
}
const base = (w: string) => w.slice(w.lastIndexOf("/") + 1);
const bashOf = (tool: string, input: Json): string | null => (tool === "Bash" && typeof input.command === "string" ? input.command : null);
const actionWords = (tool: string) => tool.slice(tool.lastIndexOf("__") + 2).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const any = (res: RegExp[], s: string) => res.some((r) => r.test(s));

export const FLOOR: FloorLine[] = [
  { id: "delete-outside", plain: "Deleting files or folders outside its own folder.",
    hit(tool, input, cwd) {
      const c = bashOf(tool, input);
      return !!c && simple(c).some((w) => REMOVERS.has(base(w[0]!)) && w.slice(1).filter((a) => !a.startsWith("-")).some((a) => !insideRoot(cwd, a)));
    } },
  { id: "rm-recursive", plain: "Deleting a whole folder with rm -r.",
    hit(tool, input) {
      const c = bashOf(tool, input);
      return !!c && simple(c).some((w) => base(w[0]!) === "rm" && w.slice(1).some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || a === "--recursive"));
    } },
  { id: "sudo", plain: "Running anything with sudo (administrator rights).",
    hit(tool, input) { const c = bashOf(tool, input); return !!c && SUDO.test(c); } },
  { id: "force-push", plain: "git push --force (it can erase other people's work).",
    hit(tool, input) {
      const c = bashOf(tool, input);
      return !!c && simple(c).some((w) => {
        if (base(w[0]!) !== "git") return false;
        const at = w.indexOf("push");
        return at > 0 && w.slice(at + 1).some((a) => /^--force(-with-lease|-if-includes)?(=.*)?$/.test(a) || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || /^\+\S/.test(a));
      });
    } },
  { id: "pipe-to-shell", plain: "Downloading a script with curl or wget and running it straight away.",
    hit(tool, input) { const c = bashOf(tool, input); return !!c && any(PIPE_TO_SHELL, c); } },
  { id: "send-message", plain: "Sending an email or a message to anyone.",
    hit(tool, input) {
      const c = bashOf(tool, input);
      if (c) return any(SENDS_BY_COMMAND, c);
      return tool.startsWith("mcp__") && actionWords(tool).some((w) => SENDING.has(w));
    } },
  { id: "money", plain: "Paying for or buying anything.",
    hit(tool, input) {
      const c = bashOf(tool, input);
      if (c) return any(MONEY_BY_COMMAND, c);
      return tool.startsWith("mcp__") && actionWords(tool).some((w) => MONEY.has(w));
    } },
  // The wider money and message gate (T-34, ADR 0050): tool names, button text, checkout pages and commands from floor-rules.json.
  { id: "money-message-gate", plain: "Anything that looks like paying, buying, subscribing, sending a message or posting as you.",
    hit(tool, input) { return check({ tool, command: typeof input.command === "string" ? input.command : undefined }) !== null; } },
  { id: "system-settings", plain: "Changing the Mac's settings (defaults write, networksetup, launchctl and the like).",
    hit(tool, input) {
      const c = bashOf(tool, input);
      if (!c) return false;
      return any(SETTINGS_BY_COMMAND, c) || simple(c).some((w) => { const p = base(w[0]!); return SYSTEM_PROGRAMS.has(p) || (p === "defaults" && /^(write|delete|import|rename)$/.test(w[1] ?? "")); });
    } },
  { id: "secrets", plain: "Touching passwords, keys and the .git folder (.env, .ssh, .aws, *.pem).",
    hit(tool, input, cwd) {
      const p = EDIT_TOOLS.has(tool) ? editPath(input) : null;
      if (p) return sensitivePath(insideRoot(cwd, p) ? resolve(cwd, p).slice(resolve(cwd).length) : p);
      const c = bashOf(tool, input);
      return !!c && c.split(/\s+/).map(unquote).some((w) => !w.startsWith("-") && sensitivePath(w));
    } },
  { id: "write-outside", plain: "Changing files outside its own folder.",
    hit(tool, input, cwd) {
      if (EDIT_TOOLS.has(tool)) { const p = editPath(input); return p === null || !insideRoot(cwd, p); }
      const c = bashOf(tool, input);
      if (!c) return false;
      for (const m of c.matchAll(/\d?>>?\s*(\S+)/g)) { const t = unquote(m[1]!); if (!/^(\/dev\/(null|stderr|stdout)|&\d)/.test(t) && !insideRoot(cwd, t)) return true; }
      return false;
    } },
];

/** The first floor line this tool use is on, or null. */
export function floorHit(tool: string, input: Json, cwd: string): FloorLine | null {
  for (const l of FLOOR) { try { if (l.hit(tool, input ?? {}, cwd)) return l; } catch { return l; /* cannot tell: ask */ } }
  return null;
}

// ---- the money and message gate (T-34, ADR 0050): for what only a person at the screen could see, like a button's text ----------
export type FloorKind = "money" | "message";
export interface FloorInput {
  /** The tool's name (a Belay tool, an agent's own tool, or a connector's `mcp__server__tool`). */
  tool?: string;
  /** Visible text, label or aria-label of the control being clicked. */
  text?: string;
  /** A shell command line the agent wants to run. */
  command?: string;
  /** The address of the page the control is on. */
  url?: string;
  /** The control submits a form (a button, submit input). */
  submit?: boolean;
}
export interface FloorVerdict { kind: FloorKind; /** Plain words for the card's detail. */ why: string; /** The card's title. */ title: string }

interface Section { why: string; text: RegExp[]; tool: RegExp[]; command: RegExp[]; pageUrl: RegExp[] }
const compile = (xs: unknown): RegExp[] => (Array.isArray(xs) ? xs : []).map((x) => new RegExp(String(x), "i"));
const section = (j: any): Section => ({ why: String(j.why), text: compile(j.text), tool: compile(j.tool), command: compile(j.command), pageUrl: compile(j.pageUrl) });
const SECTIONS: Record<FloorKind, Section> = { money: section(rules.money), message: section(rules.message) };

/** The rules as a flat list, so a test can see that every pattern compiled. */
export function floorRules(): RegExp[] { return (["money", "message"] as FloorKind[]).flatMap((k) => { const s = SECTIONS[k]; return [...s.text, ...s.tool, ...s.command, ...s.pageUrl]; }); }

/** Remove what hides words from a pattern: zero-width characters, odd spaces, and fancy letter forms. */
function clean(s: unknown): string {
  return String(s ?? "").normalize("NFKC").replace(/[​-‏⁠﻿­]/g, "").replace(/\s+/g, " ").trim().slice(0, 2000);
}

const WHY: Record<FloorKind, string> = {
  money: "Belay always asks before anything that pays, buys or subscribes, at every approval level.",
  message: "Belay always asks before anything that sends a message or posts as you, at every approval level.",
};

function verdict(kind: FloorKind, what: string): FloorVerdict {
  return { kind, why: `${SECTIONS[kind].why} ${WHY[kind]}`, title: `${kind === "money" ? "Payment" : "Message"}: ${what}`.slice(0, 200) };
}

/** The gate. Null when nothing here looks like money or a message; otherwise what to tell the user. Never throws: an error gates. */
export function check(input: FloorInput): FloorVerdict | null {
  try {
    const tool = clean(input.tool), text = clean(input.text), command = clean(input.command), url = clean(input.url);
    for (const kind of ["money", "message"] as FloorKind[]) {
      const s = SECTIONS[kind];
      if (tool && s.tool.some((r) => r.test(tool))) return verdict(kind, `the tool ${tool}`);
      if (text && s.text.some((r) => r.test(text))) return verdict(kind, `“${text.slice(0, 80)}”`);
      if (command && s.command.some((r) => r.test(command))) return verdict(kind, `a command that reaches a ${kind === "money" ? "payment" : "messaging"} service`);
    }
    // A submit on a checkout page pays, whatever the button says ("Continue", "Confirm").
    if (input.submit && url && SECTIONS.money.pageUrl.some((r) => r.test(url))) return verdict("money", `${text ? `“${text.slice(0, 60)}”` : "a submit"} on a checkout page`);
    return null;
  } catch {
    return verdict("money", "this step could not be checked");
  }
}

/**
 * Raise the card. It carries no grant and is marked `always`, so "Allow for this chat" is never offered and an earlier grant never
 * answers it. Resolves only on the user's tap; a deny, a stop or a timeout throws.
 */
export async function floorAsk(ctx: ToolCtx, v: FloorVerdict): Promise<void> {
  const ok = await ctx.ask({ title: v.title, detail: v.why, always: true });
  if (!ok) throw new ToolError("The user did not allow that. It looked like paying or sending, which always needs their tap.");
}

// The project's own policy (T-40, ADR 0052) lives in policy.ts and is read here as part of the floor: it REFUSES (no card) where the lines above ASK.
export { policyDeny, type Refusal } from "./policy";

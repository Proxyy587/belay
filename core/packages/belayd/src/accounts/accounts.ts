// Several logins for one agent, the way Paradev does it (ADR 0032): an account is a config folder the agent's own CLI is pointed at
// (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). Belay keeps only a name and a folder, and which account new chats use. The CLI owns every login:
// Belay never opens a credential file or the Keychain, and "who is signed in" is whatever `claude auth status` says with that folder set.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { AccountAgent } from "@belay/protocol";
import { shQuote } from "../engines/connect";

export interface StoredAccount { id: string; agent: AccountAgent; name: string; dir: string }
export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_ACCOUNTS = 12;

/** The system login of an agent has no folder: the CLI uses its own default. */
export const defaultId = (agent: AccountAgent) => `default-${agent}`;

const PREFIX: Record<AccountAgent, string> = { claude: ".claude-", codex: ".codex-" };
const ENV_VAR: Record<AccountAgent, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

export function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
}

export interface AccountsDeps { file: string; home: string; now?: () => number }

export class Accounts {
  private stored: StoredAccount[] = [];
  private defaults: Partial<Record<AccountAgent, string>> = {};

  constructor(private d: AccountsDeps) {
    if (existsSync(d.file)) {
      try {
        const raw = JSON.parse(readFileSync(d.file, "utf8"));
        if (Array.isArray(raw.accounts)) this.stored = raw.accounts.filter((a: StoredAccount) => a && typeof a.id === "string" && typeof a.dir === "string").slice(0, MAX_ACCOUNTS);
        if (raw.defaults && typeof raw.defaults === "object") this.defaults = raw.defaults;
      } catch { /* an unreadable file is an empty list */ }
    }
  }

  profiles(): StoredAccount[] { return this.stored; }
  tilde(dir: string): string { return dir === this.d.home || dir.startsWith(this.d.home + sep) ? "~" + dir.slice(this.d.home.length) : dir; }

  /** The account new chats of this agent use: the one you made default, else the system login. */
  defaultFor(agent: AccountAgent): string {
    const id = this.defaults[agent];
    return id && this.stored.some((a) => a.id === id && a.agent === agent) ? id : defaultId(agent);
  }

  get(id: string): StoredAccount | undefined { return this.stored.find((a) => a.id === id); }
  agentOf(id: string): AccountAgent | null {
    if (id === defaultId("claude")) return "claude";
    if (id === defaultId("codex")) return "codex";
    return this.get(id)?.agent ?? null;
  }

  /** The variable that points the CLI at this account's folder; nothing for the system login. An unknown id is an error, not a fallback. */
  env(id: string): Result<Record<string, string>> {
    const agent = this.agentOf(id);
    if (!agent) return { ok: false, why: "that account was removed: pick another" };
    const a = this.get(id);
    return { ok: true, value: a ? { [ENV_VAR[agent]]: a.dir } : {} };
  }

  /** Profile folders that exist and are not added yet. Only folder names are looked at: nothing inside them is opened. */
  found(): { agent: AccountAgent; dir: string; label: string }[] {
    let names: string[] = [];
    try { names = readdirSync(this.d.home, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
    const out: { agent: AccountAgent; dir: string; label: string }[] = [];
    for (const agent of ["claude", "codex"] as const) {
      for (const n of names.sort()) {
        if (!n.startsWith(PREFIX[agent]) || n.length <= PREFIX[agent].length) continue;
        const dir = join(this.d.home, n);
        if (!this.stored.some((a) => a.dir === dir)) out.push({ agent, dir, label: this.tilde(dir) });
      }
    }
    return out;
  }

  /** Add a profile: a new folder `~/.claude-<name>`, or one of `found()`. The command to sign it in is built by the caller. */
  add(agent: AccountAgent, nameRaw: string, adopt?: string): Result<StoredAccount> {
    const name = nameRaw.trim().replace(/\s+/g, " ");
    const slug = slugOf(name);
    if (!name) return { ok: false, why: "Give the account a name." };
    if (slug.length < 1) return { ok: false, why: "Use letters or numbers in the name (a-z, 0-9): it becomes the folder's name." };
    if (this.stored.length >= MAX_ACCOUNTS) return { ok: false, why: `You can add up to ${MAX_ACCOUNTS} accounts.` };
    if (this.stored.some((a) => a.agent === agent && a.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: `There is already an account called ${name}.` };
    let dir: string;
    if (adopt) {
      // Only a folder directly in your home with the agent's profile prefix: never an arbitrary path.
      const base = basename(adopt);
      if (dirname(adopt) !== this.d.home || !base.startsWith(PREFIX[agent]) || base.length <= PREFIX[agent].length) return { ok: false, why: "That folder isn't a profile Belay can use." };
      if (!existsSync(adopt) || !statSync(adopt).isDirectory()) return { ok: false, why: "That folder is gone." };
      dir = adopt;
    } else {
      dir = join(this.d.home, PREFIX[agent] + slug);
    }
    if (this.stored.some((a) => a.dir === dir)) return { ok: false, why: "That folder is already an account." };
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    let id = `ac-${(this.d.now?.() ?? Date.now()).toString(36).slice(-6)}`;
    for (let n = 0; this.stored.some((a) => a.id === id); n++) id = `ac-${(this.d.now?.() ?? Date.now()).toString(36).slice(-5)}${n}`;
    const a: StoredAccount = { id, agent, name, dir };
    this.stored.push(a);
    this.save();
    return { ok: true, value: a };
  }

  rename(id: string, nameRaw: string): Result<StoredAccount> {
    const a = this.get(id);
    const name = nameRaw.trim().replace(/\s+/g, " ");
    if (!a) return { ok: false, why: "That account is gone." };
    if (!name) return { ok: false, why: "Give the account a name." };
    if (this.stored.some((x) => x !== a && x.agent === a.agent && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: `There is already an account called ${name}.` };
    a.name = name;
    this.save();
    return { ok: true, value: a };
  }

  /** Forget it. The folder and the login inside stay exactly as they were: deleting a login is for the user to do. */
  remove(id: string): boolean {
    const n = this.stored.length;
    const a = this.get(id);
    this.stored = this.stored.filter((x) => x.id !== id);
    if (a && this.defaults[a.agent] === id) delete this.defaults[a.agent];
    if (this.stored.length !== n) this.save();
    return this.stored.length !== n;
  }

  setDefault(id: string): boolean {
    const agent = this.agentOf(id);
    if (!agent) return false;
    if (id === defaultId(agent)) delete this.defaults[agent]; else this.defaults[agent] = id;
    this.save();
    return true;
  }

  /** The command that signs this account in, to run in a visible Terminal. `bin` is the agent's own binary. */
  loginCommand(a: StoredAccount, bin: string): string {
    const dir = shQuote(a.dir);
    return a.agent === "claude"
      ? `CLAUDE_CONFIG_DIR=${dir} ${shQuote(bin)} auth login`
      : `mkdir -p ${dir} && CODEX_HOME=${dir} ${shQuote(bin)} login`;
  }

  private save() {
    try {
      mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ accounts: this.stored, defaults: this.defaults }, null, 1), { mode: 0o600 });
      renameSync(tmp, this.d.file);
    } catch { /* the account still works this session */ }
  }
}

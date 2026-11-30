// Agents the user adds by name and command (ADR 0030, docs/agent-integration.md §8.1). Belay stores the name and the command and nothing
// else: it never installs anything, and the command runs only when the user adds, refreshes or chats with the agent.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CustomAgent } from "@belay/protocol";
import { AcpAdapter } from "./acp";
import type { Spawn } from "./process";
import { realSpawn } from "./process";
import { searchDirs } from "../engines/detect";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_CUSTOM = 24;

/** "npx -y some-agent --acp" into words, honouring single and double quotes. Pipes, redirects and `&&` are refused: the command is run
 * directly, not through a shell, so they would not mean what the user thinks. */
export function splitCommand(line: string): Result<string[]> {
  const out: string[] = [];
  let cur = "", quote: string | null = null, has = false;
  for (const ch of line.trim()) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) { out.push(cur); cur = ""; has = false; } continue; }
    if ("|;&<>`$".includes(ch)) return { ok: false, why: "Enter one command with its arguments, such as `my-agent acp`. Pipes, `&&`, redirects and `$` are not used: the command is run directly." };
    cur += ch;
  }
  if (quote) return { ok: false, why: "A quote was opened and never closed." };
  if (has || cur) out.push(cur);
  if (!out.length) return { ok: false, why: "Enter the command that starts the agent." };
  if (out.length > 16) return { ok: false, why: "That is too many arguments." };
  return { ok: true, value: out };
}

export function idFor(name: string): string {
  return "x-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 38);
}

export interface CustomDeps {
  file: string;
  /** An empty folder to start the agent in while it is asked what it can do. */
  probeDir: string;
  env: Record<string, string | undefined>;
  home: string;
  spawn?: Spawn;
  now?: () => Date;
}

export class CustomAgents {
  private agents: CustomAgent[] = [];

  constructor(private d: CustomDeps) {
    if (existsSync(d.file)) {
      try {
        const raw = JSON.parse(readFileSync(d.file, "utf8"));
        if (Array.isArray(raw)) this.agents = raw.filter((a) => a && typeof a.id === "string" && Array.isArray(a.command)).slice(0, MAX_CUSTOM);
      } catch { this.agents = []; }
    }
  }

  list(): CustomAgent[] { return this.agents; }
  get(id: string): CustomAgent | undefined { return this.agents.find((a) => a.id === id); }

  /** The environment an agent of the user's own runs with: the user's, plus the places commands usually live. No keys are removed:
   * an agent of your own may need its own. */
  env(command: string[]): Record<string, string | undefined> {
    const dir = command[0]!.includes("/") ? command[0]!.slice(0, command[0]!.lastIndexOf("/")) : "";
    return { ...this.d.env, PATH: [...(dir ? [dir] : []), ...searchDirs(this.d.env, this.d.home)].join(":") };
  }

  private async check(name: string, command: string[], id: string): Promise<Result<CustomAgent>> {
    mkdirSync(this.d.probeDir, { recursive: true, mode: 0o700 });
    const adapter = new AcpAdapter({ engine: id, command, cwd: this.d.probeDir, env: this.env(command), spawn: this.d.spawn ?? realSpawn, sink: () => {} });
    try {
      const got = await adapter.probe();
      return { ok: true, value: { id, name, command, resume: got.resume, models: got.models, modes: got.modes, checkedAt: (this.d.now?.() ?? new Date()).toISOString() } };
    } catch (e) {
      const why = e instanceof Error ? e.message : "It did not start.";
      return { ok: false, why: `${name} did not answer as an ACP agent: ${why}` };
    }
  }

  async add(nameRaw: string, line: string): Promise<Result<CustomAgent>> {
    const name = nameRaw.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, why: "Give the agent a name." };
    const id = idFor(name);
    if (id.length < 3) return { ok: false, why: "Use letters or numbers in the name." };
    if (this.get(id)) return { ok: false, why: `There is already an agent called ${name}.` };
    if (this.agents.length >= MAX_CUSTOM) return { ok: false, why: `You can add up to ${MAX_CUSTOM} agents.` };
    const parts = splitCommand(line);
    if (!parts.ok) return parts;
    const r = await this.check(name, parts.value, id);
    if (!r.ok) return r;
    this.agents.push(r.value);
    this.save();
    return r;
  }

  /** Ask again what the agent offers (it may have new models). Starts a session, because that is how ACP agents say. */
  async refresh(id: string): Promise<Result<CustomAgent>> {
    const cur = this.get(id);
    if (!cur) return { ok: false, why: "No such agent." };
    const r = await this.check(cur.name, cur.command, id);
    if (!r.ok) return r;
    this.agents = this.agents.map((a) => (a.id === id ? r.value : a));
    this.save();
    return r;
  }

  remove(id: string): boolean {
    const n = this.agents.length;
    this.agents = this.agents.filter((a) => a.id !== id);
    if (this.agents.length !== n) this.save();
    return this.agents.length !== n;
  }

  private save() {
    try {
      mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.agents, null, 1), { mode: 0o600 });
      renameSync(tmp, this.d.file);
    } catch { /* the agent still works this session */ }
  }
}

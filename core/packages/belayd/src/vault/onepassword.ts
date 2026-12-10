// 1Password references (B-095). A Vault item may hold `op://vault/item/field` instead of a secret. Belay never stores or caches the value:
// at the moment of use it asks the user's own `op` command (`op read`), which does its own unlocking (Touch ID or the desktop app), and
// hands the result straight to the page fill. Nothing from `op`'s output is ever put in an error, a result or a log.
import { existsSync } from "node:fs";
import { isOpRef } from "./vault";

export type OpRead = { ok: true; value: string } | { ok: false; why: string };
type Exec = (argv: string[], timeoutMs: number) => Promise<{ code: number; stdout: string }>;

const CANDIDATES = ["/opt/homebrew/bin/op", "/usr/local/bin/op", "/usr/bin/op"];

/** `op` on the PATH, else the usual install places. */
export function findOp(env: Record<string, string | undefined> = process.env, exists: (p: string) => boolean = existsSync): string | null {
  for (const dir of (env.PATH ?? "").split(":")) if (dir && exists(`${dir}/op`)) return `${dir}/op`;
  return CANDIDATES.find(exists) ?? null;
}

const spawnExec = (env?: Record<string, string | undefined>): Exec => async (argv, timeoutMs) => {
  const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore", stdin: "ignore", env: (env ?? process.env) as Record<string, string> });
  const timer = setTimeout(() => { try { proc.kill(); } catch { /* done */ } }, timeoutMs);
  timer.unref?.();
  try {
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return { code, stdout };
  } finally { clearTimeout(timer); }
};

export class OnePassword {
  private bin: () => string | null;
  private exec: Exec;
  private timeoutMs: number;
  constructor(o: { bin?: () => string | null; exec?: Exec; env?: Record<string, string | undefined>; timeoutMs?: number } = {}) {
    this.bin = o.bin ?? (() => findOp(o.env));
    this.exec = o.exec ?? spawnExec(o.env);
    this.timeoutMs = o.timeoutMs ?? 30_000;
  }

  available(): boolean { return this.bin() !== null; }

  /** Resolve one reference with the user's own `op`. The reply names the problem in words and never carries `op`'s own output. */
  async read(ref: string): Promise<OpRead> {
    if (!isOpRef(ref)) return { ok: false, why: "That is not a 1Password reference (it should look like op://Vault/Item/field)." };
    const bin = this.bin();
    if (!bin) return { ok: false, why: "This item is a 1Password reference, but 1Password's op command is not installed on this Mac. Install it from 1Password's developer settings, or save the value in the vault instead." };
    let r: { code: number; stdout: string };
    try { r = await this.exec([bin, "read", "--no-newline", ref.trim()], this.timeoutMs); } catch { return { ok: false, why: "1Password's op command could not be started." }; }
    if (r.code !== 0 || !r.stdout) return { ok: false, why: "1Password did not give the value. Unlock 1Password (or sign in with op), and check the reference points at an existing field." };
    return { ok: true, value: r.stdout };
  }
}

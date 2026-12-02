// The user's own verify command for a race: run in one contender's worktree, with a time limit, after it finishes.
// It is the user's command from their own race form, never something an agent or a prompt supplied.
export interface VerifyOutcome { code: number | null; timedOut: boolean; output: string }
export type VerifyRunner = (cmd: string, cwd: string, timeoutMs: number, signal: AbortSignal) => Promise<VerifyOutcome>;

const MAX_OUT = 64 * 1024;

/** The environment a verify command gets: the user's own, minus anything that looks like a key or token. */
export function cleanEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/(API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(k) || /^(ANTHROPIC|OPENAI|GEMINI|GOOGLE_API)/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export const realVerify = (env: Record<string, string | undefined>): VerifyRunner => async (cmd, cwd, timeoutMs, signal) => {
  if (signal.aborted) return { code: null, timedOut: false, output: "stopped" };
  const proc = Bun.spawn(["/bin/sh", "-c", cmd], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: cleanEnv(env) });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { proc.kill(9); } catch { /* gone */ } }, timeoutMs);
  const onAbort = () => { try { proc.kill(9); } catch { /* gone */ } };
  signal.addEventListener("abort", onAbort, { once: true });
  let out = "";
  const drain = async (s: ReadableStream<Uint8Array>) => {
    const dec = new TextDecoder();
    try { for await (const chunk of s) { out += dec.decode(chunk, { stream: true }); if (out.length > MAX_OUT * 2) out = out.slice(-MAX_OUT); } } catch { /* closed */ }
  };
  const readers = Promise.all([drain(proc.stdout), drain(proc.stderr)]);
  const code = await proc.exited;
  clearTimeout(timer);
  signal.removeEventListener("abort", onAbort);
  // A child that outlived the shell may hold the pipes open: do not wait for it.
  await Promise.race([readers, new Promise((r) => setTimeout(r, 200))]);
  return { code: timedOut || signal.aborted ? null : code, timedOut, output: out.slice(-MAX_OUT) };
};

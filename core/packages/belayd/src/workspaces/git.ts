// A git runner: always an argv array (never a shell), no prompts, 20 s timeout. Tests inject their own.
export interface RunResult { code: number; stdout: string; stderr: string }
export type Run = (argv: string[], cwd: string, timeoutMs?: number, env?: Record<string, string>) => Promise<RunResult>;

export const GIT_TIMEOUT_MS = 20_000;

/** Like `gitRun`, with extra environment (for example GIT_INDEX_FILE). */
export const gitRunEnv = async (argv: string[], cwd: string, extra: Record<string, string>, timeoutMs = GIT_TIMEOUT_MS): Promise<RunResult> => {
  const proc = Bun.spawn(["git", "-c", "core.quotePath=false", ...argv], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    env: { ...process.env, ...extra, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
  });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    return { code, stdout, stderr };
  } catch (e) {
    return { code: 127, stdout: "", stderr: String(e) };
  } finally {
    clearTimeout(timer);
  }
};

export const gitRun: Run = (argv, cwd, timeoutMs = GIT_TIMEOUT_MS, env = {}) => gitRunEnv(argv, cwd, env, timeoutMs);

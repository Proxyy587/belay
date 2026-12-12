import type { Exec, Sh } from "./types";

/** The real runner: argv array (no shell), a timeout, and a code of 127 when the program cannot start. */
export const spawnExec = (timeoutMs = 5000): Exec => async (argv) => {
  try {
    const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    try { return { code: await proc.exited, stdout: await new Response(proc.stdout).text() }; } finally { clearTimeout(timer); }
  } catch { return { code: 127, stdout: "" }; }
};

/** Like `spawnExec` but stdout and stderr together, trimmed. */
export const spawnSh = (): Sh => async (argv) => {
  try {
    const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, out: (out + err).trim() };
  } catch (e) { return { code: 127, out: String(e instanceof Error ? e.message : e) }; }
};

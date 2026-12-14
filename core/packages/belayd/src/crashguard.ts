// One stray rejected promise or throw in a timer must not take the brain down with every running agent's approvals (ADR 0005: Belay dying
// is survivable for agents, but there is no reason to die for something we can survive). Logs one short line, never the error's payload.
export function installCrashGuard(proc: Pick<NodeJS.Process, "on"> = process, log: (line: string) => void = (l) => console.error(l)): void {
  const say = (kind: string, e: unknown) => { try { log(`belayd survived an ${kind}: ${(e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 200)}`); } catch { /* nothing left to say */ } };
  proc.on("unhandledRejection", (e) => say("unhandled rejection", e));
  proc.on("uncaughtException", (e) => say("uncaught exception", e));
}

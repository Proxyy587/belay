// A child process as lines in and lines out, so the adapters can be tested without a real agent.
export interface Proc {
  write(line: string): void;
  lines: AsyncIterable<string>;
  kill(): void;
  exited: Promise<number>;
}
export type Spawn = (cmd: string[], opts: { cwd: string; env: Record<string, string | undefined> }) => Proc;

const MAX_LINE = 8_000_000;

export const realSpawn: Spawn = (cmd, { cwd, env }) => {
  const p = Bun.spawn(cmd, { cwd, env: env as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  async function* lines() {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of p.stdout) {
      buf += dec.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (line) yield line;
      }
      if (buf.length > MAX_LINE) return;
    }
  }
  return {
    write(line) { try { p.stdin.write(line + "\n"); p.stdin.flush(); } catch { /* the process is gone */ } },
    lines: lines(),
    kill() { try { p.stdin.end(); } catch { /* closed */ } p.kill(); },
    exited: p.exited,
  };
};

/** What every engine adapter offers the manager. An adapter never throws from `prompt`: it ends the turn with a `done` event. */
import type { AgentEvent } from "@belay/protocol";
export type Sink = (e: AgentEvent) => void;
/** An attachment ready to send: where it is, what it is, and for a picture its bytes. */
export interface Resolved { path: string; name: string; mime?: string; b64?: string }
export interface Adapter {
  /** The agent's own session id once it has one, so a later run can resume it. */
  sessionId(): string | null;
  prompt(text: string, opts: { model?: string; mode?: string; effort?: string; attachments?: Resolved[] }): Promise<void>;
  /** Ask the agent how full its context is and tell the sink (Claude Code only). */
  refreshContext?(): Promise<void>;
  /** The agent's own breakdown of what fills its context window, or null when it cannot say (Claude Code only). */
  contextBreakdown?(who: { id: string; engine: string }): Promise<import("@belay/protocol").ContextBreakdown | null>;
  /** The commands and skills it knows, once it has said (Claude Code only). */
  commands?(): { name: string; description: string; hint: string | null }[];
  cancel(): void;
  /** Answer an approval card. False: no such approval is waiting. */
  resolveApproval(id: string, optionId: string): boolean;
  close(): void;
}

// Shared bits for the QA-E live scripts: a throwaway repo, a headless belayd on a throwaway state dir, a user who answers cards, and process sampling.
// Uses the user's own `claude` (Haiku, a few cents). Never reads or writes ~/.belay; Belay never touches Claude's login.
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { Client } from "./client";

export const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");

export function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "belay-qa-repo-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "qa-app", type: "module" }));
  writeFileSync(join(dir, "util.ts"), "export const add = (a: number, b: number) => a + b;\n");
  writeFileSync(join(dir, "util.test.ts"), 'import { expect, test } from "bun:test";\nimport { add } from "./util";\ntest("add", () => expect(add(1, 2)).toBe(3));\n');
  execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -qm init", { cwd: dir });
  return dir;
}

export interface Daemon { state: string; sock: string; proc: ChildProcess; pid: number; stop(): Promise<void> }
export async function startDaemon(state = mkdtempSync(join(tmpdir(), "belay-qa-state-")), env: Record<string, string> = {}): Promise<Daemon> {
  const sock = join(state, "belayd.sock");
  const proc = spawn(process.execPath, [main, "--headless", "--state-dir", state], { env: { ...process.env, ...env }, stdio: "ignore" });
  for (let i = 0; i < 150 && !existsSync(sock); i++) await Bun.sleep(100);
  if (!existsSync(sock)) throw new Error("belayd did not start");
  return { state, sock, proc, pid: proc.pid!, async stop() { proc.kill("SIGTERM"); await new Promise((r) => { proc.once("exit", r); setTimeout(r, 4000); }); } };
}

export const sample = (pid: number): { rssMb: number; cpu: number } => {
  const [rss, cpu] = execSync(`ps -o rss=,%cpu= -p ${pid}`).toString().trim().split(/\s+/).map(Number);
  return { rssMb: Math.round((rss! / 1024) * 10) / 10, cpu: cpu! };
};
/** All processes below `pid` (agents belayd started), as a count and their summed RSS in MB. */
export const children = (pid: number): { n: number; rssMb: number; cpu: number } => {
  try {
    const out = execSync(`ps -A -o pid=,ppid=,rss=,%cpu=`).toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Set<number>([pid]); let grew = true;
    while (grew) { grew = false; for (const [p, pp] of out) if (!kids.has(p!) && kids.has(pp!)) { kids.add(p!); grew = true; } }
    kids.delete(pid);
    const mine = out.filter(([p]) => kids.has(p!));
    return { n: kids.size, rssMb: Math.round(mine.reduce((s, [, , r]) => s + r!, 0) / 1024), cpu: Math.round(mine.reduce((s, [, , , c]) => s + c!, 0) * 10) / 10 };
  } catch { return { n: 0, rssMb: 0, cpu: 0 }; }
};

export const results: [string, boolean, string][] = [];
export const rec = (n: string, ok: boolean, note = "") => { results.push([n, ok, note]); console.log(ok ? "PASS" : "FAIL", n, note ? `(${note})` : ""); };
export const finish = () => { const bad = results.filter((r) => !r[1]).length; console.log(`\n${results.length - bad}/${results.length} passed`); return bad ? 1 : 0; };

export type Ev = any;
/** A user who answers every card (allow, deny or by a rule) and records what each turn did. */
export class Session {
  constructor(public c: Client, public ws: string) {}
  events(from: number): Ev[] { return this.c.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data.workspaceId === this.ws).map((m) => m.data.event); }
  async turn(text: string, o: { answer?: "allow" | "deny" | "none"; ms?: number; model?: string; engine?: string; stopAfterMs?: number; mode?: string } = {}) {
    const from = this.c.msgs.length; const seen = new Set<string>(); const t0 = Date.now(); let firstText = 0; let stopped = false;
    this.c.send("agent.send", { workspaceId: this.ws, engine: o.engine ?? "claude", text, model: o.model ?? "haiku", mode: o.mode ?? "manual", effort: "low" });
    for (;;) {
      const ev = this.events(from);
      if (!firstText && ev.some((e) => e.kind === "text" || e.kind === "tool")) firstText = Date.now() - t0;
      for (const e of ev) if (e.kind === "approval" && !seen.has(e.id) && o.answer !== "none") {
        seen.add(e.id);
        const opt = e.options.find((x: any) => x.allow === (o.answer !== "deny")) ?? e.options[0];
        this.c.send("agent.approve", { workspaceId: this.ws, approvalId: e.id, optionId: opt.id });
      }
      if (o.stopAfterMs && !stopped && Date.now() - t0 > o.stopAfterMs) { stopped = true; this.c.send("agent.stop", { workspaceId: this.ws }); }
      const done = ev.find((e) => e.kind === "done");
      if (done) return { events: ev, done, firstTextMs: firstText, totalMs: Date.now() - t0, approvals: seen.size, text: ev.filter((e) => e.kind === "text").map((e) => e.text).join("") };
      if (Date.now() - t0 > (o.ms ?? 120_000)) return { events: ev, done: null, firstTextMs: firstText, totalMs: Date.now() - t0, approvals: seen.size, text: "" };
      await Bun.sleep(40);
    }
  }
}

export async function openWorkspace(c: Client, repo: string, title: string, buddy = "") {
  const proj = await c.ask("workspace.project.add", { path: repo }, "workspace.project.add.result");
  const created = await c.ask("workspace.create", { projectId: proj.data.project.id, title, buddy }, "workspace.create.result", 30000);
  if (!created.data.workspace?.id) throw new Error("workspace.create: " + JSON.stringify(created.data).slice(0, 200));
  return { project: proj.data.project, ws: created.data.workspace };
}

/** Pids of every process below `pid`, and a way to ask which are still alive (to catch orphans after belayd exits). */
export const kidPids = (pid: number): number[] => {
  const out = execSync(`ps -A -o pid=,ppid=`).toString().trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const kids = new Set<number>([pid]); let grew = true;
  while (grew) { grew = false; for (const [p, pp] of out) if (!kids.has(p!) && kids.has(pp!)) { kids.add(p!); grew = true; } }
  kids.delete(pid);
  // The terminal host (`--ptyd`) is meant to outlive belayd and exits on its own once no shell is left.
  return [...kids].filter((k) => { try { return !execSync(`ps -o command= -p ${k}`).toString().includes("--ptyd"); } catch { return false; } });
};
export const alive = (pids: number[]) => pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });

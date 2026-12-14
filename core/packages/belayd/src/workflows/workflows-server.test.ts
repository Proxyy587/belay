// The workflow engine inside a real belayd on a temp socket, driven by the real `belay` command, with a fake claude and a simulated
// person who answers cards. Nothing here touches the user's own Belay, home folder or agents.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import type { Proc, Spawn } from "../agents/process";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-wf-")));
const sock = join(tmp, "run", "b.sock");
const state = join(tmp, "state");
const MAIN = join(import.meta.dir, "..", "cli", "main.ts");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude: a prompt containing "bash" first raises a permission question for `ls`; every turn ends by saying "DID: <prompt>". */
function fakeClaude(): Proc {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  let prompt = "";
  const finish = () => { out({ type: "assistant", message: { id: "m" + Math.random(), content: [{ type: "text", text: `DID: ${prompt}` }] } }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line);
      if (m.type === "user") {
        prompt = m.message.content[0].text as string;
        out({ type: "system", subtype: "init", session_id: "cs-" + Math.random(), permissionMode: "manual", model: "fake" });
        if (prompt.includes("bash")) out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
        else finish();
      }
      if (m.type === "control_response") finish();
    },
  };
}

let server: ReturnType<typeof startServer>;
let person: { end(): void } | null = null;
/** How the simulated person answers app cards (`cli.approval`): allow, deny, or leave the card open. */
let decide: (title: string) => "allow" | "deny" | "hold" = () => "allow";
const appCards: string[] = [];
const agentCards: { thread: string; title: string; id: string; allow: string }[] = [];
let write: (type: string, data: object) => void = () => {};

async function boot() {
  const spawn: Spawn = () => fakeClaude();
  server = startServer({ socketPath: sock, deps, spawn, stateDir: state, worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 }, resumeDelayMs: 50 });
  let buf = "";
  const s = await dialBun(sock, {
    data(sk, c) {
      buf += c.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
        if (m.type === "cli.approval") {
          appCards.push(m.data.title);
          const d = decide(m.data.title);
          if (d !== "hold") sk.write(JSON.stringify({ v: 1, id: "p", type: "cli.answer", data: { id: m.data.id, allow: d === "allow" } }) + "\n");
        }
        const ev = m.type === "agent.event" ? m.data.event : null;
        if (ev?.kind === "approval" && String(m.data.workspaceId).startsWith("wf-")) agentCards.push({ thread: m.data.workspaceId, title: ev.title, id: ev.id, allow: (ev.options.find((o: any) => o.allow) ?? ev.options[0]).id });
      }
    },
  });
  person = s;
  write = (type, data) => s.write(JSON.stringify({ v: 1, id: "w" + Math.random(), type, data }) + "\n");
}
beforeAll(async () => {
  await boot();
  for (const [name, autonomy] of [["boss", "full"], ["cautious", "ask"]] as const) {
    write("crew.buddy.create", { spec: { name, sprite: "sprout", job: "worker", autonomy } });
  }
  await Bun.sleep(300);
});
afterAll(() => { person?.end(); server.stop(); });

async function belay(args: string[], stdin?: string) {
  const p = Bun.spawn(["bun", MAIN, "--json", ...args], { env: { PATH: process.env.PATH!, BELAY_SOCKET: sock }, stdout: "pipe", stderr: "pipe", stdin: stdin === undefined ? "ignore" : new Blob([stdin]) });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code, j: out.trim() ? JSON.parse(out) : null };
}
const until = async (f: () => boolean | Promise<boolean>, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return; await Bun.sleep(20); } throw new Error("timed out waiting"); };

test("orchestrate: spawn asks first, a worker with Full access runs with no card, wait and result return its words", async () => {
  const before = appCards.length;
  const s = await belay(["orchestrate", "spawn", "boss", "say hello"]);
  expect(s.code).toBe(0);
  expect(appCards[before]).toContain("start 1 buddy worker");
  const id = s.j.run;
  const w = await belay(["orchestrate", "wait", id, "--timeout", "10"]);
  expect(w.code).toBe(0);
  expect(w.j.runs[0].status).toBe("done");
  const r = await belay(["orchestrate", "result", id]);
  expect(r.j.output).toBe("DID: say hello");
  expect(agentCards.length).toBe(0); // the buddy's level (Full access) let `ls` through with no card
});

test("a worker never gets more than its buddy: an Ask-first buddy asks, and a step's level can lower Full access to Ask", async () => {
  agentCards.length = 0;
  const a = await belay(["orchestrate", "spawn", "cautious", "use bash please"]);
  const b = await belay(["orchestrate", "spawn", "boss", "--level", "ask", "use bash please"]);
  expect(a.code).toBe(0); expect(b.code).toBe(0);
  await until(() => agentCards.length === 2);
  expect(agentCards.every((c) => c.thread.startsWith("wf-"))).toBe(true);
  const status = await belay(["workflow", "status", a.j.run]);
  expect(status.j.run.status).toBe("waiting"); // shown as waiting for a person while the card is open
  // Only the person answers: allow both.
  for (const c of agentCards) write("agent.approve", { workspaceId: c.thread, approvalId: c.id, optionId: c.allow });
  const w = await belay(["orchestrate", "wait", a.j.run, b.j.run, "--timeout", "10"]);
  expect(w.code).toBe(0);
  expect(w.j.runs.map((r: any) => r.status)).toEqual(["done", "done"]);
});

test("a no to the start card starts nothing (exit 6); an unknown buddy is a clear error", async () => {
  const before = (await belay(["workflow", "list"])).j.runs.length;
  decide = () => "deny";
  const no = await belay(["orchestrate", "spawn", "boss", "x"]);
  decide = () => "allow";
  expect(no.code).toBe(6);
  expect((await belay(["workflow", "list"])).j.runs.length).toBe(before);
  const ghost = await belay(["orchestrate", "spawn", "ghost", "x"]);
  expect(ghost.code).toBe(2);
  expect(ghost.j.error.message).toContain("ghost is not on your crew");
});

test("a workflow file: steps, an approval card, and a restart while the card is open: the run carries on from there", async () => {
  const file = join(tmp, "ship.md");
  writeFileSync(file, `# Ship it

## buddy boss as research
Find the cause.

## approval as ok
Ship {{research}}?

## buddy boss as ship
Ship it. Cause was: {{research}}
`);
  // `{{research}}` in an approval title is plain text (only buddy prompts are filled).
  decide = (t) => (t.includes("asks:") ? "hold" : "allow"); // leave the workflow's own card unanswered
  const start = await belay(["workflow", "run", file]);
  expect(start.code).toBe(0);
  const id = start.j.runs[0].id;
  await until(() => appCards.some((t) => t.includes("asks: Ship")));
  await until(async () => (await belay(["workflow", "status", id])).j.run.steps.ok.status === "waiting");
  expect((await belay(["workflow", "status", id])).j.run.steps.research).toMatchObject({ status: "done", output: "DID: Find the cause." });

  // belayd stops while the card is open, then starts again on the same folder.
  person!.end();
  server.stop();
  await Bun.sleep(100);
  decide = () => "allow"; // this time the person answers
  const cardsBefore = appCards.filter((t) => t.includes("asks:")).length;
  await boot();
  await until(async () => (await belay(["workflow", "status", id])).j.run.status === "done", 8000);
  const run = (await belay(["workflow", "status", id])).j.run;
  expect(appCards.filter((t) => t.includes("asks:")).length).toBe(cardsBefore + 1); // asked again after the restart
  expect(run.steps.research.output).toBe("DID: Find the cause."); // not run again
  expect(run.steps.ship.output).toBe("DID: Ship it. Cause was: DID: Find the cause.");
  expect(run.log.some((l: any) => /restarted/i.test(l.text))).toBe(true);
});

test("a no at an approval step fails the run, and the step after it never starts", async () => {
  const file = join(tmp, "nope.json");
  writeFileSync(file, JSON.stringify({ name: "nope", steps: [{ id: "ok", type: "approval", title: "Delete it?" }, { id: "go", type: "buddy", buddy: "boss", prompt: "delete" }] }));
  decide = (t) => (t.includes("asks:") ? "deny" : "allow");
  const id = (await belay(["workflow", "run", file])).j.runs[0].id;
  await until(async () => (await belay(["workflow", "status", id])).j.run.status === "failed");
  decide = () => "allow";
  const run = (await belay(["workflow", "status", id])).j.run;
  expect(run.steps.ok).toMatchObject({ status: "failed", by: "you" });
  expect(run.steps.go.status).toBe("pending");
  expect(run.why).toContain("refused");
});

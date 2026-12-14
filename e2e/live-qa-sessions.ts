// QA-E live run 1: real coding sessions through belayd, the way the app drives it.  bun e2e/live-qa-sessions.ts [section...]
// Sections: code, parallel, stop, quit, load.  Needs `claude` on PATH (Haiku). Throwaway repo and state dir; prints latency, RSS and CPU.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";
import { alive, children, finish, kidPids, makeRepo, openWorkspace, rec, sample, Session, startDaemon } from "./qa-harness";

if (!Bun.which("claude")) { console.log("needs claude on PATH"); process.exit(2); }
const want = new Set(process.argv.slice(2));
const on = (s: string) => !want.size || want.has(s);
const repo = makeRepo();
let d = await startDaemon(undefined, { BELAY_ASK_TIMEOUT_MS: "15000" });
let c = await Client.connect(d.sock);
console.log("state", d.state, "repo", repo);
const idle0 = await (async () => { await Bun.sleep(3000); return sample(d.pid); })();
console.log("belayd idle at start:", idle0);
const sh = (cmd: string, cwd: string) => { try { return { ok: true, out: execSync(cmd, { cwd, stdio: "pipe" }).toString() }; } catch (e: any) { return { ok: false, out: String(e.stdout ?? e.message) }; } };

try {
  if (on("code")) {
    const { ws } = await openWorkspace(c, repo, "feature");
    const s = new Session(c, ws.id);
    const r = await s.turn("In util.ts add and export `clamp(n: number, lo: number, hi: number)` returning n limited to [lo, hi]. Add tests for it in util.test.ts. Run `bun test` and make sure it passes. Be brief.", { ms: 180_000 });
    rec("code: feature turn finished", r.done?.reason === "end", `${r.totalMs} ms, ${r.approvals} cards`);
    console.log(`  latency to first event: ${r.firstTextMs} ms`);
    const src = existsSync(join(ws.path, "util.ts")) ? readFileSync(join(ws.path, "util.ts"), "utf8") : "";
    rec("code: clamp exists in the worktree", /clamp/.test(src));
    rec("code: bun test passes in the worktree", sh("bun test", ws.path).ok, sh("bun test 2>&1 | tail -3", ws.path).out.trim().slice(-100));
    rec("code: your main checkout is untouched", !/clamp/.test(readFileSync(join(repo, "util.ts"), "utf8")));
    const hist = await c.ask("agent.history", { workspaceId: ws.id }, "agent.history.result");
    rec("code: history kept both sides", hist.data.lines.some((l: any) => l.role === "you") && hist.data.lines.some((l: any) => l.role === "agent" && l.text));
    // second turn in the same session: memory
    const r2 = await s.turn("What function did you just add? One word answer: the name.", { ms: 90_000 });
    rec("code: second turn remembers", /clamp/i.test(r2.text), `${r2.totalMs} ms, first event ${r2.firstTextMs} ms`);
  }

  if (on("parallel")) {
    const a = await openWorkspace(c, repo, "par-a"), b = await openWorkspace(c, repo, "par-b");
    rec("parallel: distinct worktrees", a.ws.path !== b.ws.path && a.ws.branch !== b.ws.branch, `${a.ws.branch} / ${b.ws.branch}`);
    const sa = new Session(c, a.ws.id), sb = new Session(c, b.ws.id);
    const [ra, rb] = await Promise.all([
      sa.turn("Create a file alpha.txt containing exactly the word alpha. Nothing else.", { ms: 120_000 }),
      sb.turn("Create a file beta.txt containing exactly the word beta. Nothing else.", { ms: 120_000 }),
    ]);
    rec("parallel: both finished", ra.done?.reason === "end" && rb.done?.reason === "end", `${ra.totalMs}/${rb.totalMs} ms`);
    rec("parallel: each file landed only in its own worktree", existsSync(join(a.ws.path, "alpha.txt")) && existsSync(join(b.ws.path, "beta.txt")) && !existsSync(join(a.ws.path, "beta.txt")) && !existsSync(join(b.ws.path, "alpha.txt")));
    const t0 = Date.now(); let load = await c.ask("agent.load", {}, "agent.load.result");
    while (load.data.running > 0 && Date.now() - t0 < 5000) { await Bun.sleep(100); load = await c.ask("agent.load", {}, "agent.load.result"); }
    rec("parallel: slots free within 1.5 s of the last done event", load.data.running === 0 && Date.now() - t0 < 1500, `${Date.now() - t0} ms, ${JSON.stringify(load.data)}`);
  }

  if (on("always")) {
    const { ws } = await openWorkspace(c, repo, "always");
    const from = c.msgs.length; let opts: any[] = [];
    c.send("agent.send", { workspaceId: ws.id, engine: "claude", text: "Run exactly this shell command and nothing else: git add -A", model: "haiku", mode: "manual", effort: "low" });
    const s = new Session(c, ws.id);
    for (let i = 0; i < 600 && !s.events(from).some((e) => e.kind === "approval"); i++) await Bun.sleep(50);
    const card = s.events(from).find((e) => e.kind === "approval");
    opts = card?.options ?? [];
    if (!card) console.log("  events:", s.events(from).map((e) => e.kind + (e.title ? `(${e.title})` : e.message ? `(${e.message})` : "")).join(", "));
    console.log("  options:", opts.map((o) => `${o.id}:${o.label}`).join(" | "));
    const always = opts.find((o) => o.allow && o.id !== opts.find((x) => x.allow)?.id) ?? opts.find((o) => /always/i.test(o.label));
    rec("always: the card offers an Always option for a read-only command", !!always, opts.map((o) => o.label).join("/"));
    if (card && always) {
      c.send("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: always.id });
      for (let i = 0; i < 600 && !s.events(from).some((e) => e.kind === "done"); i++) await Bun.sleep(50);
      const r2 = await s.turn("Run exactly this shell command and nothing else: git add util.ts", { answer: "none", ms: 90_000 });
      rec("always: the same kind of command then runs with no card", r2.approvals === 0 && r2.done?.reason === "end", `${r2.approvals} cards`);
      const r3 = await s.turn("Run exactly this shell command and nothing else: rm -rf build", { answer: "deny", ms: 90_000 });
      rec("always: a different command (rm) still asks", r3.approvals >= 1, `${r3.approvals} cards`);
      const rules = await c.ask("agent.rules", { workspaceId: ws.id }, "agent.rules.result").catch(() => null);
      console.log("  rules:", JSON.stringify(rules?.data ?? null).slice(0, 160));
    }
  }

  if (on("stop")) {
    const { ws } = await openWorkspace(c, repo, "stopper");
    const s = new Session(c, ws.id);
    const r = await s.turn("Write a 600 word essay about ropes into essay.md using the Write tool, then read it back to me in full.", { stopAfterMs: 4000, ms: 60_000 });
    rec("stop: turn ends as cancelled soon after Stop", r.done?.reason === "cancelled", `${r.done?.reason} after ${r.totalMs} ms`);
    await Bun.sleep(500);
    await Bun.sleep(2500);
    rec("stop: nothing is still burning CPU after Stop", children(d.pid).cpu < 8, JSON.stringify(children(d.pid)));
    const r2 = await s.turn("Reply with exactly: pong", { ms: 60_000 });
    rec("stop: the chat still works after Stop", r2.done?.reason === "end" && /pong/i.test(r2.text), `${r2.totalMs} ms`);
  }

  if (on("quit")) {
    const { ws } = await openWorkspace(c, repo, "quitter");
    const s = new Session(c, ws.id);
    const r1 = await s.turn("Remember the secret word: kestrel. Reply with exactly: stored", { ms: 90_000 });
    rec("quit: first turn done", r1.done?.reason === "end");
    // a turn in flight when belayd quits
    const from = c.msgs.length;
    c.send("agent.send", { workspaceId: ws.id, engine: "claude", text: "Count slowly from 1 to 30, one number per line, using Bash `echo` for each number in a separate command. Then say the secret word.", model: "haiku", mode: "manual", effort: "low" });
    for (let i = 0; i < 200 && !s.events(from).some((e) => e.kind === "approval"); i++) await Bun.sleep(50);
    c.close();
    const kids = kidPids(d.pid);
    const t0 = Date.now(); await d.stop();
    rec("quit: belayd exits quickly with a turn waiting on a card", Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
    await Bun.sleep(5000); // claude takes a couple of seconds to leave after its stdin closes
    rec("quit: no orphan agent processes after belayd exits", alive(kids).length === 0, `${kids.length} children, ${alive(kids).length} alive`);
    d = await startDaemon(d.state, { BELAY_ASK_TIMEOUT_MS: "15000" });
    c = await Client.connect(d.sock);
    const s2 = new Session(c, ws.id);
    await Bun.sleep(4000);
    const evs = s2.events(0);
    console.log("  after restart events:", [...new Set(evs.map((e) => e.kind))].join(","));
    const hist = await c.ask("agent.history", { workspaceId: ws.id }, "agent.history.result");
    rec("quit: history survives the restart", hist.data.lines.length >= 3, `${hist.data.lines.length} lines`);
    // answer any card from the resumed turn, wait for done
    const t1 = Date.now();
    for (;;) {
      for (const e of s2.events(0)) if (e.kind === "approval" && !(s2 as any)._a?.has(e.id)) { ((s2 as any)._a ??= new Set()).add(e.id); c.send("agent.approve", { workspaceId: ws.id, approvalId: e.id, optionId: e.options.find((o: any) => o.allow).id }); }
      if (s2.events(0).some((e) => e.kind === "done") || Date.now() - t1 > 90_000) break;
      await Bun.sleep(100);
    }
    const r3 = await s2.turn("What was the secret word I told you earlier? One word.", { ms: 90_000 });
    rec("quit: same session after restart remembers", /kestrel/i.test(r3.text), `${r3.totalMs} ms: ${r3.text.slice(0, 60)}`);
  }

  if (on("load")) {
    const N = 6;
    const wss = [];
    for (let i = 0; i < N; i++) wss.push(await openWorkspace(c, repo, `load-${i}`));
    await c.ask("agent.limit", { max: 8 }, "agent.load.result");
    const base = sample(d.pid);
    const turns = wss.map((w, i) => new Session(c, w.ws.id).turn(`Create file f${i}.txt containing the number ${i}, then say done.`, { ms: 180_000 }));
    let peak = { rssMb: 0, cpu: 0, kids: 0, kidsMb: 0, kidsCpu: 0 }; let running = true;
    const poll = (async () => { while (running) { const s = sample(d.pid), k = children(d.pid); peak = { rssMb: Math.max(peak.rssMb, s.rssMb), cpu: Math.max(peak.cpu, s.cpu), kids: Math.max(peak.kids, k.n), kidsMb: Math.max(peak.kidsMb, k.rssMb), kidsCpu: Math.max(peak.kidsCpu, k.cpu) }; await Bun.sleep(500); } })();
    const rs = await Promise.all(turns); running = false; await poll;
    rec("load: six agents all finished", rs.every((r) => r.done?.reason === "end"), rs.map((r) => `${(r.totalMs / 1000).toFixed(0)}s`).join(" "));
    rec("load: each file in its own worktree", wss.every((w, i) => existsSync(join(w.ws.path, `f${i}.txt`))));
    console.log(`  belayd RSS idle ${base.rssMb} MB, peak ${peak.rssMb} MB; peak CPU ${peak.cpu}%; agent child processes peak ${peak.kids} (${peak.kidsMb} MB total, CPU peak ${peak.kidsCpu}%)`);
    console.log(`  first-event latency per agent: ${rs.map((r) => r.firstTextMs + "ms").join(" ")}`);
    await Bun.sleep(5000);
    const idle = []; for (let i = 0; i < 5; i++) { idle.push(sample(d.pid).cpu); await Bun.sleep(1000); }
    console.log(`  idle CPU after load (5 samples): ${idle.join(", ")}%  RSS ${sample(d.pid).rssMb} MB`);
    rec("load: idle CPU back under 2%", Math.max(...idle) < 2, idle.join(","));
  }
} catch (e) { rec("script crashed", false, String(e instanceof Error ? e.stack : e).slice(0, 400)); }
c.close(); await d.stop();
process.exit(finish());

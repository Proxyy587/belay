import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowRun } from "@belay/protocol";
import { lowest, threadFor, Workflows, type Level, type WorkflowDeps } from "./engine";

const crew: Record<string, { name: string; level: Level | undefined }> = { beepo: { name: "Beepo", level: "full" }, sprout: { name: "Sprout", level: "ask" }, pip: { name: "Pip", level: "edits" } };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** A fake core: workers answer with `reply(buddy, prompt)` after a tick; approvals are answered by `answerCard`. */
function rig(opts: { file?: string; reply?: (buddy: string, prompt: string) => string | null; hang?: boolean; answerCard?: (title: string) => Promise<{ allow: boolean; by: string }> | { allow: boolean; by: string } } = {}) {
  const sent: { thread: string; buddy: string; text: string }[] = [];
  const asked: { title: string; detail: string }[] = [];
  const pushed: string[] = [];
  const dismissed: string[] = [];
  let wf!: Workflows;
  const deps: WorkflowDeps = {
    file: opts.file,
    buddy: (id) => crew[id] ?? null,
    send: async (thread, buddy, text) => {
      sent.push({ thread, buddy, text });
      if (!opts.hang) setTimeout(() => {
        const r = (opts.reply ?? ((b) => `${b} did it`))(buddy, text);
        if (r === null) return wf.observe(thread, { kind: "done", reason: "error", message: "boom" });
        wf.observe(thread, { kind: "text", text: r });
        wf.observe(thread, { kind: "done", reason: "end", message: null });
      }, 1);
      return { ok: true };
    },
    stop: () => {},
    ask: (title, detail, signal) => {
      asked.push({ title, detail });
      const card = Promise.resolve(opts.answerCard ? opts.answerCard(title) : { allow: true, by: "you" });
      return new Promise((resolve) => { void card.then(resolve); signal?.addEventListener("abort", () => { dismissed.push(title); resolve({ allow: false, by: "cancelled" }); }); });
    },
    push: (type) => void pushed.push(type),
    stepTimeoutMs: 200,
  };
  wf = new Workflows(deps);
  return { wf, sent, asked, pushed, deps, dismissed };
}
const ended = async (wf: Workflows, run: WorkflowRun) => (await wf.wait([run.id], 3000)).runs[0]!;
const ok = <T>(r: { ok: boolean } & any): T => { if (!r.ok) throw new Error(r.why); return r.value; };

describe("running a workflow", () => {
  test("steps run in order, an earlier output fills {{id}}, and every step is logged", async () => {
    const { wf, sent } = rig({ reply: (b, p) => (b === "sprout" ? "the cause is X" : `fixed using: ${p}`) });
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [
      { id: "a", type: "buddy", buddy: "sprout", prompt: "find it" },
      { id: "b", type: "buddy", buddy: "beepo", prompt: "fix it. Cause: {{a}}" },
    ] }), "json"));
    const r = await ended(wf, run);
    expect(r.status).toBe("done");
    expect(sent.map((s) => s.thread)).toEqual([threadFor(r.id, "a"), threadFor(r.id, "b")]);
    expect(sent[1]!.text).toBe("fix it. Cause: the cause is X");
    expect(r.steps.b!.output).toBe("fixed using: fix it. Cause: the cause is X");
    expect(r.log.filter((l) => l.step === "a").length).toBeGreaterThanOrEqual(2);
    expect(r.log.filter((l) => l.step === "b").length).toBeGreaterThanOrEqual(2);
    expect(r.cursor).toBe(2);
  });

  test("a failed buddy step fails the run, unless the step is optional", async () => {
    const { wf } = rig({ reply: (b) => (b === "pip" ? null : "fine") });
    const bad = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }, { id: "b", type: "buddy", buddy: "beepo", prompt: "y" }] }), "json"));
    const r = await ended(wf, bad);
    expect(r.status).toBe("failed");
    expect(r.steps.b!.status).toBe("pending");
    const soft = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x", optional: true }, { id: "c", type: "condition", step: "a", test: "failed" }, { id: "b", type: "buddy", buddy: "beepo", prompt: "y" }] }), "json"));
    expect((await ended(wf, soft)).status).toBe("done");
  });

  test("a condition stops the run (as done) or skips steps", async () => {
    const { wf, sent } = rig({ reply: () => "all PASS" });
    const mk = (cond: object) => ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }, { id: "c", type: "condition", step: "a", ...cond }, { id: "b", type: "buddy", buddy: "pip", prompt: "y" }, { id: "d", type: "buddy", buddy: "pip", prompt: "z" }] }), "json"));
    const stop = await ended(wf, mk({ test: "contains", value: "FAIL" }));
    expect(stop.status).toBe("done");
    expect(stop.why).toContain("condition c was false");
    expect(stop.steps.b!.status).toBe("pending");
    const skip = await ended(wf, mk({ test: "equals", value: "nope", otherwise: "skip", skip: 1 }));
    expect(skip.status).toBe("done");
    expect(skip.steps.b!.status).toBe("skipped");
    expect(skip.steps.d!.status).toBe("done");
    const pass = await ended(wf, mk({ test: "contains", value: "pass" }));
    expect(pass.steps.d!.status).toBe("done");
    expect(sent.length).toBe(6); // stop: a. skip: a, d. pass: a, b, d
  });

  test("parallel steps start together and the run waits for all of them", async () => {
    const { wf, sent } = rig();
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "p", type: "parallel", steps: [{ id: "x", type: "buddy", buddy: "pip", prompt: "1" }, { id: "y", type: "buddy", buddy: "sprout", prompt: "2" }] }, { id: "z", type: "buddy", buddy: "beepo", prompt: "{{x}} + {{y}}" }] }), "json"));
    await tick(); // both sent before either has answered
    expect(sent.slice(0, 2).map((s) => s.buddy).sort()).toEqual(["pip", "sprout"]);
    const r = await ended(wf, run);
    expect(r.status).toBe("done");
    expect(sent[2]!.text).toBe("pip did it + sprout did it");
    expect(r.steps.p!.output).toContain("x: pip did it");
  });

  test("a buddy that does not exist is refused up front", () => {
    const { wf } = rig();
    const r = wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "ghost", prompt: "x" }] }), "json");
    expect(r.ok).toBe(false);
    expect(wf.list().length).toBe(0);
  });

  test("a step that never answers is stopped after its time limit", async () => {
    const { wf } = rig({ hang: true });
    const r = await ended(wf, ok(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }] }), "json")));
    expect(r.status).toBe("failed");
    expect(r.why).toContain("took too long");
  });

  test("cancel stops a live run", async () => {
    const { wf } = rig({ hang: true });
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }] }), "json"));
    await tick();
    expect(ok<WorkflowRun>(wf.cancel(run.id)).status).toBe("cancelled");
    expect(wf.cancel(run.id).ok).toBe(false);
  });

  test("cancelling a run that waits on an approval card closes the card and the run stays cancelled", async () => {
    const { wf, dismissed } = rig({ answerCard: () => new Promise(() => {}) });
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "ok", type: "approval", title: "Ship it?" }, { id: "b", type: "buddy", buddy: "pip", prompt: "x" }] }), "json"));
    await tick();
    expect(wf.get(run.id)!.status).toBe("waiting");
    wf.cancel(run.id);
    await tick(20);
    expect(dismissed.length).toBe(1);
    const r = wf.get(run.id)!;
    expect(r.status).toBe("cancelled");
    expect(r.steps.b!.status).toBe("pending");
  });
});

describe("approval steps fail closed (ADR 0047)", () => {
  const def = JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }, { id: "ok", type: "approval", title: "Ship it?", detail: "two files" }, { id: "b", type: "buddy", buddy: "beepo", prompt: "y" }] });
  test("an allow carries on; the card is the normal one and the answer is logged", async () => {
    const { wf, asked } = rig();
    const r = await ended(wf, ok(wf.start(def, "json")));
    expect(r.status).toBe("done");
    expect(asked[0]!.title).toContain("Ship it?");
    expect(asked[0]!.detail).toBe("two files");
    expect(r.steps.ok).toMatchObject({ status: "done", by: "you" });
  });
  for (const by of ["you", "timeout", "nobody-there"]) {
    test(`a no (${by}) ends the run and the next step never starts`, async () => {
      const { wf, sent } = rig({ answerCard: () => ({ allow: false, by }) });
      const r = await ended(wf, ok(wf.start(def, "json")));
      expect(r.status).toBe("failed");
      expect(r.steps.ok).toMatchObject({ status: "failed", by });
      expect(sent.map((s) => s.buddy)).toEqual(["pip"]);
    });
  }
  test("while the card waits, the run says it is waiting", async () => {
    let answer!: (v: { allow: boolean; by: string }) => void;
    const { wf } = rig({ answerCard: () => new Promise((res) => { answer = res; }) });
    const run = ok<WorkflowRun>(wf.start(def, "json"));
    await tick(30);
    expect(wf.get(run.id)!.status).toBe("waiting");
    expect(wf.get(run.id)!.steps.ok!.status).toBe("waiting");
    answer({ allow: true, by: "you" });
    expect((await ended(wf, run)).status).toBe("done");
  });
  test("a worker's own approval card shows the run as waiting, then running", async () => {
    const { wf } = rig({ hang: true });
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }] }), "json"));
    await tick();
    const t = threadFor(run.id, "a");
    wf.observe(t, { kind: "approval", id: "q1", title: "Run rm -r?", detail: null, options: [] } as any);
    expect(wf.get(run.id)!.status).toBe("waiting");
    wf.observe(t, { kind: "approval.resolved", id: "q1", allowed: false });
    expect(wf.get(run.id)!.status).toBe("running");
  });
});

describe("durability", () => {
  const file = () => join(mkdtempSync(join(tmpdir(), "wf-")), "workflows.json");
  const def = JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "first" }, { id: "b", type: "buddy", buddy: "sprout", prompt: "second after {{a}}" }, { id: "ok", type: "approval", title: "Go?" }, { id: "c", type: "buddy", buddy: "beepo", prompt: "third" }] });

  test("the file is private and holds the run", async () => {
    const f = file();
    const { wf } = rig({ file: f });
    const r = await ended(wf, ok(wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }] }), "json")));
    expect((statSync(f).mode & 0o777).toString(8)).toBe("600");
    expect(JSON.parse(readFileSync(f, "utf8")).runs[0].id).toBe(r.id);
  });

  test("restart in the middle of a buddy step: finished steps stay finished, the running one starts again", async () => {
    const f = file();
    // First life: step a finishes, step b hangs (belayd is killed while it works).
    const one = rig({ file: f, reply: (b) => (b === "pip" ? "A-OUT" : "never") });
    let hold = true;
    const send1 = one.deps.send;
    one.deps.send = async (t, b, x) => (b === "sprout" && hold ? (one.sent.push({ thread: t, buddy: b, text: x }), { ok: true as const }) : send1(t, b, x));
    const run = ok<WorkflowRun>(one.wf.start(def, "json"));
    await tick(40);
    expect(one.wf.get(run.id)!.steps.a!.status).toBe("done");
    expect(one.wf.get(run.id)!.steps.b!.status).toBe("running");
    one.wf.close(); hold = false; // the process ends here; nothing more is written

    // Second life: same file.
    const two = rig({ file: f, reply: (b, p) => `${b}:${p}` });
    expect(two.wf.get(run.id)!.status).toBe("running");
    two.wf.resume();
    await tick(40);
    // a was not run again; b ran again with the saved output of a; then the card, then c.
    expect(two.sent.map((s) => s.buddy)).toEqual(["sprout", "beepo"]);
    expect(two.sent[0]!.text).toBe("second after A-OUT");
    expect(two.asked.length).toBe(1);
    const r = await ended(two.wf, run);
    expect(r.status).toBe("done");
    expect(r.steps.c!.status).toBe("done");
    expect(r.log.some((l) => l.text.includes("belayd restarted"))).toBe(true);
  });

  test("restart while an approval card waits: the old card is refused, the run is not failed, and the question is asked again", async () => {
    const f = file();
    const one = rig({ file: f, answerCard: () => new Promise(() => {}) });
    const run = ok<WorkflowRun>(one.wf.start(def, "json"));
    await tick(40);
    expect(one.wf.get(run.id)!.status).toBe("waiting");
    // belayd shuts down: the card is refused by the shutdown, which must not be recorded as the user's no.
    one.wf.close();
    expect(JSON.parse(readFileSync(f, "utf8")).runs[0].status).toBe("waiting");

    const two = rig({ file: f });
    two.wf.resume();
    const r = await ended(two.wf, run);
    expect(two.asked.length).toBe(1);
    expect(r.status).toBe("done");
    expect(r.log.some((l) => l.text.includes("asking again") || l.text.includes("Asking again"))).toBe(true);
    expect(two.sent.map((s) => s.buddy)).toEqual(["beepo"]); // a and b were already done
  });

  test("a run that already ended is not touched by resume, and a broken file is a fresh start", async () => {
    const f = file();
    const one = rig({ file: f });
    const run = await ended(one.wf, ok(one.wf.start(JSON.stringify({ name: "w", steps: [{ id: "a", type: "buddy", buddy: "pip", prompt: "x" }] }), "json")));
    const two = rig({ file: f });
    two.wf.resume();
    await tick(20);
    expect(two.sent.length).toBe(0);
    expect(two.wf.get(run.id)!.status).toBe("done");
    require("node:fs").writeFileSync(f, "{not json");
    expect(rig({ file: f }).wf.list().length).toBe(0);
  });
});

describe("levels and orchestrate", () => {
  test("lowest takes the lower level", () => {
    expect(lowest("full", "ask")).toBe("ask");
    expect(lowest("ask", "full")).toBe("ask");
    expect(lowest("edits", "edits")).toBe("edits");
  });
  test("a worker keeps its buddy's level; a step can lower it and never raise it; other threads are untouched", async () => {
    const { wf } = rig({ hang: true });
    const run = ok<WorkflowRun>(wf.start(JSON.stringify({ name: "w", steps: [
      { id: "a", type: "buddy", buddy: "beepo", prompt: "x" },
      { id: "p", type: "parallel", steps: [{ id: "b", type: "buddy", buddy: "beepo", prompt: "x", level: "ask" }, { id: "c", type: "buddy", buddy: "sprout", prompt: "x", level: "full" }] },
    ] }), "json"));
    expect(wf.levelFor(threadFor(run.id, "a"), "full")).toBe("full"); // no cap: its own
    expect(wf.levelFor(threadFor(run.id, "b"), "full")).toBe("ask"); // lowered
    expect(wf.levelFor(threadFor(run.id, "c"), "ask")).toBe("ask"); // cannot be raised
    expect(wf.levelFor("beepo", "full")).toBe("full");
    expect(wf.levelFor(threadFor(run.id, "b"), undefined)).toBe("ask");
    expect(wf.threadInfo(threadFor(run.id, "c"))).toMatchObject({ buddy: "sprout", cap: "full" });
  });
  test("spawn starts one run per worker, each in its own thread; wait returns their results", async () => {
    const { wf, sent } = rig({ reply: (b, p) => `${b} says ${p}` });
    const runs = ok<WorkflowRun[]>(wf.spawn([{ buddy: "pip", prompt: "one" }, { buddy: "sprout", prompt: "two", level: "ask" }]));
    expect(runs.length).toBe(2);
    expect(runs.every((r) => r.source === "orchestrate")).toBe(true);
    const w = await wf.wait(runs.map((r) => r.id), 3000);
    expect(w.timedOut).toBe(false);
    expect(w.runs.map((r) => r.steps.worker!.output).sort()).toEqual(["pip says one", "sprout says two"]);
    expect(new Set(sent.map((s) => s.thread)).size).toBe(2);
  });
  test("spawn refuses an unknown buddy and starts nothing; wait times out on a hung worker", async () => {
    const { wf } = rig({ hang: true });
    expect(wf.spawn([{ buddy: "pip", prompt: "x" }, { buddy: "ghost", prompt: "y" }]).ok).toBe(false);
    expect(wf.list().length).toBe(0);
    const runs = ok<WorkflowRun[]>(wf.spawn([{ buddy: "pip", prompt: "x" }]));
    expect((await wf.wait([runs[0]!.id], 20)).timedOut).toBe(true);
  });
});

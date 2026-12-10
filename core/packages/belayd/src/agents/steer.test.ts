import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "@belay/protocol";
import { Steering, type SteerHost, type SteerSend } from "./steer";

const WS = "ws-aaaaaa";
const base = { workspaceId: WS, engine: "claude" as const };
type Steer = Extract<AgentEvent, { kind: "steer" }>;

/** A fake host: the agent is running or not, and the test decides when it confirms a cancel. */
function rig(opts: { timeoutMs?: number; refuse?: string } = {}) {
  const log = { cancels: 0, kills: 0, sent: [] as SteerSend[], events: [] as Steer[] };
  let running = true;
  const host: SteerHost = {
    running: () => running,
    cancel: () => { log.cancels++; },
    kill: () => { log.kills++; },
    send: async (r) => {
      if (opts.refuse) return { ok: false, why: opts.refuse };
      log.sent.push(r); running = true; return { ok: true };
    },
    emit: (_ws, e) => { log.events.push(e); },
  };
  const s = new Steering(host, { timeoutMs: opts.timeoutMs ?? 30 });
  return { s, log, setRunning: (v: boolean) => { running = v; }, endTurn: (reason: "end" | "cancelled" | "error") => { running = false; s.turnEnded(WS, reason); } };
}
const texts = (r: ReturnType<typeof rig>) => r.log.sent.map((x) => x.text);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const last = (r: ReturnType<typeof rig>) => r.log.events.at(-1)!;

describe("steering a running agent", () => {
  test("an idle agent just gets the message, in either mode", async () => {
    const r = rig(); r.setRunning(false);
    expect(await r.s.steer({ ...base, text: "a", mode: "interrupt" })).toEqual({ ok: true, how: "sent" });
    r.setRunning(false);
    expect(await r.s.steer({ ...base, text: "b", mode: "queue" })).toEqual({ ok: true, how: "sent" });
    expect(texts(r)).toEqual(["a", "b"]);
    expect(r.log.cancels).toBe(0);
  });

  test("interrupt while a tool runs: cancels once, sends only after the agent confirms, then once", async () => {
    const r = rig();
    expect(await r.s.steer({ ...base, text: "do this instead", mode: "interrupt" })).toEqual({ ok: true, how: "interrupting" });
    expect(r.log.cancels).toBe(1);
    expect(texts(r)).toEqual([]);
    expect(last(r)).toMatchObject({ phase: "interrupting", waiting: [{ text: "do this instead" }] });
    r.endTurn("cancelled"); await wait(5);
    expect(texts(r)).toEqual(["do this instead"]);
    expect(last(r)).toMatchObject({ phase: "sent", waiting: [], returned: [] });
    await wait(60); // the timeout must be gone
    expect(r.log.kills).toBe(0);
    expect(texts(r)).toEqual(["do this instead"]);
  });

  test("interrupt goes before messages already queued", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "later", mode: "queue" });
    await r.s.steer({ ...base, text: "now", mode: "interrupt" });
    expect((last(r)).waiting.map((w) => w.text)).toEqual(["now", "later"]);
    r.endTurn("cancelled"); await wait(5);
    expect(texts(r)).toEqual(["now"]);
    r.endTurn("end"); await wait(5);
    expect(texts(r)).toEqual(["now", "later"]);
  });

  test("the engine never confirms: after the timeout the session is ended, the text is sent once, nothing is stuck", async () => {
    const r = rig({ timeoutMs: 20 });
    await r.s.steer({ ...base, text: "hello", mode: "interrupt" });
    await wait(60);
    expect(r.log.kills).toBe(1);
    expect(texts(r)).toEqual(["hello"]);
    // The old turn's late end must not send anything again or release the new turn's queue.
    r.s.turnEnded(WS, "cancelled"); await wait(5);
    expect(texts(r)).toEqual(["hello"]);
  });

  test("two steers in a row become one message in order, never two sends and never a lost word", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "first", mode: "interrupt" });
    await r.s.steer({ ...base, text: "second", mode: "interrupt" });
    expect(r.log.cancels).toBe(1);
    r.endTurn("cancelled"); await wait(5);
    expect(texts(r)).toHaveLength(1);
    expect(texts(r)[0]).toBe("first\n\nsecond");
  });

  test("two steers that together are too long are refused, the first stays", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "a".repeat(15_000), mode: "interrupt" });
    const x = await r.s.steer({ ...base, text: "b".repeat(15_000), mode: "interrupt" });
    expect(x.ok).toBe(false);
    r.endTurn("cancelled"); await wait(5);
    expect(texts(r)[0]!.length).toBe(15_000);
  });

  test("Stop during a steer hands every waiting message back and sends nothing", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "queued", mode: "queue" });
    await r.s.steer({ ...base, text: "now", mode: "interrupt" });
    r.s.stopped(WS);
    expect(last(r)).toMatchObject({ phase: "returned", waiting: [] });
    expect(last(r).returned.map((x) => x.text)).toEqual(["now", "queued"]);
    r.endTurn("cancelled"); await wait(60);
    expect(texts(r)).toEqual([]);
    expect(r.log.kills).toBe(0);
  });

  test("queue: goes after a normal end; after Stop or an error the queue is handed back, not sent", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "one", mode: "queue" });
    await r.s.steer({ ...base, text: "two", mode: "queue" });
    r.endTurn("end"); await wait(5);
    expect(texts(r)).toEqual(["one"]);
    r.endTurn("error"); await wait(5);
    expect(texts(r)).toEqual(["one"]);
    expect(last(r)).toMatchObject({ phase: "returned", returned: [{ text: "two" }] });
  });

  test("queue is capped at 5, and one can be dropped", async () => {
    const r = rig();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) { await r.s.steer({ ...base, text: `m${i}`, mode: "queue" }); ids.push(last(r).waiting.at(-1)!.id); }
    const sixth = await r.s.steer({ ...base, text: "m5", mode: "queue" });
    expect(sixth.ok).toBe(false);
    expect(r.s.drop(WS, ids[1]!)).toBe(true);
    expect(r.s.drop(WS, "nope")).toBe(false);
    expect(last(r).waiting.map((w) => w.text)).toEqual(["m0", "m2", "m3", "m4"]);
  });

  test("a refused send gives the text back instead of losing it", async () => {
    const r = rig({ refuse: "3 agents are already working" });
    await r.s.steer({ ...base, text: "hello", mode: "interrupt" });
    r.endTurn("cancelled"); await wait(5);
    expect(last(r)).toMatchObject({ phase: "returned", returned: [{ text: "hello" }], why: "3 agents are already working" });
  });

  test("shutdown mid-steer returns the text, sends nothing; a fresh instance (a restart) knows nothing and sends nothing", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "hello", mode: "interrupt" });
    r.s.close();
    expect(last(r)).toMatchObject({ phase: "returned", returned: [{ text: "hello" }] });
    await wait(60);
    expect(texts(r)).toEqual([]);
    const fresh = rig(); fresh.setRunning(false);
    fresh.s.turnEnded(WS, "cancelled"); await wait(5);
    expect(texts(fresh)).toEqual([]);
  });

  test("a turn that ends by itself just before the cancel lands still sends once", async () => {
    const r = rig();
    await r.s.steer({ ...base, text: "x", mode: "interrupt" });
    r.endTurn("end"); await wait(5);
    r.endTurn("cancelled"); await wait(5); // a second end for the same turn
    expect(texts(r)).toEqual(["x"]);
  });
});

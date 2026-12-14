import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, RoomRun } from "@belay/protocol";
import { addressees, HANDOFF_WINDOW_MS, MAX_HANDOFFS, MAX_HOPS, Rooms, threadOf } from "./rooms";

const run: RoomRun = { engine: "claude", mode: "manual" };
const names: Record<string, string> = { beepo: "beepo", sprout: "sprout", pip: "pip", willo: "willo" };

function setup(opts: { busy?: (thread: string) => boolean; file?: string; route?: NonNullable<ConstructorParameters<typeof Rooms>[0]["route"]> } = {}) {
  const sent: { thread: string; text: string }[] = [];
  const pushed: { type: string; data: any }[] = [];
  const stopped: string[] = [];
  let clock = 1_000_000;
  const rooms = new Rooms({
    file: opts.file,
    now: () => new Date(clock),
    buddyName: (id) => names[id] ?? null,
    send: async (thread, text) => {
      if (opts.busy?.(thread)) return { ok: false, why: "it is still working on the last message" };
      sent.push({ thread, text });
      return { ok: true };
    },
    stop: (t) => void stopped.push(t),
    approve: () => true,
    push: (type, data) => void pushed.push({ type, data }),
    route: opts.route,
  });
  const done = (thread: string, text: string) => {
    rooms.onEvent(thread, { kind: "text", text });
    rooms.onEvent(thread, { kind: "done", reason: "end", message: null });
  };
  return { rooms, sent, pushed, stopped, done, tick: (ms: number) => { clock += ms; } };
}

describe("addressing", () => {
  const members = [{ buddy: "beepo", muted: false }, { buddy: "sprout", muted: false }, { buddy: "pip", muted: true }];
  test("no mention goes to the lead, @name to that buddy, @all to every unmuted member", () => {
    expect(addressees("hello", members).to).toEqual(["beepo"]);
    expect(addressees("@sprout run the tests", members).to).toEqual(["sprout"]);
    expect(addressees("@all status?", members).to).toEqual(["beepo", "sprout"]);
    expect(addressees("hey @room", members).to).toEqual(["beepo", "sprout"]);
  });
  test("a muted or unknown buddy is reported, not woken; an email is not a mention", () => {
    const a = addressees("@pip and @nobody", members);
    expect(a).toEqual({ to: [], muted: ["pip"], unknown: ["nobody"] });
    expect(addressees("mail me at a@sprout.com", members).to).toEqual(["beepo"]);
  });
  test("the lead is the first member who is not muted", () => {
    expect(addressees("hi", [{ buddy: "pip", muted: true }, { buddy: "willo", muted: false }]).to).toEqual(["willo"]);
  });
});

describe("routing", () => {
  test("a message reaches only the addressed buddy's own thread through the agent.send path", async () => {
    const { rooms, sent } = setup();
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "@sprout fix the bug", run);
    expect(sent.map((s) => s.thread)).toEqual([threadOf(room.id, "sprout")]);
    expect(sent[0]!.text).toContain("The user says: @sprout fix the bug");
    expect(rooms.threadInfo(sent[0]!.thread)).toEqual({ roomId: room.id, buddy: "sprout" });
  });

  test("a reply becomes a message from that buddy; what others said is shown to a buddy on its next turn, its own words are not", async () => {
    const { rooms, sent, done } = setup();
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "@beepo plan it", run);
    done(threadOf(room.id, "beepo"), "Plan: step one");
    expect(rooms.history(room.id).map((m) => [m.kind, m.from])).toEqual([["you", "you"], ["buddy", "beepo"]]);
    await rooms.userSays(room.id, "@sprout go", run);
    const last = sent.at(-1)!;
    expect(last.thread).toBe(threadOf(room.id, "sprout"));
    expect(last.text).toContain("beepo: Plan: step one");
    await rooms.userSays(room.id, "@beepo again", run);
    expect(sent.at(-1)!.text).not.toContain("beepo: Plan: step one");
  });

  test("a muted buddy is not woken, and muting stops what it is doing", async () => {
    const { rooms, sent, stopped } = setup();
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    rooms.mute(room.id, "sprout", true);
    expect(stopped).toContain(threadOf(room.id, "sprout"));
    await rooms.userSays(room.id, "@sprout hello", run);
    expect(sent).toEqual([]);
    expect(rooms.history(room.id).at(-1)!.text).toContain("muted");
    rooms.mute(room.id, "sprout", false);
    await rooms.userSays(room.id, "@sprout hello", run);
    expect(sent).toHaveLength(1);
  });

  test("removing a member stops it; it is out of the room and its thread is no longer the room's", async () => {
    const { rooms, stopped } = setup();
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    rooms.removeMember(room.id, "sprout");
    expect(stopped).toContain(threadOf(room.id, "sprout"));
    expect(rooms.get(room.id)!.members.map((m) => m.buddy)).toEqual(["beepo"]);
    expect(rooms.threadInfo(threadOf(room.id, "sprout"))).toBeNull();
  });

  test("when the agent is busy or at the limit the room says so", async () => {
    const { rooms } = setup({ busy: (t) => t.endsWith("-beepo") });
    const room = (rooms.create("Build", ["beepo"]) as any).value;
    await rooms.userSays(room.id, "hello", run);
    const last = rooms.history(room.id).at(-1)!;
    expect(last.kind).toBe("system");
    expect(last.text).toContain("can't take that now");
  });

  test("rooms and their logs survive a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rooms-"));
    const file = `${dir}/rooms.json`;
    const a = setup({ file });
    const room = (a.rooms.create("Build", ["beepo"]) as any).value;
    await a.rooms.userSays(room.id, "hello", run);
    const b = setup({ file });
    expect(b.rooms.all().map((r) => r.name)).toEqual(["Build"]);
    expect(b.rooms.history(room.id).map((m) => m.text)).toEqual(["hello"]);
    expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
  });
});

describe("handoffs", () => {
  async function room3() {
    const s = setup();
    const room = (s.rooms.create("Build", ["beepo", "sprout", "pip"]) as any).value;
    await s.rooms.userSays(room.id, "@beepo start", run);
    return { ...s, room, T: (b: string) => threadOf(room.id, b) };
  }

  test("a handoff is a typed, visible message and starts the target's turn", async () => {
    const { rooms, room, sent, T } = await room3();
    const r = await rooms.handoff(T("beepo"), "sprout", "write the tests");
    expect(r.ok).toBe(true);
    const m = rooms.history(room.id).find((x) => x.kind === "handoff")!;
    expect(m.handoff).toEqual({ from: "beepo", to: "sprout", task: "write the tests", hop: 1 });
    expect(sent.at(-1)!.thread).toBe(T("sprout"));
    expect(sent.at(-1)!.text).toContain("beepo handed you this: write the tests");
  });

  test("no handoff to yourself, to a muted buddy, to a stranger, or from outside a room", async () => {
    const { rooms, room, T, sent } = await room3();
    const before = sent.length;
    expect((await rooms.handoff(T("beepo"), "beepo", "x")).ok).toBe(false);
    rooms.mute(room.id, "pip", true);
    expect((await rooms.handoff(T("beepo"), "pip", "x")).text).toContain("muted");
    expect((await rooms.handoff(T("beepo"), "willo", "x")).text).toContain("not in this Crew room");
    expect((await rooms.handoff("some-buddy", "sprout", "x")).ok).toBe(false);
    expect(sent.length).toBe(before);
  });

  test("a chain is cut at the hop limit, and a message from you starts a fresh chain", async () => {
    const { rooms, room, T, done } = await room3();
    const order = ["beepo", "sprout", "pip", "beepo"]; // beepo answers you, then three handoffs deep
    for (let i = 0; i < MAX_HOPS; i++) {
      const r = await rooms.handoff(T(order[i]!), order[i + 1]!, `step ${i + 1}`);
      expect(r.ok).toBe(true);
    }
    const cut = await rooms.handoff(T("beepo"), "sprout", "one too many");
    expect(cut.ok).toBe(false);
    expect(cut.text).toContain("handoffs deep");
    expect(rooms.history(room.id).filter((m) => m.kind === "handoff")).toHaveLength(MAX_HOPS);
    done(T("beepo"), "finished");
    await rooms.userSays(room.id, "@beepo again", run);
    expect((await rooms.handoff(T("beepo"), "sprout", "fresh")).ok).toBe(true);
  });

  test("at most a few handoffs a minute per room, then it frees up", async () => {
    const { rooms, T, done, tick, room } = await room3();
    for (let i = 0; i < MAX_HANDOFFS; i++) {
      done(T("beepo"), "ok"); // a finished turn: hop back to 0 via a fresh user turn
      await rooms.userSays(room.id, "@beepo go", run);
      expect((await rooms.handoff(T("beepo"), "sprout", `t${i}`)).ok).toBe(true);
    }
    await rooms.userSays(room.id, "@beepo go", run);
    const r = await rooms.handoff(T("beepo"), "sprout", "too fast");
    expect(r.ok).toBe(false);
    expect(r.text).toContain("in the last minute");
    tick(HANDOFF_WINDOW_MS + 1);
    expect((await rooms.handoff(T("beepo"), "sprout", "later")).ok).toBe(true);
  });

  test("if the target is busy the handoff fails in words and says so in the room", async () => {
    const { rooms, ...rest } = setup({ busy: (t) => t.endsWith("-sprout") });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "@beepo go", run);
    const res = await rooms.handoff(threadOf(room.id, "beepo"), "sprout", "x");
    expect(res.ok).toBe(false);
    expect(res.text).toContain("still working");
    expect(rooms.history(room.id).at(-1)!.kind).toBe("system");
    expect(rest.sent.every((x) => !x.thread.endsWith("-sprout"))).toBe(true);
  });

  test("room.event carries the seq and epoch it was given, so a late app can order and dedupe", () => {
    const pushed: any[] = [];
    const rooms = new Rooms({ buddyName: (id) => names[id] ?? null, send: async () => ({ ok: true }), stop() {}, approve: () => true, push: (type, data) => void pushed.push({ type, data }) });
    const room = (rooms.create("Build", ["beepo"]) as any).value;
    rooms.onEvent(threadOf(room.id, "beepo"), { kind: "text", text: "hi" } as AgentEvent, { seq: 7, epoch: "ep1" });
    expect(pushed.find((p) => p.type === "room.event")!.data).toMatchObject({ seq: 7, epoch: "ep1" });
  });

  test("an approval from a member's agent is shown in the room and answered through the room", async () => {
    const approved: [string, string, string][] = [];
    const pushed: any[] = [];
    const rooms = new Rooms({ buddyName: (id) => names[id] ?? null, send: async () => ({ ok: true }), stop() {}, approve: (t, a, o) => { approved.push([t, a, o]); return true; }, push: (type, data) => void pushed.push({ type, data }) });
    const room = (rooms.create("Build", ["beepo"]) as any).value;
    const card: AgentEvent = { kind: "approval", id: "ap-1", title: "Ran ls", detail: null, options: [{ id: "allow", label: "Allow", allow: true }] };
    rooms.onEvent(threadOf(room.id, "beepo"), card);
    expect(pushed.find((p) => p.type === "room.event")!.data).toMatchObject({ roomId: room.id, buddy: "beepo", event: { kind: "approval" } });
    expect(rooms.approve(room.id, "beepo", "ap-1", "allow")).toBe(true);
    expect(approved).toEqual([[threadOf(room.id, "beepo"), "ap-1", "allow"]]);
    expect(rooms.approve(room.id, "pip", "ap-1", "allow")).toBe(false); // not a member
  });
});

describe("auto-router (T-24)", () => {
  const pick = (buddy: string, by: "model" | "keywords" | "lead" = "keywords") => async () => ({ buddy, reason: `${buddy} fits`, by });
  test("no mention and a level: the chosen buddy gets it and the message carries who and why", async () => {
    const { rooms, sent } = setup({ route: pick("sprout") });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    const r = await rooms.userSays(room.id, "fix the bug", run, { level: "edits" });
    expect(sent.map((s) => s.thread)).toEqual([threadOf(room.id, "sprout")]);
    expect((r as any).value.route).toEqual({ buddy: "sprout", reason: "sprout fits", by: "keywords" });
    expect((r as any).value.to).toEqual(["sprout"]);
  });
  test("the router gets only unmuted members and the level", async () => {
    let seen: any;
    const { rooms } = setup({ route: async (t, m, l) => { seen = { t, m, l }; return { buddy: m[0]!, reason: "x", by: "lead" }; } });
    const room = (rooms.create("Build", ["beepo", "sprout", "pip"]) as any).value;
    rooms.mute(room.id, "sprout", true);
    await rooms.userSays(room.id, "hello", run, { level: "ask" });
    expect(seen).toEqual({ t: "hello", m: ["beepo", "pip"], l: "ask" });
  });
  test("an @mention is never re-routed", async () => {
    let called = false;
    const { rooms, sent } = setup({ route: async () => { called = true; return null; } });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "@sprout go", run, { level: "full" });
    expect(called).toBe(false);
    expect(sent.map((s) => s.thread)).toEqual([threadOf(room.id, "sprout")]);
  });
  test("you can override with `to`", async () => {
    let called = false;
    const { rooms, sent } = setup({ route: async () => { called = true; return null; } });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    const r = await rooms.userSays(room.id, "fix it", run, { level: "full", to: "beepo" });
    expect(called).toBe(false);
    expect(sent.map((s) => s.thread)).toEqual([threadOf(room.id, "beepo")]);
    expect((r as any).value.route.by).toBe("you");
  });
  test("nobody eligible: nothing is woken and the room says why", async () => {
    const { rooms, sent } = setup({ route: async () => null });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "do it", run, { level: "ask" });
    expect(sent).toEqual([]);
    expect(rooms.history(room.id).at(-1)!.text).toContain("approval level");
  });
  test("a router that returns a buddy outside the room is not trusted", async () => {
    const { rooms, sent } = setup({ route: pick("willo") });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "do it", run, { level: "full" });
    expect(sent).toEqual([]);
  });
  test("no level sent: the lead answers as before", async () => {
    const { rooms, sent } = setup({ route: pick("sprout") });
    const room = (rooms.create("Build", ["beepo", "sprout"]) as any).value;
    await rooms.userSays(room.id, "hi", run);
    expect(sent.map((s) => s.thread)).toEqual([threadOf(room.id, "beepo")]);
  });
});

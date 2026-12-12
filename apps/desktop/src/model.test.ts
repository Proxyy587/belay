import { expect, test } from "bun:test";
import { ShellRequest, Envelope } from "../../../core/packages/protocol/src";
import { apply, initial, say, sendRequest, type Wire } from "./model";

const buddy = (id: string) => ({ id, name: id, sprite: id, job: "j", engine: "rules", tiers: ["observe"], autonomy: "ask", createdBy: "you" });
const roster: Wire = { v: 1, type: "crew.roster", data: { buddies: [buddy("beepo"), buddy("pip")], states: { beepo: "idle", pip: "working" } } };
const ev = (workspaceId: string, event: any): Wire => ({ v: 1, type: "agent.event", data: { workspaceId, event } });

test("roster fills the list and selects the first buddy", () => {
  const s = apply(initial(), roster);
  expect(s.buddies.map((b) => b.id)).toEqual(["beepo", "pip"]);
  expect(s.selected).toBe("beepo");
  expect(s.states.pip).toBe("working");
});

test("a removed selected buddy falls back to the first", () => {
  let s = apply(initial(), roster);
  s = { ...s, selected: "pip" };
  s = apply(s, { v: 1, type: "crew.roster", data: { buddies: [buddy("beepo")], states: {} } });
  expect(s.selected).toBe("beepo");
});

test("send request is valid protocol v1", () => {
  const r = sendRequest("beepo", "hi");
  expect(ShellRequest.safeParse({ type: r.type, ...r.data }).success).toBe(true);
  expect(Envelope.safeParse({ v: 1, id: "a", type: r.type, data: r.data }).success).toBe(true);
});

test("streamed text appends to one agent line; done closes it", () => {
  let s = say(apply(initial(), roster), "beepo", "hi");
  s = apply(s, ev("beepo", { kind: "text", text: "Hel" }));
  s = apply(s, ev("beepo", { kind: "text", text: "lo" }));
  expect(s.threads.beepo!.map((l) => [l.role, l.text])).toEqual([["you", "hi"], ["agent", "Hello"]]);
  expect(s.busy.beepo).toBe(true);
  s = apply(s, ev("beepo", { kind: "done", reason: "end", message: null }));
  expect(s.busy.beepo).toBe(false);
  expect(s.notice.beepo).toBeNull();
});

test("tool rows update by id", () => {
  let s = say(apply(initial(), roster), "beepo", "go");
  s = apply(s, ev("beepo", { kind: "tool", id: "t1", title: "Read a.ts", status: "running" }));
  s = apply(s, ev("beepo", { kind: "tool", id: "t1", title: "Read a.ts", status: "done" }));
  const steps = s.threads.beepo!.at(-1)!.steps;
  expect(steps).toEqual([{ id: "t1", label: "Read a.ts", status: "done" }]);
});

test("a failed turn shows belayd's words; a refused send too", () => {
  let s = say(apply(initial(), roster), "beepo", "hi");
  s = apply(s, ev("beepo", { kind: "done", reason: "error", message: "signed out", errorKind: "login" }));
  expect(s.notice.beepo).toBe("signed out");
  s = say(s, "beepo", "again");
  expect(s.notice.beepo).toBeNull();
  s = apply(s, { v: 1, type: "agent.refused", data: { workspaceId: "beepo", why: "too busy" } });
  expect(s.notice.beepo).toBe("too busy");
  expect(s.busy.beepo).toBe(false);
});

test("history loads, but never overwrites a running turn", () => {
  const hist: Wire = { v: 1, type: "agent.history.result", data: { workspaceId: "beepo", lines: [{ role: "you", text: "old", steps: [] }, { role: "agent", text: "older", steps: [{ id: "x", label: "Ran ls", status: "done" }] }] } };
  let s = apply(apply(initial(), roster), hist);
  expect(s.threads.beepo!.length).toBe(2);
  s = say(s, "beepo", "new");
  s = apply(s, hist);
  expect(s.threads.beepo!.at(-1)!.text).toBe("new");
});

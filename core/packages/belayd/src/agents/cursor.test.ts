import { expect, test } from "bun:test";
import { EventLog } from "./cursor";

const text = (t: string) => ({ kind: "text" as const, text: t });

test("numbers count from 1 per workspace and never repeat", () => {
  const l = new EventLog(10, "e1");
  expect([l.append("a", text("x")), l.append("a", text("y")), l.append("b", text("z")), l.append("a", text("w"))]).toEqual([1, 2, 1, 3]);
  expect(l.latest("a")).toBe(3);
  expect(l.latest("nope")).toBe(0);
});

test("replay returns exactly the events after a number, in order", () => {
  const l = new EventLog(10, "e1");
  for (const t of "abcde") l.append("a", text(t));
  const r = l.after("a", 2, "e1");
  expect(r.reset).toBe(false);
  expect(r.events.map((e) => e.seq)).toEqual([3, 4, 5]);
  expect(r.latest).toBe(5);
  expect(l.after("a", 5, "e1").events).toEqual([]);
  expect(l.after("a", 5, "e1").reset).toBe(false);
  expect(l.after("a", 0).events).toHaveLength(5); // epoch omitted: trusted, a fresh client
});

test("a different epoch, a number from the future, or events that fell out of the ring ask for a reload", () => {
  const l = new EventLog(3, "e1");
  for (const t of "abcdef") l.append("a", text(t)); // keeps 4,5,6
  expect(l.after("a", 3, "e1")).toMatchObject({ reset: false, events: [{ seq: 4 }, { seq: 5 }, { seq: 6 }] });
  expect(l.after("a", 2, "e1").reset).toBe(true);
  expect(l.after("a", 3, "old").reset).toBe(true);
  expect(l.after("a", 99, "e1").reset).toBe(true);
  expect(l.after("never-seen", 0, "e1")).toMatchObject({ reset: false, events: [], latest: 0 });
  expect(l.after("never-seen", 4, "e1").reset).toBe(true);
});

test("forget drops the log", () => {
  const l = new EventLog(10, "e1");
  l.append("a", text("x")); l.forget("a");
  expect(l.latest("a")).toBe(0);
});

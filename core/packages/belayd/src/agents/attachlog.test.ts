// The attachments of each thread, kept so the gallery can list them after a restart (B-104).
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AttachmentLog } from "./attachlog";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-attlog-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const file = (n: string, body = "x") => { const p = join(tmp, n); writeFileSync(p, body); return p; };
let t = 1_700_000_000_000;
const now = () => new Date(t += 1000);

test("what was attached is listed newest first with its size and kind", () => {
  const log = new AttachmentLog(join(tmp, "a.json"), now);
  log.record("ws-aaaaaa", [{ name: "one.txt", path: file("one.txt", "hello"), mime: "text/plain" }]);
  log.record("ws-aaaaaa", [{ name: "pic.png", path: file("pic.png", "PNG"), mime: "image/png" }, { name: "two.md", path: file("two.md") }]);
  const l = log.list("ws-aaaaaa");
  expect(l.map((x) => x.name)).toEqual(["two.md", "pic.png", "one.txt"]);
  expect(l.find((x) => x.name === "pic.png")).toMatchObject({ image: true, size: 3, mime: "image/png" });
  expect(l.find((x) => x.name === "one.txt")).toMatchObject({ image: false, size: 5 });
  expect(Date.parse(l[0]!.at)).toBeGreaterThan(0);
});

test("threads are separate, and the list survives a restart", () => {
  const f = join(tmp, "b.json");
  const a = new AttachmentLog(f, now);
  a.record("ws-bbbbbb", [{ name: "x.txt", path: file("x.txt") }]);
  a.record("ws-cccccc", [{ name: "y.txt", path: file("y.txt") }]);
  const b = new AttachmentLog(f, now);
  expect(b.list("ws-bbbbbb").map((x) => x.name)).toEqual(["x.txt"]);
  expect(b.list("ws-cccccc").map((x) => x.name)).toEqual(["y.txt"]);
  expect(b.list("ws-nope00")).toEqual([]);
});

test("files that are gone are left out, and an unreadable store is an empty one", () => {
  const log = new AttachmentLog(join(tmp, "c.json"), now);
  const p = file("gone.txt");
  log.record("ws-dddddd", [{ name: "gone.txt", path: p }, { name: "stay.txt", path: file("stay.txt") }]);
  rmSync(p);
  expect(log.list("ws-dddddd").map((x) => x.name)).toEqual(["stay.txt"]);
  writeFileSync(join(tmp, "bad.json"), "{not json");
  expect(new AttachmentLog(join(tmp, "bad.json"), now).list("ws-dddddd")).toEqual([]);
});

test("the list is capped and forget drops a thread", () => {
  const log = new AttachmentLog(join(tmp, "d.json"), now);
  const p = file("cap.txt");
  for (let i = 0; i < 230; i++) log.record("ws-eeeeee", [{ name: `f${i}.txt`, path: p }]);
  expect(log.list("ws-eeeeee").length).toBe(200);
  expect(log.list("ws-eeeeee")[0]!.name).toBe("f229.txt");
  log.forget("ws-eeeeee");
  expect(log.list("ws-eeeeee")).toEqual([]);
});

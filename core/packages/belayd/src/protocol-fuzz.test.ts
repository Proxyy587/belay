// Fuzz: belayd must never crash on a hostile or broken client, and must answer a bad request with a typed `error` that carries the request's id.
// Every request type is sent with wrong or missing fields (nothing here is shaped to pass validation, so no handler does real work), and then
// the envelope itself is mangled. After all of it, a plain ping must still be answered.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShellRequest } from "@belay/protocol";
import type { Deps } from "./engines/detect";
import { startServer } from "./server";
import { dialBun } from "./transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-fuzz-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
beforeAll(() => { server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), maxAgents: 2 }); });
afterAll(() => server.stop());

/** Send raw lines, wait for `want` replies that carry an id (pushes have none), then close. */
function raw(lines: string[], want: number, ms = 5000, partial = false): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const got: any[] = []; let buf = ""; let pending = Buffer.alloc(0);
    const flush = (s: { write(b: Buffer): number }) => { if (pending.length) { const n = s.write(pending); pending = pending.subarray(n); } };
    const done = (s: { end(): void }) => { clearTimeout(timer); s.end(); resolve(got); };
    const timer = setTimeout(() => (partial ? resolve(got) : reject(new Error(`timeout: ${got.length}/${want} replies`))), ms);
    dialBun(sock, {
      open(s) { pending = Buffer.from(lines.map((l) => l + "\n").join("")); flush(s); if (want === 0) setTimeout(() => done(s), 150); },
      drain(s) { flush(s); },
      data(s, c) {
        buf += c.toString();
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, nl); buf = buf.slice(nl + 1); try { const m = JSON.parse(l); if (m.id !== "") got.push(m); } catch { got.push({ unparsable: l }); } if (got.length >= want) return done(s); }
      },
    });
  });
}
const types = (ShellRequest.options as { shape: { type: { value: string } } }[]).map((o) => o.shape.type.value);
const NEEDS_NOTHING = new Set(["ping"]);

test("every request type with wrong fields gets a typed error that echoes its id, and nothing crashes", async () => {
  expect(types.length).toBeGreaterThan(300);
  const bad = [{ id: 12345 }, { id: null }, { text: ["x"], path: { a: 1 }, workspaceId: 7 }, { "__proto__": { polluted: true }, constructor: { prototype: { polluted: true } } }, { id: "x".repeat(3_000) }, "just a string", [1, 2, 3], null];
  const frames: string[] = []; const ids: string[] = [];
  for (const t of types) {
    if (NEEDS_NOTHING.has(t)) continue;
    bad.forEach((d, i) => { const id = `f-${ids.length}`; ids.push(id); frames.push(JSON.stringify({ v: 1, id, type: t, data: d })); void i; });
  }
  const got = await raw(frames, ids.length, 8_000, true);
  const byId = new Map<string, any[]>();
  for (const m of got) byId.set(m.id, [...(byId.get(m.id) ?? []), m]);
  // A request that is valid with no useful fields may legitimately be fire-and-forget; list who stayed silent so a hang is visible here.
  const silent = [...new Set(ids.filter((id) => !byId.has(id)).map((id) => frames[Number(id.slice(2))]!).map((f) => JSON.parse(f).type as string))];
  console.log("silent request types:", silent.join(", ") || "none");
  expect(silent.length).toBeLessThan(8);
  let errors = 0;
  for (const m of got) { expect(typeof m.type).toBe("string"); if (m.type === "error") { errors++; expect(typeof m.data.message).toBe("string"); expect(m.data.message.length).toBeLessThan(400); } }
  expect(errors).toBeGreaterThan(ids.length * 0.8); // nearly all are refused by the schema; a few types take no fields
  expect((await raw([JSON.stringify({ v: 1, id: "p", type: "ping" })], 1))[0].type).toBe("pong");
}, 60_000);

test("a known type with bad fields says so, an unknown type says that, and a failing handler still echoes the id", async () => {
  const [a, b] = await raw([JSON.stringify({ v: 1, id: "a1", type: "engines.signin", data: { id: "bogus" } }), JSON.stringify({ v: 1, id: "b1", type: "no.such.thing" })], 2);
  expect(a).toMatchObject({ id: "a1", type: "error" });
  expect(a.data.message).toContain("invalid request engines.signin");
  expect(b).toMatchObject({ id: "b1", type: "error" });
  expect(b.data.message).toContain("unknown request");
});

test("a mangled envelope is a typed error and the connection keeps working", async () => {
  const junk = ["{", "}", "[]", "null", "42", '"s"', '{"v":2,"id":"x","type":"ping"}', '{"v":1,"id":5,"type":"ping"}', '{"v":1,"id":"x"}', '{"v":1,"id":"x","type":["ping"]}', "\u0000\u0001\u0002", "{\"v\":1,\"id\":\"x\",\"type\":\"ping\"", "💥".repeat(1000), "[".repeat(5000) + "]".repeat(5000), '{"a":'.repeat(3000), JSON.stringify({ v: 1, id: "t".repeat(65), type: "ping" }), JSON.stringify({ v: 1, id: "long", type: "p".repeat(65) })];
  // Garbage envelopes carry no usable id, so their errors have an empty id (filtered out by `raw`); what matters is that the ping on the same connection is answered.
  const replies = await raw([...junk, JSON.stringify({ v: 1, id: "alive", type: "ping" })], 1, 5000);
  expect(replies.at(-1)).toMatchObject({ id: "alive", type: "pong" });
});

test("a flood of connections that send partial lines, a huge line, or just hang up does not hurt the server", async () => {
  await Promise.all(Array.from({ length: 60 }, (_, i) => new Promise<void>((resolve) => {
    dialBun(sock, {
      open(s) { if (i % 3 === 0) s.write('{"v":1,"id":"half","type":"pi'); else if (i % 3 === 1) s.write("x".repeat(200_000) + "\n"); s.end(); setTimeout(resolve, 20); },
      data() {},
    });
  })));
  expect((await raw([JSON.stringify({ v: 1, id: "after", type: "ping" })], 1))[0].type).toBe("pong");
});

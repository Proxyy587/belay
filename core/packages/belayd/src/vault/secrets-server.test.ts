// The secret card's messages over the real socket. A value typed into a card for a request that is gone is refused in words and
// never echoed back.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-secret-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
beforeAll(() => { server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), headlessBrowser: true }); });
afterAll(() => server.stop());

async function client() {
  const got: any[] = []; let buf = "";
  const s = await Bun.connect({ unix: sock, socket: { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } } });
  let n = 0;
  return {
    got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data: { type, ...data } }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 3000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 15)); } return got.find(f); },
  };
}

test("an answer for a card that is gone is refused, and the value is not repeated", async () => {
  const c = await client();
  const VALUE = "sk-should-never-come-back-1234";
  c.ask("secret.answer", { id: "sq-404", outcome: "stored", value: VALUE });
  const m = await c.until((x) => x.type === "secret.refused");
  expect(m.data.id).toBe("sq-404");
  expect(JSON.stringify(c.got)).not.toContain(VALUE);
  c.close();
});

test("a window that opens with nothing waiting gets nothing", async () => {
  const c = await client();
  c.ask("secret.sync");
  c.ask("ping");
  await c.until((x) => x.type === "pong");
  expect(c.got.some((x) => x.type === "secret.request")).toBe(false);
  c.close();
});

test("a malformed answer (empty value) is turned away by the protocol", async () => {
  const c = await client();
  c.ask("secret.answer", { id: "sq-1", outcome: "stored", value: "" });
  const m = await c.until((x) => x.type === "error");
  expect(JSON.stringify(m)).not.toContain("sq-1\",\"outcome");
  c.close();
});

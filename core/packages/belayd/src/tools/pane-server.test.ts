// The pane's messages over the real socket: control and state, and a stray result that must not do anything.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-pane-")));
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

test("take control and hand back are announced to every window", async () => {
  const a = await client(), b = await client();
  a.ask("ping");
  await a.until((m) => m.type === "pong");
  a.ask("pane.control", { workspaceId: "ws-abc123", mode: "user" });
  const st = await b.until((m) => m.type === "pane.status" && m.data.control === "user");
  expect(st.data).toMatchObject({ workspaceId: "ws-abc123", driving: false });
  b.ask("pane.state", { workspaceId: "ws-abc123" });
  await b.until((m) => m.type === "pane.status" && m.id !== "");
  a.ask("pane.control", { workspaceId: "ws-abc123", mode: "agent" });
  await b.until((m) => m.type === "pane.status" && m.data.control === "agent");
  a.close(); b.close();
});

test("a result nobody is waiting for is ignored", async () => {
  const a = await client();
  a.ask("pane.result", { id: "pn-999", ok: true });
  a.ask("ping");
  await a.until((m) => m.type === "pong");
  a.close();
});

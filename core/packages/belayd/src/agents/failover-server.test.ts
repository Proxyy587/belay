import { dialBun } from "../transport";
// Over the socket: the backup-agent settings, held messages, and the per-provider meter (T-13, T-14).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-fo-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
beforeAll(() => { server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } }); });
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, close: () => s.end(),
    ask: async (type: string, data: object, reply: string) => { const from = got.length; s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"); const t = Date.now(); while (!got.slice(from).some((m) => m.type === reply)) { if (Date.now() - t > 3000) throw new Error("timeout: " + JSON.stringify(got.slice(from).map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.slice(from).find((m) => m.type === reply).data; } };
}

test("settings start empty, save, survive, and are refused when a backup is itself or repeated", async () => {
  const c = await connect();
  expect((await c.ask("failover.get", {}, "failover.state"))).toMatchObject({ config: { backups: {}, pauseAtLimit: true }, paused: [], limits: [] });
  const set = await c.ask("failover.set", { config: { backups: { claude: ["codex"] }, pauseAtLimit: false } }, "failover.state");
  expect(set.config).toEqual({ backups: { claude: ["codex"] }, pauseAtLimit: false });
  expect((await c.ask("failover.get", {}, "failover.state")).config.backups.claude).toEqual(["codex"]);
  expect((await c.ask("failover.set", { config: { backups: { claude: ["claude"] }, pauseAtLimit: true } }, "failover.refused")).why).toContain("own backup");
  expect((await c.ask("failover.get", {}, "failover.state")).config.pauseAtLimit).toBe(false); // the refused change did not apply
  expect((await c.ask("failover.cancel", { workspaceId: "nothing" }, "failover.state")).paused).toEqual([]);
  c.close();
});

test("the meter answers with no runs yet", async () => {
  const c = await connect();
  expect((await c.ask("usage.providers", {}, "usage.providers.result")).providers).toEqual([]);
  c.close();
});

test("a change made by one window is pushed to the others as failover.state", async () => {
  const a = await connect(), b = await connect();
  await b.ask("failover.get", {}, "failover.state");
  const from = b.got.length;
  await a.ask("failover.set", { config: { backups: { claude: ["codex"], codex: ["claude"] }, pauseAtLimit: true } }, "failover.state");
  const t = Date.now();
  while (!b.got.slice(from).some((m) => m.type === "failover.state" && m.data.config.backups.codex)) { if (Date.now() - t > 2000) throw new Error("not pushed"); await new Promise((r) => setTimeout(r, 5)); }
  a.close(); b.close();
});

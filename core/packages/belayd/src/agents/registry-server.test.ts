import { dialBun } from "../transport";
// The registry over the socket: listing never starts anything; Add needs the exact command the user saw.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Spawn } from "./process";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-regsrv-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
const body = JSON.stringify({ version: "1", agents: [
  { id: "gem", name: "Gem", version: "1", description: "d", distribution: { npx: { package: "gem@1", args: ["--acp"] } } },
  { id: "bin", name: "Bin", version: "1", description: "d", distribution: { binary: { "darwin-aarch64": { archive: "https://e.com/a.tgz", cmd: "./a" } } } },
] });
const spawned: string[][] = [];
let server: ReturnType<typeof startServer>;
beforeAll(() => {
  const spawn: Spawn = (cmd) => { spawned.push(cmd); throw new Error("not a real agent"); };
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 },
    acpRegistry: { fetch: async () => ({ ok: true, status: 200, text: async () => body }) } });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 3000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("listing shows the exact command and starts nothing; a wrong or download-only Add is refused without running anything", async () => {
  const c = await connect();
  c.ask("agents.registry.get");
  const r = (await c.until((m) => m.type === "agents.registry.result")).data;
  expect(r.state).toBe("ok");
  expect(r.agents.find((a: any) => a.id === "gem").display).toBe("npx -y gem@1 --acp");
  expect(spawned).toEqual([]);

  c.ask("agents.registry.add", { id: "gem", command: "npx -y gem@1 --acp && evil" });
  expect((await c.until((m) => m.type === "agents.custom.refused")).data.why).toContain("changed");
  c.got.length = 0;
  c.ask("agents.registry.add", { id: "bin", command: "" });
  expect((await c.until((m) => m.type === "agents.custom.refused")).data.why).toContain("download");
  c.got.length = 0;
  c.ask("agents.registry.add", { id: "nope", command: "x" });
  expect((await c.until((m) => m.type === "agents.custom.refused")).data.why).toContain("not in the registry");
  expect(spawned).toEqual([]);

  // The exact command, confirmed: it runs once (here the fake spawn fails, so Add is refused in words, never auto-run elsewhere).
  c.got.length = 0;
  c.ask("agents.registry.add", { id: "gem", command: "npx -y gem@1 --acp" });
  await c.until((m) => m.type === "agents.custom.refused");
  expect(spawned.length).toBe(1);
  expect(spawned[0]!.slice(-3)).toEqual(["-y", "gem@1", "--acp"].slice(-3));
  c.close();
});

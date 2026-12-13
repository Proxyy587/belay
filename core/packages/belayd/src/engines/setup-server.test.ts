import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderSetup, ProviderTest } from "@belay/protocol";
import { startServer } from "../server";
import { dialBun } from "../transport";
import type { Deps } from "./detect";

const dir = mkdtempSync(join(tmpdir(), "belayd-setup-"));
const sock = join(dir, "run", "b.sock");
const claudePath = join("/bin", "claude");
const execs: string[][] = [];
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === claudePath,
  exec: async (cmd) => { execs.push(cmd); return cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" }; },
};
const prompts: Array<{ text: string; model?: string }> = [];
let server: ReturnType<typeof startServer>;
beforeAll(() => {
  server = startServer({
    socketPath: sock, deps, control: async () => new Map(), insightTtlMs: 60_000, watch: { intervalMs: 20, timeoutMs: 3000 },
    testAdapter: (_s, _model, sink) => ({
      sessionId: () => null,
      async prompt(text, o) { prompts.push({ text, model: o.model }); sink({ kind: "text", text: "OK" }); sink({ kind: "done", reason: "end", message: null }); },
      cancel() {}, resolveApproval: () => false, close() {},
    }),
  });
});
afterAll(() => server.stop());

function ask(type: string, data: object = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("timeout " + type)), 4000);
    dialBun(sock, { open(s) { s.write(JSON.stringify({ v: 1, id: "1", type, data }) + "\n"); }, data(s, c) { buf += c.toString(); const nl = buf.indexOf("\n"); if (nl >= 0) { clearTimeout(timer); s.end(); resolve(JSON.parse(buf.slice(0, nl))); } } });
  });
}

test("providers.setup lists every provider with state and the fix command, and runs no install or sign-in", async () => {
  const m = await ask("providers.setup");
  expect(m.type).toBe("providers.setup.result");
  const list: ProviderSetup[] = m.data.providers.map((p: unknown) => ProviderSetup.parse(p));
  expect(list.find((p) => p.id === "claude")).toMatchObject({ state: "ready", version: "9.9", kind: "cli" });
  const codex = list.find((p) => p.id === "codex")!;
  expect(codex).toMatchObject({ state: "not-installed", install: { command: "npm install -g @openai/codex" } });
  for (const c of execs) expect(c.join(" ")).not.toMatch(/install|login/);
});

test("providers.test sends one tiny prompt with the cheapest model and answers ok", async () => {
  const m = await ask("providers.test", { id: "claude" });
  expect(m.type).toBe("providers.test.result");
  const t = ProviderTest.parse(m.data.test);
  expect(t).toMatchObject({ id: "claude", ok: true, model: "haiku" });
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toMatchObject({ model: "haiku" });
});

test("providers.test on a missing CLI says not-started and spawns nothing", async () => {
  const before = prompts.length;
  const t = ProviderTest.parse((await ask("providers.test", { id: "codex" })).data.test);
  expect(t).toMatchObject({ ok: false, errorKind: "not-started" });
  expect(prompts.length).toBe(before);
});

import { dialBun } from "../transport";
// T-05: a buddy whose chosen provider is not ready is refused with a kind the screen can act on (sign in, install), at once, never a hang.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreReply } from "@belay/protocol";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";

const CLAUDE = "/opt/homebrew/bin/claude";
const r = (stdout: string, code = 0) => ({ code, stdout, stderr: "" });

function world(deps: Deps) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-refuse-")));
  const sock = join(tmp, "run", "b.sock");
  let server: ReturnType<typeof startServer>;
  const got: any[] = []; let buf = "";
  let sockW: Awaited<ReturnType<typeof dialBun>>;
  let n = 0;
  return {
    async start() {
      server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
      sockW = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
    },
    stop() { sockW?.end(); server?.stop(); },
    async ask(type: string, data: object, until: (m: any) => boolean, ms = 3000) {
      const from = got.length; sockW.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n");
      const t = Date.now();
      for (;;) { const m = got.slice(from).find(until); if (m) return m; if (Date.now() - t > ms) throw new Error(`no answer to ${type}: ${JSON.stringify(got.slice(from).map((g) => g.type))}`); await new Promise((x) => setTimeout(x, 5)); }
    },
    got,
  };
}
const make = async (w: ReturnType<typeof world>, provider: string) => {
  await w.ask("crew.buddy.create", { by: "you", spec: { name: "Cap", sprite: "pip", job: "Captain", description: "Be the captain.", provider } }, (m) => m.type === "crew.roster");
};
const send = (w: ReturnType<typeof world>) => w.ask("agent.send", { workspaceId: "cap", engine: "claude", text: "what is your job?" }, (m) => m.type === "agent.refused" && m.data.workspaceId === "cap");

describe("provider not installed", () => {
  const w = world({ env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => r("", 1) });
  beforeAll(() => w.start()); afterAll(() => w.stop());
  test("Claude missing: not-started, with a plain sentence", async () => {
    await make(w, "claude");
    const m = await send(w);
    expect(m.data.errorKind).toBe("not-started");
    expect(m.data.why).toContain("not installed");
    expect(CoreReply.safeParse(m.data).success).toBe(true);   // what the screen decodes
  });
  test("a removed custom agent or provider: not-started", async () => {
    for (const gone of ["x-gone", "p-gone"]) {
      await w.ask("crew.buddy.update", { id: "cap", patch: { provider: gone } }, (m) => m.type === "crew.roster");
      const m = await w.ask("agent.send", { workspaceId: "cap", engine: "claude", text: "hi" }, (x) => x.type === "agent.refused" && x.data.why.includes("removed"));
      expect(m.data.errorKind).toBe("not-started");
    }
  });
});

describe("provider signed out", () => {
  const w = world({
    env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: (p) => p === CLAUDE,
    exec: async (cmd) => (cmd.includes("--version") ? r("2.1.0 (Claude Code)\n") : r(JSON.stringify({ loggedIn: false }), 1)),
  });
  beforeAll(() => w.start()); afterAll(() => w.stop());
  test("Claude signed out: login", async () => {
    await make(w, "claude");
    const m = await send(w);
    expect(m.data.errorKind).toBe("login");
    expect(m.data.why).toContain("not signed in");
  });
});

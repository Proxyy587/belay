import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PtyClient } from "./ptyclient";
import { Terminals } from "./terminal";

describe("the PTY owner survives its client", () => {
  const dir = mkdtempSync(join(tmpdir(), "belay-ptyd-"));
  const sock = join(dir, "p.sock");
  const cmd = [process.execPath, join(import.meta.dir, "../main.ts")];
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SHELL: "/bin/zsh" };
  let c1: PtyClient, c2: PtyClient;
  afterAll(async () => { const c = new PtyClient({ socketPath: sock, command: cmd, startDaemon: false }); for (const r of await c.list()) c.pty(r.tid, () => {}).kill(); c.close(); c1?.close(); c2?.close(); });

  test("a shell started by one belayd is adopted, with its output and state, by the next", async () => {
    c1 = new PtyClient({ socketPath: sock, command: cmd });
    const t1 = new Terminals({ env, pty: c1.spawner() });
    const t = t1.open("ws-aaaaaa", "/tmp", "dev server");
    t1.send(t, "export KEPT=yes; echo started-$KEPT");
    await t1.wait(t, { match: /started-yes/, idleMs: 0, timeoutMs: 8000 });
    c1.close(); // the app quits

    c2 = new PtyClient({ socketPath: sock, command: cmd, startDaemon: false });
    const t2 = new Terminals({ env, pty: c2.spawner() });
    t2.adopt(await c2.list(), (tid, on) => c2.pty(tid, on));
    const again = t2.get(t.id)!;
    expect(again).toBeDefined();
    expect(again.thread).toBe("ws-aaaaaa");
    expect(again.name).toBe("dev server");
    expect(t2.text(again)).toContain("started-yes");
    t2.send(again, "echo still-$KEPT");
    await t2.wait(again, { match: /still-yes/, idleMs: 0, timeoutMs: 8000 });
    // a terminal opened now does not reuse an adopted id
    expect(t2.open("ws-aaaaaa", "/tmp", "next").id).not.toBe(t.id);
  }, 40_000);
});

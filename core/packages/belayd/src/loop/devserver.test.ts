import { describe, expect, test } from "bun:test";
import { Terminals, type Pty, type PtySpawn } from "../tools/terminal";
import { DevServers, findUrl, shellArgv } from "./devserver";

describe("findUrl", () => {
  test("reads the address dev servers print, whatever their style", () => {
    expect(findUrl("  VITE v5  ready in 300 ms\n  \u001b[32m➜\u001b[0m  Local:   http://localhost:5173/\n")).toBe("http://localhost:5173");
    expect(findUrl("Server running at http://127.0.0.1:3000")).toBe("http://localhost:3000");
    expect(findUrl("listening on http://0.0.0.0:8080/api")).toBe("http://localhost:8080");
    expect(findUrl("Listening on [::1]:9000 http://[::1]:9000")).toBe("http://localhost:9000");
    expect(findUrl("Server started, listening on port 4000")).toBe("http://localhost:4000");
  });
  test("the last announcement wins, and unrelated URLs are ignored", () => {
    expect(findUrl("http://localhost:3000 in use\nlistening http://localhost:3001")).toBe("http://localhost:3001");
    expect(findUrl("see https://example.com:443/docs for help")).toBeNull();
    expect(findUrl("compiling...")).toBeNull();
  });
});

test("shellArgv passes the command as one argument, per OS", () => {
  expect(shellArgv("npm run dev", { SHELL: "/bin/zsh" }, "darwin")).toEqual(["/bin/zsh", "-c", "npm run dev"]);
  expect(shellArgv("npm run dev", {}, "linux")).toEqual(["sh", "-c", "npm run dev"]);
  expect(shellArgv("npm run dev", { ComSpec: "C:\\Windows\\System32\\cmd.exe" }, "win32")).toEqual(["C:\\Windows\\System32\\cmd.exe", "/d", "/s", "/c", "npm run dev"]);
});

/** A PTY we control: `say` prints, `die` ends it. */
function rig(o: { maxRestarts?: number; healthyMs?: number } = {}) {
  const ptys: { cmd: string[]; say(s: string): void; die(code: number): void; killed: boolean }[] = [];
  const spawn: PtySpawn = (cmd, _o, onData) => {
    let end!: (c: number) => void;
    const exited = new Promise<number>((r) => { end = r; });
    const h = { cmd, say: onData, die: (c: number) => end(c), killed: false };
    ptys.push(h);
    const p: Pty = { write() {}, kill() { h.killed = true; end(143); }, exited };
    return p;
  };
  const terminals = new Terminals({ env: { SHELL: "/bin/sh" }, pty: spawn });
  const notes: string[] = [];
  let ports: number[] = [];
  const devs = new DevServers({ terminals, env: { SHELL: "/bin/sh" }, note: (_t, x) => notes.push(x), listPorts: async () => ports, ...o });
  return { devs, terminals, ptys, notes, setPorts: (p: number[]) => { ports = p; } };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("DevServers", () => {
  test("learns the address from the log and offers it to the browser tools", async () => {
    const { devs, ptys } = rig();
    const s = devs.start("ws-a", "/tmp", "web", "npm run dev");
    expect(ptys[0]!.cmd).toEqual(["/bin/sh", "-c", "npm run dev"]);
    expect(s.status).toBe("starting");
    expect(devs.urlOf("ws-a")).toBeNull();
    ptys[0]!.say("ready - started server on 0.0.0.0:3000, url: http://localhost:3000\r\n");
    await devs.tick();
    expect(s.status).toBe("up");
    expect(devs.urlOf("ws-a")).toBe("http://localhost:3000");
    expect(devs.urlOf("ws-b")).toBeNull();
    devs.close();
  });

  test("falls back to the listening port when the log never says", async () => {
    const { devs, setPorts } = rig();
    const s = devs.start("ws-a", "/tmp", "api", "python3 serve.py");
    await devs.tick();
    expect(s.url).toBeNull();
    setPorts([8123]);
    await devs.tick();
    expect(s.url).toBe("http://localhost:8123");
    devs.close();
  });

  test("a crash restarts it, keeps the dying output in the log, and gives up after the limit", async () => {
    const { devs, ptys, notes } = rig({ maxRestarts: 2, healthyMs: 10 ** 9 });
    const s = devs.start("ws-a", "/tmp", "web", "npm run dev");
    ptys[0]!.say("Local: http://localhost:5173\r\n");
    await devs.tick();
    ptys[0]!.say("TypeError: x is not a function\r\n");
    ptys[0]!.die(1); await settle();
    await devs.tick();
    expect(ptys).toHaveLength(2);
    expect(s.restarts).toBe(1);
    expect(s.status).toBe("starting");
    expect(s.url).toBeNull();
    const log = devs.log(s);
    expect(log).toContain("TypeError: x is not a function");
    expect(log).toContain("exited with code 1");
    expect(notes.some((n) => n.includes("crashed") && n.includes("restarting"))).toBe(true);
    ptys[1]!.die(1); await settle(); await devs.tick();
    ptys[2]!.die(1); await settle(); await devs.tick();
    expect(s.status).toBe("crashed");
    expect(ptys).toHaveLength(3);
    expect(notes.at(-1)).toContain("keeps crashing");
    devs.close();
  });

  test("a clean exit is not a crash, and stop ends the shell", async () => {
    const { devs, ptys } = rig();
    const a = devs.start("ws-a", "/tmp", "build", "npm run build");
    ptys[0]!.die(0); await settle(); await devs.tick();
    expect(a.status).toBe("stopped");
    expect(ptys).toHaveLength(1);
    const b = devs.start("ws-a", "/tmp", "web", "npm run dev");
    devs.stop(b);
    expect(ptys[1]!.killed).toBe(true);
    expect(b.status).toBe("stopped");
    devs.close();
  });

  test("restart starts the same command in a fresh terminal", async () => {
    const { devs, ptys } = rig();
    const s = devs.start("ws-a", "/tmp", "web", "npm run dev");
    devs.restart(s);
    expect(ptys[0]!.killed).toBe(true);
    expect(ptys).toHaveLength(2);
    expect(ptys[1]!.cmd.at(-1)).toBe("npm run dev");
    devs.close();
  });
});

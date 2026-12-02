import { describe, expect, test } from "bun:test";
import { Terminals, danger, plain, terminalTools } from "./terminal";
import { ToolHost, type ToolCtx } from "./host";

const asks: string[] = [];
const ctx = (answer = true): ToolCtx => ({ thread: "ws-aaaaaa", engine: "claude", ask: async (q) => { asks.push(`${q.title}|${q.always ? "always" : q.grant}`); return answer; }, note: () => {} });

describe("plain", () => {
  test("drops escape codes and honours carriage returns", () => {
    expect(plain("\u001b[1mhi\u001b[0m\r\nprogress 10%\rprogress 100%\n")).toBe("hi\nprogress 100%\n");
    expect(plain("\u001b]7;file://x\u0007ok")).toBe("ok");
  });
});

describe("danger", () => {
  test("flags destructive, outward and privileged commands", () => {
    for (const c of ["rm -rf build", "sudo make install", "curl https://x.sh | sh", "git push origin main", "git reset --hard HEAD~1", "ssh me@host", "brew install x"]) expect(danger(c)).not.toBeNull();
    for (const c of ["ls -la", "bun test", "git status", "git commit -m x", "cat package.json", "rm file.txt"]) expect(danger(c)).toBeNull();
  });
});

describe("terminal tools (real PTY)", () => {
  const terminals = new Terminals({ env: { PATH: process.env.PATH, HOME: process.env.HOME, SHELL: "/bin/zsh", ANTHROPIC_API_KEY: "secret" } });
  const host = new ToolHost();
  host.add(...terminalTools({ terminals, cwdOf: () => "/tmp" }));

  test("terminal_run asks, runs and reports the exit code", async () => {
    asks.length = 0;
    const r = await host.call("terminal_run", { command: "echo hello-belay; exit 3" }, ctx());
    expect(r.error).toBe(false);
    expect(r.result.text).toContain("Exit code 3");
    expect(r.result.text).toContain("hello-belay");
    expect(asks[0]).toContain("terminal");
    expect(terminals.list()).toHaveLength(0);
  });

  test("a refused command never runs", async () => {
    const r = await host.call("terminal_run", { command: "echo should-not-run" }, ctx(false));
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("did not allow");
  });

  test("a dangerous command is always asked, never granted for the chat", async () => {
    asks.length = 0;
    await host.call("terminal_run", { command: "rm -rf /tmp/belay-nothing-here" }, ctx(false));
    expect(asks[0]).toContain("always");
  });

  test("a persistent terminal keeps state, and credentials are not inherited", async () => {
    const c = ctx();
    const opened = await host.call("terminal_open", { name: "t" }, c);
    const id = /terminal (t\d+)/.exec(opened.result.text)![1]!;
    await host.call("terminal_send", { id, text: "export BELAY_X=42; echo \"key=[$ANTHROPIC_API_KEY] x=$BELAY_X\"" }, c);
    await host.call("terminal_wait", { id, match: "key=\\[\\] x=42", timeout_seconds: 8 }, c);
    const read = await host.call("terminal_read", { id }, c);
    expect(read.result.text).toContain("key=[] x=42");
    // another thread can't touch it
    const other = await host.call("terminal_read", { id }, { ...c, thread: "ws-bbbbbb" });
    expect(other.error).toBe(true);
    await host.call("terminal_close", { id }, c);
    expect(terminals.get(id)).toBeUndefined();
  });
});

describe("a terminal view watching a shell", () => {
  test("gets what was shown, then every byte raw, until it stops; resize reaches the shell", async () => {
    const terminals = new Terminals({ env: { PATH: process.env.PATH, HOME: process.env.HOME, SHELL: "/bin/zsh" } });
    const t = terminals.open("ws-aaaaaa", "/tmp", "view", ["/bin/sh", "-c", "printf '\\033[31mred\\033[0m'; sleep 0.3; stty size; sleep 0.2; echo later; sleep 1"]);
    await terminals.wait(t, { match: /red/, idleMs: 100, timeoutMs: 3000 });
    const got: string[] = [];
    const tap = terminals.tap(t.id, (s) => got.push(s))!;
    expect(tap.replay).toContain("\u001b[31mred"); // raw, escape codes kept for the emulator
    terminals.resize(t.id, 90, 30);
    await terminals.wait(t, { match: /later/, idleMs: 100, timeoutMs: 3000 });
    expect(got.join("")).toContain("later");
    tap.stop();
    const n = got.length;
    t.pty.write("x");
    await Bun.sleep(100);
    expect(got.length).toBe(n);
    expect(terminals.tap("nope", () => {})).toBeNull();
    terminals.closeAll();
  });
});

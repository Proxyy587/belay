// B-099: the second batch of `belay` commands as real processes against a real belayd on a temp socket: replies, terminals, ports,
// scripts, completion, schema, and the launchd service (in a temp LaunchAgents dir with a fake launchctl).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import type { Proc, Spawn } from "../agents/process";
import { startServer } from "../server";
import { COMMANDS, completion, schema } from "./commands";
import { LABEL, install, plistFor, plistPath, status, uninstall, type ServiceEnv } from "../platform/darwin/launchd";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-cli2-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const MAIN = join(import.meta.dir, "main.ts");
const deps: Deps = {
  env: { PATH: "/bin:/usr/bin", USER: "u", SHELL: "/bin/sh" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude that says "reply to: <what you said>" and finishes. */
function fakeClaude(): Proc {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line);
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: "cs-" + Math.random(), permissionMode: "manual", model: "fake" });
        out({ type: "assistant", message: { id: "m" + Math.random(), content: [{ type: "text", text: `reply to: ${m.message.content[0].text}` }] } });
        out({ type: "result", subtype: "success", is_error: false, result: "ok" });
      }
    },
  };
}

let server: ReturnType<typeof startServer>;
let decision: "allow" | "deny" | "ignore" = "allow";
const cards: { title: string; detail: string | null; where: string }[] = [];
let person: { write(s: string): void };
const pending = new Map<string, (d: any) => void>();
let ws = "";
let termId = "";

function rpc(type: string, data: object): Promise<any> {
  const id = `t${Math.random()}`;
  return new Promise((resolve) => { pending.set(id, resolve); person.write(JSON.stringify({ v: 1, id, type, data }) + "\n"); });
}

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => fakeClaude();
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
  let buf = "";
  person = await dialBun(sock, {
      data(s, c) {
        buf += c.toString();
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
          const waiter = pending.get(m.id);
          if (waiter) { pending.delete(m.id); waiter(m.data); }
          if (m.type === "cli.approval") {
            cards.push({ title: m.data.title, detail: m.data.detail, where: "app" });
            if (decision !== "ignore") s.write(JSON.stringify({ v: 1, id: "p", type: "cli.answer", data: { id: m.data.id, allow: decision === "allow" } }) + "\n");
          }
          const ev = m.type === "agent.event" ? m.data.event : null;
          if (ev?.kind === "approval" && ev.title.startsWith("A command-line tool")) {
            cards.push({ title: ev.title, detail: ev.detail, where: m.data.workspaceId });
            if (decision !== "ignore") s.write(JSON.stringify({ v: 1, id: "p", type: "agent.approve", data: { workspaceId: m.data.workspaceId, approvalId: ev.id, optionId: decision === "allow" ? "once" : "deny" } }) + "\n");
          }
        }
      },
  });
  const proj = await rpc("workspace.project.add", { path: repo });
  const made = await rpc("workspace.create", { projectId: proj.project.id, title: "Cli two" });
  ws = made.workspace.id;
  await rpc("workspace.project.settings", { id: proj.project.id, settings: { ...proj.project.settings, scripts: { install: "", setup: "", run: "echo hello-from-run; sleep 30", teardown: "" } } });
  const t = await rpc("terminal.open", { workspaceId: ws, name: "shell" });
  termId = t.id;
});
afterAll(() => server.stop());

async function belay(args: string[], env: Record<string, string> = {}, stdin?: string) {
  const p = Bun.spawn(["bun", MAIN, ...args], { env: { PATH: process.env.PATH!, BELAY_SOCKET: sock, ...env }, stdout: "pipe", stderr: "pipe", stdin: stdin === undefined ? "ignore" : new Blob([stdin]) });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}
const json = (r: { out: string }) => JSON.parse(r.out);

test("replies prints the agent's last reply, and says so when there is none", async () => {
  const none = await belay(["replies", ws]);
  expect(none.code).toBe(0);
  expect(none.out).toContain("No reply yet");
  decision = "allow";
  expect((await belay(["send", ws, "first"])).code).toBe(0);
  expect((await belay(["wait", ws, "--until", "settled", "--timeout", "10"])).code).toBe(0);
  expect((await belay(["send", ws, "second"])).code).toBe(0);
  expect((await belay(["wait", ws, "--until", "settled", "--timeout", "10"])).code).toBe(0);
  const last = await belay(["replies", ws]);
  expect(last.out.trim()).toBe("reply to: second");
  const two = json(await belay(["replies", ws, "--last", "2", "--json"]));
  expect(two.replies).toEqual(["reply to: first", "reply to: second"]);
  expect((await belay(["replies", ws, "--last", "0"])).code).toBe(2);
  expect((await belay(["replies", "ws-nope00"])).code).toBe(2);
});

test("terminals list and read are reads; send asks first and a no types nothing", async () => {
  const before = cards.length;
  const list = json(await belay(["terminals", "list", ws, "--json"]));
  expect(list.terminals.map((t: any) => t.id)).toContain(termId);
  expect(cards.length).toBe(before);

  decision = "deny";
  const no = await belay(["terminals", "send", ws, termId, "echo typed-by-cli", "--json"]);
  expect(no.code).toBe(6);
  expect(cards.at(-1)!.title).toContain("type into terminal");
  expect(cards.at(-1)!.detail).toBe("echo typed-by-cli");
  await Bun.sleep(300);
  expect((await belay(["terminals", "read", ws, termId])).out).not.toContain("typed-by-cli");

  decision = "allow";
  const yes = await belay(["terminals", "send", ws, termId, "echo", "typed-by-cli", "--json"]);
  expect(yes.code).toBe(0);
  let text = "";
  for (let i = 0; i < 40 && !/^typed-by-cli$/m.test(text); i++) { await Bun.sleep(100); text = json(await belay(["terminals", "read", ws, termId, "--lines", "20", "--json"])).text; }
  expect(text).toMatch(/^typed-by-cli$/m);
});

test("a risky line says why on its card; a terminal of another workspace or an unknown id is refused", async () => {
  decision = "deny";
  await belay(["terminals", "send", ws, termId, "sudo true"]);
  expect(cards.at(-1)!.title).toContain("runs with administrator rights");
  const bad = await belay(["terminals", "read", ws, "nope", "--json"]);
  expect(bad.code).toBe(2);
  expect(json(bad).error.kind).toBe("missing");
  expect((await belay(["terminals", "read", ws, termId, "--lines", "9999"])).code).toBe(2);
});

test("ports lists the workspace's dev servers (none yet)", async () => {
  const r = await belay(["ports", ws, "--json"]);
  expect(r.code).toBe(0);
  expect(Array.isArray(json(r).ports)).toBe(true);
  expect((await belay(["ports", ws])).code).toBe(0);
});

test("scripts run asks first; a yes opens the project's script in a terminal; an empty script is refused", async () => {
  decision = "deny";
  const no = await belay(["scripts", "run", ws, "run", "--json"]);
  expect(no.code).toBe(6);
  expect(cards.at(-1)!.detail).toContain("hello-from-run");
  decision = "allow";
  const yes = await belay(["scripts", "run", ws, "run", "--json"]);
  expect(yes.code).toBe(0);
  const id = json(yes).terminalId;
  let text = "";
  for (let i = 0; i < 40 && !text.includes("hello-from-run"); i++) { await Bun.sleep(100); text = json(await belay(["terminals", "read", ws, id, "--json"])).text; }
  expect(text).toContain("hello-from-run");
  const teardown = await belay(["scripts", "run", ws, "teardown", "--json"]);
  expect(teardown.code).toBe(2); // "invalid" maps to exit 2, as for any other bad request
  expect(json(teardown).error.why ?? json(teardown).error.message).toContain("no teardown script");
  expect((await belay(["scripts", "run", ws, "bogus"])).code).toBe(2);
});

test("schema lists every command; every command in the table is something run() handles (not a usage error)", async () => {
  const s = json(await belay(["schema"]));
  expect(s.commands.map((c: any) => c.command)).toEqual(COMMANDS.map((c) => c.path.join(" ")));
  expect(s.commands.find((c: any) => c.command === "terminals send").asks).toBe(true);
  expect(s.commands.find((c: any) => c.command === "terminals read").asks).toBe(false);
  expect(schema("x").protocol).toBe(1);
  const help = (await belay(["--help"])).out;
  for (const c of COMMANDS) expect(help).toContain(`belay ${c.path[0]}`);
});

test("completion: zsh passes zsh -n, bash passes bash -n, fish is printed; every command is in each", async () => {
  for (const shell of ["zsh", "bash", "fish"]) {
    const r = await belay(["completion", shell]);
    expect(r.code).toBe(0);
    for (const c of COMMANDS) expect(r.out).toContain(c.path[0]!);
    const file = join(tmp, `comp.${shell}`);
    writeFileSync(file, r.out);
    if (shell !== "fish") {
      const p = Bun.spawn([shell === "zsh" ? "/bin/zsh" : "/bin/bash", "-n", file], { stdout: "pipe", stderr: "pipe" });
      expect(await p.exited).toBe(0);
      expect(await new Response(p.stderr).text()).toBe("");
    }
  }
  expect(completion("zsh")).toContain("terminals) if");
  expect((await belay(["completion", "powershell"])).code).toBe(2);
});

test("the zsh completion really completes: sourcing it registers _belay", async () => {
  const file = join(tmp, "comp.zsh");
  const p = Bun.spawn(["/bin/zsh", "-fc", `autoload -Uz compinit && compinit -u -d ${tmp}/zcompdump && source ${file} && print -r -- "$_comps[belay]"`], { stdout: "pipe", stderr: "pipe" });
  const out = (await new Response(p.stdout).text()).trim();
  await p.exited;
  expect(out).toBe("_belay");
});

// ---- launchd service, against a temp dir and a fake launchctl ----
function svcEnv(): { env: ServiceEnv; calls: string[][] } {
  const dir = mkdtempSync(join(tmp, "la-"));
  const calls: string[][] = [];
  return { calls, env: { dir, stateDir: join(dir, "state"), belayd: "/Applications/Belay.app/Contents/MacOS/belayd", uid: 501, launchctl: async (a) => { calls.push(a); return { code: 0, out: "" }; } } };
}

test("service install without --yes shows the plist and writes nothing; --yes writes it and loads it", async () => {
  const { env, calls } = svcEnv();
  const io = (service: ServiceEnv) => ({ service });
  // Through the real command, with the temp env injected.
  const { run } = await import("./run");
  let out = "";
  const mk = (e: ServiceEnv) => ({ out: (s: string) => { out += s + "\n"; }, err: (s: string) => { out += s + "\n"; }, readStdin: async () => "", env: {}, ...io(e) });
  expect(await run(["service", "install"], mk(env))).toBe(0);
  expect(out).toContain("<key>Label</key>");
  expect(out).toContain("--headless");
  expect(out).toContain("Nothing was written");
  expect(existsSync(plistPath(env))).toBe(false);
  expect(calls).toEqual([]);

  out = "";
  expect(await run(["service", "install", "--yes", "--listen", "127.0.0.1:7878"], mk(env))).toBe(0);
  expect(existsSync(plistPath(env))).toBe(true);
  expect(readFileSync(plistPath(env), "utf8")).toContain("127.0.0.1:7878");
  expect(calls.at(-1)).toEqual(["bootstrap", "gui/501", plistPath(env)]);
  expect((await status(env)).ours).toBe(true);

  out = "";
  expect(await run(["service", "install", "--listen", "nonsense"], mk(env))).toBe(2);
  expect(await run(["service", "uninstall"], mk(env))).toBe(0);
  expect(existsSync(plistPath(env))).toBe(false);
  expect(calls.at(-1)).toEqual(["bootout", `gui/501/${LABEL}`]);
});

test("uninstall and install never touch a plist Belay did not write", async () => {
  const { env, calls } = svcEnv();
  writeFileSync(plistPath(env), "<plist>the user's own</plist>");
  expect(await uninstall(env)).toMatchObject({ ok: false });
  expect(await install(env)).toMatchObject({ ok: false });
  expect(readFileSync(plistPath(env), "utf8")).toBe("<plist>the user's own</plist>");
  expect(calls).toEqual([]);
  expect(await status(env)).toMatchObject({ installed: true, ours: false });
});

test("the plist escapes odd paths and has no secrets", () => {
  const { env } = svcEnv();
  const p = plistFor({ ...env, belayd: "/Users/a&b/<x>/belayd" });
  expect(p).toContain("/Users/a&amp;b/&lt;x&gt;/belayd");
  expect(p).not.toMatch(/TOKEN|KEY|SECRET/);
});

test("pack import shows a preview and installs nothing without --yes; --yes installs; export strips secrets", async () => {
  const file = join(tmp, "team.md");
  writeFileSync(file, "---\nformat: belay-team\nv: 1\nname: T\n---\n## Cli Tester\n- sprite: pip\n- job: tests the cli\n- token: abc\n\n### Routines\n- every 2h: look around\n");
  const dry = await belay(["pack", "import", file]);
  expect(dry.code).toBe(0);
  expect(dry.out).toContain("+ buddy Cli Tester");
  expect(dry.out).toContain("Nothing was installed");
  expect(dry.out).toContain("token");
  const yes = await belay(["pack", "import", file, "--yes", "--json"]);
  expect(json(yes)).toEqual(expect.objectContaining({ installed: true, buddies: 1, routines: 1 }));
  const out = join(tmp, "exported.md");
  const ex = await belay(["pack", "export", out, "cli-tester", "--name", "Mine"]);
  expect(ex.code).toBe(0);
  const md = readFileSync(out, "utf8");
  expect(md).toContain("name: Mine");
  expect(md).toContain("- every 2h: look around");
  expect(md).not.toContain("token");
  expect((await belay(["pack", "import", join(tmp, "nope.md")])).code).toBe(1);
});

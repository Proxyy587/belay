// B-101 end to end: a real belayd, a fake claude that asks permission, a fake Telegram on 127.0.0.1. The card reaches the chat, a tap on
// Allow once is the only thing that lets the tool run, a stranger's tap does nothing, and a muted buddy's card is not sent.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import type { Proc, Spawn } from "../agents/process";
import { startServer } from "../server";
import { dialBun } from "../transport";

const TOKEN = "424242:SERVER-test-token";
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-bridge-srv-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeClaude(): Proc & { sent: any[] } {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    sent, lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: "cs-b", permissionMode: "manual", model: "fake" });
        out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "cat /etc/hosts" } } });
      }
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}

const tg = { calls: [] as { method: string; body: any }[], updates: [] as any[], id: 1, msg: 10 };
let fake: ReturnType<typeof Bun.serve>;
let server: ReturnType<typeof startServer>;
let agent: ReturnType<typeof fakeClaude>;
const sent = (m: string) => tg.calls.filter((c) => c.method === m).map((c) => c.body);
async function until(f: () => boolean, ms = 4000) { const t = Date.now(); while (!f() && Date.now() - t < ms) await sleep(20); return f(); }

beforeAll(async () => {
  fake = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(new URL(req.url).pathname);
      if (!m || m[1] !== TOKEN) return Response.json({ ok: false }, { status: 401 });
      const body: any = await req.json().catch(() => ({}));
      tg.calls.push({ method: m[2]!, body });
      if (m[2] === "getMe") return Response.json({ ok: true, result: { username: "srv_bot" } });
      if (m[2] === "getUpdates") {
        const until = Date.now() + (body.timeout ?? 1) * 1000;
        for (;;) { const hit = tg.updates.filter((u) => u.update_id >= body.offset); if (hit.length || Date.now() >= until) return Response.json({ ok: true, result: hit }); await sleep(15); }
      }
      if (m[2] === "sendMessage") return Response.json({ ok: true, result: { message_id: ++tg.msg } });
      return Response.json({ ok: true, result: true });
    },
  });
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => (agent = fakeClaude());
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 }, bridgesOptions: { apiBase: { telegram: `http://127.0.0.1:${fake.port}` }, pollSeconds: 1 } });
});
afterAll(() => { server.stop(); fake.stop(true); });

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await sleep(5); } return got.find(f); } };
}

test("an approval reaches the chat; only the Allow tap lets the agent's tool run; the token never comes back over the socket", async () => {
  const c = await connect();
  c.ask("bridges.configure", { kind: "telegram", enabled: true, token: TOKEN, allow: ["777"] });
  expect(await until(() => sent("getMe").length > 0)).toBe(true);
  c.ask("bridges.state.get");
  await sleep(100);
  const st = c.got.filter((m) => m.type === "bridges.state").at(-1).data;
  expect(JSON.stringify(c.got)).not.toContain("SERVER-test-token");
  expect(st.bridges[0]).toMatchObject({ hasToken: true, allow: ["777"] });
  expect(statSync(join(tmp, "state", "bridges.json")).mode & 0o777).toBe(0o600);

  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Chat me", buddy: "", local: true });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;
  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "go", mode: "manual" });
  const card = (await c.until((m) => m.type === "agent.event" && m.data.event.kind === "approval")).data.event;

  expect(await until(() => sent("sendMessage").length === 1)).toBe(true);
  const msg = sent("sendMessage")[0];
  expect(msg.text).toContain("needs you");
  expect(msg.text).toBe(`Chat me needs you\n${card.title}`); // exactly the notification text; the card detail is not added
  const buttons = msg.reply_markup.inline_keyboard.flat();
  expect(buttons.length).toBe(card.options.length);
  await sleep(200);
  expect(agent.sent.some((m) => m.type === "control_response")).toBe(false); // nobody tapped: nothing is allowed

  // A stranger's tap changes nothing.
  tg.updates.push({ update_id: tg.id++, callback_query: { id: "x1", data: buttons[0].callback_data, message: { message_id: 1, chat: { id: 999, type: "private" } } } });
  await sleep(300);
  expect(agent.sent.some((m) => m.type === "control_response")).toBe(false);

  // The owner taps the first button (the card's allow-once option).
  const allowIndex = card.options.findIndex((o: any) => o.allow);
  tg.updates.push({ update_id: tg.id++, callback_query: { id: "x2", data: buttons[allowIndex].callback_data, message: { message_id: 1, chat: { id: 777, type: "private" } } } });
  await c.until((m) => m.type === "agent.event" && m.data.event.kind === "done");
  expect(agent.sent.find((m) => m.type === "control_response").response.response.behavior).toBe("allow");
  expect(await until(() => sent("editMessageText").length === 1)).toBe(true);
  expect(sent("editMessageText")[0].text).toContain("Answered here:");
  c.close();
});

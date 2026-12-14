// Rooms, notes and connectors over the real socket, with a fake `claude` and a fake stdio MCP server. No model, no network.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "../agents/process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-features-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude that answers each user message with one line of text, then ends the turn. */
function fakeClaude(): Proc & { sent: any[] } {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    sent, lines: lines(), exited, kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: "cs-" + sent.length, permissionMode: "manual", model: "fake" });
        out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "done: " + String(m.message.content[0].text).split("\n").at(-1)!.slice(0, 40) } } });
        out({ type: "result", subtype: "success", is_error: false, result: "ok" });
      }
    },
  };
}

const spawned: { cmd: string[]; cwd: string; proc: ReturnType<typeof fakeClaude> }[] = [];
let server: ReturnType<typeof startServer>;
beforeAll(() => {
  const spawn: Spawn = (cmd, opts) => { const proc = fakeClaude(); spawned.push({ cmd, cwd: opts.cwd, proc }); return proc; };
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), maxAgents: 6 });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 3000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}
/** What the agent's MCP shim does: call a tool on Belay's own tool socket with the session's token (both are in the --mcp-config the agent was started with). */
async function callTool(cmd: string[], name: string, args: object): Promise<{ isError: boolean; text: string }> {
  const env = JSON.parse(cmd[cmd.indexOf("--mcp-config") + 1]!).mcpServers.belay.env;
  return new Promise((resolve) => {
    let buf = "";
    void dialBun(env.BELAY_TOOLS_SOCKET, {
      open(s) { s.write(JSON.stringify({ id: 1, token: env.BELAY_TOOL_TOKEN, op: "call", name, args }) + "\n"); },
      data(s, c) { buf += c.toString(); if (buf.includes("\n")) { const m = JSON.parse(buf.split("\n")[0]!); s.end(); resolve({ isError: m.isError === true, text: String(m.text ?? "") }); } },
    });
  });
}
const run = { engine: "claude", mode: "manual" };
const userTexts = (p: { proc: { sent: any[] } }) => p.proc.sent.filter((m) => m.type === "user").map((m) => m.message.content[0].text as string);
const mcpOf = (cmd: string[]) => JSON.parse(cmd[cmd.indexOf("--mcp-config") + 1]!).mcpServers;

test("a room routes a message to the addressed buddy's own session and logs its reply; a handoff reaches the other buddy", async () => {
  const c = await connect();
  c.ask("crew.buddy.create", { by: "you", spec: { name: "Sprout", sprite: "sprout", job: "code" } });
  await c.until((m) => m.type === "crew.created");
  c.ask("room.create", { name: "Build", members: ["beepo", "sprout"] });
  const room = (await c.until((m) => m.type === "room.updated")).data.room;

  c.ask("room.send", { roomId: room.id, text: "@sprout write the tests", run });
  const reply = await c.until((m) => m.type === "room.message" && m.data.message.kind === "buddy");
  expect(reply.data.message.from).toBe("sprout");
  expect(reply.data.message.text).toContain("done:");
  const sproutProc = spawned.find((s) => s.cwd === join(tmp, "state", "buddies", "sprout"))!;
  expect(sproutProc).toBeDefined();
  expect(spawned.some((s) => s.cwd === join(tmp, "state", "buddies", "beepo"))).toBe(false); // beepo was not addressed
  expect(userTexts(sproutProc)[0]).toContain("The user says: @sprout write the tests");
  // Belay's own server is handed to the room member, told it is in a room.
  expect(mcpOf(sproutProc.cmd).belay.env).toHaveProperty("BELAY_TOOL_TOKEN"); // its own token: the tools it calls can only act for its own thread
  // no room event leaked into a chat window as a plain agent event
  expect(c.got.some((m) => m.type === "agent.event")).toBe(false);

  // sprout calls the handoff tool, as its MCP shim would
  const ho1 = await callTool(sproutProc.cmd, "handoff", { to: "beepo", task: "review my tests" });
  expect(ho1.isError).toBe(false);
  const ho = await c.until((m) => m.type === "room.message" && m.data.message.kind === "handoff");
  expect(ho.data.message.handoff).toMatchObject({ from: "sprout", to: "beepo", hop: 1 });
  await c.until((m) => m.type === "room.message" && m.data.message.kind === "buddy" && m.data.message.from === "beepo");
  const self = await callTool(sproutProc.cmd, "handoff", { to: "sprout", task: "myself" });
  expect(self.isError).toBe(true);
  expect(self.text).toContain("itself");

  c.ask("room.history", { roomId: room.id });
  const hist = (await c.until((m) => m.type === "room.history.result")).data.messages;
  expect(hist.map((m: any) => m.kind)).toContain("handoff");
  c.close();
});

test("remember shows a card and saves nothing until the user accepts; accepted notes reach the buddy's next fresh session within the prompt", async () => {
  const c = await connect();
  c.ask("crew.buddy.create", { by: "you", spec: { name: "Pip", sprite: "pip", job: "errands" } });
  await c.until((m) => m.type === "crew.created" && m.data.buddy.id === "pip");

  // pip needs a session so it has a tool token: its first message starts one
  c.ask("agent.send", { workspaceId: "pip", engine: "claude", text: "hi", mode: "manual" });
  await c.until((m) => m.type === "agent.event" && m.data.workspaceId === "pip" && m.data.event.kind === "done");
  const pipCmd = spawned.filter((x) => x.cwd.endsWith("/buddies/pip")).at(-1)!.cmd;
  const rem = await callTool(pipCmd, "remember", { kind: "preference", text: "Likes answers in one line" });
  expect(rem.text).toContain("do not assume it is saved");
  const card = (await c.until((m) => m.type === "notes.proposal")).data.proposal;
  expect(card).toMatchObject({ buddy: "pip", kind: "preference", text: "Likes answers in one line" });

  c.ask("notes.list", { buddy: "pip" });
  const before = (await c.until((m) => m.type === "notes.result" && m.data.buddy === "pip")).data;
  expect(before.notes).toEqual([]);
  expect(before.proposals).toHaveLength(1);

  c.ask("notes.proposal.accept", { id: card.id, text: "Likes answers in one short line" });
  const after = (await c.until((m) => m.type === "notes.result" && m.data.notes.length === 1)).data;
  expect(after.notes[0]).toMatchObject({ text: "Likes answers in one short line", pinned: false });
  expect(after.proposals).toEqual([]);

  // the note reaches the same session on its next message (it changed since the first)
  c.ask("agent.send", { workspaceId: "pip", engine: "claude", text: "hello", mode: "manual" });
  await until(() => userTexts(spawned.filter((s) => s.cwd.endsWith("/buddies/pip")).at(-1)!).length >= 2);
  const p = spawned.filter((s) => s.cwd.endsWith("/buddies/pip")).at(-1)!;
  const first = userTexts(p)[1]!;
  expect(first).toContain("Likes answers in one short line");
  expect(first).toContain("user's own data");
  expect(first.endsWith("hello")).toBe(true);
  // the chat shows only what the user wrote
  c.ask("agent.history", { workspaceId: "pip" });
  expect((await c.until((m) => m.type === "agent.history.result")).data.lines.map((l: any) => l.text).filter((t: string) => t.startsWith("hello") || t === "hi")).toEqual(["hi", "hello"]);
  expect(readdirSync(join(tmp, "state"))).toContain("notes.json");

  // dismissing saves nothing
  await callTool(pipCmd, "remember", { kind: "fact", text: "temp" });
  const second = (await c.until((m) => m.type === "notes.proposal" && m.data.proposal.text === "temp")).data.proposal;
  c.ask("notes.proposal.dismiss", { id: second.id });
  c.ask("notes.list", { buddy: "pip" });
  await new Promise((r) => setTimeout(r, 50));
  expect(c.got.filter((m) => m.type === "notes.result").at(-1).data.notes).toHaveLength(1);
  c.close();
});

test("connectors over the socket: add with a secret, probe lists tools, switch on per buddy, and the agent session gets it; the secret is never sent back", async () => {
  const c = await connect();
  const fixture = join(import.meta.dir, "..", "connectors", "fake-mcp.fixture.ts");
  c.ask("connectors.add", { name: "Fake", command: `${process.execPath} ${fixture}`, env: { FAKE_SECRET: "never-show-this-9" } });
  const list = (await c.until((m) => m.type === "connectors.result")).data.connectors;
  expect(list[0]).toMatchObject({ id: "c-fake", envKeys: ["FAKE_SECRET"], buddies: [] });
  c.ask("connectors.probe", { id: "c-fake" });
  const probe = (await c.until((m) => m.type === "connectors.probe.result")).data.probe;
  expect(probe.ok).toBe(true);
  expect(probe.tools.map((t: any) => t.name)).toEqual(["echo", "sum"]);
  c.ask("connectors.catalog");
  expect((await c.until((m) => m.type === "connectors.catalog.result")).data.templates.every((t: any) => t.verified === false)).toBe(true);

  c.ask("connectors.enable", { id: "c-fake", buddy: "beepo", enabled: true });
  await c.until((m) => m.type === "connectors.result" && m.data.connectors[0].buddies.includes("beepo"));
  c.ask("agent.send", { workspaceId: "beepo", engine: "claude", text: "use the connector", mode: "manual" });
  await c.until((m) => m.type === "agent.event" && m.data.workspaceId === "beepo" && m.data.event.kind === "done" && spawned.some((s) => s.cmd.includes("--mcp-config") && Object.keys(mcpOf(s.cmd)).includes("fake")));
  const withIt = spawned.filter((s) => s.cwd.endsWith("/buddies/beepo") && s.cmd.includes("--mcp-config")).at(-1)!;
  expect(Object.keys(mcpOf(withIt.cmd))).toEqual(["belay", "fake"]);

  c.ask("agent.send", { workspaceId: "beepo", engine: "claude", text: "again but bypass", mode: "bypassPermissions" });
  expect((await c.until((m) => m.type === "agent.refused" && m.data.workspaceId === "beepo")).data.why).toContain("Full access");

  // nothing the shell was told contains the secret
  expect(JSON.stringify(c.got)).not.toContain("never-show-this-9");
  expect(readFileSync(join(tmp, "state", "connectors.json"), "utf8")).not.toContain("never-show-this-9");
  c.close();
});


async function until(cond: () => boolean, ms = 3000) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); } }

test("a workspace's terminal layout is kept by belayd and comes back on request", async () => {
  const c = await connect();
  c.ask("terminal.layout.get", { workspaceId: "ws-layout" });
  await c.until((m) => m.type === "terminal.layout.result" && m.data.layout === null);
  c.ask("terminal.layout.set", { workspaceId: "ws-layout", layout: '{"tabs":[]}' });
  c.ask("terminal.layout.get", { workspaceId: "ws-layout" });
  await c.until((m) => m.type === "terminal.layout.result" && m.data.layout === '{"tabs":[]}');
  c.close();
});

test("T-24: an unaddressed room message with a level is routed (keywords when the model gives no usable answer), and says who and why", async () => {
  const c = await connect();
  c.ask("crew.buddy.create", { by: "you", spec: { name: "Fixer", sprite: "fig", job: "fixes bugs in code", autonomy: "ask" } });
  await c.until((m) => m.type === "crew.created");
  c.ask("room.create", { name: "Route", members: ["beepo", "fixer"] });
  const room = (await c.until((m) => m.type === "room.updated" && m.data.room.name === "Route")).data.room;
  c.ask("room.send", { roomId: room.id, text: "please fix the bug in the code", run, level: "ask" });
  const you = await c.until((m) => m.type === "room.message" && m.data.message.kind === "you" && m.data.message.text.includes("fix the bug"));
  expect(you.data.message.route).toMatchObject({ buddy: "fixer", by: "keywords" });
  expect(you.data.message.route.reason.length).toBeGreaterThan(0);
  const reply = await c.until((m) => m.type === "room.message" && m.data.message.kind === "buddy" && m.data.message.from === "fixer");
  expect(reply.data.message.text).toContain("done:");
  c.close();
});

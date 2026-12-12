// The API-key driver against a real local HTTP server that speaks the OpenAI chat protocol (no network, no real key).
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import { OpenAiAdapter } from "./openai";
import { classifyError } from "./errors";

const dirs: string[] = [];
const servers: { stop(force?: boolean): void }[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.stop(true); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-openai-")); dirs.push(d); return d; };

const sse = (...chunks: object[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200 });
const say = (text: string) => sse({ choices: [{ delta: { content: text } }] });

/** A fake server. `handler` sees each parsed request body and the auth header. */
function serve(handler: (body: any, auth: string | null, n: number) => Response | Promise<Response>) {
  let n = 0;
  const bodies: any[] = [];
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) { const body = await req.json(); bodies.push(body); return handler(body, req.headers.get("authorization"), ++n); } });
  servers.push(s);
  return { url: `http://127.0.0.1:${s.port}/v1`, bodies };
}

function rig(o: { baseUrl: string; apiKey?: string | null; historyDir?: string; resume?: string | null; cwd?: string }) {
  const events: AgentEvent[] = [];
  const a = new OpenAiAdapter({ engine: "p-test", baseUrl: o.baseUrl, apiKey: o.apiKey ?? null, model: "m", cwd: o.cwd ?? tmp(), sink: (e) => void events.push(e), historyDir: o.historyDir, resume: o.resume, system: "be brief" });
  return { a, events };
}

describe("history survives a restart", () => {
  test("a second adapter with the same session id sends the whole earlier conversation", async () => {
    const hist = tmp();
    const srv = serve((_b, _a, n) => say(n === 1 ? "Nice to meet you, Ada." : "You are Ada."));
    const one = rig({ baseUrl: srv.url, historyDir: hist });
    await one.a.prompt("My name is Ada.", {});
    const id = one.a.sessionId();
    one.a.close();
    expect(readdirSync(hist)).toEqual([`${id}.json`]);

    const two = rig({ baseUrl: srv.url, historyDir: hist, resume: id });
    expect(two.a.sessionId()).toBe(id);
    await two.a.prompt("What is my name?", {});
    const sent = srv.bodies[1].messages.map((m: any) => `${m.role}:${m.content}`);
    expect(sent).toEqual(["system:be brief", "user:My name is Ada.", "assistant:Nice to meet you, Ada.", "user:What is my name?"]);
    two.a.close();
  });

  test("session ids are unique per new chat and kept when resumed", () => {
    const a = rig({ baseUrl: "http://127.0.0.1:1/v1" }).a.sessionId();
    const b = rig({ baseUrl: "http://127.0.0.1:1/v1" }).a.sessionId();
    expect(a).not.toBe(b);
    expect(rig({ baseUrl: "http://127.0.0.1:1/v1", resume: "local-abc123" }).a.sessionId()).toBe("local-abc123");
  });

  test("the history file is 0600 and a corrupt or hostile id never throws or escapes the folder", async () => {
    const hist = tmp();
    const srv = serve(() => say("ok"));
    const r = rig({ baseUrl: srv.url, historyDir: hist });
    await r.a.prompt("hi", {});
    const f = join(hist, `${r.a.sessionId()}.json`);
    if (process.platform !== "win32") expect(statSync(f).mode & 0o777).toBe(0o600);
    writeFileSync(f, "{not json");
    const again = rig({ baseUrl: srv.url, historyDir: hist, resume: r.a.sessionId() });
    await again.a.prompt("hi", {});
    expect(srv.bodies.at(-1).messages.map((m: any) => m.role)).toEqual(["system", "user"]);
    const evil = rig({ baseUrl: srv.url, historyDir: hist, resume: "../../etc/passwd" });
    expect(evil.a.sessionId()).not.toContain("..");
    await evil.a.prompt("x", {});
    expect(existsSync(join(hist, "..", "..", "etc"))).toBe(false);
  });

  test("a resumed chat does not duplicate the system message", async () => {
    const hist = tmp();
    const srv = serve(() => say("ok"));
    const one = rig({ baseUrl: srv.url, historyDir: hist });
    await one.a.prompt("a", {});
    const two = rig({ baseUrl: srv.url, historyDir: hist, resume: one.a.sessionId() });
    await two.a.prompt("b", {});
    expect(srv.bodies[1].messages.filter((m: any) => m.role === "system").length).toBe(1);
  });
});

describe("typed errors from a real server", () => {
  const last = (e: AgentEvent[]) => e.at(-1) as any;
  test("401 is login", async () => {
    const srv = serve(() => new Response("bad key", { status: 401 }));
    const r = rig({ baseUrl: srv.url, apiKey: "sk-secret" });
    await r.a.prompt("hi", {});
    expect(last(r.events)).toMatchObject({ kind: "done", reason: "error", errorKind: "login" });
  });
  test("429 is usage-limit", async () => {
    const srv = serve(() => new Response("slow down", { status: 429 }));
    const r = rig({ baseUrl: srv.url });
    await r.a.prompt("hi", {});
    expect(last(r.events)).toMatchObject({ errorKind: "usage-limit" });
  });
  test("connection refused is not-started, with words a person can act on", async () => {
    const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    const url = `http://127.0.0.1:${s.port}/v1`;
    s.stop(true);
    const r = rig({ baseUrl: url });
    await r.a.prompt("hi", {});
    expect(last(r.events)).toMatchObject({ reason: "error", errorKind: "not-started" });
    expect(last(r.events).message).toMatch(/running|reach/i);
  });
  test("the key never appears in an error, even when the server echoes it", async () => {
    const srv = serve(() => new Response("Incorrect API key provided: sk-supersecret123", { status: 400 }));
    const r = rig({ baseUrl: srv.url, apiKey: "sk-supersecret123" });
    await r.a.prompt("hi", {});
    expect(JSON.stringify(r.events)).not.toContain("sk-supersecret123");
  });
  test("the key is sent as a bearer token and not written to the history file", async () => {
    const hist = tmp();
    let seen: string | null = null;
    const srv = serve((_b, auth) => { seen = auth; return say("ok"); });
    const r = rig({ baseUrl: srv.url, apiKey: "sk-abc", historyDir: hist });
    await r.a.prompt("hi", {});
    expect(seen).toBe("Bearer sk-abc");
    expect(readFileSync(join(hist, readdirSync(hist)[0]!), "utf8")).not.toContain("sk-abc");
  });
});

describe("the tool loop", () => {
  test("a tool call is run, its result goes back, and the model then answers", async () => {
    const cwd = tmp();
    writeFileSync(join(cwd, "note.txt"), "the secret word is plum");
    const srv = serve((body, _a, n) => n === 1
      ? sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read_file", arguments: '{"path":"note.txt"}' } }] } }] })
      : say(`It says: ${body.messages.at(-1).content}`));
    const r = rig({ baseUrl: srv.url, cwd });
    await r.a.prompt("read note.txt", {});
    expect(srv.bodies[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c1", content: "the secret word is plum" });
    expect(r.events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toContain("plum");
    expect(r.events.at(-1)).toMatchObject({ kind: "done", reason: "end" });
  });
});

describe("errors.ts", () => {
  test("a refused connection is not-started", () => {
    for (const t of ["Could not reach the model server. Is it running?", "connect ECONNREFUSED 127.0.0.1:11434", "Connection refused"]) expect(classifyError(t)).toBe("not-started");
  });
});

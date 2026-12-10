import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentEvent, ShellRequest } from "@belay/protocol";
import { OpenAiAdapter, confine, type BelayTools, type FetchLike } from "./agents/openai";
import { Providers, cleanBase } from "./providers/providers";

const tmp = () => mkdtempSync(join(tmpdir(), "belay-prov-"));
const sse = (...chunks: object[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
const words = (t: string) => ({ choices: [{ delta: { content: t } }] });
const call = (i: number, id: string, name: string, args: string) => ({ choices: [{ delta: { tool_calls: [{ index: i, id, function: { name, arguments: args } }] } }] });

describe("providers store", () => {
  test("addresses: local http is fine, a key never goes over plain http to another host", () => {
    expect(cleanBase("http://127.0.0.1:11434/v1/", false)).toEqual({ ok: true, value: "http://127.0.0.1:11434/v1" });
    expect(cleanBase("http://example.com/v1", true).ok).toBe(false);
    expect(cleanBase("https://api.example.com/v1", true).ok).toBe(true);
    expect(cleanBase("http://localhost:1234/v1", true).ok).toBe(true);
    for (const bad of ["ftp://x", "https://u:p@x.com/v1", "https://x.com/v1?key=1", "nope"]) expect(cleanBase(bad, false).ok).toBe(false);
  });
  test("add probes the models, keeps the key private, never returns it", async () => {
    const d = tmp();
    const seen: Record<string, string>[] = [];
    const f = async (_u: string, init: { headers: Record<string, string> }) => { seen.push(init.headers); return Response.json({ data: [{ id: "llama3" }, { id: "qwen" }] }); };
    const p = new Providers({ file: join(d, "p.json"), keyFile: join(d, "k.json"), fetch: f as never });
    const r = await p.add("My Server", "custom", "https://api.example.com/v1", "sk-secret-123");
    if (!r.ok) throw new Error(r.why);
    expect(r.value).toEqual(expect.objectContaining({ id: "p-my-server", models: ["llama3", "qwen"], hasKey: true }));
    expect(seen[0]!.authorization).toBe("Bearer sk-secret-123");
    expect(readFileSync(join(d, "p.json"), "utf8")).not.toContain("sk-secret");
    expect(JSON.stringify(p.list())).not.toContain("sk-secret");
    expect(statSync(join(d, "k.json")).mode & 0o777).toBe(0o600);
    expect(new Providers({ file: join(d, "p.json"), keyFile: join(d, "k.json") }).keyOf("p-my-server")).toBe("sk-secret-123");
    expect((await p.add("my server", "custom", "https://x.com/v1")).ok).toBe(false);
    expect(p.remove("p-my-server")).toBe(true);
    expect(p.keyOf("p-my-server")).toBeNull();
  });
  test("a server that does not answer, or answers oddly, is refused with a reason", async () => {
    const d = tmp();
    const mk = (f: unknown) => new Providers({ file: join(d, "p.json"), keyFile: join(d, "k.json"), fetch: f as never });
    expect((await mk(async () => { throw new Error("ECONNREFUSED"); }).add("a", "ollama")).ok).toBe(false);
    expect((await mk(async () => new Response("x", { status: 401 })).add("b", "custom", "https://x.com/v1", "k")).ok).toBe(false);
    expect((await mk(async () => Response.json({ hello: 1 })).add("c", "ollama")).ok).toBe(false);
    const ollamaShape = await mk(async () => Response.json({ models: [{ name: "gemma:2b" }] })).add("d", "ollama");
    expect(ollamaShape.ok && ollamaShape.value.models).toEqual(["gemma:2b"]);
  });
  test("protocol", () => {
    expect(ShellRequest.safeParse({ type: "providers.add", name: "x", kind: "ollama" }).success).toBe(true);
    expect(ShellRequest.safeParse({ type: "agent.send", workspaceId: "ws-1", engine: "p-ollama", text: "hi" }).success).toBe(true);
  });
});

describe("path confinement", () => {
  test("stays in the folder, refuses ../, absolute paths elsewhere, symlinks out, and .git", () => {
    const root = tmp(), outside = tmp();
    mkdirSync(join(root, "src"));
    writeFileSync(join(outside, "secret.txt"), "x");
    symlinkSync(outside, join(root, "link"));
    expect(confine(root, "src/a.ts")).toBe(join(realpathSyncOf(root), "src/a.ts"));
    expect(confine(root, "../x")).toBeNull();
    expect(confine(root, join(outside, "secret.txt"))).toBeNull();
    expect(confine(root, "link/secret.txt")).toBeNull();
    expect(confine(root, ".git/config")).toBeNull();
    expect(confine(root, "")).toBeNull();
    expect(confine(root, "new/dir/file.txt")).not.toBeNull();
  });
});
import { realpathSync } from "node:fs";
const realpathSyncOf = (p: string) => realpathSync(p);

describe("openai adapter", () => {
  const setup = (replies: (() => Response)[], extra: Partial<ConstructorParameters<typeof OpenAiAdapter>[0]> = {}) => {
    const cwd = tmp();
    const events: AgentEvent[] = [];
    const bodies: any[] = [];
    let i = 0;
    const fetch: FetchLike = async (_u, init) => { bodies.push(JSON.parse(init.body)); return replies[Math.min(i++, replies.length - 1)]!(); };
    const a = new OpenAiAdapter({ engine: "p-test", baseUrl: "http://127.0.0.1:1/v1", apiKey: "k", model: "m", cwd, sink: (e) => events.push(e), fetch, ...extra });
    return { a, cwd, events, bodies };
  };
  const text = (events: AgentEvent[]) => events.filter((e) => e.kind === "text").map((e: any) => e.text).join("");

  test("streams words and ends the turn; every event is valid protocol", async () => {
    const { a, events, bodies } = setup([() => sse(words("Hel"), words("lo"))]);
    await a.prompt("hi", {});
    expect(text(events)).toBe("Hello");
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
    for (const e of events) expect(AgentEvent.safeParse(e).success).toBe(true);
    expect(bodies[0].stream).toBe(true);
    expect(bodies[0].messages.at(-1)).toEqual({ role: "user", content: "hi" });
  });
  test("tool calls run and their results go back; reads work, the conversation is remembered", async () => {
    const { a, cwd, events, bodies } = setup([
      () => sse(call(0, "c1", "read_file", '{"path":"a.txt"'), call(0, "", "", ',}'.replace(",", ""))),
      () => sse(words("It says hello.")),
      () => sse(words("Yes.")),
    ]);
    writeFileSync(join(cwd, "a.txt"), "hello world");
    await a.prompt("what is in a.txt", {});
    expect(bodies[1].messages.at(-1)).toEqual({ role: "tool", tool_call_id: "c1", content: "hello world" });
    expect(events.some((e: any) => e.kind === "tool" && e.status === "done" && e.title === "Read a.txt")).toBe(true);
    await a.prompt("really?", {});
    expect(bodies[2].messages.filter((m: any) => m.role === "user").length).toBe(2);
  });
  test("a write asks first; Allow writes, Don't allow does not; read-only refuses; auto-edit skips the card", async () => {
    const run = async (mode: string, answer: string | null) => {
      const { a, cwd, events } = setup([() => sse(call(0, "w1", "write_file", JSON.stringify({ path: "out.txt", content: "data" }))), () => sse(words("done"))]);
      const p = a.prompt("write it", { mode });
      if (answer) {
        for (let i = 0; i < 50 && !events.some((e) => e.kind === "approval"); i++) await Bun.sleep(5);
        const ap: any = events.find((e) => e.kind === "approval");
        expect(ap.title).toContain("Create out.txt");
        expect(a.resolveApproval(ap.id, answer)).toBe(true);
      }
      await p;
      return { wrote: existsSync(join(cwd, "out.txt")), asked: events.some((e) => e.kind === "approval") };
    };
    expect(await run("ask", "allow")).toEqual({ wrote: true, asked: true });
    expect(await run("ask", "deny")).toEqual({ wrote: false, asked: true });
    expect(await run("read", null)).toEqual({ wrote: false, asked: false });
    expect(await run("auto-edit", null)).toEqual({ wrote: true, asked: false });
  });
  test("a path outside the folder is refused and nothing is written", async () => {
    const outside = join(tmp(), "evil.txt");
    const { a, events } = setup([() => sse(call(0, "w", "write_file", JSON.stringify({ path: outside, content: "x" }))), () => sse(words("ok"))]);
    await a.prompt("x", { mode: "auto-edit" });
    expect(existsSync(outside)).toBe(false);
    expect(events.some((e: any) => e.kind === "tool" && e.status === "failed")).toBe(true);
  });
  test("Belay's tools are offered and called; a failing one is a failed row, not a crash", async () => {
    const calls: string[] = [];
    const tools: BelayTools = { list: () => [{ name: "web_fetch", description: "d", inputSchema: { type: "object", properties: {} } }], invoke: async (n) => { calls.push(n); return { text: "page text", isError: false }; } };
    const { a, bodies, events } = setup([() => sse(call(0, "t1", "web_fetch", '{"url":"https://example.com"}')), () => sse(words("ok"))], { tools });
    await a.prompt("fetch", {});
    expect(calls).toEqual(["web_fetch"]);
    expect(bodies[0].tools.map((t: any) => t.function.name)).toEqual(["read_file", "list_dir", "write_file", "web_fetch"]);
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
  });
  test("a model without tool support still talks; bad key, missing model and a dead server end the turn with a reason", async () => {
    const t1 = setup([() => new Response('{"error":"this model does not support tools"}', { status: 400 }), () => sse(words("plain"))]);
    await t1.a.prompt("hi", {});
    expect(text(t1.events)).toBe("plain");
    expect(t1.bodies[1].tools).toBeUndefined();
    for (const [status, re] of [[401, /refused the key/], [404, /no model called/]] as const) {
      const t = setup([() => new Response("", { status })]);
      await t.a.prompt("hi", {});
      const done: any = t.events.at(-1);
      expect(done.reason).toBe("error");
      expect(done.message).toMatch(re);
    }
    const dead = setup([() => { throw new Error("ECONNREFUSED"); }]);
    await dead.a.prompt("hi", {});
    expect((dead.events.at(-1) as any).reason).toBe("error");
  });
  test("cancel ends the turn and refuses a waiting card; a loop of tool calls stops at the step limit", async () => {
    const { a, events } = setup([() => sse(call(0, "w1", "write_file", JSON.stringify({ path: "a.txt", content: "x" })))]);
    const p = a.prompt("write", {});
    for (let i = 0; i < 50 && !events.some((e) => e.kind === "approval"); i++) await Bun.sleep(5);
    a.cancel();
    await p;
    expect(events.some((e: any) => e.kind === "approval.resolved" && e.allowed === false)).toBe(true);
    const loop = setup([() => sse(call(0, "l", "list_dir", "{}"))], { maxSteps: 3 });
    await loop.a.prompt("go", {});
    expect(loop.bodies.length).toBe(3);
    expect(text(loop.events)).toContain("stopped here");
  });
  test("a long conversation is trimmed from the oldest exchange, never mid tool call", async () => {
    const big = "x".repeat(50_000);
    const { a, bodies } = setup([() => sse(words("a"))]);
    for (let i = 0; i < 5; i++) await a.prompt(big, {});
    const last = bodies.at(-1).messages;
    expect(last.at(-1).content).toBe(big);
    expect(JSON.stringify(last).length).toBeLessThan(200_000);
    expect(last.some((m: any) => m.role === "tool")).toBe(false);
  });
});

describe("against a real local server", () => {
  test("add, list models, chat with a tool round trip over real fetch and real streaming", async () => {
    let n = 0;
    const seenAuth: (string | null)[] = [];
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        seenAuth.push(req.headers.get("authorization"));
        if (u.pathname === "/v1/models") return Response.json({ data: [{ id: "tiny" }] });
        if (u.pathname === "/v1/chat/completions") {
          const first = n++ === 0;
          const enc = new TextEncoder();
          const chunks = first
            ? [{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "list_dir", arguments: "{}" } }] } }] }]
            : [{ choices: [{ delta: { content: "Found " } }] }, { choices: [{ delta: { content: "the files." } }] }];
          return new Response(new ReadableStream({
            async start(c) { for (const ch of chunks) { c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`)); await Bun.sleep(5); } c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); },
          }), { headers: { "content-type": "text/event-stream" } });
        }
        return new Response("no", { status: 404 });
      },
    });
    try {
      const d = tmp();
      const p = new Providers({ file: join(d, "p.json"), keyFile: join(d, "k.json") });
      const added = await p.add("Local Test", "custom", `http://127.0.0.1:${server.port}/v1`, "local-key");
      if (!added.ok) throw new Error(added.why);
      expect(added.value.models).toEqual(["tiny"]);
      const cwd = tmp();
      writeFileSync(join(cwd, "readme.md"), "x");
      const events: AgentEvent[] = [];
      const a = new OpenAiAdapter({ engine: "p-local-test", baseUrl: added.value.baseUrl, apiKey: p.keyOf(added.value.id), model: "tiny", cwd, sink: (e) => events.push(e) });
      await a.prompt("list the files", {});
      expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("Found the files.");
      expect(events.some((e: any) => e.kind === "tool" && e.status === "done" && e.detail?.includes("readme.md"))).toBe(true);
      expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
      expect(seenAuth.every((h) => h === "Bearer local-key")).toBe(true);
    } finally { server.stop(true); }
  });
});

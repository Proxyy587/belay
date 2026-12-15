// Provider setup failure modes against real servers on 127.0.0.1: no key where one is needed, a wrong key, a server with no models,
// a slow body, a redirect, and the test call when the model list never arrives.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderSetup } from "@belay/protocol";
import type { Adapter } from "../agents/process";
import { runTest } from "../engines/testcall";
import { buildSetup } from "../engines/setup";
import { Providers } from "./providers";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
  const u = new URL(req.url);
  const auth = req.headers.get("authorization");
  if (u.pathname === "/keyed/v1/models") return auth === "Bearer right" ? Response.json({ data: [{ id: "m1" }] }) : new Response("no", { status: 401 });
  if (u.pathname === "/empty/v1/models") return Response.json({ data: [] });
  if (u.pathname === "/html/v1/models") return new Response("<html>login</html>", { headers: { "content-type": "text/html" } });
  if (u.pathname === "/redir/v1/models") return Response.redirect("http://127.0.0.1:1/steal", 302);
  if (u.pathname === "/slowbody/v1/models") return new Response(new ReadableStream({ async start(c) { c.enqueue(new TextEncoder().encode('{"data":[')); await sleep(2000); c.close(); } }));
  return new Response("?", { status: 404 });
} });
afterAll(() => server.stop(true));
const at = (p: string) => `http://127.0.0.1:${server.port}/${p}/v1`;
const make = () => { const d = mkdtempSync(join(tmpdir(), "belay-provf-")); return new Providers({ file: join(d, "p.json"), keyFile: join(d, "k.json") }); };

describe("provider add", () => {
  test("a missing key and a wrong key are told apart, and neither echoes the key", async () => {
    const p = make();
    const none = await p.add("keyed", "custom", at("keyed"));
    expect(none).toMatchObject({ ok: false });
    expect((none as any).why).toMatch(/needs an api key/i);
    const wrong = await p.add("keyed", "custom", at("keyed"), "sk-wrong-123");
    expect((wrong as any).why).toMatch(/refused the key/i);
    expect(JSON.stringify(wrong)).not.toContain("sk-wrong-123");
    expect((await p.add("keyed", "custom", at("keyed"), "right")).ok).toBe(true);
  });

  test("a server that lists no models is refused with what to do", async () => {
    const r = await make().add("empty", "custom", at("empty"));
    expect(r).toMatchObject({ ok: false });
    expect((r as any).why).toMatch(/no models/i);
  });

  test("a login page, a redirect and a body that never finishes each end in a sentence, fast", async () => {
    const p = make();
    expect((await p.add("html", "custom", at("html")) as any).why).toMatch(/did not list models/);
    const t0 = Date.now();
    expect((await p.add("redir", "custom", at("redir")) as any).why).toMatch(/redirect|did not list|answered/i);
    expect(Date.now() - t0).toBeLessThan(3000);
    const slow = await new Providers({ file: join(mkdtempSync(join(tmpdir(), "belay-provf-")), "p.json"), keyFile: join(tmpdir(), "k-unused.json"), fetch: (u, i) => fetch(u, { ...i }) }).probe(at("slowbody"), null, 300);
    expect(slow).toMatchObject({ ok: false });
    expect((slow as any).why).toMatch(/too long/);
  });
});

describe("setup rows", () => {
  test("an api row whose key is refused tells the person how to fix it, without a command that does not exist", async () => {
    const rows = await buildSetup({
      engines: async () => [], custom: () => [], resolveCommand: () => null,
      providers: () => [{ id: "p-k", name: "k", baseUrl: at("keyed"), models: [], hasKey: true, checkedAt: "" }],
      probe: async () => ({ ok: false, why: "the endpoint refused the key" }),
    });
    expect(rows[0]!.state).toBe("needs-signin");
    expect(rows[0]!.detail).toMatch(/remove it and add it again/i);
  });
});

describe("test call", () => {
  const s = (): ProviderSetup => ({ id: "p-x", kind: "api-key", name: "x", state: "ready", version: null, path: null, install: null, signin: null, detail: null });
  const ok = (): Adapter => ({ sessionId: () => null, async prompt() { sink!({ kind: "text", text: "OK" }); sink!({ kind: "done", reason: "end", message: null }); }, cancel() {}, resolveApproval: () => false, close() {} });
  let sink: ((e: any) => void) | null = null;

  test("a model list that never arrives does not hold the test hostage", async () => {
    const t0 = Date.now();
    const r = await runTest("p-x", { setup: async () => [s()], models: () => new Promise(() => {}), adapter: (_s, _m, k) => { sink = k; return ok(); }, timeoutMs: 400 });
    expect(r.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

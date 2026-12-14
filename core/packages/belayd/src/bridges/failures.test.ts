// Bridge failure modes against real HTTP servers on 127.0.0.1: a server that never answers, a revoked token, a repeating error,
// ids that are not ids, and "on" with no token. Each must end in a plain sentence in the state, never a hang or a flood.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridges } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-bridge-fail-")));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000) { const t = Date.now(); while (!f() && Date.now() - t < ms) await sleep(15); return f(); }

let hang: ReturnType<typeof Bun.serve>;
let revoked: ReturnType<typeof Bun.serve>;
let flaky: ReturnType<typeof Bun.serve>;
let flakyCalls = 0;
const ctl = new AbortController();

beforeAll(() => {
  hang = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async () => { await new Promise((r) => ctl.signal.addEventListener("abort", r)); return new Response("late"); } });
  revoked = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => {
    const m = /\/(\w+)$/.exec(new URL(req.url).pathname)![1];
    if (m === "getMe") return Response.json({ ok: true, result: { username: "b" } });
    return Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
  } });
  flaky = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => {
    const m = /\/(\w+)$/.exec(new URL(req.url).pathname)![1];
    if (m === "getMe") return Response.json({ ok: true, result: { username: "b" } });
    flakyCalls++;
    return Response.json({ ok: false, description: "Bad Gateway" }, { status: 502 });
  } });
});
afterAll(() => { ctl.abort(); hang.stop(true); revoked.stop(true); flaky.stop(true); });

const make = (apiBase: string, extra: object = {}) => new Bridges({ file: join(tmp, `b-${Math.random()}.json`), answer: () => ({ ok: true, why: null }), status: () => "ok", changed: () => {}, apiBase: { telegram: apiBase }, pollSeconds: 1, ...extra });

test("a server that never answers ends in a readable error instead of a hang", async () => {
  const b = make(`http://127.0.0.1:${hang.port}`, { timeoutMs: 150 });
  b.configure("telegram", true, "111111:AAAA-token-value", ["42"]);
  expect(await until(() => !!b.state().bridges.find((r) => r.kind === "telegram")!.error)).toBe(true);
  const row = b.state().bridges.find((r) => r.kind === "telegram")!;
  expect(row.running).toBe(false);
  expect(row.error).toMatch(/did not answer|too long|reach/i);
  expect(row.error).not.toContain("AAAA-token-value");
  b.close();
});

test("a token that is revoked while running is shown as an error and the bridge stops retrying", async () => {
  const b = make(`http://127.0.0.1:${revoked.port}`);
  b.configure("telegram", true, "111111:AAAA-token-value", ["42"]);
  expect(await until(() => !!b.state().bridges.find((r) => r.kind === "telegram")!.error)).toBe(true);
  const row = b.state().bridges.find((r) => r.kind === "telegram")!;
  expect(row.error).toContain("refused the token");
  expect(row.running).toBe(false);
  b.close();
});

test("the same error repeated is one log line with a count, not fifty", async () => {
  flakyCalls = 0;
  const b = make(`http://127.0.0.1:${flaky.port}`);
  b.configure("telegram", true, "111111:AAAA-token-value", ["42"]);
  await until(() => flakyCalls >= 3, 6000);
  const errs = b.state().log.filter((l) => l.what === "error");
  expect(errs.length).toBeLessThanOrEqual(2);
  b.close();
});

test("ids that are not ids are refused in words, not saved", () => {
  const b = make("http://127.0.0.1:1");
  b.configure("telegram", false, undefined, ["@bob", "42"]);
  expect(b.state().bridges.find((r) => r.kind === "telegram")!.allow).toEqual(["42"]);
  expect(b.state().log.some((l) => l.what === "refused" && /@bob/.test(l.note))).toBe(true);
});

test("on with no token says it needs a token", () => {
  const b = make("http://127.0.0.1:1");
  b.configure("slack", true, undefined, []);
  const row = b.state().bridges.find((r) => r.kind === "slack")!;
  expect(row.enabled).toBe(true);
  expect(row.error).toMatch(/token/i);
});

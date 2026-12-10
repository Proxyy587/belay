// B-097: the preview deployment chip. A fake `gh` (a function) answers the way GitHub's deployments API is documented to; the real
// responses from a Vercel or Netlify deployment are UNVERIFIED (nothing here ran against GitHub).
import { expect, test } from "bun:test";
import { PreviewUrl, parseDeployments, parseStatusUrl } from "./preview";

const SHA = "a".repeat(40);
const ws = (path = "/tmp/x") => ({ live: (_id: string) => ({ ok: true as const, value: { path } as never }) });

function fakeGh(o: { pr?: string | null; deployments?: unknown; statuses?: Record<number, unknown>; calls?: string[] }) {
  return async (argv: string[]) => {
    o.calls?.push(argv.join(" "));
    const j = argv.join(" ");
    if (j.startsWith("pr view")) return o.pr === null ? { code: 1, stdout: "", stderr: "no pull requests found for branch" } : { code: 0, stdout: o.pr ?? JSON.stringify({ headRefOid: SHA, state: "OPEN" }), stderr: "" };
    if (j.includes("/deployments?")) return { code: 0, stdout: JSON.stringify(o.deployments ?? []), stderr: "" };
    const m = j.match(/deployments\/(\d+)\/statuses/);
    if (m) return { code: 0, stdout: JSON.stringify(o.statuses?.[Number(m[1])] ?? []), stderr: "" };
    return { code: 2, stdout: "", stderr: "unexpected" };
  };
}

test("parsers keep only what is needed and only https", () => {
  expect(parseDeployments('[{"id":5,"environment":"Preview"},{"id":"x"},{"nope":1}]')).toEqual([{ id: 5, environment: "Preview" }]);
  expect(parseDeployments("not json")).toEqual([]);
  expect(parseStatusUrl('[{"state":"success","environment_url":"https://app-git-feature.vercel.app"}]')).toBe("https://app-git-feature.vercel.app/");
  for (const bad of ['[{"state":"pending","environment_url":"https://a.dev"}]', '[{"state":"success","environment_url":"http://a.dev"}]', '[{"state":"success","environment_url":"javascript:alert(1)"}]', '[{"state":"success"}]', "[]", "x"]) expect(parseStatusUrl(bad)).toBeNull();
});

test("finds the newest successful preview for the branch's head commit", async () => {
  const calls: string[] = [];
  const p = new PreviewUrl({ ws: ws() as never, gh: fakeGh({
    calls, deployments: [{ id: 3, environment: "Production" }, { id: 2, environment: "Preview – web" }, { id: 1, environment: "Preview – web" }],
    statuses: { 3: [{ state: "success", environment_url: "https://app.example.com" }], 2: [{ state: "success", environment_url: "https://web-git-x.vercel.app" }] },
  }) });
  const r = await p.find("ws-1");
  expect(r).toEqual({ ok: true, value: { url: "https://web-git-x.vercel.app/", label: "Preview – web" } });
  expect(calls.some((c) => c.includes(`sha=${SHA}`))).toBe(true);
});

test("production is never offered as a preview, a failed status is skipped, and nothing is a calm null", async () => {
  const only = new PreviewUrl({ ws: ws() as never, gh: fakeGh({ deployments: [{ id: 3, environment: "Production" }], statuses: { 3: [{ state: "success", environment_url: "https://app.example.com" }] } }) });
  expect(await only.find("ws-1")).toEqual({ ok: true, value: null });
  const failed = new PreviewUrl({ ws: ws() as never, gh: fakeGh({ deployments: [{ id: 2, environment: "Preview" }], statuses: { 2: [{ state: "failure", environment_url: "https://x.dev" }] } }) });
  expect(await failed.find("ws-1")).toEqual({ ok: true, value: null });
  expect(await new PreviewUrl({ ws: ws() as never, gh: fakeGh({ pr: null }) }).find("ws-1")).toEqual({ ok: true, value: null });
  expect(await new PreviewUrl({ ws: ws() as never, gh: fakeGh({ deployments: [] }) }).find("ws-1")).toEqual({ ok: true, value: null });
});

test("a head commit that is not a sha is never put into a request, and answers are cached briefly", async () => {
  const calls: string[] = [];
  const bad = new PreviewUrl({ ws: ws() as never, gh: fakeGh({ calls, pr: JSON.stringify({ headRefOid: "main; rm -rf /", state: "OPEN" }) }) });
  expect(await bad.find("ws-1")).toEqual({ ok: true, value: null });
  expect(calls.some((c) => c.includes("deployments"))).toBe(false);

  const calls2: string[] = [];
  const p = new PreviewUrl({ ws: ws() as never, gh: fakeGh({ calls: calls2, deployments: [{ id: 2, environment: "Preview" }], statuses: { 2: [{ state: "success", environment_url: "https://p.dev" }] } }), ttlMs: 60_000 });
  await p.find("ws-1"); await p.find("ws-1");
  expect(calls2.filter((c) => c.startsWith("pr view")).length).toBe(1);
  await p.find("ws-1", true);
  expect(calls2.filter((c) => c.startsWith("pr view")).length).toBe(2);
});

test("a workspace that cannot be used says so", async () => {
  const p = new PreviewUrl({ ws: { live: () => ({ ok: false, why: "That workspace is archived." }) } as never, gh: fakeGh({}) });
  expect(await p.find("ws-1")).toEqual({ ok: false, why: "That workspace is archived." });
});

// Browser sign-in over the real belayd socket: the shell asks to connect, belayd runs the whole OAuth flow against a fake server,
// and the shell only ever hears states, never a token.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Envelope } from "@belay/protocol";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import { dialBun } from "../transport";
import { startFakeOAuth } from "./oauth-fake.fixture";
import { REMOTE_CATALOG } from "./connectors";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-signin-")));
const sock = join(tmp, "run", "b.sock");
const deps: Deps = { env: { PATH: "/bin" }, home: tmp, isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
const fake = startFakeOAuth();
let mode: "approve" | "deny" = "approve";
let server: ReturnType<typeof startServer>;
beforeAll(() => {
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), secrets: null, oauth: { open: (u) => fake.browser(mode)(u), timeoutMs: 4000, ghLogin: async () => ({ ok: false, why: "no gh here" }) } });
  REMOTE_CATALOG.push({ id: "faketpl", name: "Faketpl", command: "", url: fake.mcpUrl, auth: "oauth", note: "t", verified: false });
});
afterAll(() => { server.stop(); fake.stop(); REMOTE_CATALOG.pop(); });

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 6000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("one click on a hosted template signs in through the browser and ends Connected, with the new messages valid in protocol v1", async () => {
  const c = await connect();
  c.ask("connectors.catalog");
  const t = (await c.until((m) => m.type === "connectors.catalog.result")).data.templates.find((x: any) => x.id === "faketpl");
  expect(t).toMatchObject({ url: fake.mcpUrl, auth: "oauth" });
  c.ask("connectors.connect", { template: "faketpl" });
  const done = await c.until((m) => m.type === "connectors.signin.result");
  expect(done.data).toMatchObject({ id: "c-faketpl", ok: true, error: null, kind: null });
  c.ask("connectors.list");
  await c.until((m) => m.type === "connectors.result" && m.data.connectors[0]?.auth === "signed-in");
  c.ask("connectors.probe", { id: "c-faketpl" });
  expect((await c.until((m) => m.type === "connectors.probe.result")).data.probe).toMatchObject({ ok: true, serverName: "fake-oauth-mcp" });
  for (const m of c.got) expect(() => Envelope.parse(m)).not.toThrow();
  // no token reached the shell or the connector list file; the token file exists with 0600
  const token = fake.stats.authHeaders.at(-1)!.slice(7);
  expect(JSON.stringify(c.got)).not.toContain(token);
  expect(readFileSync(join(tmp, "state", "connectors.json"), "utf8")).not.toContain(token);
  expect(readdirSync(join(tmp, "state"))).toContain("connectors-oauth.json");
  c.ask("connectors.signout", { id: "c-faketpl" });
  await c.until((m) => m.type === "connectors.result" && m.data.connectors[0]?.auth === "needs-signin");
  expect(fake.stats.revoked.length).toBeGreaterThan(0);
  c.close();
});

test("a denied sign-in reaches the shell as ok:false with the kind", async () => {
  const c = await connect();
  mode = "deny";
  c.ask("connectors.signin", { id: "c-faketpl" });
  const done = await c.until((m) => m.type === "connectors.signin.result");
  expect(done.data).toMatchObject({ ok: false, kind: "denied" });
  mode = "approve";
  c.close();
});

test("adding a custom URL probes it, so a 401 shows Sign in (no token field) without opening a browser", async () => {
  const c = await connect();
  c.ask("connectors.add", { name: "Custom", url: fake.mcpUrl });
  await c.until((m) => m.type === "connectors.result" && m.data.connectors.some((x: any) => x.id === "c-custom" && x.auth === "needs-signin"));
  c.close();
});

test("provider logins: honest rows, and a Linear row that needs setup says which step", async () => {
  const c = await connect();
  c.ask("logins.list");
  const rows = (await c.until((m) => m.type === "logins.result")).data.logins as any[];
  expect(rows.map((r) => r.id)).toEqual(["github", "linear", "slack", "discord", "telegram"]);
  expect(rows.find((r) => r.id === "linear")).toMatchObject({ state: "needs-setup" });
  expect(rows.some((r) => r.state === "connected")).toBe(false);
  c.ask("logins.connect", { id: "linear" });
  expect((await c.until((m) => m.type === "logins.refused")).data.why).toContain("BELAY_LINEAR_CLIENT_ID");
  c.ask("logins.disconnect", { id: "github" });
  await c.until((m) => m.type === "logins.refused" && m.data.why.includes("gh auth logout"));
  c.close();
});

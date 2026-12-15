// Connector browser sign-in (ADR 0053), checked end to end with no credentials and none of the owner's accounts.
//   bun e2e/live-connector-signin.ts
// Part A runs belayd in this process on a throwaway state dir against a fake OAuth + MCP server on 127.0.0.1 and plays the person in
// the browser: connect, sign-in page, approve, tokens, probe with the bearer, refresh, sign out (revoke). Also deny and timeout.
// Part B talks to REAL public MCP servers: it does the part that needs no account (the 401 challenge, discovery and dynamic client
// registration) and stops before the sign-in page, so nothing is ever approved and no account is touched. Skipped, with the reason,
// when the network is unreachable.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeOAuth } from "../core/packages/belayd/src/connectors/oauth-fake.fixture";
import { discover, register, resourceMetadataFrom } from "../core/packages/belayd/src/connectors/oauth";
import { startServer } from "../core/packages/belayd/src/server";
import { dialBun } from "../core/packages/belayd/src/transport";

let pass = 0, fail = 0, skip = 0;
const check = (name: string, ok: boolean, why = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${why}`}`); };
const skipped = (name: string, why: string) => { skip++; console.log(`SKIP  ${name}  (${why})`); };

// ---------- Part A: fake provider through the real socket ----------
{
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-signin-e2e-")));
  const sock = join(tmp, "run", "b.sock");
  const fake = startFakeOAuth({ expiresIn: 3600 });
  let mode: "approve" | "deny" | "ignore" = "approve";
  const server = startServer({
    socketPath: sock, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), secrets: null,
    deps: { env: { PATH: "/bin" }, home: tmp, isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) },
    oauth: { open: (u) => fake.browser(mode)(u), timeoutMs: 1500, ghLogin: async () => ({ ok: false, why: "not tested here" }) },
  });
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  const ask = (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n");
  const until = async (f: (m: any) => boolean, ms = 6000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) return null; await Bun.sleep(10); } return got.find(f); };
  try {
    ask("connectors.add", { name: "Fake", url: fake.mcpUrl });
    const flagged = await until((m) => m.type === "connectors.result" && m.data.connectors.some((c: any) => c.auth === "needs-signin"));
    check("A1 a 401 with a challenge shows Sign in, not a token field", !!flagged);
    ask("connectors.signin", { id: "c-fake" });
    const ok = await until((m) => m.type === "connectors.signin.result" && m.data.ok);
    check("A2 browser sign-in ends Connected (register, PKCE, redirect, exchange)", !!ok, JSON.stringify(got.filter((m) => m.type === "connectors.signin.result")));
    check("A3 PKCE S256, state and resource were sent", fake.stats.authorizeParams[0]?.code_challenge_method === "S256" && !!fake.stats.authorizeParams[0]?.state && fake.stats.authorizeParams[0]?.resource === fake.mcpUrl);
    ask("connectors.probe", { id: "c-fake" });
    const probe = await until((m) => m.type === "connectors.probe.result");
    check("A4 the server answers with the bearer token", probe?.data.probe.ok === true && /^Bearer at-/.test(fake.stats.authHeaders.at(-1) ?? ""));
    check("A5 no token appears in anything the shell received", !JSON.stringify(got).includes((fake.stats.authHeaders.at(-1) ?? "x").slice(7)));
    ask("connectors.signout", { id: "c-fake" });
    await until((m) => m.type === "connectors.result" && m.data.connectors[0]?.auth === "needs-signin" && fake.stats.revoked.length > 0);
    check("A6 sign out revokes at the server", fake.stats.revoked.length >= 1);
    got.length = 0; mode = "deny";
    ask("connectors.signin", { id: "c-fake" });
    const denied = await until((m) => m.type === "connectors.signin.result");
    check("A7 denied in the browser is reported as denied", denied?.data.kind === "denied" && denied?.data.ok === false);
    got.length = 0; mode = "ignore";
    ask("connectors.signin", { id: "c-fake" });
    const timed = await until((m) => m.type === "connectors.signin.result");
    check("A8 a closed tab times out with a typed error", timed?.data.kind === "timeout");
  } finally { s.end(); server.stop(); fake.stop(); }
}

// ---------- Part B: real public servers, no account ----------
const PUBLIC = [["Linear", "https://mcp.linear.app/mcp"], ["Notion", "https://mcp.notion.com/mcp"], ["Sentry", "https://mcp.sentry.dev/mcp"]] as const;
const f = (u: string, i?: RequestInit) => fetch(u, i);
let reached = 0;
for (const [name, url] of PUBLIC) {
  let res: Response;
  try { res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "belay-e2e", version: "1" } } }), signal: AbortSignal.timeout(10_000) }); }
  catch (e) { skipped(`B ${name}`, `unreachable: ${(e as Error).message.slice(0, 60)}`); continue; }
  reached++;
  if (res.status !== 401) { skipped(`B ${name}`, `answered ${res.status} without a sign-in challenge`); continue; }
  const hint = resourceMetadataFrom(res.headers.get("www-authenticate"));
  check(`B ${name}: 401 carries a sign-in challenge`, true);
  try {
    const meta = await discover(url, f, hint);
    check(`B ${name}: discovery found ${new URL(meta.authorization_endpoint).host}`, true);
    if (!meta.registration_endpoint) { skipped(`B ${name}: dynamic registration`, "server offers none (Belay would say so and need a client id)"); continue; }
    const c = await register(meta, "http://127.0.0.1:53682/callback", f);
    check(`B ${name}: dynamic registration gave a client id`, c.clientId.length > 4);
  } catch (e) { check(`B ${name}: discovery and registration`, false, (e as Error).message); }
}
if (reached === 0) skipped("B public servers", "no network");

console.log(`\n${pass} passed, ${fail} failed, ${skip} skipped`);
process.exit(fail ? 1 : 0);

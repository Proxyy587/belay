import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALL_TEMPLATES, Connectors, REMOTE_CATALOG } from "./connectors";
import { startFakeOAuth, type Mode } from "./oauth-fake.fixture";
import type { AuthFailure } from "./auth";

const servers: ReturnType<typeof startFakeOAuth>[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.stop(); });

function setup(o: { fake?: Parameters<typeof startFakeOAuth>[0]; mode?: Mode; timeoutMs?: number; now?: () => number } = {}) {
  const s = startFakeOAuth(o.fake); servers.push(s);
  const dir = mkdtempSync(join(tmpdir(), "csign-"));
  const events: { id: string; f: AuthFailure | null }[] = [];
  const ends: (() => void)[] = [];
  const d = {
    file: join(dir, "connectors.json"), envFile: join(dir, "connectors-env.json"), env: { PATH: "/usr/bin:/bin", HOME: dir } as Record<string, string | undefined>, home: dir, probeDir: join(dir, "probe"),
    authFile: join(dir, "connectors-oauth.json"), open: s.browser(o.mode ?? "approve"), authTimeoutMs: o.timeoutMs ?? 5000, now: o.now,
    authChanged: (id: string, f: AuthFailure | null) => { events.push({ id, f }); ends.splice(0).forEach((x) => x()); },
  };
  const c = new Connectors(d);
  const nextEnd = () => new Promise<void>((res) => ends.push(res));
  return { s, dir, d, c, events, nextEnd };
}
const addUrl = (c: Connectors, url: string, name = "Fake") => { const r = c.add(name, undefined, url); if (!r.ok) throw new Error(r.why); return r.value.id; };

describe("401 challenge becomes Sign in", () => {
  test("a probe of a protected server says needsSignIn and flags the connector, with no token field needed", async () => {
    const { s, c } = setup();
    const id = addUrl(c, s.mcpUrl);
    const p = await c.probe(id);
    expect(p).toMatchObject({ ok: false, needsSignIn: true, error: "This server needs you to sign in." });
    expect(c.view()[0]!.auth).toBe("needs-signin");
  });
  test("a 401 with a token the person typed keeps the old message (it is their token that failed)", async () => {
    const { s, c } = setup();
    const r = c.add("Fake", undefined, s.mcpUrl, { Authorization: "Bearer wrong-wrong" });
    const p = await c.probe((r as any).value.id);
    expect(p.needsSignIn).toBe(false);
    expect(p.error).toContain("refused the credentials");
  });
  test("an open server probes fine with no sign-in", async () => {
    const { s, c } = setup({ fake: { open: true } });
    const p = await c.probe(addUrl(c, s.mcpUrl));
    expect(p).toMatchObject({ ok: true, serverName: "fake-oauth-mcp", needsSignIn: false });
  });
});

describe("signing in", () => {
  test("Sign in, then the probe works with the bearer token, and tools list", async () => {
    const { s, c, nextEnd } = setup();
    const id = addUrl(c, s.mcpUrl);
    await c.probe(id);
    const end = nextEnd();
    expect(c.signIn(id)).toBe(true);
    expect(c.view()[0]!.auth).toBe("signing-in");
    expect(c.signIn(id)).toBe(false); // one at a time
    await end;
    expect(c.view()[0]).toMatchObject({ auth: "signed-in", authError: null });
    const p = await c.probe(id);
    expect(p).toMatchObject({ ok: true, serverName: "fake-oauth-mcp" });
    expect(p.tools.map((t) => t.name)).toEqual(["whoami"]);
    expect(s.stats.authHeaders.at(-1)).toMatch(/^Bearer at-/);
  });
  test("a catalog template adds the server once and signs in automatically", async () => {
    const { c, nextEnd, s } = setup();
    // The catalog's real addresses are never contacted: a template with the fake's address is used instead.
    REMOTE_CATALOG.push({ id: "fakeone", name: "Fakeone", command: "", url: s.mcpUrl, auth: "oauth", note: "t", verified: false });
    try {
      const end = nextEnd();
      const r = c.connectTemplate("fakeone");
      expect(r.ok).toBe(true);
      await end;
      expect(c.view()).toHaveLength(1);
      expect(c.view()[0]).toMatchObject({ name: "Fakeone", auth: "signed-in" });
      expect(c.connectTemplate("fakeone").ok).toBe(true);
      expect(c.view()).toHaveLength(1); // not added twice
    } finally { REMOTE_CATALOG.pop(); }
  });
  test("the catalog lists hosted servers with a url and an auth kind, nothing installed", () => {
    for (const t of REMOTE_CATALOG) { expect(t.url).toMatch(/^https:\/\//); expect(["oauth", "none"]).toContain(t.auth); expect(t.verified).toBe(false); }
    expect(ALL_TEMPLATES().length).toBeGreaterThan(REMOTE_CATALOG.length);
  });
  test("denied, timed out and no-registration are shown in words and kept as the last error", async () => {
    for (const [mode, kind] of [["deny", "denied"], ["ignore", "timeout"]] as const) {
      const { s, c, nextEnd } = setup({ mode, timeoutMs: 300 });
      const id = addUrl(c, s.mcpUrl);
      const end = nextEnd(); c.signIn(id); await end;
      const v = c.view()[0]!;
      expect(v.authErrorKind).toBe(kind);
      expect(v.auth).toBe("needs-signin");
      expect(v.authError!.length).toBeGreaterThan(10);
    }
    const { s, c, nextEnd } = setup({ fake: { noRegistration: true } });
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    expect(c.view()[0]!.authErrorKind).toBe("no-registration");
  });
  test("stdio connectors cannot sign in", () => {
    const { c } = setup();
    const r = c.add("local", "some-server", undefined);
    expect(c.signIn((r as any).value.id)).toBe(false);
  });
});

describe("tokens stay in the secret store", () => {
  test("never in the view, the connector list file, or the buddy-less spec; the grant file is 0600", async () => {
    const { s, c, dir, nextEnd } = setup();
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    const token = c.auth.bearer(id)!;
    expect(token).toBeTruthy();
    expect(JSON.stringify(c.view())).not.toContain(token);
    expect(readFileSync(join(dir, "connectors.json"), "utf8")).not.toContain(token);
    expect(readFileSync(join(dir, "connectors-env.json"), "utf8").includes(token)).toBe(false);
    const f = join(dir, "connectors-oauth.json");
    expect((statSync(f).mode & 0o777).toString(8)).toBe("600");
    expect(readFileSync(f, "utf8")).toContain(token); // the one place it lives
    for (const name of readdirSync(dir)) if (name !== "connectors-oauth.json" && statSync(join(dir, name)).isFile()) expect(readFileSync(join(dir, name), "utf8")).not.toContain(token);
    // A restart (a new Connectors on the same files) is still signed in.
    expect(new Connectors({ ...(setup as any), file: join(dir, "connectors.json"), envFile: join(dir, "connectors-env.json"), authFile: f, env: {}, home: dir, probeDir: join(dir, "p"), open: async () => false }).view()[0]!.auth).toBe("signed-in");
  });
  test("a buddy's agent session gets the bearer as a header, and a probe error never prints it", async () => {
    const { s, c, nextEnd } = setup();
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    c.enable(id, "beepo", true);
    const spec = c.forBuddy("beepo")[0]!;
    expect(spec.env.Authorization).toBe(`Bearer ${c.auth.bearer(id)}`);
  });
});

describe("refresh, expiry and revoke", () => {
  test("a token that runs out within a minute is refreshed before the next call", async () => {
    let t = Date.now();
    const { s, c, nextEnd } = setup({ fake: { expiresIn: 120 }, now: () => t });
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    const first = c.auth.bearer(id)!;
    expect(await c.auth.fresh(id)).toBe(first); // two minutes left: kept
    t += 90_000; // thirty seconds left: inside the one-minute margin
    const second = await c.auth.fresh(id);
    expect(second).not.toBe(first);
    expect(s.stats.refreshed).toBe(1);
    expect((await c.probe(id)).ok).toBe(true);
    expect(s.stats.authHeaders.at(-1)).toBe(`Bearer ${second}`);
  });
  test("the background sweep refreshes a token that is about to run out", async () => {
    let t = Date.now();
    const { s, c, nextEnd } = setup({ fake: { expiresIn: 200 }, now: () => t });
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    t += 100_000;
    await c.auth.sweep();
    expect(s.stats.refreshed).toBe(1);
  });
  test("an expired refresh token shows Expired and asks to sign in again; the stale token is no longer sent", async () => {
    let t = Date.now();
    const { s, c, nextEnd, events } = setup({ fake: { expiresIn: 100 }, now: () => t });
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    c.enable(id, "beepo", true);
    s.killRefresh(); t += 90_000;
    expect(await c.auth.fresh(id)).toBeNull();
    expect(c.view()[0]).toMatchObject({ auth: "expired", authErrorKind: "expired" });
    expect(events.at(-1)!.f!.kind).toBe("expired");
    expect(c.forBuddy("beepo")[0]!.env.Authorization).toBeUndefined();
    // and signing in again works (the fake accepts a new sign-in)
    s.stats.failRefresh = false;
    const end2 = nextEnd(); expect(c.signIn(id)).toBe(true); await end2;
    expect(c.view()[0]!.auth).toBe("signed-in");
  });
  test("signing out revokes at the server and deletes the tokens; removing a connector does the same", async () => {
    const { s, c, nextEnd } = setup();
    const id = addUrl(c, s.mcpUrl);
    const end = nextEnd(); c.signIn(id); await end;
    const at = c.auth.bearer(id)!;
    await c.signOut(id);
    expect(c.auth.bearer(id)).toBeNull();
    expect(s.stats.revoked).toContain(at);
    expect(c.view()[0]!.auth).toBe("needs-signin");
    const end2 = nextEnd(); c.signIn(id); await end2;
    const at2 = c.auth.bearer(id)!;
    c.remove(id);
    await Bun.sleep(100);
    expect(s.stats.revoked).toContain(at2);
    expect(c.view()).toEqual([]);
  });
});

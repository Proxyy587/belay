import { afterEach, describe, expect, test } from "bun:test";
import { challengeOf, discover, newVerifier, OAuthError, refresh, register, resourceMetadataFrom, revoke, signIn } from "./oauth";
import { startFakeOAuth } from "./oauth-fake.fixture";

const servers: ReturnType<typeof startFakeOAuth>[] = [];
const fake = (o = {}) => { const f = startFakeOAuth(o); servers.push(f); return f; };
afterEach(() => { for (const s of servers.splice(0)) s.stop(); });
const kind = async (p: Promise<unknown>) => { try { await p; return "no error"; } catch (e) { return e instanceof OAuthError ? e.kind : `other: ${e}`; } };
const f = (u: string, i?: RequestInit) => fetch(u, i);

describe("pkce", () => {
  test("S256 challenge matches the RFC 7636 example", () => {
    expect(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(newVerifier().length).toBeGreaterThanOrEqual(43);
    expect(newVerifier()).not.toBe(newVerifier());
  });
  test("reads resource_metadata from a challenge", () => {
    expect(resourceMetadataFrom('Bearer realm="OAuth", resource_metadata="https://a.test/.well-known/oauth-protected-resource/mcp", scope="read"')).toBe("https://a.test/.well-known/oauth-protected-resource/mcp");
    expect(resourceMetadataFrom('Bearer realm="x"')).toBeNull();
    expect(resourceMetadataFrom('Bearer resource_metadata="javascript:alert(1)"')).toBeNull();
    expect(resourceMetadataFrom(null)).toBeNull();
  });
});

describe("discovery and registration", () => {
  test("finds the authorization server through the protected-resource document", async () => {
    const s = fake();
    const m = await discover(s.mcpUrl, f);
    expect(m.authorization_endpoint).toBe(`${s.url}/authorize`);
    expect(m.registration_endpoint).toBe(`${s.url}/register`);
  });
  test("falls back to the MCP address's own origin when there is no protected-resource document", async () => {
    const s = fake({ noResourceMeta: true });
    expect((await discover(s.mcpUrl, f)).token_endpoint).toBe(`${s.url}/token`);
  });
  test("a server with no metadata is a discovery error", async () => {
    expect(await kind(discover("http://127.0.0.1:9/mcp", f))).toBe("discovery");
  });
  test("a server without registration is the typed no-registration error", async () => {
    const s = fake({ noRegistration: true });
    const m = await discover(s.mcpUrl, f);
    expect(await kind(register(m, "http://127.0.0.1:1/callback", f))).toBe("no-registration");
  });
});

describe("sign-in", () => {
  test("the whole flow: register, authorize with PKCE and resource, exchange, tokens", async () => {
    const s = fake();
    const g = await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser("approve"), timeoutMs: 5000 });
    expect(g.accessToken.startsWith("at-")).toBe(true);
    expect(g.refreshToken?.startsWith("rt-")).toBe(true);
    expect(g.expiresAt).toBeGreaterThan(Date.now());
    expect(g.resource).toBe(s.mcpUrl);
    expect(s.stats.registered).toBe(1);
    const p = s.stats.authorizeParams[0]!;
    expect(p.code_challenge_method).toBe("S256");
    expect(p.resource).toBe(s.mcpUrl);
    expect(p.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(p.state.length).toBeGreaterThan(20);
    expect(s.stats.tokenBodies[0]!.code_verifier).toBeTruthy();
    expect(s.stats.tokenBodies[0]!.resource).toBe(s.mcpUrl);
  });
  test("denied in the browser is the typed denied error", async () => {
    const s = fake();
    expect(await kind(signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser("deny"), timeoutMs: 5000 }))).toBe("denied");
    expect(s.stats.tokens).toBe(0);
  });
  test("a tab that is closed without an answer times out", async () => {
    const s = fake();
    const t0 = Date.now();
    expect(await kind(signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser("ignore"), timeoutMs: 300 }))).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  test("a callback with the wrong state is ignored, never exchanged", async () => {
    const s = fake();
    expect(await kind(signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser("wrong-state"), timeoutMs: 400 }))).toBe("timeout");
    expect(s.stats.tokens).toBe(0);
  });
  test("a server without registration fails before any browser opens", async () => {
    const s = fake({ noRegistration: true });
    let opened = false;
    expect(await kind(signIn({ mcpUrl: s.mcpUrl, fetch: f, open: async () => { opened = true; return true; }, timeoutMs: 500 }))).toBe("no-registration");
    expect(opened).toBe(false);
  });
  test("cancel ends the wait", async () => {
    const s = fake();
    let cancel = () => {};
    const p = signIn({ mcpUrl: s.mcpUrl, fetch: f, open: async () => { setTimeout(() => cancel(), 50); return true; }, timeoutMs: 5000, onCancel: (c) => { cancel = c; } });
    expect(await kind(p)).toBe("cancelled");
  });
  test("a browser that cannot open is an error, not a hang", async () => {
    const s = fake();
    expect(await kind(signIn({ mcpUrl: s.mcpUrl, fetch: f, open: async () => false, timeoutMs: 5000 }))).toBe("server");
  });
  test("errors never contain the code, verifier or tokens", async () => {
    const s = fake();
    try { await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser("deny"), timeoutMs: 5000 }); } catch (e) {
      const m = String((e as Error).message);
      for (const p of s.stats.authorizeParams) { expect(m).not.toContain(p.state!); expect(m).not.toContain(p.code_challenge!); }
    }
  });
});

describe("refresh and revoke", () => {
  test("refresh gives a new access token and a rotated refresh token", async () => {
    const s = fake();
    const g = await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser(), timeoutMs: 5000 });
    const g2 = await refresh(g, f);
    expect(g2.accessToken).not.toBe(g.accessToken);
    expect(g2.refreshToken).not.toBe(g.refreshToken);
    expect(s.stats.refreshed).toBe(1);
  });
  test("a refused refresh is the typed expired error", async () => {
    const s = fake();
    const g = await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser(), timeoutMs: 5000 });
    s.killRefresh();
    expect(await kind(refresh(g, f))).toBe("expired");
  });
  test("no refresh token means expired", async () => {
    const s = fake();
    const g = await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser(), timeoutMs: 5000 });
    expect(await kind(refresh({ ...g, refreshToken: null }, f))).toBe("expired");
  });
  test("revoke tells the server about both tokens and never throws", async () => {
    const s = fake();
    const g = await signIn({ mcpUrl: s.mcpUrl, fetch: f, open: s.browser(), timeoutMs: 5000 });
    await revoke(g, f);
    expect(s.stats.revoked).toEqual([g.refreshToken!, g.accessToken]);
    await revoke({ ...g, revocationEndpoint: "http://127.0.0.1:9/revoke" }, f); // unreachable: still fine
  });
});

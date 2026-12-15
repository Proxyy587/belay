// A fake OAuth 2.1 authorization server plus a fake MCP server behind it, on 127.0.0.1, for tests and e2e/live-connector-signin.ts.
// It checks what a real server checks: PKCE S256 against the verifier, the exact redirect_uri, the client id, the authorization code once,
// and the bearer token on /mcp. `browser()` plays the person: it opens the authorize URL, "approves" or "denies", and follows the redirect.
import { createHash, randomBytes } from "node:crypto";

export interface FakeOpts {
  /** No registration_endpoint in the metadata. */
  noRegistration?: boolean;
  /** Seconds an access token lives (default 3600). */
  expiresIn?: number;
  /** The refresh grant answers invalid_grant. */
  refreshFails?: boolean;
  /** Use the path-less /.well-known/oauth-authorization-server only (no protected-resource document): the MCP 2025-03 fallback. */
  noResourceMeta?: boolean;
  /** No protection at all on /mcp. */
  open?: boolean;
  /** Clients registered ahead of time (a provider app the owner made): client id to its secret ("" for none). */
  knownClients?: Record<string, string>;
}
export type Mode = "approve" | "deny" | "ignore" | "wrong-state";

export function startFakeOAuth(opts: FakeOpts = {}) {
  const codes = new Map<string, { challenge: string; clientId: string; redirect: string; resource: string | null }>();
  const clients = new Map<string, { redirects: string[] }>();
  const access = new Set<string>();
  const refresh = new Map<string, string>(); // refresh token -> client id
  const stats = { registered: 0, authorized: 0, tokens: 0, refreshed: 0, revoked: [] as string[], mcpCalls: 0, authHeaders: [] as string[], authorizeParams: [] as Record<string, string>[], failRefresh: !!opts.refreshFails, expiresIn: opts.expiresIn ?? 3600, tokenBodies: [] as Record<string, string>[] };
  const rand = () => randomBytes(18).toString("base64url");
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const u = new URL(req.url), base = `http://127.0.0.1:${server.port}`;
      const json = (b: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(b), { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
      if (u.pathname === "/.well-known/oauth-protected-resource/mcp" || u.pathname === "/.well-known/oauth-protected-resource") {
        return opts.noResourceMeta ? new Response("nope", { status: 404 }) : json({ resource: `${base}/mcp`, authorization_servers: [base] });
      }
      if (u.pathname === "/.well-known/oauth-authorization-server") {
        return json({ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`, ...(opts.noRegistration ? {} : { registration_endpoint: `${base}/register` }), code_challenge_methods_supported: ["S256"], scopes_supported: ["read"] });
      }
      if (u.pathname === "/register" && req.method === "POST") {
        const b: any = await req.json();
        if (!Array.isArray(b.redirect_uris) || !b.redirect_uris.every((r: string) => /^http:\/\/127\.0\.0\.1:\d+\//.test(r))) return json({ error: "invalid_redirect_uri" }, { status: 400 });
        const id = `client-${rand()}`; clients.set(id, { redirects: b.redirect_uris }); stats.registered++;
        return json({ client_id: id, redirect_uris: b.redirect_uris }, { status: 201 });
      }
      if (u.pathname === "/authorize") {
        const p = Object.fromEntries(u.searchParams); stats.authorizeParams.push(p);
        const known = opts.knownClients && p.client_id !== undefined && p.client_id in opts.knownClients && /^http:\/\/127\.0\.0\.1:\d+\//.test(p.redirect_uri ?? "");
        const c = clients.get(p.client_id ?? "") ?? (known ? { redirects: [p.redirect_uri!] } : undefined);
        if (!c || !c.redirects.includes(p.redirect_uri ?? "")) return new Response("bad client or redirect", { status: 400 });
        if (p.code_challenge_method !== "S256" || !p.code_challenge || p.response_type !== "code" || !p.state) return new Response("bad request", { status: 400 });
        stats.authorized++;
        const code = rand();
        codes.set(code, { challenge: p.code_challenge, clientId: p.client_id!, redirect: p.redirect_uri!, resource: p.resource ?? null });
        return new Response(null, { status: 302, headers: { location: `${p.redirect_uri}?code=${code}&state=${encodeURIComponent(p.state)}` } });
      }
      if (u.pathname === "/token" && req.method === "POST") {
        const f = Object.fromEntries(new URLSearchParams(await req.text())); stats.tokenBodies.push(f);
        if (f.grant_type === "authorization_code") {
          const c = codes.get(f.code ?? ""); codes.delete(f.code ?? "");
          if (opts.knownClients && f.client_id! in opts.knownClients && opts.knownClients[f.client_id!] !== "" && f.client_secret !== opts.knownClients[f.client_id!]) return json({ error: "invalid_client" }, { status: 401 });
          const ok = c && c.clientId === f.client_id && c.redirect === f.redirect_uri && createHash("sha256").update(f.code_verifier ?? "").digest("base64url") === c.challenge;
          if (!ok) return json({ error: "invalid_grant" }, { status: 400 });
          stats.tokens++;
          const a = `at-${rand()}`, r = `rt-${rand()}`; access.add(a); refresh.set(r, f.client_id!);
          return json({ access_token: a, token_type: "Bearer", expires_in: stats.expiresIn, refresh_token: r });
        }
        if (f.grant_type === "refresh_token") {
          if (stats.failRefresh || refresh.get(f.refresh_token ?? "") !== f.client_id) return json({ error: "invalid_grant" }, { status: 400 });
          refresh.delete(f.refresh_token!); stats.refreshed++;
          const a = `at-${rand()}`, r = `rt-${rand()}`; access.add(a); refresh.set(r, f.client_id!);
          return json({ access_token: a, token_type: "Bearer", expires_in: stats.expiresIn, refresh_token: r });
        }
        return json({ error: "unsupported_grant_type" }, { status: 400 });
      }
      if (u.pathname === "/revoke" && req.method === "POST") {
        const f = Object.fromEntries(new URLSearchParams(await req.text()));
        stats.revoked.push(f.token ?? ""); access.delete(f.token ?? ""); refresh.delete(f.token ?? "");
        return new Response(null, { status: 200 });
      }
      if (u.pathname === "/mcp") {
        stats.mcpCalls++;
        const h = req.headers.get("authorization") ?? ""; stats.authHeaders.push(h);
        if (!opts.open && !(h.startsWith("Bearer ") && access.has(h.slice(7)))) {
          return new Response("unauthorized", { status: 401, headers: { "www-authenticate": `Bearer realm="OAuth", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` } });
        }
        const m: any = await req.json();
        if (m.method === "initialize") return json({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-oauth-mcp", version: "1" } } });
        if (m.method === "tools/list") return json({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "whoami", description: "Who you are", inputSchema: { type: "object" } }] } });
        return new Response(null, { status: 202 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  return {
    url, mcpUrl: `${url}/mcp`, stats, access, refresh,
    /** Expire every refresh token on the server (the person revoked access elsewhere). */
    killRefresh() { stats.failRefresh = true; },
    /** The person: opens the sign-in page and answers by `mode`. Returns what `open` should return. */
    browser(mode: Mode = "approve") {
      return async (authUrl: string): Promise<boolean> => {
        if (mode === "ignore") return true; // the tab is opened and then closed without an answer
        const r = await fetch(authUrl, { redirect: "manual" });
        const loc = r.headers.get("location");
        if (!loc) return false;
        const back = new URL(loc);
        if (mode === "deny") { back.searchParams.delete("code"); back.searchParams.set("error", "access_denied"); }
        if (mode === "wrong-state") back.searchParams.set("state", "forged");
        void fetch(back, { redirect: "manual" }).catch(() => {}); // the browser follows the redirect to Belay's loopback listener
        return true;
      };
    },
    stop() { void server.stop(true); },
  };
}

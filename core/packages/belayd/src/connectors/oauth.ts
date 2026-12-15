// OAuth 2.1 for remote MCP servers (ADR 0053), with Node/Bun built-ins only: discovery (RFC 9728 protected-resource metadata, RFC 8414
// authorization-server metadata), dynamic client registration (RFC 7591), authorization code with PKCE S256 (RFC 7636), a loopback
// redirect on 127.0.0.1 (RFC 8252), resource indicators (RFC 8707), refresh and revocation (RFC 7009). Nothing here stores anything:
// `signIn` returns the tokens and the caller (auth.ts) keeps them in the secret store. Tokens, codes and verifiers are never put in an
// error message, and every network failure is turned into an `OAuthError` with a kind the shell can show in words.
import { createHash, randomBytes } from "node:crypto";

export type OAuthErrorKind =
  | "timeout"          // the person never finished in the browser
  | "denied"           // the person (or the server) said no
  | "no-registration"  // the server cannot register Belay as a client and no client id is configured
  | "expired"          // the refresh token no longer works: sign in again
  | "discovery"        // the server does not describe how to sign in
  | "server"           // the sign-in server refused or answered something unreadable
  | "network"          // could not reach it
  | "cancelled";
export class OAuthError extends Error {
  constructor(readonly kind: OAuthErrorKind, message: string) { super(message); this.name = "OAuthError"; }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type OpenUrl = (url: string) => Promise<boolean>;

export interface AuthServerMeta {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  code_challenge_methods_supported?: string[];
  scopes_supported?: string[];
}

/** What is kept after a sign-in. Secret: only auth.ts may hold it. */
export interface Grant {
  accessToken: string;
  refreshToken: string | null;
  /** Milliseconds since the epoch; null when the server gave no lifetime. */
  expiresAt: number | null;
  clientId: string;
  clientSecret: string | null;
  tokenEndpoint: string;
  revocationEndpoint: string | null;
  /** The MCP address the token is for (RFC 8707 resource). */
  resource: string;
  scope: string | null;
  /** A name for the account when the token itself carries one (a JWT's email or name); never fetched with the token. */
  account: string | null;
}

export const b64url = (b: Buffer) => b.toString("base64url");
export const newVerifier = () => b64url(randomBytes(48));
export const challengeOf = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());
export const newState = () => b64url(randomBytes(24));

const TIMEOUT_MS = 15_000;
async function getJson(f: Fetch, url: string, what: string): Promise<any | null> {
  try {
    const r = await f(url, { headers: { accept: "application/json", "mcp-protocol-version": "2025-06-18" }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    return await r.json();
  } catch { void what; return null; }
}
const isUrl = (s: unknown): s is string => { try { const u = new URL(String(s)); return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname)); } catch { return false; } };
const isLoopback = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";

/** `resource_metadata` from a `WWW-Authenticate: Bearer ...` header, or null. */
export function resourceMetadataFrom(www: string | null): string | null {
  const m = www ? /resource_metadata="([^"]+)"/i.exec(www) : null;
  return m && isUrl(m[1]) ? m[1]! : null;
}

/** The well-known URLs for a base URL with a path: the RFC 8414 "insert before the path" form, then the plain root form. */
function wellKnown(base: string, name: string): string[] {
  const u = new URL(base);
  const path = u.pathname.replace(/\/+$/, "");
  const root = `${u.origin}/.well-known/${name}`;
  return path ? [`${root}${path}`, root] : [root];
}

/** Finds the authorization server for an MCP address. `hint` is the `resource_metadata` URL from a 401 challenge, when there was one.
 * With no protected-resource metadata the MCP address's own origin is tried as the authorization server (the MCP 2025-03 fallback). */
export async function discover(mcpUrl: string, f: Fetch, hint: string | null = null): Promise<AuthServerMeta> {
  const resource = await (async () => {
    for (const u of [...(hint ? [hint] : []), ...wellKnown(mcpUrl, "oauth-protected-resource")]) { const j = await getJson(f, u, "resource"); if (j && Array.isArray(j.authorization_servers)) return j; }
    return null;
  })();
  const issuers: string[] = resource ? resource.authorization_servers.filter(isUrl) : [new URL(mcpUrl).origin];
  for (const iss of issuers.slice(0, 3)) {
    for (const u of [...wellKnown(iss, "oauth-authorization-server"), ...wellKnown(iss, "openid-configuration")]) {
      const j = await getJson(f, u, "server");
      if (j && isUrl(j.authorization_endpoint) && isUrl(j.token_endpoint)) {
        const methods = Array.isArray(j.code_challenge_methods_supported) ? j.code_challenge_methods_supported.map(String) : undefined;
        if (methods && !methods.includes("S256")) throw new OAuthError("discovery", "This server's sign-in does not support the secure method (PKCE S256) Belay needs.");
        return {
          issuer: typeof j.issuer === "string" ? j.issuer : iss, authorization_endpoint: j.authorization_endpoint, token_endpoint: j.token_endpoint,
          ...(isUrl(j.registration_endpoint) ? { registration_endpoint: j.registration_endpoint } : {}),
          ...(isUrl(j.revocation_endpoint) ? { revocation_endpoint: j.revocation_endpoint } : {}),
          ...(methods ? { code_challenge_methods_supported: methods } : {}),
          ...(Array.isArray(j.scopes_supported) ? { scopes_supported: j.scopes_supported.map(String).slice(0, 50) } : {}),
        };
      }
    }
  }
  throw new OAuthError("discovery", "This server does not say how to sign in (no OAuth metadata was found at its address).");
}

/** RFC 7591: ask the server for a client id for Belay and this one redirect address. Throws `no-registration` when it cannot. */
export async function register(meta: AuthServerMeta, redirectUri: string, f: Fetch): Promise<{ clientId: string; clientSecret: string | null }> {
  if (!meta.registration_endpoint) throw new OAuthError("no-registration", "This server does not let apps register themselves, so Belay cannot sign in to it without a client id.");
  let r: Response;
  try {
    r = await f(meta.registration_endpoint, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ client_name: "Belay", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    });
  } catch { throw new OAuthError("network", "Could not reach the server to register Belay."); }
  let j: any = null;
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !j || typeof j.client_id !== "string" || !j.client_id) throw new OAuthError("no-registration", "The server refused to register Belay as an app.");
  return { clientId: j.client_id, clientSecret: typeof j.client_secret === "string" && j.client_secret ? j.client_secret : null };
}

export function authorizeUrl(meta: Pick<AuthServerMeta, "authorization_endpoint">, o: { clientId: string; redirectUri: string; state: string; challenge: string; resource?: string; scope?: string }): string {
  const u = new URL(meta.authorization_endpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", o.clientId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("state", o.state);
  u.searchParams.set("code_challenge", o.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (o.resource) u.searchParams.set("resource", o.resource);
  if (o.scope) u.searchParams.set("scope", o.scope);
  return u.toString();
}

const page = (title: string, body: string) => new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:28em;margin:20vh auto;padding:0 1em;color:#222"><h2>${title}</h2><p>${body}</p>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** A one-shot listener on 127.0.0.1 at a random port. `wait` settles with the redirect's `code`, or rejects with `denied`, `timeout`
 * or `cancelled`. A request with the wrong state is answered 400 and ignored, so a stray local request cannot end the sign-in. */
export function loopback(state: string, timeoutMs: number) {
  let settle!: (v: { code: string }) => void, fail!: (e: OAuthError) => void;
  const done = new Promise<{ code: string }>((res, rej) => { settle = res; fail = rej; });
  done.catch(() => {}); // a rejection nobody awaits yet must not be reported as unhandled
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req) {
      const u = new URL(req.url);
      if (u.pathname !== "/callback") return new Response("Not found", { status: 404 });
      if (u.searchParams.get("state") !== state) return page("Not this sign-in", "This address was not the one Belay is waiting for. You can close this tab.");
      const err = u.searchParams.get("error"), code = u.searchParams.get("code");
      if (err) { fail(new OAuthError(err === "access_denied" ? "denied" : "server", err === "access_denied" ? "Sign-in was declined." : `The server stopped the sign-in (${err.replace(/[^\w.-]/g, "").slice(0, 40)}).`)); return page("Not connected", "Sign-in was not finished. You can close this tab and return to Belay."); }
      if (!code) return page("Not this sign-in", "There was no sign-in code. You can close this tab.");
      settle({ code });
      return page("Connected", "You can close this tab and return to Belay.");
    },
  });
  const timer = setTimeout(() => fail(new OAuthError("timeout", "Sign-in was not finished in the browser in time.")), timeoutMs);
  return {
    redirectUri: `http://127.0.0.1:${server.port}/callback`,
    wait: () => done,
    cancel: () => fail(new OAuthError("cancelled", "Sign-in was cancelled.")),
    close: () => { clearTimeout(timer); void server.stop(true); },
  };
}

function jwtAccount(token: string): string | null {
  const p = token.split(".");
  if (p.length !== 3) return null;
  try {
    const c = JSON.parse(Buffer.from(p[1]!, "base64url").toString("utf8"));
    const v = c?.email ?? c?.preferred_username ?? c?.name;
    return typeof v === "string" && v ? v.slice(0, 120) : null;
  } catch { return null; }
}

async function tokenCall(f: Fetch, endpoint: string, form: Record<string, string>, clientSecret: string | null): Promise<any> {
  let r: Response;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  const body = new URLSearchParams(form);
  if (clientSecret) body.set("client_secret", clientSecret);
  try { r = await f(endpoint, { method: "POST", headers, body: body.toString(), signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new OAuthError("network", "Could not reach the server to finish signing in."); }
  let j: any = null;
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !j || typeof j.access_token !== "string" || !j.access_token) {
    const code = j && typeof j.error === "string" ? j.error : "";
    if (form.grant_type === "refresh_token" && (code === "invalid_grant" || r.status === 400 || r.status === 401)) throw new OAuthError("expired", "The sign-in ran out. Sign in again.");
    throw new OAuthError(code === "access_denied" ? "denied" : "server", `The server did not accept the sign-in${code ? ` (${code.replace(/[^\w.-]/g, "").slice(0, 40)})` : ""}.`);
  }
  return j;
}

function grantFrom(j: any, prev: Partial<Grant> & Pick<Grant, "clientId" | "tokenEndpoint" | "resource">, now: number): Grant {
  const life = Number(j.expires_in);
  return {
    accessToken: j.access_token,
    refreshToken: typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : prev.refreshToken ?? null,
    expiresAt: Number.isFinite(life) && life > 0 ? now + life * 1000 : null,
    clientId: prev.clientId, clientSecret: prev.clientSecret ?? null, tokenEndpoint: prev.tokenEndpoint, revocationEndpoint: prev.revocationEndpoint ?? null,
    resource: prev.resource, scope: typeof j.scope === "string" ? j.scope.slice(0, 300) : prev.scope ?? null, account: jwtAccount(j.access_token) ?? prev.account ?? null,
  };
}

export interface SignInOptions {
  mcpUrl: string;
  fetch: Fetch;
  open: OpenUrl;
  /** The `resource_metadata` address from the server's 401, when known. */
  hint?: string | null;
  timeoutMs?: number;
  now?: () => number;
  /** Told once the browser is about to be opened (the address is for the person, never logged). */
  onUrl?: (url: string) => void;
  /** Lets the caller cancel: called with a function that ends the wait. */
  onCancel?: (cancel: () => void) => void;
}

/** The browser half shared by MCP servers and fixed providers: listen on loopback, get a client for that redirect, open the page, wait, trade the code. */
async function codeFlow(o: SignInOptions, meta: AuthServerMeta, getClient: (redirectUri: string) => Promise<{ clientId: string; clientSecret: string | null }>, extra: { resource?: string; scope?: string; scopeParam?: string } = {}): Promise<Grant> {
  const now = o.now ?? Date.now;
  const state = newState(), verifier = newVerifier();
  const lb = loopback(state, o.timeoutMs ?? 180_000);
  try {
    o.onCancel?.(lb.cancel);
    const client = await getClient(lb.redirectUri);
    const url = authorizeUrl(meta, { clientId: client.clientId, redirectUri: lb.redirectUri, state, challenge: challengeOf(verifier), ...(extra.resource ? { resource: extra.resource } : {}), ...(extra.scope ? { scope: extra.scope } : {}) });
    o.onUrl?.(url);
    if (!(await o.open(url))) throw new OAuthError("server", "Belay could not open your browser. Check that a default browser is set.");
    const { code } = await lb.wait();
    const form: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: lb.redirectUri, client_id: client.clientId, code_verifier: verifier };
    if (extra.resource) form.resource = extra.resource;
    const j = await tokenCall(o.fetch, meta.token_endpoint, form, client.clientSecret);
    return grantFrom(j, { clientId: client.clientId, clientSecret: client.clientSecret, tokenEndpoint: meta.token_endpoint, revocationEndpoint: meta.revocation_endpoint ?? null, resource: extra.resource ?? "", scope: extra.scope ?? null }, now());
  } finally { lb.close(); }
}

/** The whole sign-in to an MCP server: discover, register, open the browser, wait for the redirect, trade the code for tokens. */
export async function signIn(o: SignInOptions): Promise<Grant> {
  const meta = await discover(o.mcpUrl, o.fetch, o.hint ?? null);
  return codeFlow(o, meta, (redirect) => register(meta, redirect, o.fetch), { resource: o.mcpUrl });
}

/** Sign-in to a provider whose endpoints and client id are fixed (Linear, Slack): the same browser flow with no discovery or registration. */
export async function signInWithClient(o: Omit<SignInOptions, "mcpUrl"> & { authorizeEndpoint: string; tokenEndpoint: string; revocationEndpoint?: string; clientId: string; clientSecret?: string | null; scope?: string }): Promise<Grant> {
  const meta: AuthServerMeta = { issuer: new URL(o.authorizeEndpoint).origin, authorization_endpoint: o.authorizeEndpoint, token_endpoint: o.tokenEndpoint, ...(o.revocationEndpoint ? { revocation_endpoint: o.revocationEndpoint } : {}) };
  return codeFlow({ ...o, mcpUrl: "" }, meta, async () => ({ clientId: o.clientId, clientSecret: o.clientSecret ?? null }), { ...(o.scope ? { scope: o.scope } : {}) });
}

/** Trade the refresh token for a new access token. Throws `expired` when the server no longer accepts it. */
export async function refresh(g: Grant, f: Fetch, now: () => number = Date.now): Promise<Grant> {
  if (!g.refreshToken) throw new OAuthError("expired", "The sign-in ran out. Sign in again.");
  const j = await tokenCall(f, g.tokenEndpoint, { grant_type: "refresh_token", refresh_token: g.refreshToken, client_id: g.clientId, ...(g.resource ? { resource: g.resource } : {}) }, g.clientSecret);
  return grantFrom(j, g, now());
}

/** RFC 7009: tell the server to forget the tokens. Best effort; never throws. */
export async function revoke(g: Grant, f: Fetch): Promise<void> {
  if (!g.revocationEndpoint) return;
  for (const [tok, hint] of [[g.refreshToken, "refresh_token"], [g.accessToken, "access_token"]] as const) {
    if (!tok) continue;
    try { await f(g.revocationEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: tok, token_type_hint: hint, client_id: g.clientId }).toString(), signal: AbortSignal.timeout(8000) }); } catch { /* best effort */ }
  }
}

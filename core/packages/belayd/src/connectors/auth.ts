// Sign-in state for URL connectors (ADR 0053). Holds each connector's grant (access and refresh tokens) in ONE secret slot, which is
// the OS keychain when there is one and a 0600 file otherwise (the same SecretSlot the connector environment uses). Tokens are returned
// only to `bearer()` / `fresh()` for the code that talks to the server; views carry state and an account name, never a token.
import { SecretSlot, type SecretStore } from "../platform/secrets";
import { OAuthError, refresh as refreshGrant, resourceMetadataFrom, revoke as revokeGrant, signIn, type Fetch, type Grant, type OAuthErrorKind, type OpenUrl } from "./oauth";

export type AuthState = "none" | "needs-signin" | "signing-in" | "signed-in" | "expired";
export interface AuthFailure { kind: OAuthErrorKind; message: string }

export interface AuthDeps {
  file: string;
  secrets?: SecretStore | null;
  fetch?: Fetch;
  open: OpenUrl;
  now?: () => number;
  /** How long the browser step may take (default 3 minutes). */
  timeoutMs?: number;
  /** Something changed (a sign-in finished, a token was refreshed, a sign-in ran out). */
  changed?: (id: string, failure: AuthFailure | null) => void;
  /** The MCP address of a connector, or null when it is gone or not a URL connector. */
  urlOf: (id: string) => string | null;
}

const SKEW_MS = 60_000;

export class ConnectorAuth {
  private grants: Record<string, Grant> = {};
  private slot: SecretSlot;
  private pending = new Map<string, () => void>();
  private expired = new Set<string>();
  private hints = new Map<string, string>();
  private errors = new Map<string, AuthFailure>();
  private refreshing = new Map<string, Promise<Grant | null>>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private d: AuthDeps) {
    this.slot = new SecretSlot(d.secrets ?? null, "connectors-oauth", d.file);
    try { const t = this.slot.read(); if (t) this.grants = JSON.parse(t); } catch { this.grants = {}; }
  }
  private get f(): Fetch { return this.d.fetch ?? ((u, i) => fetch(u, i)); }
  private now() { return (this.d.now ?? Date.now)(); }
  private save() { this.slot.write(JSON.stringify(this.grants)); }

  state(id: string): AuthState {
    if (this.pending.has(id)) return "signing-in";
    if (this.grants[id]) return this.expired.has(id) ? "expired" : "signed-in";
    return "none";
  }
  account(id: string): string | null { return this.grants[id]?.account ?? null; }
  failure(id: string): AuthFailure | null { return this.errors.get(id) ?? null; }
  /** Remember the sign-in address a server's 401 named, so discovery can start there. */
  noteChallenge(id: string, www: string | null) { const h = resourceMetadataFrom(www); if (h) this.hints.set(id, h); }

  /** The access token as it is now (no network). Null when signed out or when it has already run out and could not be renewed. */
  bearer(id: string): string | null {
    const g = this.grants[id];
    if (!g || this.expired.has(id)) return null;
    return g.accessToken;
  }

  /** The access token, renewed first when it is about to run out. Null when there is none; sets `expired` when the server refuses the renewal. */
  async fresh(id: string): Promise<string | null> {
    const g = this.grants[id];
    if (!g) return null;
    if (g.expiresAt !== null && g.expiresAt - SKEW_MS <= this.now()) {
      const n = await this.renew(id);
      return n?.accessToken ?? null;
    }
    return this.expired.has(id) ? null : g.accessToken;
  }

  private renew(id: string): Promise<Grant | null> {
    const running = this.refreshing.get(id);
    if (running) return running;
    const g = this.grants[id];
    if (!g) return Promise.resolve(null);
    const p = (async () => {
      try {
        const n = await refreshGrant(g, this.f, () => this.now());
        this.grants[id] = n; this.expired.delete(id); this.errors.delete(id);
        try { this.save(); } catch { /* the in-memory token still works until restart */ }
        this.d.changed?.(id, null);
        return n;
      } catch (e) {
        if (e instanceof OAuthError && e.kind === "expired") {
          this.expired.add(id);
          const fail = { kind: e.kind, message: e.message }; this.errors.set(id, fail); this.d.changed?.(id, fail);
        }
        // A network failure leaves the old token in place: the next call tries again.
        return null;
      } finally { this.refreshing.delete(id); }
    })();
    this.refreshing.set(id, p);
    return p;
  }

  /** Renew every token that runs out within `withinMs`. Called on a timer, and by tests. */
  async sweep(withinMs = 5 * 60_000): Promise<void> {
    for (const [id, g] of Object.entries(this.grants)) {
      if (g.expiresAt !== null && g.expiresAt - withinMs <= this.now() && !this.expired.has(id)) await this.renew(id);
    }
  }
  startTimer(everyMs = 60_000) { if (!this.timer) { this.timer = setInterval(() => { void this.sweep(); }, everyMs); (this.timer as { unref?: () => void }).unref?.(); } }
  stopTimer() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** Starts the browser sign-in and returns at once; `changed` fires when it ends. False when one is already running. */
  begin(id: string): boolean {
    const url = this.d.urlOf(id);
    if (!url || this.pending.has(id)) return false;
    this.errors.delete(id);
    let cancel: () => void = () => {};
    this.pending.set(id, () => cancel());
    void (async () => {
      let fail: AuthFailure | null = null;
      try {
        const g = await signIn({ mcpUrl: url, fetch: this.f, open: this.d.open, hint: this.hints.get(id) ?? null, timeoutMs: this.d.timeoutMs, now: () => this.now(), onCancel: (c) => { cancel = c; } });
        // The old grant (if any) is told to stand down only after the new one is safely stored.
        const old = this.grants[id];
        this.grants[id] = g; this.expired.delete(id);
        try { this.save(); } catch (e) { delete this.grants[id]; throw new OAuthError("server", "Signed in, but the OS keychain refused to keep the sign-in. Nothing was saved."); }
        if (old) void revokeGrant(old, this.f);
      } catch (e) {
        fail = e instanceof OAuthError ? { kind: e.kind, message: e.message } : { kind: "server", message: "Sign-in failed." };
      }
      this.pending.delete(id);
      if (fail) this.errors.set(id, fail);
      this.d.changed?.(id, fail);
    })();
    return true;
  }

  cancel(id: string): boolean { const c = this.pending.get(id); if (!c) return false; c(); return true; }

  /** Signs out: the server is told to revoke (best effort), then the tokens are deleted. */
  async signOut(id: string): Promise<void> {
    this.cancel(id);
    const g = this.grants[id];
    delete this.grants[id]; this.expired.delete(id); this.errors.delete(id); this.hints.delete(id);
    try { this.save(); } catch { /* the slot refused: the tokens may remain; the connector row is removed anyway */ }
    if (g) await revokeGrant(g, this.f);
    this.d.changed?.(id, null);
  }
}

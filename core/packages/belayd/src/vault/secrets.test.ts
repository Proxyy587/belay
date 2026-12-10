import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolHost, type ToolCtx } from "../tools/host";
import { PaneBridge } from "../tools/pane";
import { vaultTools } from "../tools/vault";
import { OnePassword } from "./onepassword";
import { SecretRequests } from "./requests";
import { Vault, isOpRef } from "./vault";

const tmp = () => mkdtempSync(join(tmpdir(), "belay-secret-"));
const VALUE = "sk-live-Abc123-very-secret";

function rig(o: { timeoutMs?: number; op?: OnePassword } = {}) {
  const d = tmp();
  const vault = new Vault(join(d, "vault.json"), join(d, "vault.key"));
  const sent: any[] = [];
  const panes: any[] = [];
  const requests = new SecretRequests({ push: (m) => sent.push(m), vault, timeoutMs: o.timeoutMs ?? 2000 });
  const pane = new PaneBridge({ send: () => true, status: (s) => panes.push(s), canDrive: () => true });
  const typed: string[] = [];
  const browser: any = {
    hasTab: () => true, tab: async () => ({}),
    eval: async (_t: unknown, expr: string) => (expr.includes("hostname") ? "github.com" : true),
    cmd: async (_t: unknown, m: string, p: { text?: string }) => { if (m === "Input.insertText") typed.push(p.text ?? ""); return {}; },
  };
  const host = new ToolHost();
  host.redact = (t) => vault.redact(t);
  host.add(...vaultTools({ vault, browser, requests, pane, op: o.op }));
  const ctx = (thread = "ws-aaaaaa"): ToolCtx => ({ thread, engine: "claude" as never, ask: async () => true, note: () => {} });
  const waitCard = async () => { for (let i = 0; i < 100 && !sent.some((m) => m.type === "secret.request"); i++) await new Promise((r) => setTimeout(r, 5)); return sent.find((m) => m.type === "secret.request"); };
  return { d, vault, sent, panes, requests, host, ctx, typed, waitCard, pane };
}

describe("request_secret", () => {
  test("the answer is stored in the vault and the value is in no message, result or log", async () => {
    const r = rig();
    const call = r.host.call("request_secret", { name: "stripe key", why: "to run the billing tests" }, r.ctx());
    const card = await r.waitCard();
    expect(card).toMatchObject({ type: "secret.request", kind: "secret", name: "stripe key", why: "to run the billing tests", workspaceId: "ws-aaaaaa", replaces: false, site: null });
    expect(r.requests.answer({ id: card.id, outcome: "stored", value: VALUE })).toEqual({ ok: true });
    const out = await call;
    expect(out.error).toBe(false);
    expect(out.result.text).toBe('Stored as "stripe key". You cannot read it; ask the user to use it where it is needed.');
    // Nowhere the agent, the shell or a log could see it.
    expect(JSON.stringify(r.sent)).not.toContain(VALUE);
    expect(JSON.stringify(r.vault.list())).not.toContain(VALUE);
    expect(JSON.stringify(out)).not.toContain(VALUE);
    expect(readFileSync(join(r.d, "vault.json"), "utf8")).not.toContain(VALUE);
    expect(r.vault.reveal("stripe key")).toBe(VALUE);
    expect(r.sent.at(-1)).toEqual({ type: "secret.resolved", id: card.id });
  });

  test("a stored secret that leaks into any later tool result is scrubbed", async () => {
    const r = rig();
    r.vault.put("k", "", "", VALUE);
    r.host.add({ name: "echo", reach: "web", description: "", props: {}, async run() { return { text: `page said ${VALUE}` }; } });
    expect((await r.host.call("echo", {}, r.ctx())).result.text).toBe("page said [secret: k]");
  });

  test("a plain secret belongs to no website and can never be typed into a page", async () => {
    const r = rig();
    r.vault.put("k", "", "", VALUE);
    expect(r.vault.get("k")!.site).toBe("");
    const f = await r.host.call("vault_fill", { name: "k", part: "password", selector: "#p" }, r.ctx());
    expect(f.error).toBe(true);
    expect(r.typed).toEqual([]);
    expect((await r.host.call("vault_list", {}, r.ctx())).result.text).toContain("k: secret, not tied to a website");
  });

  test("cancel, silence and a bad name are calm errors", async () => {
    const r = rig({ timeoutMs: 60 });
    const c = r.host.call("request_secret", { name: "a", why: "x" }, r.ctx());
    const card = await r.waitCard();
    r.requests.answer({ id: card.id, outcome: "cancel" });
    const no = await c;
    expect(no.error).toBe(true);
    expect(no.result.text).toContain("did not give");
    const silent = await r.host.call("request_secret", { name: "b", why: "x" }, r.ctx());
    expect(silent.error).toBe(true);
    expect(silent.result.text).toContain("did not answer");
    expect((await r.host.call("request_secret", { name: "../etc", why: "x" }, r.ctx())).error).toBe(true);
    expect((await r.host.call("request_secret", { name: "ok", why: "x", site: "not a site" }, r.ctx())).error).toBe(true);
    expect(r.vault.list()).toEqual([]);
  });

  test("a card for an existing name says it replaces it; an empty or refused answer keeps the card", async () => {
    const r = rig();
    r.vault.put("key", "", "", "old-old-old");
    const c = r.host.call("request_secret", { name: "key", why: "rotate" }, r.ctx());
    const card = await r.waitCard();
    expect(card.replaces).toBe(true);
    expect(r.requests.answer({ id: card.id, outcome: "stored" })).toMatchObject({ ok: false });
    expect(r.requests.answer({ id: "nope", outcome: "stored", value: "x" })).toMatchObject({ ok: false });
    expect(r.requests.pending().map((m) => m.id)).toEqual([card.id]);
    r.requests.answer({ id: card.id, outcome: "stored", value: VALUE });
    await c;
    expect(r.vault.reveal("key")).toBe(VALUE);
  });

  test("a secret tied to a site is saved against that site", async () => {
    const r = rig();
    const c = r.host.call("request_secret", { name: "gh token", why: "push", site: "https://www.GitHub.com/x" }, r.ctx());
    const card = await r.waitCard();
    expect(card.site).toBe("github.com");
    r.requests.answer({ id: card.id, outcome: "stored", value: VALUE });
    await c;
    expect(r.vault.get("gh token")!.site).toBe("github.com");
  });

  test("a card can be asked for again after a window opens, and stopping a chat drops its cards", async () => {
    const r = rig();
    const c = r.host.call("request_secret", { name: "a", why: "x" }, r.ctx());
    const card = await r.waitCard();
    expect(r.requests.pending()).toEqual([card]);
    r.requests.cancelThread("ws-aaaaaa");
    expect((await c).error).toBe(true);
    expect(r.requests.pending()).toEqual([]);
    expect(r.sent.at(-1)).toEqual({ type: "secret.resolved", id: card.id });
  });
});

describe("request_signin", () => {
  test("opens a card with the address; the agent continues after Done, and the pane is yours meanwhile", async () => {
    const r = rig();
    const c = r.host.call("request_signin", { url: "localhost:3000/login", why: "the dashboard needs a login" }, r.ctx());
    const card = await r.waitCard();
    expect(card).toMatchObject({ kind: "signin", url: "http://localhost:3000/login", why: "the dashboard needs a login", name: null });
    expect(r.pane.state("ws-aaaaaa").control).toBe("user");
    expect(r.requests.answer({ id: card.id, outcome: "done" })).toEqual({ ok: true });
    const out = await c;
    expect(out.error).toBe(false);
    expect(out.result.text).toContain("signed in");
    expect(r.pane.state("ws-aaaaaa").control).toBe("agent");
  });

  test("cancel hands the pane back and says so; only web addresses are accepted; a secret answer cannot finish a sign-in", async () => {
    const r = rig();
    const c = r.host.call("request_signin", { url: "https://example.com/login", why: "x" }, r.ctx());
    const card = await r.waitCard();
    expect(r.requests.answer({ id: card.id, outcome: "stored", value: "x" })).toMatchObject({ ok: false });
    r.requests.answer({ id: card.id, outcome: "cancel" });
    const out = await c;
    expect(out.error).toBe(true);
    expect(out.result.text).toContain("did not sign in");
    expect(r.pane.state("ws-aaaaaa").control).toBe("agent");
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)"]) expect((await r.host.call("request_signin", { url: bad, why: "x" }, r.ctx())).error).toBe(true);
  });
});

const fakeOp = (script: string) => {
  const d = tmp();
  const bin = join(d, "op");
  writeFileSync(bin, `#!/bin/sh\n${script}\n`);
  chmodSync(bin, 0o755);
  return bin;
};

describe("1Password references", () => {
  test("only well-formed op:// references count", () => {
    for (const ok of ["op://Private/GitHub/password", "op://Work/AWS/section/key"]) expect(isOpRef(ok)).toBe(true);
    for (const no of ["op://x", "op://a/b", "http://a/b/c", "op://a b/c/d", "password"]) expect(isOpRef(no)).toBe(false);
  });

  test("a reference is kept as a reference, listed as one, and resolved by the user's op only when used", async () => {
    const bin = fakeOp('[ "$1" = read ] && [ "$3" = "op://Private/GitHub/password" ] && printf "%s" "from-op-9876"');
    const r = rig({ op: new OnePassword({ bin: () => bin }) });
    r.vault.put("gh", "github.com", "me", "op://Private/GitHub/password");
    expect(r.vault.get("gh")!.reference).toBe(true);
    const f = await r.host.call("vault_fill", { name: "gh", part: "password", selector: "#p" }, r.ctx());
    expect(f.error).toBe(false);
    expect(r.typed).toEqual(["from-op-9876"]);
    expect(JSON.stringify(f)).not.toContain("from-op-9876");
    expect((await r.host.call("vault_list", {}, r.ctx())).result.text).toContain("1Password");
    // The resolved value was never written anywhere.
    expect(readFileSync(join(r.d, "vault.json"), "utf8")).not.toContain("from-op-9876");
  });

  test("with no op the item says so, and nothing is typed", async () => {
    const r = rig({ op: new OnePassword({ bin: () => null }) });
    r.vault.put("gh", "github.com", "me", "op://Private/GitHub/password");
    const f = await r.host.call("vault_fill", { name: "gh", part: "password", selector: "#p" }, r.ctx());
    expect(f.error).toBe(true);
    expect(f.result.text).toContain("1Password");
    expect(f.result.text).toContain("op");
    expect(r.typed).toEqual([]);
    expect((await r.host.call("vault_list", {}, r.ctx())).result.text).toContain("op is not installed");
  });

  test("a failing op is a calm error that never repeats its output", async () => {
    const bin = fakeOp('echo "SECRET-LEAK-IN-STDERR" >&2; echo "SECRET-LEAK-IN-STDOUT"; exit 1');
    const r = rig({ op: new OnePassword({ bin: () => bin }) });
    r.vault.put("gh", "github.com", "me", "op://Private/GitHub/password");
    const f = await r.host.call("vault_fill", { name: "gh", part: "password", selector: "#p" }, r.ctx());
    expect(f.error).toBe(true);
    expect(f.result.text).not.toContain("LEAK");
    expect(f.result.text).toContain("1Password");
    expect(r.typed).toEqual([]);
  });

  test("a hung op is stopped", async () => {
    const bin = fakeOp("exec sleep 5");
    const op = new OnePassword({ bin: () => bin, timeoutMs: 150 });
    const t = Date.now();
    const res = await op.read("op://a/b/c");
    expect(res.ok).toBe(false);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

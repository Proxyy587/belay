import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LinuxSecretTool, MacKeychain, SecretSlot, pickStore, runSync, serviceFor, type RunSync, type SecretStore } from "./secrets";
import { Providers } from "../providers/providers";
import { Connectors } from "../connectors/connectors";
import { Vault } from "../vault/vault";

const tmp = mkdtempSync(join(tmpdir(), "belay-secrets-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const dir = () => join(tmp, `d${n++}`);

/** An in-memory store that can be told to fail. */
function memStore() {
  const m = new Map<string, string>();
  const s = {
    kind: "macos-keychain" as const, m, failSet: false, failGet: false,
    get(k: string) { if (s.failGet) throw new Error("locked"); return m.get(k) ?? null; },
    set(k: string, v: string) { if (s.failSet) throw new Error("refused"); m.set(k, v); },
    delete(k: string) { m.delete(k); return true; },
  };
  return s satisfies SecretStore & { m: Map<string, string>; failSet: boolean; failGet: boolean };
}

describe("SecretSlot", () => {
  test("no store: a 0600 file, as before", () => {
    const f = join(dir(), "k.json");
    const s = new SecretSlot(null, "x", f);
    expect(s.read()).toBeNull();
    s.write('{"a":"1"}');
    expect(s.read()).toBe('{"a":"1"}');
    if (process.platform !== "win32") expect(statSync(f).mode & 0o777).toBe(0o600);
  });
  test("migrates a legacy file into the store, verifies, then removes the file", () => {
    const f = join(dir(), "k.json"); const st = memStore();
    new SecretSlot(null, "x", f).write('{"p-a":"sk-secret"}');
    const s = new SecretSlot(st, "x", f);
    expect(st.m.get("x")).toBe('{"p-a":"sk-secret"}');
    expect(existsSync(f)).toBe(false);
    expect(s.read()).toBe('{"p-a":"sk-secret"}');
    expect(s.where).toBe("keychain");
  });
  test("a refusing store loses nothing: the file stays and is retried next start", () => {
    const f = join(dir(), "k.json"); const st = memStore(); st.failSet = true;
    new SecretSlot(null, "x", f).write("one");
    const s = new SecretSlot(st, "x", f);
    expect(existsSync(f)).toBe(true);
    expect(s.read()).toBe("one");
    s.write("two");
    expect(readFileSync(f, "utf8")).toBe("two");
    st.failSet = false;
    const again = new SecretSlot(st, "x", f);
    expect(st.m.get("x")).toBe("two");
    expect(existsSync(f)).toBe(false);
    expect(again.read()).toBe("two");
  });
  test("a store that cannot be read is never written over", () => {
    const f = join(dir(), "k.json"); const st = memStore(); st.m.set("x", "precious"); st.failGet = true;
    const s = new SecretSlot(st, "x", f);
    expect(s.read()).toBeNull();
    expect(s.unreadable).toBe(true);
    expect(() => s.write("empty")).toThrow();
    st.failGet = false;
    expect(st.m.get("x")).toBe("precious");
  });
});

describe("consumers keep every secret through migration", () => {
  test("providers, connectors and the vault key", async () => {
    const d = dir(); const st = memStore();
    const p0 = new Providers({ file: join(d, "providers.json"), keyFile: join(d, "providers-keys.json"), fetch: async () => new Response(JSON.stringify({ data: [{ id: "m" }] })) });
    const added = await p0.add("Cloud", "custom", "https://api.example.com/v1", "sk-live-123");
    expect(added.ok).toBe(true);
    const c0 = new Connectors({ file: join(d, "c.json"), envFile: join(d, "connectors-env.json"), env: {}, home: d, probeDir: join(d, "probe") });
    c0.add("Gh", "echo hi", undefined, { TOKEN: "ghp_abc" });
    const v0 = new Vault(join(d, "vault.json"), join(d, "vault.key"));
    v0.put("gh", "github.com", "me", "hunter2");
    const oldKey = readFileSync(join(d, "vault.key"), "utf8");

    const p1 = new Providers({ file: join(d, "providers.json"), keyFile: join(d, "providers-keys.json"), secrets: st });
    expect(p1.keyOf(added.ok ? added.value.id : "")).toBe("sk-live-123");
    const c1 = new Connectors({ file: join(d, "c.json"), envFile: join(d, "connectors-env.json"), env: {}, home: d, probeDir: join(d, "probe"), secrets: st });
    expect(c1.view()[0]!.envKeys).toEqual(["TOKEN"]);
    const v1 = new Vault(join(d, "vault.json"), join(d, "vault.key"), undefined, st);
    expect(v1.reveal("gh")).toBeTruthy();
    expect(st.m.get("vault-key")).toBe(oldKey);
    for (const f of ["providers-keys.json", "connectors-env.json", "vault.key"]) expect(existsSync(join(d, f))).toBe(false);
    expect([...st.m.keys()].sort()).toEqual(["connectors-env", "providers-keys", "vault-key"]);
    for (const f of ["providers.json", "c.json", "vault.json"]) expect(readFileSync(join(d, f), "utf8")).not.toMatch(/sk-live-123|ghp_abc|hunter2/);
  });
});

describe("backends build the right commands", () => {
  test("macOS: secret goes over stdin as base64, never in argv", () => {
    const calls: { cmd: string[]; stdin?: string }[] = []; const store = new Map<string, string>();
    const run: RunSync = (cmd, stdin) => {
      calls.push({ cmd, stdin });
      if (cmd[1] === "-i") { const m = /-a "([^"]+)" -w (\S+)/.exec(stdin!)!; store.set(m[1]!, m[2]!); return { code: 0, stdout: "" }; }
      if (cmd[1] === "find-generic-password") { const v = store.get(cmd[cmd.indexOf("-a") + 1]!); return v ? { code: 0, stdout: v + "\n" } : { code: 44, stdout: "" }; }
      return { code: 0, stdout: "" };
    };
    const k = new MacKeychain("Belay-test", run);
    k.set("a/b", 'se cret "q" $x\nline2');
    expect(k.get("a/b")).toBe('se cret "q" $x\nline2');
    expect(k.get("none")).toBeNull();
    expect(JSON.stringify(calls.map((c) => c.cmd))).not.toContain("cret");
    expect(() => k.set("bad name; rm", "x")).toThrow();
    expect(() => new MacKeychain('x"; y', run)).toThrow();
  });
  test("macOS: an unanswering Keychain throws, not null", () => {
    expect(() => new MacKeychain("S", () => ({ code: 36, stdout: "" })).get("a")).toThrow();
  });
  test("linux secret-tool: stdin carries the secret", () => {
    const seen: { cmd: string[]; stdin?: string }[] = []; let val = "";
    const k = new LinuxSecretTool("Belay-t", (cmd, stdin) => { seen.push({ cmd, stdin }); if (cmd[1] === "store") { val = stdin!; return { code: 0, stdout: "" }; } if (cmd[1] === "lookup") return { code: val ? 0 : 1, stdout: val }; return { code: 0, stdout: "" }; });
    k.set("n", "v1");
    expect(k.get("n")).toBe("v1");
    expect(seen[0]!.cmd.join(" ")).not.toContain("v1");
  });
  test("pickStore: file override, missing programs, per platform", () => {
    const missing: RunSync = () => ({ code: 127, stdout: "" });
    const ok: RunSync = () => ({ code: 0, stdout: "" });
    expect(pickStore({ service: "S", platform: "darwin", run: ok, env: { BELAY_SECRETS: "file" } })).toBeNull();
    expect(pickStore({ service: "S", platform: "darwin", run: ok, env: {} })?.kind).toBe("macos-keychain");
    expect(pickStore({ service: "S", platform: "linux", run: missing, env: {} })).toBeNull();
    expect(pickStore({ service: "S", platform: "linux", run: ok, env: {} })?.kind).toBe("linux-secret-service");
    expect(pickStore({ service: "S", platform: "win32", run: ok, env: {} })?.kind).toBe("windows-credential-manager");
    expect(pickStore({ service: "S", platform: "freebsd", run: ok, env: {} })).toBeNull();
  });
  test("serviceFor", () => {
    expect(serviceFor("/a", "/a")).toBe("Belay");
    expect(serviceFor("/b", "/a")).toMatch(/^Belay-[0-9a-f]{8}$/);
  });
});

// The real thing, on the real macOS Keychain, with a throwaway service that is removed afterwards.
describe.skipIf(process.platform !== "darwin")("real macOS Keychain", () => {
  const service = `belay-test-${process.pid}-${Date.now()}`;
  const store = new MacKeychain(service);
  afterAll(() => { for (const a of ["t/one", "t/big", "t/big~0", "t/big~1", "t/big~2", "t/big~3", "t/big~4", "t/big~5", "t/big~6", "t/big~7", "t/big~8", "providers-keys", "vault-key"]) runSync(["security", "delete-generic-password", "-s", service, "-a", a]); });
  test("set, get, update, delete, missing", () => {
    expect(store.get("t/one")).toBeNull();
    store.set("t/one", '{"k":"välue \\"q\\" 日本"}');
    expect(store.get("t/one")).toBe('{"k":"välue \\"q\\" 日本"}');
    store.set("t/one", "second");
    expect(store.get("t/one")).toBe("second");
    expect(store.delete("t/one")).toBe(true);
    expect(store.get("t/one")).toBeNull();
  });
  test("a large value (20 KB) round-trips", () => {
    const big = JSON.stringify({ v: "x".repeat(20_000) });
    store.set("t/big", big);
    expect(store.get("t/big")).toBe(big);
    store.set("t/big", "short again"); // the old pieces go away
    expect(store.get("t/big")).toBe("short again");
    expect(runSync(["security", "find-generic-password", "-s", service, "-a", "t/big~0"]).code).toBe(44);
    expect(store.delete("t/big")).toBe(true);
  });
  test("migration of real 0600 files into the real Keychain", () => {
    const d = dir(); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "providers-keys.json"), '{"p-x":"sk-real-test"}', { mode: 0o600 });
    new Providers({ file: join(d, "providers.json"), keyFile: join(d, "providers-keys.json"), secrets: store });
    expect(existsSync(join(d, "providers-keys.json"))).toBe(false);
    expect(JSON.parse(store.get("providers-keys")!)).toEqual({ "p-x": "sk-real-test" });
    const v = new Vault(join(d, "vault.json"), join(d, "vault.key"), undefined, store);
    v.put("a", "example.com", "u", "pw");
    expect(existsSync(join(d, "vault.key"))).toBe(false);
    expect(store.get("vault-key")).toBeTruthy();
    expect(new Vault(join(d, "vault.json"), join(d, "vault.key"), undefined, store).reveal("a")).toBeTruthy();
  });
  test("pickStore finds it", () => { expect(pickStore({ service, env: {} })?.kind).toBe("macos-keychain"); });
});

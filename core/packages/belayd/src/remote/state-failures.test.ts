// Failure modes of the small stores around Settings: a corrupt paired-devices file, a state folder that is missing when a device pairs,
// a plugin list of the wrong shape, git missing, the vault asked to hold a nameless secret or a keychain that refuses, and the
// connector list written while the keychain refuses. Each must end in a typed answer, never an exception the app never hears about.
import { describe, expect, test } from "bun:test";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Accounts } from "../accounts/accounts";
import { Connectors } from "../connectors/connectors";
import type { SecretStore } from "../platform/secrets";
import { gitClone, Plugins } from "../plugins/service";
import { Vault } from "../vault/vault";
import { Devices } from "./devices";
import { RemoteService } from "./service";

const tmp = () => mkdtempSync(join(tmpdir(), "belay-fail-"));
const refusing: SecretStore = { kind: "macos-keychain", get: () => { throw new Error("locked"); }, set: () => { throw new Error("the Keychain refused"); }, delete: () => false };

function pair(d: Devices) {
  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  const nonce = Buffer.alloc(32, 3).toString("base64");
  const { code } = d.startPairing();
  const proof = createHmac("sha256", code).update(Buffer.from(nonce, "base64")).update(raw).digest("base64");
  return d.enrol("phone", raw.toString("base64"), nonce, proof);
}

describe("paired devices", () => {
  test("a devices file of the wrong shape is an empty list, and pairing still works", () => {
    const d = tmp(), file = join(d, "devices.json");
    writeFileSync(file, JSON.stringify({ not: "a list" }));
    const dev = new Devices(file);
    expect(dev.devices()).toEqual([]);
    expect(pair(dev).ok).toBe(true);
  });
  test("a state folder that is gone when a device pairs does not throw", () => {
    const file = join(tmp(), "gone", "deeper", "devices.json");
    const r = pair(new Devices(file));
    expect(r.ok).toBe(true);
    expect(existsSync(file)).toBe(true);
  });
  test("an address that cannot be bound is an error in the state, not a crash", () => {
    const svc = new RemoteService({ stateDir: tmp(), workspaces: () => [], approve: () => false, changed: () => {} });
    svc.configure({ enabled: true, host: "256.256.256.256", port: 7878 });
    const st = svc.state();
    expect(st.listening).toBeNull();
    expect(st.error).toMatch(/could not listen/);
    svc.configure({ enabled: false, host: "127.0.0.1", port: 7878 });
    expect(svc.state().error).toBeNull();
    svc.close();
  });
});

describe("plugins", () => {
  test("a plugin list of the wrong shape is an empty list", () => {
    const d = tmp();
    writeFileSync(join(d, "plugins.json"), JSON.stringify({ x: 1 }));
    expect(new Plugins({ stateDir: d, home: d }).state()).toEqual([]);
  });
  test("git missing is a sentence, not an exception", async () => {
    const r = await gitClone("https://example.com/x.git", join(tmp(), "dest"), { PATH: "/definitely/not/here" });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/git is not installed|git could not be started/i);
  });
  test("a clone that throws is refused in words by preview and install", async () => {
    const d = tmp();
    const p = new Plugins({ stateDir: d, home: d, clone: async () => { throw new Error("spawn exploded"); } });
    const r = await p.preview({ source: "https://example.com/x.git", agents: ["claude"] });
    expect(r.ok).toBe(false);
    expect((r as any).why).toMatch(/could not fetch|spawn exploded/i);
    const i = await p.install("https://example.com/x.git", "abc", ["claude"]);
    expect(i.ok).toBe(false);
  });
});

describe("vault", () => {
  const v = (store: SecretStore | null = null) => { const d = tmp(); return new Vault(join(d, "v.json"), join(d, "v.key"), undefined, store); };
  test("a login with no name, or an absurd one, is refused", () => {
    expect(v().put("  ", "github.com", "me", "pw")).toMatchObject({ ok: false });
    expect((v().put("x".repeat(200), "github.com", "me", "pw") as any).why).toMatch(/name/);
    expect(v().put("work", "github.com", "me", "pw").ok).toBe(true);
  });
  test("a keychain that refuses is a refusal, never an exception, and nothing is half-saved", () => {
    const vault = v(refusing);
    const r = vault.put("work", "github.com", "me", "pw");
    expect(r.ok).toBe(false);
    expect((r as any).why).toMatch(/keychain|could not/i);
    expect(vault.list()).toEqual([]);
  });
});

describe("connectors and accounts", () => {
  test("a keychain that refuses is a refusal on add, and the connector is not listed", () => {
    const d = tmp();
    const c = new Connectors({ file: join(d, "c.json"), envFile: join(d, "e.json"), secrets: refusing, env: {}, home: d, probeDir: join(d, "p") });
    const r = c.add("files", "cmd", undefined, { API_KEY: "secret-value" });
    expect(r.ok).toBe(false);
    expect((r as any).why).toMatch(/keychain|could not save/i);
    expect(c.view()).toEqual([]);
  });
  test("a home folder that merely starts with the same letters is not shown as ~", () => {
    const home = join(tmp(), "abhijit");
    const a = new Accounts({ file: join(tmp(), "a.json"), home });
    expect(a.tilde(join(home, ".claude-x"))).toBe("~/.claude-x");
    expect(a.tilde(home + "2/.claude-x")).toBe(home + "2/.claude-x");
  });
  test("a name with no letters or digits says so", () => {
    const home = tmp();
    const a = new Accounts({ file: join(home, "a.json"), home });
    expect((a.add("claude", "日本語") as any).why).toMatch(/letters or numbers/);
    expect(a.add("claude", "Work").ok).toBe(true);
  });
  test("adopting a folder works with the platform's own separators", () => {
    const home = tmp();
    mkdirSync(join(home, ".claude-team"));
    const a = new Accounts({ file: join(home, "a.json"), home });
    expect(a.add("claude", "Team", join(home, ".claude-team")).ok).toBe(true);
  });
});

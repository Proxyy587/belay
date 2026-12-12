import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../engines/detect";
import { doctor, render, type DoctorEnv } from "./doctor";
import { run } from "./run";

const tmp = mkdtempSync(join(tmpdir(), "belay-doctor-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const mkState = () => { const d = join(tmp, `s${n++}`); mkdirSync(d, { recursive: true }); return d; };

const signedIn = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" });
const depsWith = (installed: string[], status = signedIn): Deps => ({
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => installed.some((b) => p === `/bin/${b}`),
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: status, stderr: "" },
});
const base = (stateDir: string, over: Partial<DoctorEnv> = {}): DoctorEnv => ({
  deps: depsWith(["claude", "codex"]), socket: join(stateDir, "b.sock"), stateDir, defaultStateDir: "/nowhere",
  tcpOpen: async () => false, belayAnswers: async () => true, secrets: null, env: {}, ...over,
});
const find = (cs: Awaited<ReturnType<typeof doctor>>, re: RegExp) => cs.find((c) => re.test(c.what));

describe("belay doctor", () => {
  test("a healthy setup has no failures", async () => {
    const cs = await doctor(base(mkState()));
    expect(cs.filter((c) => c.level === "fail")).toEqual([]);
    expect(render(cs).text.at(-1)).toMatch(/Everything checks out|Nothing is broken/);
  });
  test("missing agent: a warning with the install command; none at all is a failure", async () => {
    const c = find(await doctor(base(mkState(), { deps: depsWith(["codex"]) })), /Claude Code is not installed/)!;
    expect(c.level).toBe("warn");
    expect(c.fix).toContain("npm install");
    expect(find(await doctor(base(mkState(), { deps: depsWith([]) })), /no coding agent/)!.level).toBe("fail");
  });
  test("signed-out agent is a failure", async () => {
    const c = find(await doctor(base(mkState(), { deps: depsWith(["claude"], JSON.stringify({ loggedIn: false })) })), /signed out/)!;
    expect(c.level).toBe("fail");
    expect(c.fix).toContain("sign in");
  });
  test("provider down and provider refusing its key", async () => {
    const d = mkState();
    writeFileSync(join(d, "providers.json"), JSON.stringify([
      { id: "p-o", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
      { id: "p-c", name: "Cloud", baseUrl: "https://api.example.com/v1" },
      { id: "p-ok", name: "Fine", baseUrl: "https://ok.example.com/v1" },
    ]));
    const cs = await doctor(base(d, { fetch: async (url) => { if (url.includes("11434")) throw new Error("refused"); if (url.includes("api.example")) return new Response("", { status: 401 }); return new Response("{}"); } }));
    expect(find(cs, /nothing answered at http:\/\/127/)!.fix).toBe("start it: ollama serve");
    expect(find(cs, /refused the key/)!.level).toBe("fail");
    expect(find(cs, /Fine answers/)!.level).toBe("ok");
  });
  test("no key or secret value is ever printed", async () => {
    const d = mkState();
    writeFileSync(join(d, "providers-keys.json"), '{"p-x":"sk-topsecret"}');
    writeFileSync(join(d, "connectors-env.json"), '{"c":{"T":"ghp_topsecret"}}');
    const cs = await doctor(base(d));
    expect(JSON.stringify(cs)).not.toContain("topsecret");
  });
  test("socket left behind by a crash", async () => {
    const d = mkState(); writeFileSync(join(d, "b.sock"), "");
    const c = find(await doctor(base(d, { belayAnswers: async () => false })), /does not answer/)!;
    expect(c.level).toBe("fail");
    expect(c.fix).toContain("rm ");
  });
  test("not running is a warning with the way to start it", async () => {
    const c = find(await doctor(base(mkState(), { belayAnswers: async () => false })), /not running/)!;
    expect(c.level).toBe("warn");
  });
  test("phone access port taken by someone else", async () => {
    const d = mkState();
    writeFileSync(join(d, "remote.json"), JSON.stringify({ enabled: true, host: "127.0.0.1", port: 7878 }));
    const c = find(await doctor(base(d, { belayAnswers: async () => false, tcpOpen: async () => true })), /taken by another program/)!;
    expect(c.level).toBe("fail");
    expect(c.fix).toContain("lsof");
  });
  test("phone access healthy", async () => {
    const d = mkState();
    writeFileSync(join(d, "remote.json"), JSON.stringify({ enabled: true, host: "127.0.0.1", port: 7878 }));
    expect(find(await doctor(base(d, { tcpOpen: async () => true })), /phone access is listening/)!.level).toBe("ok");
  });
  test("a damaged data file is named with a fix", async () => {
    const d = mkState(); writeFileSync(join(d, "notes.json"), "{oops");
    const c = find(await doctor(base(d)), /unreadable data file/)!;
    expect(c.what).toContain("notes.json");
    expect(c.level).toBe("fail");
    expect(c.fix).toContain("mv ");
  });
  test("secrets still in files while a keychain exists", async () => {
    const d = mkState(); writeFileSync(join(d, "vault.key"), "x");
    const store = { kind: "macos-keychain" as const, get: () => null, set() {}, delete: () => true };
    const c = find(await doctor(base(d, { secrets: store })), /secrets still in files/)!;
    expect(c.level).toBe("warn");
    expect(find(await doctor(base(mkState(), { secrets: store })), /system keychain/)!.level).toBe("ok");
  });
  test("the command: human text, --json and exit codes", async () => {
    const d = mkState(); writeFileSync(join(d, "notes.json"), "{oops");
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), err: () => {}, readStdin: async () => "", env: {}, doctor: base(d) };
    expect(await run(["doctor", "--socket", join(d, "b.sock")], io)).toBe(1);
    expect(out.join("\n")).toContain("fix:");
    out.length = 0;
    expect(await run(["doctor", "--json", "--socket", join(d, "b.sock")], io)).toBe(1);
    expect(JSON.parse(out[0]!).ok).toBe(false);
    const good = mkState(); out.length = 0;
    expect(await run(["doctor", "--socket", join(good, "b.sock")], { ...io, doctor: base(good) })).toBe(0);
  });
});

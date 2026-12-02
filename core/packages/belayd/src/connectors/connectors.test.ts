import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acpMcpServers, CATALOG, claudeMcpConfig, Connectors } from "./connectors";

const fixture = join(import.meta.dir, "fake-mcp.fixture.ts");

function make(dir = mkdtempSync(join(tmpdir(), "conn-"))) {
  const d = { file: join(dir, "connectors.json"), envFile: join(dir, "connectors-env.json"), env: { PATH: "/usr/bin:/bin", HOME: dir } as Record<string, string | undefined>, home: dir, probeDir: join(dir, "probe") };
  return { dir, d, c: new Connectors(d) };
}
const fake = `${process.execPath} ${fixture}`;

describe("registry", () => {
  test("add, list, enable per buddy, remove; persisted and reloaded", () => {
    const { d, c } = make();
    const r = c.add("My Files", "npx -y some-server /tmp", undefined, { API_KEY: "s3cret" });
    expect(r.ok).toBe(true);
    const id = (r as any).value.id;
    expect(id).toBe("c-my-files");
    expect(c.enable(id, "beepo", true)).toBe(true);
    expect(c.enable(id, "beepo", true)).toBe(true); // idempotent
    const again = new Connectors(d);
    expect(again.view()).toEqual([{ id, name: "My Files", transport: "stdio", command: ["npx", "-y", "some-server", "/tmp"], url: null, envKeys: ["API_KEY"], buddies: ["beepo"] }]);
    expect(again.forBuddy("sprout")).toEqual([]);
    expect(again.forBuddy("beepo")[0]).toMatchObject({ name: "my-files", command: ["npx", "-y", "some-server", "/tmp"], env: { API_KEY: "s3cret" } });
    again.remove(id);
    expect(new Connectors(d).view()).toEqual([]);
  });

  test("the environment lives in its own 0600 file and is never in the list the shell sees", () => {
    const { d, c } = make();
    c.add("db", "dbserver", undefined, { TOKEN: "sup3r-s3cret-value" });
    for (const f of [d.file, d.envFile]) expect((statSync(f).mode & 0o777).toString(8)).toBe("600");
    expect(JSON.stringify(c.view())).not.toContain("sup3r-s3cret-value");
    expect(readFileSync(d.file, "utf8")).not.toContain("sup3r-s3cret-value");
    expect(readFileSync(d.envFile, "utf8")).toContain("sup3r-s3cret-value");
    expect(c.setEnv("c-db", {})).toBe(true);
    expect(c.view()[0]!.envKeys).toEqual([]);
  });

  test("bad input is refused in words: no name, pipes, duplicate, http to the internet, reserved name", () => {
    const { c } = make();
    expect(c.add("  ", "x", undefined).ok).toBe(false);
    expect((c.add("a", "x | y", undefined) as any).why).toContain("Pipes");
    expect(c.add("a", "x", undefined).ok).toBe(true);
    expect((c.add("A", "y", undefined) as any).why).toContain("already");
    expect((c.add("remote", undefined, "http://example.com/mcp") as any).why).toContain("https");
    expect(c.add("remote", undefined, "https://example.com/mcp").ok).toBe(true);
    expect(c.add("belay", "x", undefined).ok).toBe(false);
  });

  test("the catalog is templates only: command lines, marked unverified, nothing runs", () => {
    expect(CATALOG.length).toBeGreaterThan(2);
    for (const t of CATALOG) { expect(t.verified).toBe(false); expect(t.note).toContain("UNVERIFIED"); expect(t.command.length).toBeGreaterThan(5); }
    const { c } = make();
    expect(c.view()).toEqual([]); // listing the catalog adds nothing
  });

  test("a removed buddy is switched off everywhere", () => {
    const { c } = make();
    c.add("a", "x", undefined);
    c.enable("c-a", "pip", true);
    c.forgetBuddy("pip");
    expect(c.view()[0]!.buddies).toEqual([]);
  });
});

describe("probe against a fake stdio MCP server", () => {
  test("lists the server's name and tools, and never returns the secret", async () => {
    const { c } = make();
    c.add("fake", fake, undefined, { FAKE_SECRET: "topsecret-123" });
    const p = await c.probe("c-fake");
    expect(p).toMatchObject({ ok: true, serverName: "fake-server", error: null });
    expect(p.tools.map((t) => t.name)).toEqual(["echo", "sum"]);
    expect(p.tools[0]!.description).toBe("Echo back what you send");
    expect(JSON.stringify(p)).not.toContain("topsecret-123");
  });

  test("a server that never answers times out in words; one that crashes says it stopped; a missing program is explained", async () => {
    const { c } = make();
    c.add("silent", `env FAKE_MODE=silent ${fake}`, undefined);
    // `env` is not a shell: it passes FAKE_MODE through as a program argument pair, which is exactly how a user would write it.
    const silent = await c.probe("c-silent", 400);
    expect(silent.ok).toBe(false);
    expect(silent.error).toMatch(/did not answer|stopped/);
    c.add("crash", fake, undefined, { FAKE_MODE: "crash" });
    const crash = await c.probe("c-crash", 3000);
    expect(crash.ok).toBe(false);
    expect(crash.error).toContain("stopped");
    c.add("nope", "/definitely/not/here", undefined);
    const nope = await c.probe("c-nope", 2000);
    expect(nope.ok).toBe(false);
    expect(await c.probe("c-gone")).toMatchObject({ ok: false, error: "That connector is gone." });
  });

  test("a URL connector says plainly that it is not probed yet", async () => {
    const { c } = make();
    c.add("remote", undefined, "https://example.com/mcp");
    const p = await c.probe("c-remote");
    expect(p.ok).toBe(false);
    expect(p.error).toContain("UNVERIFIED");
  });
});

describe("what the agent session is given", () => {
  const servers = [
    { name: "files", transport: "stdio" as const, command: ["npx", "-y", "srv", "/tmp"], url: null, env: { K: "v" } },
    { name: "web", transport: "http" as const, command: [], url: "https://x.example/mcp", env: {} },
  ];
  const own = { name: "belay", command: "/bin/belayd", args: ["--mcp"], env: { BELAY_TOOL_TOKEN: "t" } };

  test("Claude gets one --mcp-config JSON with Belay's server first and the connectors alongside", () => {
    const cfg = JSON.parse(claudeMcpConfig(own, servers));
    expect(Object.keys(cfg.mcpServers)).toEqual(["belay", "files", "web"]);
    expect(cfg.mcpServers.belay).toEqual({ command: "/bin/belayd", args: ["--mcp"], env: own.env });
    expect(cfg.mcpServers.files).toEqual({ command: "npx", args: ["-y", "srv", "/tmp"], env: { K: "v" } });
    expect(cfg.mcpServers.web).toEqual({ type: "http", url: "https://x.example/mcp" });
  });

  test("ACP gets the same servers as the session/new array", () => {
    const list = acpMcpServers(own, servers) as any[];
    expect(list.map((s) => s.name)).toEqual(["belay", "files", "web"]);
    expect(list[1]).toEqual({ name: "files", command: "npx", args: ["-y", "srv", "/tmp"], env: [{ name: "K", value: "v" }] });
    expect(list[2]).toMatchObject({ type: "http", url: "https://x.example/mcp" });
  });
});

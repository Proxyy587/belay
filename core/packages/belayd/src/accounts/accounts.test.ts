import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Accounts, defaultId, slugOf } from "./accounts";

function fresh() {
  const home = mkdtempSync(join(tmpdir(), "acct-home-"));
  const file = join(mkdtempSync(join(tmpdir(), "acct-state-")), "accounts.json");
  let t = 1_000_000;
  const make = () => new Accounts({ file, home, now: () => (t += 7919) });
  return { home, file, make };
}

describe("accounts", () => {
  test("the system login is always there and is the default until you choose another", () => {
    const { make } = fresh();
    const a = make();
    expect(a.defaultFor("claude")).toBe("default-claude");
    expect(a.env("default-claude")).toEqual({ ok: true, value: {} }); // no folder: the CLI uses its own
    expect(a.env("ac-nope")).toEqual({ ok: false, why: "that account was removed: pick another" });
  });

  test("adding makes ~/.claude-<name>, points the CLI at it, and survives a restart; the login command uses that folder", () => {
    const { home, file, make } = fresh();
    const a = make();
    const r = a.add("claude", "Work Account");
    expect(r.ok).toBe(true);
    const acct = (r as any).value;
    expect(acct.dir).toBe(join(home, ".claude-work-account"));
    expect(statSync(acct.dir).isDirectory()).toBe(true);
    expect(a.env(acct.id)).toEqual({ ok: true, value: { CLAUDE_CONFIG_DIR: acct.dir } });
    expect(a.loginCommand(acct, "/bin/claude")).toBe(`CLAUDE_CONFIG_DIR=${acct.dir} /bin/claude auth login`);
    expect(a.tilde(acct.dir)).toBe("~/.claude-work-account");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(make().profiles().map((p) => p.name)).toEqual(["Work Account"]);
    const c = a.add("codex", "Side");
    expect(a.loginCommand((c as any).value, "/bin/codex")).toContain(`CODEX_HOME=${(c as any).value.dir} /bin/codex login`);
    expect(a.loginCommand((c as any).value, "/bin/codex").startsWith("mkdir -p ")).toBe(true);
  });

  test("a path with a space or a quote is quoted in the login command", () => {
    const { home, make } = fresh();
    const a = make();
    const acct = (a.add("claude", "x") as any).value;
    const weird = { ...acct, dir: join(home, ".claude-it's here") };
    expect(a.loginCommand(weird, "/bin/claude")).toContain(`'${weird.dir.replace(/'/g, `'\\''`)}'`);
  });

  test("names are unique per agent, empty names are refused, and the list has a ceiling", () => {
    const { make } = fresh();
    const a = make();
    expect(a.add("claude", "Work").ok).toBe(true);
    expect((a.add("claude", "work") as any).why).toContain("already an account");
    expect(a.add("codex", "Work").ok).toBe(true); // another agent may reuse a name
    expect(a.add("claude", "   ").ok).toBe(false);
    expect(slugOf("  Hello, World!! ")).toBe("hello-world");
  });

  test("found lists profile folders by name only, and adopting accepts only those", () => {
    const { home, make } = fresh();
    mkdirSync(join(home, ".claude-old"));
    writeFileSync(join(home, ".claude-old", ".claude.json"), "SECRET"); // never opened
    mkdirSync(join(home, ".codex-team"));
    mkdirSync(join(home, ".claude")); // the system default is not a profile
    mkdirSync(join(home, "Documents"));
    const a = make();
    expect(a.found().map((f) => [f.agent, f.label])).toEqual([["claude", "~/.claude-old"], ["codex", "~/.codex-team"]]);
    expect(a.add("claude", "Old", "/etc").ok).toBe(false);
    expect(a.add("claude", "Old", join(home, "Documents")).ok).toBe(false);
    expect(a.add("claude", "Old", join(home, ".codex-team")).ok).toBe(false); // the wrong agent's folder
    expect(a.add("claude", "Old", join(home, "x", ".claude-old")).ok).toBe(false); // not directly in home
    const r = a.add("claude", "Old", join(home, ".claude-old"));
    expect(r.ok).toBe(true);
    expect(a.found().map((f) => f.label)).toEqual(["~/.codex-team"]); // adopted folders leave the list
    expect(readFileSync(join(home, ".claude-old", ".claude.json"), "utf8")).toBe("SECRET");
  });

  test("default, rename and remove: removing forgets the folder and leaves it alone", () => {
    const { home, make } = fresh();
    const a = make();
    const w = (a.add("claude", "Work") as any).value;
    expect(a.setDefault(w.id)).toBe(true);
    expect(a.defaultFor("claude")).toBe(w.id);
    expect(a.defaultFor("codex")).toBe(defaultId("codex"));
    expect(a.rename(w.id, "Job").ok).toBe(true);
    expect(a.setDefault("nope")).toBe(false);
    expect(a.remove(w.id)).toBe(true);
    expect(a.defaultFor("claude")).toBe("default-claude"); // the default falls back to the system login
    expect(statSync(w.dir).isDirectory()).toBe(true); // the folder is still there
    expect(make().profiles()).toEqual([]);
    expect(a.setDefault(defaultId("claude"))).toBe(true);
  });

  test("a damaged file is an empty list", () => {
    const { file, make } = fresh();
    writeFileSync(file, "{nope");
    expect(make().profiles()).toEqual([]);
  });
});

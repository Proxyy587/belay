import { afterAll, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Plugins } from "./service";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-plug-")); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function fixture(extra?: (root: string) => void) {
  const root = tmp();
  writeFileSync(join(root, "belay-plugin.json"), JSON.stringify({ name: "review-kit", version: "1.2.0", description: "Review helpers", skills: [{ name: "pr-review", path: "skills/pr-review" }, { path: "skills/changelog" }] }));
  mkdirSync(join(root, "skills/pr-review/scripts"), { recursive: true });
  mkdirSync(join(root, "skills/changelog"), { recursive: true });
  writeFileSync(join(root, "skills/pr-review/SKILL.md"), "---\nname: pr-review\n---\nReview the diff.\n");
  writeFileSync(join(root, "skills/pr-review/scripts/run.sh"), "#!/bin/sh\necho hi\n");
  chmodSync(join(root, "skills/pr-review/scripts/run.sh"), 0o755);
  writeFileSync(join(root, "skills/changelog/SKILL.md"), "Write the changelog.\n");
  extra?.(root);
  return root;
}
const setup = () => { const home = tmp(), state = tmp(); return { home, state, p: new Plugins({ stateDir: state, home }) }; };

test("preview shows the diff and writes nothing; install needs the same plan; remove is clean", async () => {
  const src = fixture();
  const { home, p } = setup();
  const pre = await p.preview({ source: src, agents: ["claude"] });
  expect(pre.ok).toBe(true);
  if (!pre.ok) return;
  const plan = pre.value;
  expect(plan.name).toBe("review-kit");
  expect(plan.skills.map((s) => s.name)).toEqual(["pr-review", "changelog"]);
  expect(plan.diff).toContain("+++ pr-review/SKILL.md");
  expect(plan.diff).toContain("+Review the diff.");
  expect(plan.diff).toContain("(executable)");
  expect(plan.warnings.join(" ")).toContain("executable");
  expect(plan.targets[0]!.dir).toBe(join(home, ".claude/skills"));
  expect(existsSync(join(home, ".claude"))).toBe(false); // preview wrote nothing to the agent

  // A wrong plan id is refused and nothing is written.
  const bad = await p.install(src, "0".repeat(32), ["claude"]);
  expect(bad.ok).toBe(false);
  expect(existsSync(join(home, ".claude/skills"))).toBe(false);

  const ok = await p.install(src, plan.planId, ["claude"]);
  expect(ok.ok).toBe(true);
  expect(readFileSync(join(home, ".claude/skills/pr-review/SKILL.md"), "utf8")).toContain("Review the diff.");
  expect(existsSync(join(home, ".claude/skills/pr-review/.belay-plugin.json"))).toBe(true);
  expect(existsSync(join(home, ".codex"))).toBe(false); // only the chosen agent

  expect(p.remove("review-kit").ok).toBe(true);
  expect(existsSync(join(home, ".claude/skills/pr-review"))).toBe(false);
  expect(existsSync(join(home, ".claude/skills/changelog"))).toBe(false);
  expect(p.state()).toEqual([]);
});

test("a change to the source after the preview is refused", async () => {
  const src = fixture();
  const { home, p } = setup();
  const pre = await p.preview({ source: src, agents: ["claude"] });
  if (!pre.ok) throw new Error(pre.why);
  writeFileSync(join(src, "skills/changelog/SKILL.md"), "Now it says something else.\n");
  const r = await p.install(src, pre.value.planId, ["claude"]);
  expect(r.ok).toBe(false);
  expect(existsSync(join(home, ".claude/skills"))).toBe(false);
});

test("per-agent toggle: enable needs a fresh plan, disable removes only that agent's copy", async () => {
  const src = fixture();
  const { home, p } = setup();
  const pre = await p.preview({ source: src, agents: ["claude"] });
  if (!pre.ok) throw new Error(pre.why);
  await p.install(src, pre.value.planId, ["claude"]);
  const on = await p.preview({ id: "review-kit", agents: ["codex"] });
  if (!on.ok) throw new Error(on.why);
  expect(on.value.warnings.join(" ")).toContain("UNVERIFIED");
  expect(p.enable("review-kit", "codex", "nope").ok).toBe(false);
  expect(existsSync(join(home, ".codex"))).toBe(false);
  expect(p.enable("review-kit", "codex", on.value.planId).ok).toBe(true);
  expect(existsSync(join(home, ".codex/skills/pr-review/SKILL.md"))).toBe(true);
  expect(p.disable("review-kit", "claude").ok).toBe(true);
  expect(existsSync(join(home, ".claude/skills/pr-review"))).toBe(false);
  expect(existsSync(join(home, ".codex/skills/pr-review"))).toBe(true);
  expect(p.state()[0]!.agents).toEqual({ claude: false, codex: true });
});

test("never overwrites or removes a skill Belay did not install", async () => {
  const src = fixture();
  const { home, p } = setup();
  mkdirSync(join(home, ".claude/skills/pr-review"), { recursive: true });
  writeFileSync(join(home, ".claude/skills/pr-review/SKILL.md"), "mine");
  const pre = await p.preview({ source: src, agents: ["claude"] });
  if (!pre.ok) throw new Error(pre.why);
  expect(pre.value.targets[0]!.conflicts).toEqual(["pr-review"]);
  expect((await p.install(src, pre.value.planId, ["claude"])).ok).toBe(false);
  expect(readFileSync(join(home, ".claude/skills/pr-review/SKILL.md"), "utf8")).toBe("mine");
  expect(existsSync(join(home, ".claude/skills/changelog"))).toBe(false); // all or nothing
});

test("refuses symbolic links, paths that leave the folder, bad names and non-plugins", async () => {
  const { p } = setup();
  const link = fixture((r) => symlinkSync("/etc/hosts", join(r, "skills/changelog/hosts")));
  expect((await p.preview({ source: link, agents: ["claude"] })).ok).toBe(false);

  const escape = tmp();
  writeFileSync(join(escape, "belay-plugin.json"), JSON.stringify({ name: "x", skills: [{ name: "a", path: "../../etc" }] }));
  const e = await p.preview({ source: escape, agents: ["claude"] });
  expect(e.ok ? "" : e.why).toContain("leaves the plugin folder");

  const badName = tmp();
  mkdirSync(join(badName, "skills/Bad Name"), { recursive: true });
  writeFileSync(join(badName, "skills/Bad Name/SKILL.md"), "x");
  expect((await p.preview({ source: badName, agents: ["claude"] })).ok).toBe(false);

  const empty = tmp();
  expect((await p.preview({ source: empty, agents: ["claude"] })).ok).toBe(false);
  expect((await p.preview({ source: "/no/such/folder", agents: ["claude"] })).ok).toBe(false);
});

test("a skill folder reached through a symbolic link cannot pull in files from outside the plugin", async () => {
  const { p } = setup();
  const outside = tmp();
  mkdirSync(join(outside, "secret-skill"));
  writeFileSync(join(outside, "secret-skill/SKILL.md"), "TOPSECRET");
  const viaLink = tmp();
  symlinkSync(outside, join(viaLink, "vendor"));
  writeFileSync(join(viaLink, "belay-plugin.json"), JSON.stringify({ name: "x", skills: [{ name: "a", path: "vendor/secret-skill" }] }));
  const r1 = await p.preview({ source: viaLink, agents: ["claude"] });
  expect(r1.ok).toBe(false);
  const direct = tmp();
  mkdirSync(join(direct, "skills"));
  symlinkSync(join(outside, "secret-skill"), join(direct, "skills/linked"));
  const r2 = await p.preview({ source: direct, agents: ["claude"] });
  expect(r2.ok ? r2.value.diff : "").not.toContain("TOPSECRET");
});

test("a git URL is cloned into Belay's cache (injected clone), a bare skill folder works, and ext:: and file:: URLs are never cloned", async () => {
  const src = fixture();
  const home = tmp(), state = tmp();
  const cloned: string[] = [];
  const p = new Plugins({ stateDir: state, home, clone: async (url, dest) => { cloned.push(url); cpSync(src, dest, { recursive: true }); return { ok: true, why: "" }; } });
  const pre = await p.preview({ source: "https://example.com/acme/review-kit.git", agents: ["claude"] });
  expect(pre.ok).toBe(true);
  expect(cloned).toEqual(["https://example.com/acme/review-kit.git"]);
  expect((await p.preview({ source: "ext::sh -c touch /tmp/pwned", agents: ["claude"] })).ok).toBe(false);
  expect((await p.preview({ source: "file:///etc", agents: ["claude"] })).ok).toBe(false);
  expect(cloned).toHaveLength(1);

  const bare = tmp();
  writeFileSync(join(bare, "SKILL.md"), "Just one skill.\n");
  const r = await p.preview({ source: bare, agents: ["claude"] });
  expect(r.ok).toBe(true);
});

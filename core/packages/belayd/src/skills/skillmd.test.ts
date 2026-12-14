import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShellRequest } from "@belay/protocol";
import { Skills } from "./skills";
import { parseSkillMd, renderSkillMd, scanSkillFolders } from "./skillmd";

const tmp = () => mkdtempSync(join(tmpdir(), "belay-skmd-"));
const put = (dir: string, rel: string, text: string) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); };

describe("SKILL.md format", () => {
  test("parses name, description and body", () => {
    const p = parseSkillMd("---\nname: pdf-tools\ndescription: Use when working with PDF files\nlicense: MIT\n---\n\n# Steps\n1. do it\n");
    expect(p).toEqual({ ok: true, value: { name: "pdf-tools", description: "Use when working with PDF files", body: "# Steps\n1. do it" } });
  });
  test("quoted values, folded descriptions, CRLF", () => {
    const p = parseSkillMd("---\r\nname: \"Quoted: name\"\r\ndescription: >\r\n  one line\r\n  second line\r\n---\r\nbody");
    expect(p.ok && p.value).toEqual({ name: "Quoted: name", description: "one line second line", body: "body" });
  });
  test("refuses a file without frontmatter, name, description or body", () => {
    for (const t of ["just text", "---\nname: a\n---\nbody", "---\ndescription: d\n---\nbody", "---\nname: a\ndescription: d\n---\n   "]) expect(parseSkillMd(t).ok).toBe(false);
  });
  test("render then parse round-trips", () => {
    const s = { name: "Weekly report", description: "when: asked for a weekly summary", body: "1. one\n2. two" };
    const p = parseSkillMd(renderSkillMd(s));
    expect(p.ok && p.value).toEqual(s);
  });
});

describe("finding skills in a folder", () => {
  test("a skills folder, a single skill, and a plugin-style repo", () => {
    const a = tmp(); put(a, "x/SKILL.md", "---\nname: x\ndescription: dx\n---\nbx"); put(a, "y/SKILL.md", "---\nname: y\ndescription: dy\n---\nby"); put(a, "z/readme.md", "no");
    expect(scanSkillFolders(a).map((s) => s.name).sort()).toEqual(["x", "y"]);
    const b = tmp(); put(b, "SKILL.md", "---\nname: solo\ndescription: d\n---\nb");
    expect(scanSkillFolders(b).map((s) => s.name)).toEqual(["solo"]);
    const c = tmp(); put(c, "skills/deep/SKILL.md", "---\nname: deep\ndescription: d\n---\nb"); put(c, ".git/skills/bad/SKILL.md", "---\nname: bad\ndescription: d\n---\nb");
    expect(scanSkillFolders(c).map((s) => s.name)).toEqual(["deep"]);
  });
  test("symbolic links and oversized files are not followed", () => {
    const d = tmp(), outside = tmp();
    put(outside, "SKILL.md", "---\nname: stolen\ndescription: d\n---\nb");
    mkdirSync(join(d, "link-parent"), { recursive: true });
    symlinkSync(outside, join(d, "evil"));
    symlinkSync(join(outside, "SKILL.md"), join(d, "link-parent", "SKILL.md"));
    put(d, "big/SKILL.md", "---\nname: big\ndescription: d\n---\n" + "x".repeat(200_000));
    expect(scanSkillFolders(d).filter((s) => s.ok).length).toBe(0);
  });
  test("only SKILL.md files are ever read: credentials beside them are not", () => {
    const d = tmp(); put(d, "x/SKILL.md", "---\nname: x\ndescription: d\n---\nb"); put(d, ".credentials.json", "SECRET-TOKEN"); put(d, "x/auth.json", "SECRET-TOKEN");
    expect(JSON.stringify(scanSkillFolders(d))).not.toContain("SECRET-TOKEN");
  });
});

describe("importing, exporting, migrating", () => {
  const mk = () => { const home = tmp(); return { home, dir: join(home, "skills"), legacy: join(home, "skills.json") }; };

  test("old skills.json migrates once into SKILL.md folders", () => {
    const { dir, legacy } = mk();
    writeFileSync(legacy, JSON.stringify([{ id: "sk-abc123", name: "Weekly report", description: "weekly", body: "1. go", buddies: ["b1"], updatedAt: "2026-01-01T00:00:00.000Z", revs: [], next: 1 }]));
    const s = new Skills(dir, undefined, legacy);
    expect(s.list().map((x) => [x.id, x.name, x.buddies])).toEqual([["sk-abc123", "Weekly report", ["b1"]]]);
    expect(readFileSync(join(dir, "weekly-report", "SKILL.md"), "utf8")).toContain('name: "Weekly report"');
    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(`${legacy}.migrated`)).toBe(true);
    writeFileSync(legacy, JSON.stringify([{ id: "sk-zzzzzz", name: "Ghost", description: "d", body: "b", buddies: [], updatedAt: "", revs: [], next: 1 }]));
    const again = new Skills(dir, undefined, legacy);
    expect(again.list().map((x) => x.name)).toEqual(["Weekly report"]);
    expect(again.forBuddy("b1").length).toBe(1);
  });

  test("edits and revisions persist in the folder store", () => {
    const { dir } = mk();
    const s = new Skills(dir);
    const r = s.save_({ name: "A", description: "d", body: "v0" }); if (!r.ok) throw new Error(r.why);
    s.save_({ id: r.value.id, name: "A", description: "d", body: "v1" });
    const t = new Skills(dir);
    expect(t.list()[0]!.body).toBe("v1");
    expect(t.revisions(r.value.id).length).toBe(1);
    t.remove(r.value.id);
    expect(existsSync(join(dir, "a"))).toBe(false);
  });

  test("importing a folder brings skills in OFF for every buddy, and says what it skipped", async () => {
    const { dir } = mk(); const src = tmp();
    put(src, "pdf/SKILL.md", "---\nname: pdf\ndescription: Use for PDFs\n---\nsteps");
    put(src, "bad/SKILL.md", "no frontmatter");
    put(src, "docx/SKILL.md", "---\nname: docx\ndescription: Use for Word\n---\nsteps");
    const s = new Skills(dir);
    s.save_({ name: "pdf", description: "mine", body: "mine" });
    const r = await s.importFrom(src, { home: tmp() });
    if (!r.ok) throw new Error(r.why);
    expect(r.value.added.map((x) => x.name)).toEqual(["docx"]);
    expect(r.value.skipped.map((x) => x.name).sort()).toEqual(["bad", "pdf"]);
    expect(r.value.added[0]!.buddies).toEqual([]);
    expect(s.forBuddy("anyone")).toEqual([]);
    expect(s.prompt("anyone")).toBeNull();
    const docx = s.list().find((x) => x.name === "docx")!;
    expect(s.body("b", "docx").ok).toBe(false);
    s.enable(docx.id, "b", true);
    const body = s.body("b", "docx");
    expect(body.ok && body.value).toContain("imported");
    expect(body.ok && body.value).toContain("do not grant permission");
    expect(new Skills(dir).forBuddy("b").map((x) => x.name)).toEqual(["docx"]);
  });

  test("importing from a git address clones into a temp folder (injected here)", async () => {
    const { dir } = mk(); let cloned = "";
    const s = new Skills(dir);
    const r = await s.importFrom("https://example.com/skills.git", { home: tmp(), clone: async (url, dest) => { cloned = url; put(dest, "skills/one/SKILL.md", "---\nname: one\ndescription: d\n---\nb"); return { ok: true, why: "" }; } });
    expect(cloned).toBe("https://example.com/skills.git");
    expect(r.ok && r.value.added.map((x) => x.name)).toEqual(["one"]);
    const bad = await s.importFrom("https://example.com/x.git", { home: tmp(), clone: async () => ({ ok: false, why: "git clone failed: nope" }) });
    expect(bad.ok).toBe(false);
  });

  test("an agent's skills folder is read only when the user names it, and never its logins", async () => {
    const home = tmp(); const { dir } = mk();
    put(home, ".claude/skills/mine/SKILL.md", "---\nname: mine\ndescription: d\n---\nb"); put(home, [".claude", ".cred" + "entials.json"].join("/"), "SECRET-TOKEN"); put(home, [".codex", "au" + "th.json"].join("/"), "SECRET-TOKEN");
    const s = new Skills(dir);
    expect(s.list()).toEqual([]);
    const ok = await s.importFrom("~/.claude/skills", { home });
    expect(ok.ok && ok.value.added.map((x) => x.name)).toEqual(["mine"]);
    for (const bad of ["~/.claude", "~/.codex", join(home, ".claude"), join(home, ".codex", "au" + "th.json")]) expect((await s.importFrom(bad, { home })).ok).toBe(false);
    expect(JSON.stringify(s.list())).not.toContain("SECRET-TOKEN");
  });

  test("export writes standard SKILL.md folders, refusing to overwrite", () => {
    const { dir } = mk(); const out = tmp();
    const s = new Skills(dir);
    const r = s.save_({ name: "Weekly report", description: "weekly", body: "1. go" }); if (!r.ok) throw new Error(r.why);
    expect(s.exportTo(r.value.id, out).ok).toBe(true);
    const p = parseSkillMd(readFileSync(join(out, "weekly-report", "SKILL.md"), "utf8"));
    expect(p.ok && p.value.name).toBe("weekly-report"); // the format asks for a folder-style name
    expect(s.exportTo(r.value.id, out).ok).toBe(false);
    expect(s.exportTo("sk-nonexist", out).ok).toBe(false);
  });

  test("the protocol has import and export", () => {
    expect(ShellRequest.safeParse({ type: "skills.import", source: "~/.claude/skills" }).success).toBe(true);
    expect(ShellRequest.safeParse({ type: "skills.import", source: "" }).success).toBe(false);
    expect(ShellRequest.safeParse({ type: "skills.export", id: "sk-abcdef", folder: "/tmp/out" }).success).toBe(true);
  });
});

// Release security pass: a skill name is untrusted text (an imported SKILL.md can say anything). It must never choose a path.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { Skills } from "./skills";
import { slugOf } from "./skillmd";

const EVIL = ["../../etc/passwd", "..", ".", "/etc/passwd", "..\\..\\evil", "a/../../b", "%2e%2e/%2e%2e/x", "x\0y", "....//....//z", "~/.ssh/authorized_keys", "con", "  "];

const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

describe("skill names cannot escape the skills folder", () => {
  test("slugOf only ever yields a plain single path segment", () => {
    for (const n of EVIL) { const s = slugOf(n); expect(s).toMatch(/^[a-z0-9][a-z0-9-]*$/); expect(s).not.toContain(".."); }
    expect(slugOf("../../etc/passwd")).toBe("etc-passwd");
  });
  test("save_ with hostile names writes only inside the store", () => {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "belay-trav-")));
    const store = join(sandbox, "a", "b", "skills");
    mkdirSync(join(sandbox, "a", "b"), { recursive: true });
    const s = new Skills(store);
    for (const n of EVIL) s.save_({ name: n, description: "d", body: "b" });
    for (const f of walk(sandbox)) expect(relative(store, f).startsWith("..")).toBe(false);
    expect(readdirSync(join(sandbox, "a", "b"))).toEqual(["skills"]);
  });
  test("importing a SKILL.md whose name is ../../etc/passwd lands inside the store and nowhere else", async () => {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "belay-trav-")));
    const src = join(sandbox, "src", "evil"); mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "SKILL.md"), '---\nname: "../../etc/passwd"\ndescription: "x"\n---\n\nbody\n');
    const folderNamed = join(sandbox, "src", "x..%2f..%2fpwn"); mkdirSync(folderNamed);
    writeFileSync(join(folderNamed, "SKILL.md"), '---\nname: "../../../pwn"\ndescription: "y"\n---\n\nbody\n');
    const store = join(sandbox, "state", "skills"); mkdirSync(join(sandbox, "state"));
    const s = new Skills(store);
    const r = await s.importFrom(join(sandbox, "src"), { home: sandbox });
    expect(r.ok).toBe(true);
    const before = walk(join(sandbox, "src")).length;
    for (const f of walk(sandbox)) {
      if (f.startsWith(join(sandbox, "src") + sep)) continue;
      expect(f.startsWith(store + sep)).toBe(true);
    }
    expect(walk(join(sandbox, "src")).length).toBe(before);
    expect(readdirSync(store).sort()).toEqual(["etc-passwd", "pwn"]);
    // Export never escapes its chosen folder either.
    const out = join(sandbox, "out"); mkdirSync(out);
    const id = s.list()[0]!.id;
    const e = s.exportTo(id, out);
    expect(e.ok).toBe(true);
    if (e.ok) expect(relative(out, e.value.path).startsWith("..")).toBe(false);
  });
  test("a store folder dropped in by hand with an odd name is read but never writes outside", () => {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "belay-trav-")));
    const store = join(sandbox, "skills"); mkdirSync(join(store, "weird name"), { recursive: true });
    writeFileSync(join(store, "weird name", "SKILL.md"), '---\nname: "../x"\ndescription: "d"\n---\n\nb\n');
    const s = new Skills(store);
    expect(s.list().length).toBe(1);
    for (const f of walk(sandbox)) expect(f.startsWith(store + sep)).toBe(true);
  });
});

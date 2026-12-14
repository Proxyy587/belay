import { describe, expect, test } from "bun:test";
import { parseWorkflow } from "./parse";

const md = `# Ship the fix

## buddy sprout as research
level: ask
Find the cause of the bug.

## if research contains FOUND else skip 1

## buddy beepo as fix
Fix it using: {{research}}

## approval as ok
Merge the fix?
It touches two files.

## parallel as checks
### buddy pip as lint
Run the linter.
### buddy willo as tests
optional: true
Run the tests.
`;

describe("markdown form", () => {
  test("reads every step type", () => {
    const p = parseWorkflow(md, "markdown");
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.def.name).toBe("Ship the fix");
    expect(p.def.steps.map((s) => `${s.type}:${s.id}`)).toEqual(["buddy:research", "condition:s1", "buddy:fix", "approval:ok", "parallel:checks"]);
    const [r, c, , a, par] = p.def.steps as any[];
    expect(r.level).toBe("ask");
    expect(r.prompt).toBe("Find the cause of the bug.");
    expect(c).toMatchObject({ step: "research", test: "contains", value: "FOUND", otherwise: "skip", skip: 1 });
    expect(a).toMatchObject({ title: "Merge the fix?", detail: "It touches two files." });
    expect(par.steps.map((s: any) => [s.id, s.buddy, s.optional])).toEqual([["lint", "pip", false], ["tests", "willo", true]]);
  });
  test("json and markdown give the same definition", () => {
    const m = parseWorkflow(md, "markdown");
    if (!m.ok) throw new Error(m.why);
    const j = parseWorkflow(JSON.stringify(m.def), "json");
    expect(j).toEqual(m);
  });
  test("bad files say what is wrong", () => {
    const why = (t: string, f: "json" | "markdown" = "markdown") => { const p = parseWorkflow(t, f); return p.ok ? "OK" : p.why; };
    expect(why("## buddy beepo\nhi")).toContain("title");
    expect(why("# x\n## dance\nhi")).toContain("unknown step");
    expect(why("# x\n### buddy a\nhi")).toContain("parallel");
    expect(why("# x\n## buddy beepo as a\nuse {{b}}")).toContain("not an earlier step");
    expect(why("# x\n## if nothing ok")).toContain("not an earlier step");
    expect(why("# x\n## buddy beepo as a\nhi\n## buddy beepo as a\nhi")).toContain('two steps are called "a"');
    expect(why("# x\n## buddy beepo as a\nlevel: god\nhi")).toContain("level must be");
    expect(why("# x\n## buddy beepo as a\nhi\n## if a contains\n")).toContain("needs a value");
    expect(why("{nope", "json")).toContain("not valid JSON");
    expect(why(JSON.stringify({ name: "x", steps: [] }), "json")).toContain("steps");
  });
  test("parallel children cannot read each other's output", () => {
    const t = "# x\n## parallel as p\n### buddy beepo as a\nhi\n### buddy pip as b\nuse {{a}}";
    expect(parseWorkflow(t, "markdown").ok).toBe(false);
  });
});

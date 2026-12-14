import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import * as F from "./files";
import { belongs, parseCwds, parseListeners } from "./ports";
import { handleFiles } from "./handler";

let base: string, root: string, outside: string;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "belay-files-")));
  root = join(base, "ws"); outside = join(base, "secret");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, ".git"));
  mkdirSync(outside);
  writeFileSync(join(outside, "key.txt"), "TOPSECRET");
  writeFileSync(join(root, "src", "app.ts"), "const hello = 1;\n");
  writeFileSync(join(root, "README.md"), "# hi\nneedle here\n");
  writeFileSync(join(root, "bin.dat"), Buffer.from([1, 2, 0, 3]));
  symlinkSync(outside, join(root, "link"));
  symlinkSync(join(outside, "key.txt"), join(root, "keylink"));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("path escape", () => {
  for (const bad of ["../secret/key.txt", "src/../../secret/key.txt", "/etc/passwd", "link/key.txt", "keylink", "link", "src/\0x"]) {
    test(`read refuses ${JSON.stringify(bad)}`, () => { expect(F.read(root, bad).ok).toBe(false); });
  }
  test("list refuses escapes", () => {
    expect(F.list(root, "..").ok).toBe(false);
    expect(F.list(root, "link").ok).toBe(false);
  });
  test("write refuses escapes and leaves the outside file alone", () => {
    for (const bad of ["../secret/new.txt", "link/new.txt", "keylink", "../secret/key.txt", "/tmp/x"]) expect(F.write(root, bad, "pwned", null, true).ok).toBe(false);
    expect(readFileSync(join(outside, "key.txt"), "utf8")).toBe("TOPSECRET");
    expect(existsSync(join(outside, "new.txt"))).toBe(false);
  });
  test("write refuses .git", () => { expect(F.write(root, ".git/config", "x", null, true).ok).toBe(false); });
  test("write refuses .git spelled in another case (case-insensitive disks)", () => {
    expect(F.write(root, ".GIT/hooks/pre-commit", "x", null, true).ok).toBe(false);
    expect(F.write(root, ".Git/config", "x", null, true).ok).toBe(false);
  });
  test("write refuses a dangling symlink that points outside", () => {
    symlinkSync(join(outside, "not-yet.txt"), join(root, "dangling"));
    expect(F.write(root, "dangling", "pwned", null, true).ok).toBe(false);
    expect(existsSync(join(outside, "not-yet.txt"))).toBe(false);
  });
  test("a normal nested path is fine", () => { expect(F.read(root, "src/../src/app.ts").ok).toBe(true); });
});

describe("list and read", () => {
  test("folders first, .git hidden", () => {
    const r = F.list(root, "");
    if (r.ok) { expect(r.value.find((e) => e.name === ".git")).toBeUndefined(); expect(r.value[0]!.dir).toBe(true); }
  });
  test("reads text, flags binary", () => {
    const t = F.read(root, "README.md");
    expect(t.ok && t.value.content).toContain("needle");
    const b = F.read(root, "bin.dat");
    expect(b.ok && b.value.binary).toBe(true);
  });
});

describe("write and conflict", () => {
  test("new file, then save with the right mtime, then a conflict", () => {
    const a = F.write(root, "notes/a.txt", "one", null, false);
    expect(a.ok && "mtimeMs" in a.value).toBe(true);
    const m = (a as any).value.mtimeMs as number;
    const b = F.write(root, "notes/a.txt", "two", m, false);
    expect(b.ok && "mtimeMs" in b.value).toBe(true);
    // Changed on disk behind the editor's back.
    const p = join(root, "notes", "a.txt");
    writeFileSync(p, "external"); const t = new Date(Date.now() + 5000); utimesSync(p, t, t);
    const c = F.write(root, "notes/a.txt", "mine", m, false);
    expect(c.ok && "conflict" in c.value).toBe(true);
    expect(readFileSync(p, "utf8")).toBe("external");
    const d = F.write(root, "notes/a.txt", "mine", m, true);
    expect(d.ok && "mtimeMs" in d.value).toBe(true);
    expect(readFileSync(p, "utf8")).toBe("mine");
  });
  test("creating a file that appeared meanwhile is a conflict", () => {
    const r = F.write(root, "README.md", "x", null, false);
    expect(r.ok && "conflict" in r.value).toBe(true);
  });
});

describe("quick open ranking", () => {
  const files = ["src/app.ts", "src/components/Button.tsx", "README.md", "docs/application-notes.md", "a/b/package.json"];
  test("name beats path", () => { expect(F.rank(files, "app")[0]).toBe("src/app.ts"); });
  test("fuzzy subsequence", () => { expect(F.rank(files, "btn")).toContain("src/components/Button.tsx"); expect(F.rank(files, "zzz")).toEqual([]); });
  test("empty query lists files", () => { expect(F.rank(files, "").length).toBe(5); });
});

describe("handler", () => {
  const ws = { id: "ws-aaaaaa", get path() { return root; }, archived: false } as any;
  const deps = { workspace: (id: string) => (id === ws.id ? ws : undefined), workspaces: () => [ws], declaredPorts: () => [] };
  test("unknown workspace is refused", async () => {
    expect((await handleFiles({ type: "files.read", workspaceId: "ws-nope00", path: "a" }, deps)).type).toBe("files.refused");
  });
  test("escape over the handler is refused", async () => {
    expect((await handleFiles({ type: "files.read", workspaceId: ws.id, path: "../secret/key.txt" }, deps)).type).toBe("files.refused");
    expect((await handleFiles({ type: "files.write", workspaceId: ws.id, path: "link/x", content: "x", expectMtimeMs: null, force: true }, deps)).type).toBe("files.refused");
  });
  test("find and search work in a plain folder", async () => {
    expect((await handleFiles({ type: "files.find", workspaceId: ws.id, query: "app" }, deps)).data).toMatchObject({ paths: ["src/app.ts"] });
    const s: any = await handleFiles({ type: "files.search", workspaceId: ws.id, query: "NEEDLE" }, deps);
    expect(s.data.hits.map((h: any) => [h.path, h.line])).toEqual([["README.md", 2]]);
  });
});

describe("git workspace", () => {
  test("find and search use git and skip ignored files", async () => {
    const g = join(base, "repo"); mkdirSync(g);
    execSync("git init -q", { cwd: g });
    writeFileSync(join(g, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(g, "ignored.txt"), "needle");
    writeFileSync(join(g, "seen.txt"), "a needle\n");
    expect(await F.find(g, "")).toContain("seen.txt");
    expect(await F.find(g, "")).not.toContain("ignored.txt");
    const hits = await F.search(g, "ws-x", "needle");
    expect(hits.map((h) => h.path)).toEqual(["seen.txt"]);
  });

  test("names with accents come back as written, not as git's quoted octal", async () => {
    const g = join(base, "repo-utf8"); mkdirSync(g);
    execSync("git init -q", { cwd: g });
    writeFileSync(join(g, "café.txt"), "a needle\n");
    expect(await F.find(g, "")).toContain("café.txt");
    expect((await F.search(g, "ws-x", "needle")).map((h) => h.path)).toEqual(["café.txt"]);
  });
});

describe("protocol", () => {
  test("files and ports requests parse; a bad one does not", async () => {
    const { ShellRequest } = await import("@belay/protocol");
    expect(ShellRequest.safeParse({ type: "files.write", workspaceId: "ws-aaaaaa", path: "a", content: "x", expectMtimeMs: null }).success).toBe(true);
    expect(ShellRequest.safeParse({ type: "files.search", query: "x" }).success).toBe(true);
    expect(ShellRequest.safeParse({ type: "ports.list", workspaceId: "ws-aaaaaa" }).success).toBe(true);
    expect(ShellRequest.safeParse({ type: "files.read", workspaceId: "ws-aaaaaa" }).success).toBe(false);
  });
});

describe("ports", () => {
  test("parses lsof output and attributes by cwd", () => {
    const out = "p100\ncnode\nn*:3000\nn[::1]:3000\np200\ncpostgres\nn127.0.0.1:5432\np300\ncbun\nn*:8080\n";
    const l = parseListeners(out);
    expect(l.map((x) => x.port)).toEqual([3000, 5432, 8080]);
    const cwds = parseCwds("p100\nfcwd\nn/work/ws1/app\np200\nfcwd\nn/var/db\np300\nfcwd\nn/work/ws10\n");
    expect(belongs(l, cwds, "/work/ws1", []).map((p) => p.port)).toEqual([3000]);
    expect(belongs(l, cwds, "/work/ws1", [8080]).map((p) => [p.port, p.declared])).toEqual([[3000, false], [8080, true]]);
  });
});

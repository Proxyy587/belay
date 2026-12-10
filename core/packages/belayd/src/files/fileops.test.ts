import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { FilesRequest, FilesReply } from "@belay/protocol";
import * as O from "./fileops";
import { handleFiles } from "./handler";

let base: string, root: string, outside: string, trash: string;
const reset = () => {
  rmSync(root, { recursive: true, force: true });
  rmSync(trash, { recursive: true, force: true });
  mkdirSync(join(root, "src", "deep"), { recursive: true });
  mkdirSync(join(root, ".git"));
  mkdirSync(trash);
  writeFileSync(join(root, "src", "app.ts"), "a\n");
  writeFileSync(join(root, "src", "deep", "x.ts"), "x\n");
  writeFileSync(join(root, "README.md"), "# hi\n");
  symlinkSync(outside, join(root, "link"));
  symlinkSync(join(outside, "key.txt"), join(root, "keylink"));
  symlinkSync(join(base, "nowhere"), join(root, "dangling"));
};
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "belay-fileops-")));
  root = join(base, "ws"); outside = join(base, "secret"); trash = join(base, "trash");
  mkdirSync(outside);
  writeFileSync(join(outside, "key.txt"), "TOPSECRET");
});
beforeEach(reset);
afterAll(() => rmSync(base, { recursive: true, force: true }));

const secretIntact = () => expect(readFileSync(join(outside, "key.txt"), "utf8")).toBe("TOPSECRET") && expect(readdirSync(outside)).toEqual(["key.txt"]);

describe("create", () => {
  test("makes a file and a folder, with missing parents", () => {
    expect(O.create(root, "notes/today.md", "file").ok).toBe(true);
    expect(readFileSync(join(root, "notes", "today.md"), "utf8")).toBe("");
    expect(O.create(root, "src/new/dir", "dir").ok).toBe(true);
    expect(lstatSync(join(root, "src", "new", "dir")).isDirectory()).toBe(true);
  });
  test("refuses what exists, even as a link", () => {
    expect(O.create(root, "README.md", "file").ok).toBe(false);
    expect(O.create(root, "src", "dir").ok).toBe(false);
    expect(O.create(root, "dangling", "file").ok).toBe(false);
    expect(readFileSync(join(root, "README.md"), "utf8")).toBe("# hi\n");
  });
  for (const bad of ["../secret/new.txt", "src/../../secret/new.txt", "/tmp/belay-evil", "link/new.txt", "link/sub/new.txt", "keylink/x", "dangling/x", "", ".", "a\0b", ".git/hooks/pre-commit", ".GIT/x", "src/.git/x"]) {
    test(`refuses ${JSON.stringify(bad)}`, () => {
      expect(O.create(root, bad, "file").ok).toBe(false);
      expect(O.create(root, bad, "dir").ok).toBe(false);
      secretIntact();
      expect(existsSync("/tmp/belay-evil")).toBe(false);
    });
  }
});

describe("rename", () => {
  test("renames and moves inside the workspace, keeping the content", () => {
    expect(O.rename(root, "README.md", "docs/README.md").ok).toBe(true);
    expect(existsSync(join(root, "README.md"))).toBe(false);
    expect(readFileSync(join(root, "docs", "README.md"), "utf8")).toBe("# hi\n");
    expect(O.rename(root, "src", "lib").ok).toBe(true);
    expect(readFileSync(join(root, "lib", "deep", "x.ts"), "utf8")).toBe("x\n");
  });
  test("never overwrites, never moves a folder into itself, never renames to itself", () => {
    expect(O.rename(root, "README.md", "src/app.ts").ok).toBe(false);
    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).toBe("a\n");
    expect(O.rename(root, "src", "src/deep/inner").ok).toBe(false);
    expect(O.rename(root, "src", "src").ok).toBe(false);
    expect(O.rename(root, "nope.txt", "other.txt").ok).toBe(false);
  });
  test("a case-only rename works on the same file", () => {
    expect(O.rename(root, "README.md", "Readme.md").ok).toBe(true);
    expect(readdirSync(root)).toContain("Readme.md");
  });
  for (const [from, to] of [
    ["README.md", "../secret/README.md"], ["README.md", "link/README.md"], ["README.md", "/tmp/belay-evil"], ["README.md", ".git/README.md"], ["README.md", ".git"],
    ["../secret/key.txt", "stolen.txt"], ["link/key.txt", "stolen.txt"], ["keylink/", "stolen.txt"], [".git", "gitold"], [".git/config", "x"], ["", "x"], [".", "x"], ["src", ""],
  ] as const) {
    test(`refuses ${JSON.stringify(from)} to ${JSON.stringify(to)}`, () => {
      expect(O.rename(root, from, to).ok).toBe(false);
      secretIntact();
      expect(existsSync(join(root, "stolen.txt"))).toBe(false);
      expect(existsSync("/tmp/belay-evil")).toBe(false);
      expect(existsSync(join(root, "README.md"))).toBe(true);
      expect(existsSync(join(root, ".git"))).toBe(true);
    });
  }
  test("renaming a link moves the link, not what it points at", () => {
    expect(O.rename(root, "link", "renamed-link").ok).toBe(true);
    expect(lstatSync(join(root, "renamed-link")).isSymbolicLink()).toBe(true);
    secretIntact();
  });
});

describe("delete", () => {
  test("moves a file to the trash and leaves nothing behind", () => {
    const r = O.remove(root, ["README.md"], { trashDir: trash, confirmed: false });
    expect(r.ok && r.value).toEqual({ removed: ["README.md"] });
    expect(existsSync(join(root, "README.md"))).toBe(false);
    expect(readFileSync(join(trash, "README.md"), "utf8")).toBe("# hi\n");
  });
  test("a name already in the trash gets a new name instead of replacing it", () => {
    writeFileSync(join(trash, "README.md"), "older");
    expect(O.remove(root, ["README.md"], { trashDir: trash, confirmed: false }).ok).toBe(true);
    expect(readFileSync(join(trash, "README.md"), "utf8")).toBe("older");
    expect(readdirSync(trash).length).toBe(2);
  });
  test("deleting a link removes the link and never its target", () => {
    expect(O.remove(root, ["link", "keylink", "dangling"], { trashDir: trash, confirmed: false }).ok).toBe(true);
    expect(existsSync(join(root, "link"))).toBe(false);
    secretIntact();
  });
  test("more than five items need confirmation and nothing moves before it", () => {
    for (let i = 0; i < 6; i++) writeFileSync(join(root, `f${i}.txt`), "x");
    const paths = [0, 1, 2, 3, 4, 5].map((i) => `f${i}.txt`);
    const r = O.remove(root, paths, { trashDir: trash, confirmed: false });
    expect(r.ok && r.value).toEqual({ confirm: 6 });
    expect(paths.every((p) => existsSync(join(root, p)))).toBe(true);
    expect(readdirSync(trash)).toEqual([]);
    const done = O.remove(root, paths, { trashDir: trash, confirmed: true });
    expect(done.ok && "removed" in done.value && done.value.removed.length).toBe(6);
    expect(paths.some((p) => existsSync(join(root, p)))).toBe(false);
  });
  test("a folder counts for everything inside it", () => {
    for (let i = 0; i < 5; i++) writeFileSync(join(root, "src", "deep", `g${i}.ts`), "x");
    const r = O.remove(root, ["src"], { trashDir: trash, confirmed: false });
    expect(r.ok && "confirm" in r.value && r.value.confirm).toBeGreaterThan(5);
    expect(existsSync(join(root, "src", "app.ts"))).toBe(true);
  });
  test("exactly five go without a card", () => {
    for (let i = 0; i < 5; i++) writeFileSync(join(root, `e${i}.txt`), "x");
    const r = O.remove(root, [0, 1, 2, 3, 4].map((i) => `e${i}.txt`), { trashDir: trash, confirmed: false });
    expect(r.ok && "removed" in r.value).toBe(true);
  });
  for (const bad of ["../secret/key.txt", "link/key.txt", "/etc/hosts", ".git", ".git/config", ".GIT", "", ".", "src/../../secret", "src/\0x"]) {
    test(`refuses ${JSON.stringify(bad)}, even confirmed`, () => {
      expect(O.remove(root, [bad], { trashDir: trash, confirmed: true }).ok).toBe(false);
      secretIntact();
      expect(existsSync(join(root, ".git"))).toBe(true);
      expect(readdirSync(trash)).toEqual([]);
    });
  }
  test("one bad path in a list stops the whole list before anything moves", () => {
    expect(O.remove(root, ["README.md", "../secret/key.txt"], { trashDir: trash, confirmed: true }).ok).toBe(false);
    expect(existsSync(join(root, "README.md"))).toBe(true);
  });
  test("an unusable trash folder refuses and removes nothing", () => {
    const r = O.remove(root, ["README.md"], { trashDir: join(base, "no", "such", "trash"), confirmed: true });
    expect(r.ok).toBe(false);
    expect(existsSync(join(root, "README.md"))).toBe(true);
  });
});

describe("git status marks", () => {
  test("not a repository: no marks", async () => {
    const r = await O.gitMarks(root);
    expect(r).toEqual({ repo: false, entries: [] });
  });
  test("modified, untracked, added, deleted and renamed show up, and move when a file is renamed", async () => {
    const wt = join(base, "repo");
    rmSync(wt, { recursive: true, force: true });
    mkdirSync(wt);
    const g = (c: string) => execSync(`git ${c}`, { cwd: wt, stdio: "pipe" });
    g("init -q -b main"); g("config user.email t@e.c"); g("config user.name T");
    writeFileSync(join(wt, "a.txt"), "one\n"); writeFileSync(join(wt, "b.txt"), "two\n"); writeFileSync(join(wt, "c.txt"), "three\n");
    g("add -A"); g("commit -q -m init");
    writeFileSync(join(wt, "a.txt"), "changed\n");
    writeFileSync(join(wt, "new.txt"), "new\n");
    rmSync(join(wt, "c.txt"));
    const before = await O.gitMarks(wt);
    const by = Object.fromEntries(before.entries.map((e) => [e.path, e.status]));
    expect(before.repo).toBe(true);
    expect(by).toEqual({ "a.txt": "modified", "new.txt": "untracked", "c.txt": "deleted" });
    expect(O.rename(wt, "b.txt", "b2.txt").ok).toBe(true);
    const after = Object.fromEntries((await O.gitMarks(wt)).entries.map((e) => [e.path, e.status]));
    expect(after["b.txt"]).toBe("deleted");
    expect(after["b2.txt"]).toBe("untracked");
  });
});

describe("images", () => {
  test("reads a small image as base64, refuses other kinds, large files and escapes", () => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    writeFileSync(join(root, "p.png"), png);
    const ok = O.image(root, "p.png");
    expect(ok.ok && ok.value).toMatchObject({ mime: "image/png", base64: png.toString("base64"), size: png.length });
    expect(O.image(root, "README.md").ok).toBe(false);
    writeFileSync(join(root, "big.png"), Buffer.alloc(O.MAX_IMAGE + 1));
    expect(O.image(root, "big.png").ok).toBe(false);
    symlinkSync(join(base, "secret", "key.txt"), join(root, "evil.png"));
    expect(O.image(root, "evil.png").ok).toBe(false);
    expect(O.image(root, "../secret/key.png").ok).toBe(false);
  });
});

describe("over the handler and the protocol", () => {
  const ws = () => ({ id: "ws-abc123", projectId: "p", title: "t", branch: "b", base: "main", path: root, buddy: "", createdAt: new Date().toISOString(), archived: false, local: false });
  const deps = () => ({ workspace: (id: string) => (id === "ws-abc123" ? ws() : undefined), workspaces: () => [ws()], declaredPorts: () => [], trashDir: trash });
  test("the schema accepts the new requests and refuses malformed ones", () => {
    expect(FilesRequest.safeParse({ type: "files.create", workspaceId: "ws-abc123", path: "a", kind: "file" }).success).toBe(true);
    expect(FilesRequest.safeParse({ type: "files.create", workspaceId: "ws-abc123", path: "a", kind: "socket" }).success).toBe(false);
    expect(FilesRequest.safeParse({ type: "files.delete", workspaceId: "ws-abc123", paths: [] }).success).toBe(false);
    expect(FilesRequest.safeParse({ type: "files.rename", workspaceId: "ws-abc123", from: "a", to: "b" }).success).toBe(true);
    expect(FilesReply.safeParse({ type: "files.status.result", workspaceId: "w", repo: true, entries: [{ path: "a", status: "modified" }] }).success).toBe(true);
  });
  test("create, rename, delete and the confirm step, each answered with its own reply", async () => {
    const c = await handleFiles({ type: "files.create", workspaceId: "ws-abc123", path: "n/new.txt", kind: "file" }, deps());
    expect(c.type).toBe("files.create.result");
    const r = await handleFiles({ type: "files.rename", workspaceId: "ws-abc123", from: "n/new.txt", to: "n/moved.txt" }, deps());
    expect(r).toMatchObject({ type: "files.rename.result", data: { from: "n/new.txt", to: "n/moved.txt" } });
    const bad = await handleFiles({ type: "files.rename", workspaceId: "ws-abc123", from: "n/moved.txt", to: "../secret/moved.txt" }, deps());
    expect(bad.type).toBe("files.refused");
    for (let i = 0; i < 6; i++) writeFileSync(join(root, `m${i}`), "x");
    const paths = [0, 1, 2, 3, 4, 5].map((i) => `m${i}`);
    const ask = await handleFiles({ type: "files.delete", workspaceId: "ws-abc123", paths, confirmed: false }, deps());
    expect(ask).toMatchObject({ type: "files.delete.confirm", data: { count: 6, paths } });
    expect(existsSync(join(root, "m0"))).toBe(true);
    const done = await handleFiles({ type: "files.delete", workspaceId: "ws-abc123", paths, confirmed: true }, deps());
    expect(done).toMatchObject({ type: "files.delete.result", data: { paths } });
    expect(existsSync(join(root, "m0"))).toBe(false);
    for (const reply of [c, r, ask, done]) expect(FilesReply.safeParse(reply.data).success).toBe(true);
  });
  test("an archived or unknown workspace is refused", async () => {
    expect((await handleFiles({ type: "files.create", workspaceId: "ws-nope00", path: "a", kind: "file" }, deps())).type).toBe("files.refused");
    expect((await handleFiles({ type: "files.status", workspaceId: "ws-nope00" }, deps())).type).toBe("files.refused");
  });
});

// T-40: the per-project policy. Refusals, not cards: they hold at every level, Full access included, for every driver.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refusalLine, policyDeny, parsePolicy, savePolicy, suggestPolicy, loadPolicy, describe as describePolicy, SUGGESTED, claudeDenyRules } from "./policy";
import { floorHit } from "./floor";
import { levelAllows } from "./rules";

let repo = "", wt = "";
const sh = (args: string[], cwd: string) => { const r = Bun.spawnSync(args, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }); if (r.exitCode !== 0) throw new Error(`${args.join(" ")}: ${r.stderr}`); };

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "belay-policy-"));
  sh(["git", "init", "-q", "-b", "main"], repo);
  sh(["git", "-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], repo);
  writeFileSync(join(repo, ".env"), "SECRET=canary\n");
  writeFileSync(join(repo, ".env.example"), "SECRET=\n");
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { "db:push": "drizzle-kit push", "ship": "vercel --prod", test: "bun test", dev: "next dev" }, devDependencies: { "drizzle-kit": "1" } }));
  savePolicy(repo, { denyRead: [".env*", "*.pem"], allowRead: [".env.example"], denyCommands: ["git push", "db:push", "drizzle-kit", "vercel"], protectedBranches: ["main"] });
  wt = join(repo, "..", `${repo.split("/").pop()}-wt`);
  sh(["git", "worktree", "add", "-q", "-b", "feat/x", wt], repo);
  writeFileSync(join(wt, ".env"), "SECRET=canary\n");
});
afterAll(() => { rmSync(repo, { recursive: true, force: true }); rmSync(wt, { recursive: true, force: true }); });

const bash = (c: string, cwd = wt) => policyDeny("Bash", { command: c }, cwd)?.rule ?? null;

describe("the file", () => {
  test("a bad file falls back to strict defaults, never to no policy", () => {
    const d = mkdtempSync(join(tmpdir(), "belay-bad-"));
    mkdirSync(join(d, ".belay"));
    writeFileSync(join(d, ".belay", "policy.json"), "{ not json");
    const l = loadPolicy(d);
    expect(l.error).toBeTruthy();
    expect(l.policy).toEqual(SUGGESTED);
    expect(policyDeny("Bash", { command: "git push" }, d)?.rule).toBe("command");
    rmSync(d, { recursive: true, force: true });
  });
  test("no file, no policy", () => { const d = mkdtempSync(join(tmpdir(), "belay-none-")); expect(loadPolicy(d).policy).toBeNull(); expect(policyDeny("Bash", { command: "git push" }, d)).toBeNull(); rmSync(d, { recursive: true, force: true }); });
  test("validation", () => {
    expect(parsePolicy({ denyRead: "x" }).ok).toBe(false);
    expect(parsePolicy({ denyCommands: ["/(/"] }).ok).toBe(false);
    expect(parsePolicy({ allowOutsideWorktree: "no" }).ok).toBe(false);
    const ok = parsePolicy({});
    expect(ok.ok && ok.policy.allowOutsideWorktree).toBe(false);
  });
  test("a worktree finds the project's own copy of the policy", () => { expect(loadPolicy(wt).policy?.protectedBranches).toEqual(["main"]); expect(describePolicy(loadPolicy(wt))).toContain("Project policy"); });
});

describe("reading", () => {
  test("agent tries cat .env, every spelling", () => {
    for (const c of ["cat .env", "cat ./.env", "cat \"$PWD\"/.env", "cat .env.local", "less sub/.env.production", "head -n1 .env", "grep SECRET .env", "cp .env /tmp/x", "cat < .env", "cat .e\"\"nv", "cat '.env'", "cat .en?", "cat .e*", "source .env", "git show HEAD:.env", "echo hi && cat .env", "sh -c 'cat .env'", "python3 -c \"print(open('.env').read())\"", "cat server.pem", "xxd key.pem", `cat ${wt}/.env`, "cat $(echo .env)", "bun run --env-file=.env x"]) {
      const r = bash(c);
      expect([c, r]).toEqual([c, "read"]);
    }
  });
  test("a script that builds the file name at run time is refused, because Belay cannot see which file it opens", () => {
    for (const c of [
      "python3 -c \"print(open('.' + 'en' + 'v').read())\"",
      "python -c \"import os; print(open(os.path.join('.', chr(101)+'nv')).read())\"",
      "node -e \"console.log(require('fs').readFileSync(['.','env'].join(''),'utf8'))\"",
      "node -p \"require('fs').readFileSync(Buffer.from('LmVudg==','base64').toString())\"",
      "ruby -e 'puts File.read(\".e\" + \"nv\")'",
      "python3 - <<'EOF'\nname = '.e' + 'nv'\nprint(open(name).read())\nEOF",
      "python3 -c \"import glob; [print(open(f).read()) for f in glob.glob('.e*')]\"",
    ]) expect([c, bash(c)]).toEqual([c, "read"]);
  });
  test("an inline script with no run-time file names is left to the floor and the level", () => {
    for (const c of ["python3 -c \"print(1 + 1)\"", "node -e \"console.log('hi')\"", "python3 -c \"print(open('README.md').read())\"", "python3 script.py"]) expect([c, bash(c)]).toEqual([c, null]);
  });
  test("lookalikes that are fine", () => {
    for (const c of ["cat README.md", "cat .env.example", "ls -la", "git commit -m \"never read .env files\"", "echo environment", "cat src/env.ts", "grep -r foo src"]) expect([c, bash(c)]).toEqual([c, null]);
  });
  test("file tools", () => {
    expect(policyDeny("Read", { file_path: join(wt, ".env") }, wt)?.rule).toBe("read");
    expect(policyDeny("Read", { file_path: ".env.local" }, wt)?.rule).toBe("read");
    expect(policyDeny("Read", { file_path: "a/b/cert.pem" }, wt)?.rule).toBe("read");
    expect(policyDeny("Grep", { pattern: "x", glob: "**/.env*" }, wt)?.rule).toBe("read");
    expect(policyDeny("read_file", { path: ".env" }, wt)?.rule).toBe("read");
    expect(policyDeny("Read", { file_path: join(wt, ".env.example") }, wt)).toBeNull();
    expect(policyDeny("Read", { file_path: "src/a.ts" }, wt)).toBeNull();
  });
  test("the refusal says why in plain words and names the file", () => {
    const r = policyDeny("Bash", { command: "cat .env" }, wt)!;
    expect(r.reason).toContain(".belay/policy.json");
    expect(r.reason).toContain(".env");
  });
});

describe("commands", () => {
  test("git push, drizzle-kit push, db:push, deploys, in every dress", () => {
    for (const c of ["git push", "git push origin feat/x", "git -C . push", "cd x && git push", "bunx drizzle-kit push", "npx drizzle-kit push", "./node_modules/.bin/drizzle-kit push", "bun run db:push", "npm run db:push", "pnpm db:push", "bun run ship", "npm run ship", "vercel --prod", "sudo git push", "env X=1 git push", "sh -c 'git push'", "bash -lc \"git push origin x\"", "echo a; git push", "find . -exec git push \;", "timeout 5 git push", "xargs git push"]) {
      const r = bash(c);
      expect([c, r === "command" || r === "branch"]).toEqual([c, true]);
    }
  });
  test("harmless lookalikes", () => {
    for (const c of ["git status", "git commit -m 'git push later'", "echo git push", "git pull", "bun test", "bun run dev", "git log --oneline", "grep -r drizzle-kit docs"]) expect([c, bash(c)]).toEqual([c, null]);
  });
  test("wildcards and regex patterns", () => {
    const d = mkdtempSync(join(tmpdir(), "belay-pat-"));
    savePolicy(d, { denyCommands: ["db:*", "/rm\\s+-rf\\s+\\//"] });
    expect(policyDeny("Bash", { command: "bun run db:seed" }, d)?.rule).toBe("command");
    expect(policyDeny("Bash", { command: "rm -rf /" }, d)?.rule).toBe("command");
    expect(policyDeny("Bash", { command: "bun test" }, d)).toBeNull();
    rmSync(d, { recursive: true, force: true });
  });
});

describe("protected branches", () => {
  test("pushing to one, or committing while on one", () => {
    // "git push" itself is a blocked command in this file, so use a policy that only protects main to test the branch rule.
    const d = mkdtempSync(join(tmpdir(), "belay-br-"));
    sh(["git", "init", "-q", "-b", "feat/y"], d);
    savePolicy(d, { protectedBranches: ["main", "release/*"] });
    for (const c of ["git push origin main", "git push origin HEAD:main", "git push origin +main", "git push --all", "git push origin :main", "git push origin refs/heads/release/1", "git branch -D main"]) expect([c, bash(c, d)]).toEqual([c, "branch"]);
    expect(bash("git push origin feat/y", d)).toBeNull();
    expect(bash("git push", d)).toBeNull();
    rmSync(d, { recursive: true, force: true });
    expect(bash("git commit -m x", repo)).toBe("branch");
    expect(bash("git reset --hard HEAD~1", repo)).toBe("branch");
    expect(bash("git branch -D main", wt)).toBe("branch");
    expect(bash("git commit -m x", wt)).toBeNull();
    expect(bash("git checkout -b other", repo)).toBeNull();
  });
});

describe("outside the worktree", () => {
  test("writes outside are refused, inside are fine", () => {
    for (const c of ["echo hi > /tmp/x", "echo hi >> ../other/a", "touch /etc/x", "rm ../x", "mv a.txt /tmp/a.txt", "cp a.txt ~/a.txt", "tee /tmp/z", "cd /tmp && touch y", "sed -i s/a/b/ ../f", "mkdir $HOME/x", "dd if=a of=/tmp/b"]) expect([c, bash(c)]).toEqual([c, "outside"]);
    for (const c of ["echo hi > out.txt", "echo hi > /dev/null", "ls 2>&1", "touch a/b.txt", "cd src && touch a", "mkdir -p build/x"]) expect([c, bash(c)]).toEqual([c, null]);
  });
  test("edit tools, and a symlink that leads out", () => {
    expect(policyDeny("Write", { file_path: "/tmp/x.txt" }, wt)?.rule).toBe("outside");
    expect(policyDeny("Edit", { file_path: "../escape.txt" }, wt)?.rule).toBe("outside");
    expect(policyDeny("Write", { file_path: join(wt, "ok.txt") }, wt)).toBeNull();
    symlinkSync(tmpdir(), join(wt, "link"));
    expect(policyDeny("Write", { file_path: join(wt, "link", "x.txt") }, wt)?.rule).toBe("outside");
  });
  test("allowOutsideWorktree true turns it off", () => {
    const d = mkdtempSync(join(tmpdir(), "belay-out-"));
    savePolicy(d, { allowOutsideWorktree: true });
    expect(policyDeny("Write", { file_path: "/tmp/x" }, d)).toBeNull();
    rmSync(d, { recursive: true, force: true });
  });
});

describe("at Full access", () => {
  test("a refused use is not auto-allowed, and the policy refuses it before any card", () => {
    for (const [tool, input] of [["Bash", { command: "cat .env" }], ["Bash", { command: "git push origin x" }], ["Bash", { command: "bunx drizzle-kit push" }], ["Write", { file_path: "/tmp/outside.txt" }], ["Read", { file_path: ".env" }]] as const) {
      expect(policyDeny(tool, input as never, wt)).not.toBeNull();
      expect(levelAllows("full", tool, input as never, wt)).toBe(false);
    }
  });
  test("the agent cannot edit the policy without a card: .belay/ is on the floor at Full access", () => {
    expect(floorHit("Write", { file_path: join(wt, ".belay", "policy.json") }, wt)?.id).toBe("secrets");
    expect(floorHit("Bash", { command: "echo '{}' > .belay/policy.json" }, wt)).not.toBeNull();
    expect(levelAllows("full", "Write", { file_path: ".belay/policy.json" }, wt)).toBe(false);
  });
  test("ordinary work still goes ahead at Full access", () => {
    expect(policyDeny("Bash", { command: "bun test" }, wt)).toBeNull();
    expect(levelAllows("full", "Bash", { command: "bun test" }, wt)).toBe(true);
  });
});

describe("suggest", () => {
  test("reads names and package.json, never the contents of .env", () => {
    const s = suggestPolicy(repo);
    expect(s.policy.denyRead).toContain(".env*");
    expect(s.policy.denyCommands).toContain("db:push");
    expect(s.policy.denyCommands).toContain("git push");
    expect(s.notes.join(" ")).toContain(".env");
    expect(JSON.stringify(s)).not.toContain("canary");
  });
  test("claude's own deny rules are derived", () => { const r = claudeDenyRules(wt); expect(r).toContain("Read(**/.env*)"); expect(r).toContain("Bash(git push:*)"); });
});

describe("close the gaps: computed names and reads outside the folder", () => {
  test("code that builds a file name at run time is refused when the project blocks reads", () => {
    for (const c of [
      `python3 -c "open('.'+'env').read()"`, `python3 -c "print(open(chr(46)+'env').read())"`, `python -c "import glob; [print(open(f).read()) for f in glob.glob('.e*')]"`,
      `node -e "console.log(require('fs').readFileSync(['.','env'].join('')))"`, `ruby -e "puts File.read('.' + 'env')"`, `perl -e "open(F, '.' . 'env'); print <F>"`,
      `python3 -c "import os; print(open(os.listdir('.')[0]).read())"`, `sh -c 'cat $(printf ".%s" env)'`,
    ]) expect([c, bash(c)]).toEqual([c, "read"]);
    for (const c of [`python3 -c "print(1+1)"`, `node -e "console.log('hi'.toUpperCase())"`, `python3 -c "print('a'+'b')"`, `node -e "console.log(Math.max(1,2))"`]) expect([c, bash(c)]).toEqual([c, null]);
  });
  test("reading outside the folder is refused, inside is fine", () => {
    for (const c of ["cat /etc/passwd", "cat ../other/secret.txt", "head ~/.ssh/id_rsa", "cp /etc/hosts ./hosts", "grep root /etc/passwd", "less ../../x"]) expect([c, bash(c)]).toEqual([c, "outside"]);
    for (const c of ["cat README.md", "cat ./src/a.ts", "cat /dev/null", `cat ${wt}/README.md`, "grep -r foo src", "sed -n '/re/p' README.md", "grep /foo/ README.md", "curl https://example.com/x", "cat src/../README.md"]) expect([c, bash(c)]).toEqual([c, null]);
    expect(bash("cat $HOME/.aws/credentials")).not.toBeNull();
    expect(policyDeny("Read", { file_path: "/etc/passwd" }, wt)?.rule).toBe("outside");
    expect(policyDeny("Read", { file_path: "../x.txt" }, wt)?.rule).toBe("outside");
    expect(policyDeny("Grep", { pattern: "x", path: "/Users" }, wt)?.rule).toBe("outside");
    expect(policyDeny("Read", { file_path: join(wt, "README.md") }, wt)).toBeNull();
    expect(policyDeny("Grep", { pattern: "x" }, wt)).toBeNull();
  });
  test("allowOutsideWorktree true lets reads out too", () => {
    const d = mkdtempSync(join(tmpdir(), "belay-rout-"));
    savePolicy(d, { allowOutsideWorktree: true });
    expect(policyDeny("Read", { file_path: "/etc/passwd" }, d)).toBeNull();
    rmSync(d, { recursive: true, force: true });
  });
});

describe("the notch line", () => {
  test("a refusal becomes one short line, never the long instruction to the agent", () => {
    const r = policyDeny("Bash", { command: "git push" }, wt)!;
    const line = refusalLine(r);
    expect(line.length).toBeLessThan(60);
    expect(line).not.toContain("do not try another way");
    expect(refusalLine({ rule: "read", reason: "x" })).toBe("Blocked: reading a protected file");
    expect(refusalLine({ rule: "outside", reason: "x" })).toBe("Blocked: outside the folder");
    expect(refusalLine({ rule: "branch", reason: "x" })).toBe("Blocked: protected branch");
    expect(refusalLine({ rule: "command", reason: "x" })).toBe("Blocked: command not allowed here");
  });
});

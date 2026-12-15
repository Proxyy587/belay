// Live check for T-42 (Checks panel) and T-47 (audit recipes, merge-back, fan-out), against a real belayd on a throwaway state dir and a temp repo.
//   bun e2e/live-checks-fanout.ts
// Runs the real `bun test` through belayd: a failing test and an unhandled error between tests come back with file:line; auto re-run is driven
// by a real file edit (no checks.run sent); a grep recipe is saved, run and reviewed; a branch is merged back with checks on the merge result
// and nothing is pushed. Fan-out with real agents costs money, so it only runs with BELAY_E2E_CLAUDE=1 (Haiku, a few cents); otherwise it
// checks the refusal path. Never touches your real Belay state or any real project.
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "./client";

const state = mkdtempSync(join(tmpdir(), "belay-cf-state-"));
const sock = join(state, "belayd.sock");
const app = mkdtempSync(join(tmpdir(), "belay-cf-app-"));
const remote = mkdtempSync(join(tmpdir(), "belay-cf-remote-"));
const sh = (c: string, cwd = app) => execSync(c, { cwd, stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).toString().trim();
const G = "git -c user.email=t@t -c user.name=t";

writeFileSync(join(app, "package.json"), JSON.stringify({ name: "t", version: "1.0.0", scripts: { test: "bun test" } }));
writeFileSync(join(app, "bun.lock"), "");
writeFileSync(join(app, "a.ts"), "// TODO fix this\nexport const a = 1;\n");
writeFileSync(join(app, "a.test.ts"), `import { test, expect } from "bun:test";\nimport { a } from "./a";\ntest("a is one", () => { expect(a).toBe(1); });\n`);
sh(`git init -q -b main && git add -A && ${G} commit -q -m init`);
sh("git init -q --bare .", remote);
sh(`git remote add origin ${remote} && git push -q origin main`);
const remoteHead = () => sh("git rev-parse main", remote);

const daemon = spawn("bun", [join(import.meta.dir, "../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdio: "ignore", env: { ...process.env, BELAY_SECRETS: "file" } });
for (let i = 0; i < 200 && !existsSync(sock); i++) await Bun.sleep(50);
await Bun.sleep(300);
const c = await Client.connect(sock);
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? "   " + extra : ""}`); if (!ok) failed++; };
const rowsOf = (m: any) => m.data.rows as any[];

try {
  const added = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
  const projectId = added.data.project.id as string;
  const made = await c.ask("workspace.create", { projectId, title: "checks work", buddy: "" }, "workspace.create.result", 30_000);
  const w = made.data.workspace;
  console.log("\n== T-42: checks ==");
  const st = await c.ask("checks.state", { workspaceId: w.id }, "checks.state.result");
  check(rowsOf(st).length === 1 && rowsOf(st)[0].id === ":test" && rowsOf(st)[0].state === "idle", "detects `bun run test` and shows it idle (nothing ran yet)", JSON.stringify(rowsOf(st).map((r) => r.command)));

  let from = c.msgs.length;
  c.send("checks.run", { workspaceId: w.id });
  let res = await c.wait((m) => m.type === "checks.state.result" && m.data.rows[0].state === "pass", 60_000, from);
  check(res.data.rows[0].durationMs >= 0, "a passing suite is green", `${res.data.rows[0].durationMs} ms`);

  // A failing test and an error thrown between tests.
  writeFileSync(join(w.path, "a.test.ts"), `import { test, expect } from "bun:test";\nimport { a } from "./a";\ntest("a is two", () => { expect(a).toBe(2); });\n`);
  writeFileSync(join(w.path, "boot.test.ts"), `import { test } from "bun:test";\nthrow new Error("boot failed");\ntest("never", () => {});\n`);
  from = c.msgs.length;
  c.send("checks.run", { workspaceId: w.id });
  res = await c.wait((m) => m.type === "checks.state.result" && m.data.rows[0].state === "fail", 60_000, from);
  const f = rowsOf(res)[0].failures as any[];
  const t = f.find((x) => x.kind === "test"), u = f.find((x) => x.kind === "unhandled");
  check(!!t && t.file === "a.test.ts" && t.line === 3 && t.title === "a is two", "a failing test links to file:line", JSON.stringify(t && { file: t.file, line: t.line, title: t.title }));
  check(!!u && u.file === "boot.test.ts" && u.line === 2 && u.stack.length > 0 && u.title.includes("between tests"), "an error between tests is its own group, with its stack", JSON.stringify(u && { file: u.file, line: u.line, stack: u.stack.length }));

  // Auto re-run, driven by a real edit: put the suite back to green and send nothing else.
  c.send("checks.watch", { workspaceId: w.id, on: true });
  await c.wait((m) => m.type === "checks.state.result" && m.data.watching === true, 5000);
  await Bun.sleep(1200);
  sh("rm boot.test.ts", w.path);
  from = c.msgs.length;
  writeFileSync(join(w.path, "a.test.ts"), `import { test, expect } from "bun:test";\nimport { a } from "./a";\ntest("a is one", () => { expect(a).toBe(1); });\n`);
  try {
    await c.wait((m) => m.type === "checks.state.result" && m.data.rows[0].state === "pass", 30_000, from);
    check(true, "auto re-run: a real file edit turned the check green again with no Run pressed");
  } catch { check(false, "auto re-run: a real file edit turned the check green again with no Run pressed"); }
  c.send("checks.watch", { workspaceId: w.id, on: false });

  console.log("\n== T-47: recipes ==");
  const rec = await c.ask("recipe.save", { projectId, recipe: { id: "todo", name: "TODOs", kind: "grep", pattern: "TODO", globs: ["*.ts"], fix: "Resolve it." } }, "recipe.list.result");
  check(rec.data.recipes.length === 1 && existsSync(join(app, ".belay/recipes.json")), "recipe is saved under .belay/recipes.json");
  const run1 = await c.ask("recipe.run", { projectId, id: "todo" }, "recipe.run.result");
  const fnd = run1.data.findings as any[];
  check(fnd.length === 1 && fnd[0].file === "a.ts" && fnd[0].line === 1 && fnd[0].decision === "pending", "recipe finds the TODO with file and line", JSON.stringify(fnd[0]));
  c.send("recipe.review", { projectId, id: "todo", key: fnd[0].key, decision: "accept" });
  await Bun.sleep(150);
  const run2 = await c.ask("recipe.run", { projectId, id: "todo" }, "recipe.run.result");
  check(run2.data.findings[0].decision === "accept" && existsSync(join(app, ".belay/recipe-reviews.json")), "an accepted finding stays accepted on the next run");

  console.log("\n== T-47: merge-back ==");
  writeFileSync(join(w.path, "b.ts"), "export const b = 2;\n");
  sh(`git add -A && ${G} commit -q -m "add b"`, w.path);
  const plan = await c.ask("merge.plan", { workspaceId: w.id }, "merge.plan.result");
  check(plan.data.plan.commits.length >= 1 && plan.data.plan.blocked === null, "plan lists the branch's commits and is not blocked", plan.data.plan.commits.map((x: any) => x.subject).join(" | "));
  const before = remoteHead();
  const merged = await c.ask("merge.run", { workspaceId: w.id, runChecks: true }, "merge.result", 120_000);
  check(merged.data.result.outcome === "merged" && merged.data.result.checks[0]?.state === "pass", "merged with the checks green on the merge result", merged.data.result.message);
  check(sh("git rev-list --parents -n 1 HEAD").split(" ").length === 3 && existsSync(join(app, "b.ts")), "the base has a --no-ff merge commit with the branch's file");
  check(remoteHead() === before, "nothing was pushed (the remote's main is unchanged)");

  console.log("\n== T-47: fan-out ==");
  if (process.env.BELAY_E2E_CLAUDE === "1") {
    const fo = await c.ask("fanout.start", { projectId, engine: "claude", findings: [{ title: "Add a comment to a.ts", detail: "Add one comment line at the top of a.ts.", file: "a.ts" }, { title: "Add a comment to b.ts", detail: "Add one comment line at the top of b.ts.", file: "b.ts" }], instruction: "Do exactly this and nothing else." }, "fanout.started", 60_000);
    check(fo.type === "fanout.started" && fo.data.group.items.length === 2, "two agents started, one per finding", fo.data.skipped?.join(";"));
    const paths = new Set(fo.data.group.items.map((i: any) => i.branch));
    check(paths.size === 2, "each has its own branch");
    // The one approvals queue: both agents ask before editing, and the group list says who waits for what.
    let waiting = 0, listed: any = null;
    for (let i = 0; i < 60 && waiting < 2; i++) {
      await Bun.sleep(1000);
      listed = (await c.ask("fanout.list", { projectId }, "fanout.list.result")).data.groups[0];
      waiting = listed?.waiting ?? 0;
    }
    check(waiting >= 1, "the group list shows agents waiting on you (one approvals queue)", JSON.stringify(listed?.items.map((i: any) => [i.title, i.state, i.waiting])));
  } else {
    // No real agent: an agent id that does not exist is refused in words, and leaves no worktree behind.
    const fo = await c.ask("fanout.start", { projectId, engine: "x-missing", findings: [{ title: "x", detail: "" }, { title: "y", detail: "" }], instruction: "" }, "fanout.refused", 30_000);
    console.log("SKIP  real fan-out (set BELAY_E2E_CLAUDE=1 to spend a few cents on Haiku)");
    check(fo.type === "fanout.refused" && /No agent could start/.test(fo.data.why), "fan-out with an unknown agent is refused in words", fo.data.why);
    const wl = await c.ask("workspace.list", {}, "workspace.list.result");
    check(wl.data.workspaces.filter((x: any) => !x.archived).length === 1, "and leaves no worktree behind");
  }
} catch (e) {
  console.log(`FAIL  script error: ${e instanceof Error ? e.message : e}`);
  failed++;
} finally {
  c.close();
  daemon.kill();
}
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);

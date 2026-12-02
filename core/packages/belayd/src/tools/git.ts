// Git for the agent, through the same rope as everything else: reading and a local commit are free, a push or a pull request is a card
// every time (nothing leaves the Mac without you, ADR 0005). Never force-pushes, never touches another branch.
import type { Workspaces } from "../workspaces/service";
import { gitRun, type Run } from "../workspaces/git";
import { ToolError, clip, need, str, type ToolDef } from "./host";

export function gitTools(d: { workspaces: Workspaces; run?: Run; gh?: Run }): ToolDef[] {
  const run = d.run ?? gitRun;
  const ws = (thread: string) => {
    const w = d.workspaces.workspace(thread);
    if (!w || w.archived) throw new ToolError("This chat is not inside a project workspace, so there is no git to use.");
    return w;
  };
  return [
    {
      name: "git_status", reach: "git", description: "Files changed in this workspace's branch, with lines added and removed.", props: {},
      async run(_a, ctx) {
        const w = ws(ctx.thread);
        const s = await d.workspaces.status(w.id);
        if (!s.ok) throw new ToolError(s.why);
        const rows = s.value.files.map((f) => `${f.status.padEnd(9)} +${f.additions} -${f.deletions}  ${f.path}`).join("\n");
        return { text: `Branch ${w.branch} (from ${w.base}). ${s.value.files.length} file(s) changed.\n${rows}` };
      },
    },
    {
      name: "git_diff", reach: "git", description: "The diff of one changed file.", props: { path: { type: "string", description: "File path, relative to the workspace." } }, required: ["path"],
      async run(a, ctx) {
        const w = ws(ctx.thread);
        const r = await d.workspaces.diff(w.id, need(a, "path", 500));
        if (!r.ok) throw new ToolError(r.why);
        return { text: clip(r.value.diff || "(no changes in that file)") };
      },
    },
    {
      name: "git_commit", reach: "git", description: "Commit every change in this workspace on its own branch (local only; nothing is pushed).", props: { message: { type: "string", description: "Commit message." } }, required: ["message"],
      async run(a, ctx) {
        const w = ws(ctx.thread);
        const r = await d.workspaces.commit(w.id, need(a, "message", 2000));
        if (!r.ok) throw new ToolError(r.why);
        ctx.note("git", "Committed", r.value.sha.slice(0, 8));
        return { text: `Committed ${r.value.sha.slice(0, 8)} on ${w.branch}.` };
      },
    },
    {
      name: "git_push", reach: "git", description: "Push this workspace's branch to origin. The user is asked every time. Never forces.", props: {},
      async run(_a, ctx) {
        const w = ws(ctx.thread);
        if (!(await ctx.ask({ title: `Push ${w.branch} to origin`, detail: "This sends your commits off this Mac.", grant: "git-push", always: true }))) throw new ToolError("The user did not allow the push.");
        const proj = d.workspaces.project(w.projectId);
        const r = await run(["push", "-u", "origin", w.branch], w.path);
        if (r.code !== 0) throw new ToolError(`git push failed: ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
        ctx.note("git", "Pushed", w.branch);
        return { text: `Pushed ${w.branch}${proj ? ` of ${proj.name}` : ""}.` };
      },
    },
    {
      name: "git_pr", reach: "git", description: "Open a pull request for this branch with the `gh` CLI (must be installed and signed in). The user is asked every time. Push first.",
      props: { title: { type: "string", description: "PR title." }, body: { type: "string", description: "PR description." } }, required: ["title"],
      async run(a, ctx) {
        const w = ws(ctx.thread);
        const title = need(a, "title", 200);
        if (!(await ctx.ask({ title: `Open a pull request: ${title}`, detail: `${w.branch} into ${w.base}`, grant: "git-pr", always: true }))) throw new ToolError("The user did not allow the pull request.");
        const r = await (d.gh ?? ghRun)(["pr", "create", "--title", title, "--body", str(a, "body", 8000) ?? "", "--base", w.base, "--head", w.branch], w.path);
        if (r.code !== 0) throw new ToolError(`gh could not open the pull request: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
        ctx.note("git", "Pull request opened", r.stdout.trim());
        return { text: `Opened ${r.stdout.trim()}` };
      },
    },
  ];
}

const ghRun: Run = async (argv, cwd) => {
  try {
    const p = Bun.spawn(["gh", ...argv], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, stdout, stderr };
  } catch (e) { return { code: 127, stdout: "", stderr: String(e) }; }
};

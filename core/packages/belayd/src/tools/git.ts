// Git for the agent, through the same rope as everything else: reading and a local commit are free, a push or a pull request is a card
// every time (nothing leaves the Mac without you, ADR 0005). Never force-pushes, never touches another branch.
// The push and PR tools only make a pending card (origin "agent") through the same gate as the Push and Create PR buttons: they
// never run anything and have no way to answer the card. The answer arrives only on the shell's socket as `workspace.action.answer` (ADR 0011).
import type { Workspaces } from "../workspaces/service";
import type { GitFlow } from "../workspaces/gitflow";
import { ToolError, clip, need, str, type ToolDef } from "./host";

export function gitTools(d: { workspaces: Workspaces; flow: GitFlow }): ToolDef[] {
  const gate = agentGateTools(d.flow);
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
      name: "git_push", reach: "git", description: "Ask to push this workspace's branch to origin. This only shows the user a card; nothing is pushed until they press the button. Never forces.", props: {},
      async run(_a, ctx) {
        const w = ws(ctx.thread);
        const r = await gate.git_push(w.id);
        if (r.status === "refused") throw new ToolError(r.message);
        ctx.note("git", "Push waiting for you", w.branch);
        return { text: `${r.message}. Nothing has been pushed yet.` };
      },
    },
    {
      name: "git_pr", reach: "git", description: "Ask to open a pull request for this branch. This only shows the user a card; nothing is created until they press the button. Push first.",
      props: { title: { type: "string", description: "PR title." }, body: { type: "string", description: "PR description." } }, required: ["title"],
      async run(a, ctx) {
        const w = ws(ctx.thread);
        const r = await gate.git_pr(w.id, { title: need(a, "title", 200), body: str(a, "body", 8000) });
        if (r.status === "refused") throw new ToolError(r.message);
        ctx.note("git", "Pull request waiting for you", w.branch);
        return { text: `${r.message}. Nothing has been created yet.` };
      },
    },
  ];
}

export interface GitToolReply { status: "needs-user" | "refused"; actionId?: string; message: string }

/** The gate itself: propose a card and report; there is no function here that answers one. */
export function agentGateTools(flow: GitFlow) {
  const reply = (r: Awaited<ReturnType<GitFlow["propose"]>>): GitToolReply =>
    r.ok ? { status: "needs-user", actionId: r.value.id, message: `Waiting for the user to answer: ${r.value.title}` } : { status: "refused", message: r.why };
  return {
    git_push: (workspaceId: string): Promise<GitToolReply> => flow.propose(workspaceId, { action: "push" }, "agent").then(reply),
    git_pr: (workspaceId: string, a: { title: string; body?: string; base?: string; draft?: boolean }): Promise<GitToolReply> =>
      flow.propose(workspaceId, { action: "pr.create", title: a.title, body: a.body, base: a.base, draft: a.draft }, "agent").then(reply),
  };
}

// The agent's git tools (git_push, git_pr). They go through the same gate as the Push and Create PR buttons:
// a tool call only makes a pending card (origin "agent"). It never runs anything and has no way to answer the card;
// the answer arrives only on the shell's socket as `workspace.action.answer` (ADR 0005, ADR 0011).
import type { GitFlow } from "../workspaces/gitflow";

export interface GitToolReply { status: "needs-user" | "refused"; actionId?: string; message: string }

export function gitTools(flow: GitFlow) {
  const reply = (r: Awaited<ReturnType<GitFlow["propose"]>>): GitToolReply =>
    r.ok ? { status: "needs-user", actionId: r.value.id, message: `Waiting for the user to answer: ${r.value.title}` } : { status: "refused", message: r.why };
  return {
    git_push: (workspaceId: string): Promise<GitToolReply> => flow.propose(workspaceId, { action: "push" }, "agent").then(reply),
    git_pr: (workspaceId: string, a: { title: string; body?: string; base?: string; draft?: boolean }): Promise<GitToolReply> =>
      flow.propose(workspaceId, { action: "pr.create", title: a.title, body: a.body, base: a.base, draft: a.draft }, "agent").then(reply),
  };
}

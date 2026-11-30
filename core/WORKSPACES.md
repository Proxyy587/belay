# Workspaces API (belayd)

A workspace is a git worktree plus a branch for one task. Logic: `packages/belayd/src/workspaces/`; schemas: `packages/protocol/src/workspaces.ts`.
Replies go to the asker as `{v:1,id,type,data:{type,...}}`; `workspace.updated` is pushed to every client. Any refusal is `workspace.refused {why}`.

| Request | Fields | Reply |
|---|---|---|
| `workspace.list` | | `workspace.list.result {projects, workspaces}` |
| `workspace.project.add` | `path` (absolute) | `workspace.project.add.result {project}` (existing project if already added) |
| `workspace.project.remove` | `id` | `workspace.project.remove.result {id}` (record only; refused with unarchived workspaces) |
| `workspace.create` | `projectId, title, buddy, base?` | `workspace.create.result {workspace}` + push `workspace.updated` |
| `workspace.status` | `id` | `workspace.status.result {status}` |
| `workspace.diff` | `id, path?` | `workspace.diff.result {id, path, diff, truncated}` (400 KB cap) |
| `workspace.commit` | `id, message` | `workspace.commit.result {id, sha, status}` + push `workspace.updated`. Local only, never pushes. |
| `workspace.archive` | `id, removeWorktree` | `workspace.archive.result {workspace}` + push `workspace.updated` |

Rules: git runs as an argv array (no shell), `--` before paths, `GIT_TERMINAL_PROMPT=0`, 20 s timeout. Worktrees live in `~/.belay/worktrees/<projectId>/belay-<slug>`;
removal only happens (via `git worktree remove`, no force) when the realpath is inside that root. State: `workspaces.json` (0600) in the socket's folder (`~/Library/Application Support/Belay`).
Branch `belay/<slug(title)>`, with a 4-char suffix if taken. Archiving keeps the branch.

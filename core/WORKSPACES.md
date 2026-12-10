# Workspaces API (belayd)

A workspace is a git worktree plus a branch for one task. Logic: `packages/belayd/src/workspaces/`; schemas: `packages/protocol/src/workspaces.ts`.
Replies go to the asker as `{v:1,id,type,data:{type,...}}`; `workspace.updated` is pushed to every client. Any refusal is `workspace.refused {why}`.

| Request | Fields | Reply |
|---|---|---|
| `workspace.list` | | `workspace.list.result {projects, workspaces}` |
| `workspace.project.add` | `path` (absolute) | `workspace.project.add.result {project}` (existing project if already added) |
| `workspace.project.remove` | `id` | `workspace.project.remove.result {id}` (record only; refused with unarchived workspaces) |
| `workspace.project.settings` | `id, settings {icon, baseBranch, agent, branchPrefix, scripts{install,setup,run,teardown}}` | `workspace.project.settings.result {project}` |
| `workspace.project.trust` | `id, hash` (`""` revokes) | `workspace.project.trust.result {project}`; refused if the file changed since `repo.hash` |
| `workspace.script.run` | `id` | `workspace.script.run.result {id, terminalId}`; runs the run script in a terminal, only on a user action |
| `workspace.create` | `projectId, title, buddy, base?` | `workspace.create.result {workspace}` + push `workspace.updated` |
| `workspace.status` | `id` | `workspace.status.result {status}` |
| `workspace.diff` | `id, path?` | `workspace.diff.result {id, path, diff, truncated}` (400 KB cap) |
| `workspace.commit` | `id, message` | `workspace.commit.result {id, sha, status}` + push `workspace.updated`. Local only, never pushes. |
| `workspace.archive` | `id, removeWorktree` | `workspace.archive.result {workspace}` + push `workspace.updated` |

### Git flow (B-023, `workspaces/gitflow.ts`, `review.ts`; schemas `protocol/src/gitflow.ts`)

| Request | Fields | Reply |
|---|---|---|
| `workspace.stage` | `id, paths[], staged` | `workspace.stage.result {id, status}` (index only; paths checked, after `--`) |
| `workspace.commit` | `id, message, onlyStaged?` | as before; `onlyStaged` commits what is staged and refuses if nothing is |
| `workspace.action.propose` | `id, action: push\|pr.create\|pr.merge\|pr.close, title?, body?, base?, draft?, method?` | pushes `workspace.action.pending {action}` to every client. **Nothing runs.** |
| `workspace.action.answer` | `actionId, allow` | pushes `workspace.action.done {actionId, workspaceId, kind, ok, message, url?}`; `allow:true` runs exactly the argv the card showed, once |
| `workspace.pr.status` | `id` | `workspace.pr.status.result {id, gh:{installed,authed}, pr?, compareUrl?, note?}` |
| `workspace.pr.watch` | `id, open` | polls every 30 s while open, pushing only changes; stops on `open:false` or when the connection closes |
| `workspace.review.list/add/update/delete` | `id, ...` | pushes `workspace.review.result {id, comments}` |
| `workspace.review.send` | `id, engine, model?, mode?, effort?, account?` | one `agent.send` from the open comments; `workspace.review.sent {id, count, queued?}`. While the agent is working nothing is interrupted: the message is queued and sent when the turn ends (Stop clears it). Comments may carry `endLine` (a range) and `turnId`. |
| `turn.diff.list` | `id` | `turn.diff.list.result {id, turns[{turnId, prompt, startedAt, endedAt, files[{path, added, removed, binary}], added, removed, truncated}]}`, newest first; a turn that changed nothing is not listed |
| `turn.diff.get` | `id, turnId, path?` | `turn.diff.get.result {id, turnId, path, diff, truncated}`; refused when the turn is gone. Push `turn.diff.updated {id, turn}` when a turn that changed files ends. |

Turn diffs (`workspaces/turndiffs.ts`): `git add -A` into a throwaway index (copied from the real one, deleted after) then `write-tree` at turn start and end; `git diff --no-ext-diff --no-textconv` between the trees. Kept in `turndiffs/<workspace>/` next to the state files (0600), 40 turns, 400 KB per turn. Only workspaces that are git worktrees; a Crew buddy's own folder has none.

The gate: a card is made by `propose` (from the shell, or from the agent's `git_push`/`git_pr` in `tools/git.ts`, origin `agent`) and run only by `answer`, which only the socket can reach. A card dies after 10 minutes, after one answer, when a newer card of the same kind replaces it, or (push, create) when HEAD moved since it was shown. Pushes are `git push --set-upstream <remote> <branch>`, never forced; `gh` is searched like the engines (PATH plus Homebrew) and run with `GH_PROMPT_DISABLED=1`; Belay never reads `gh`'s credentials.

Rules: git runs as an argv array (no shell), `--` before paths, `GIT_TERMINAL_PROMPT=0`, 20 s timeout. Worktrees live in `~/.belay/worktrees/<projectId>/belay-<slug>`;
removal only happens (via `git worktree remove`, no force) when the realpath is inside that root. State: `workspaces.json` (0600) in the socket's folder (`~/Library/Application Support/Belay`).
Branch `belay/<slug(title)>`, with a 4-char suffix if taken. Archiving keeps the branch.

Project scripts: a project's own scripts (typed by the user) run as written; scripts from `.belay/config.toml` run only after `workspace.project.trust` for exactly that text (sha256 fingerprint in `project.repo.hash`). Setup (install, then setup) runs in a terminal named `setup` in a new worktree workspace; teardown runs before archive. Local workspaces never run scripts. Branch = `settings.branchPrefix` + slug.

### Checkpoints and rewind (B-070, `workspaces/checkpoints.ts`; schemas `protocol/src/checkpoints.ts`)

| Request | Fields | Reply |
|---|---|---|
| `checkpoint.list` | `id` | `checkpoint.list.result {id, checkpoints[{turnId, kind: turn\|undo, label, at, commit}]}` (newest first); also pushed after each new checkpoint and each restore |
| `checkpoint.preview` | `id, turnId` | `checkpoint.preview.result {preview {id, turnId, label, files[{path, change: added\|deleted\|modified\|typechange, binary}], diff, truncated}}`; reads only. `added` is a file the rewind brings back, `deleted` one it removes |
| `checkpoint.restore` | `id, turnId` | `pong`; pushes `workspace.action.pending` (kind `checkpoint.restore`, lines = the files it would change). Refused while the agent is working or when nothing would change. |
| `checkpoint.edit` | `id, turnId, text, engine, model?, mode?, effort?, account?` | same card; once allowed: files restored, the chat cut back to that message, `text` sent (the same conversation if the agent can resume it, with a note that the files were rewound; else a clean one, and the done message says so) |

Before each message to a worktree workspace's agent, the folder is committed to `refs/belay/checkpoints/<workspace>/<turn>` using a throwaway copy of the index (`GIT_INDEX_FILE`): untracked files in, ignored files out; your branch, HEAD and index are not touched. The newest 50 are kept; archiving drops them. Local workspaces and adopted folders outside the managed root have none. Only `workspace.action.answer {allow:true}` writes files: it re-reads the folder, refuses if it differs from what the card described, saves an `undo` checkpoint, removes and rewrites exactly the changed paths (never ignored files, never `.git`, never a path that resolves outside the worktree), then resets the index entries of those paths to HEAD. Commits and the branch never move. Submodule entries are listed but not written.

### Migration from Paradev (`workspaces/paradevimport.ts`; schemas `protocol/src/migrate.ts`)

| Request | Fields | Reply |
|---|---|---|
| `workspace.import.preview` | `projectId` | `workspace.import.preview.result {projectId, preview {found, sources, scripts, ports, hash, envVars, notes}}`. Reads only; stores nothing. |
| `workspace.import.apply` | `projectId, hash` | `workspace.import.apply.result {project}`; `hash` must be the preview's (refused if the files changed). `""` forgets the import. |

Sources, in Paradev's order: `~/.paradev/projects/<repo path>/config.json` (user override, also under `~/.superset`), then `<repo>/.paradev/` or `.superset/` `config.toml` (wins) or `config.json`, then `config.local.toml|json` (`before`/`after` wrap, a list replaces), then `<slot>.sh` as a fallback; `ports.json` gives port labels. Per-slot `cwd` becomes a `cd` in a subshell. Cloud-only keys (`[*.cloud]`, `start`) and extra terminals are left out and listed in `notes`. A script over 4000 characters is not imported (never cut off).
An import is stored on the project (`project.imported`) and shown as `project.repo` with `source: "imported"`. It is repository text: it runs only after `workspace.project.trust` for its exact fingerprint, and importing again clears that approval. `.belay/config.toml` wins when it sets any script; the user's own scripts win over both.
Scripts get `BELAY_*` plus `PARADEV_*` and `SUPERSET_*` copies of `WORKSPACE_PATH`, `ROOT_PATH`, `WORKSPACE_NAME`, `WORKSPACE_ID`.

| Request | Fields | Reply |
|---|---|---|
| `workspace.worktrees.list` | `projectId` | `workspace.worktrees.result {projectId, worktrees[{path, branch, head, main, workspaceId, adoptable, note}]}` from `git worktree list --porcelain` |
| `workspace.worktrees.adopt` | `projectId, path` | `workspace.open.result {workspace, created, how:"adopted"}` + push `workspace.updated`; the path must be one git lists for this project; no scripts run |
| `workspace.open.branch` | `projectId, branch` | `workspace.open.result {…, how:"branch"}`; a local branch, or a remote-tracking one already fetched (made local, tracking it); refused if checked out elsewhere (says where); the approved setup runs in the new worktree |
| `workspace.open.pr` | `ref` (number, `#n`, or github.com `/pull/n` address), `projectId?` | `workspace.open.result {…, how:"pr"}`; same read-only fetch as `pr.review.open` |

### Dev ports (`workspaces/ports.ts`)

| Request | Fields | Reply |
|---|---|---|
| `workspace.ports` | `id` | `workspace.ports.result {id, ports[{port, pid, process, address, label, url}]}` |
| `workspace.ports.kill` | `id, pid, port` | `pong`; pushes `workspace.action.pending` (kind `port.kill`, lines `kill -TERM <pid>` + words). Only `workspace.action.answer {allow:true}` sends SIGTERM, after re-scanning that this pid still holds this port in this workspace. Never pid 1 or belayd. |

A port belongs to the workspace with the longest folder path containing the listening process's working folder (`lsof -d cwd`). Read only; labels come from `<config dir>/ports.json` and from an import. Opening `url` is the shell's job.

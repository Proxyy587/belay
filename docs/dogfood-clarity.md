# Dogfood log: Clarity (clarity-v4)

Task: improve a real Next.js chat app in a separate worktree, acting as a Belay user. Branch `belay/improve` in `~/Developer/worktrees/clarity-belay`. Nothing pushed, no DB touched, `.env` never read.

## What I did
- Worktree, `bun install` (30 s), typecheck, eslint and `bun test` (one file failed without DATABASE_URL).
- Fixed 4 things, 4 commits (see final report). Could not run the app: it needs a real DB, auth, Redis and model keys, and the only env file is the owner's real `.env`. No `.env.example` exists.

## Friction (concrete)
1. **Safety rules were prose, not enforcement.** "Never read .env, never run db:push, never push" lived only in my prompt. I wanted to hand Belay a per-project policy (deny-read `.env*`, deny `drizzle-kit`/`db:*`/`git push`/`vercel`) and have it hold across agents. Then I could run auto-approve without worry.
2. **Worktree setup is manual and slow.** New worktree has no `node_modules` and no env. I wanted "new worktree" to: create branch, run the project's install command, copy a named env file or a placeholder one, and show it in a list. Took 3 commands plus a wait.
3. **No fast "what is the baseline" panel.** I ran typecheck, lint, tests by hand and read tails of output. One pane showing green/red per check, re-run on save, with the failing line linked, would have saved most of the first 10 minutes.
4. **Env-dependent test failure was invisible until I ran the right command.** Bun's output ended "103 pass, 1 fail, 1 error" with the real cause (an import-time throw) buried above. Belay could group "unhandled error between tests" with its stack and the import chain.
5. **Could not look at the app.** I wanted one click: start dev server with a chosen env profile (mock/placeholder), open it in a browser pane next to the diff, screenshot into the agent context. With no real keys, I wanted a "mock mode" detector that says plainly "this app cannot boot without DATABASE_URL, BETTER_AUTH_SECRET, UPSTASH_*" instead of me discovering it by reading code.
6. **Shell portability traps.** BSD `sed -i` failed silently-ish on macOS, cost two retries. An agent runtime that knows the platform (or gives a safe edit tool by default) avoids this.
7. **Finding bugs by reading is the slow part.** The best finds came from pattern greps (string `replace` with `$$`, icon buttons without labels). I wanted saved "audit recipes" I can re-run across a repo and review as a checklist, each hit with accept/dismiss.
8. **Review of my own commits.** Pre-commit hook ran lint plus typecheck (about 20 s). Fine, but I could not tell from the terminal whether the commit had landed until `git log`. A commit feed per branch with diff and hook result would help.
9. **Parallelism not used, and I wanted it.** Four independent fixes (math, tests, headers, a11y) could have been four agents in four worktrees. Spawning them from a list of findings, each with its own approvals queue, is the Belay pitch; the setup cost in item 2 is what stops it.
10. **Approvals.** Nothing prompted me here, but I would have wanted a clear "agent touched files outside its worktree" alarm, since the main checkout of Clarity sat one directory away.

## Feature asks (ranked)
1. Per-project policy file: deny-read paths, deny commands, protected branches. Enforced for every agent, shown on the notch when it fires.
2. One-click worktree with install and env profile (placeholder / copied / none), listed with branch, dirty state and agent.
3. Checks panel: typecheck, lint, tests per worktree, auto re-run, failures linked to file and line.
4. Run-the-app with browser pane beside the diff, screenshots fed to the agent, boot-requirements detector.
5. Fan-out from findings: "fix these 4 in parallel" creates agents, worktrees and branches, and one approvals queue.
6. Saved audit recipes (greps and lints) with accept/dismiss review.
7. Out-of-worktree write/read alarm.
8. Merge-back helper: list branch commits, run checks on the merge result, `--no-ff` merge in one action.

## Clarity findings I did not fix (for the owner)
- `/api/activities` and `/api/video/[jobId]` check sign-in but not that the job belongs to the user. Job ids are random, so risk is low, but store a `userId` in `JobMeta` and check it.
- `lib/markdown-sanitize.ts` allows `style` on every element in rendered model output. KaTeX needs it on spans only; allowing it everywhere lets injected markdown restyle or overlay the UI.
- `components/providers/workspace-provider.tsx` is 2,963 lines; `trpc/routers/chat.ts` 1,208. Hard to review or give to parallel agents without conflicts.
- `proxy.ts` has a public-path list that does nothing (both branches return `NextResponse.next()`). Auth is enforced per route, so a new route that forgets the check is open.
- `normalizeMathDelimiters`: `$a$ and $$b$$` on one line is rewritten wrongly by `fixMismatchedMathDollars`.

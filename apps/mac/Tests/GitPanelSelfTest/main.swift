// Self-test for the right panel's git logic (T-44). Run: apps/mac/scripts/gitpanel-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

func b(_ n: String, _ cur: Bool = false) -> BranchEntry { BranchEntry(name: n, current: cur, upstream: nil) }

// Branch menu
let all = [b("old"), b("main"), b("feat/x", true), b("fix/y")]
check(BranchLogic.shown(all).rows.map(\.name) == ["feat/x", "old", "main", "fix/y"], "branches: current first, the rest as belayd sent them")
check(BranchLogic.shown(all, query: "FIX").rows.map(\.name) == ["fix/y"], "branches: filter ignores case")
check(BranchLogic.shown(all, query: "zzz").rows.isEmpty, "branches: nothing matches")
let many = (0..<55).map { b("b\($0)", $0 == 3) }
let sh = BranchLogic.shown(many)
check(sh.rows.count == 40 && sh.hidden == 15 && sh.rows[0].name == "b3", "branches: capped at 40 with the current one kept, says how many are hidden")
check(BranchLogic.label(current: "") == "No branch" && BranchLogic.label(current: "main") == "main", "branches: detached reads No branch")
check(!BranchLogic.canRename(current: "") && BranchLogic.canRename(current: "x"), "branches: detached cannot rename")
check(BranchLogic.nameProblem("  ") == "Give the branch a name." && BranchLogic.nameProblem("a") == nil, "branches: empty name is held back")

// Commit modes
check(CommitMode.commit.then == nil && CommitMode.push.then == "push" && CommitMode.pr.then == "pr", "commit: modes map to belayd's then")
check(CommitMode.commit.button(files: 0) == "Commit" && CommitMode.commit.button(files: 1) == "Commit 1 file" && CommitMode.push.button(files: 3) == "Commit and push 3 files" && CommitMode.pr.button(files: 2) == "Commit and open PR 2 files", "commit: button words")
check(CommitMode.stored("pr") == .pr && CommitMode.stored("junk") == .commit && CommitMode.stored(nil) == .commit, "commit: unknown stored mode is plain Commit")
check(CommitMode.allCases.map(\.title) == ["Commit", "Commit and push", "Commit and open PR"], "commit: menu order")

// Words
check(GitWords.sync(ahead: 2, behind: 1) == "↑2 ↓1" && GitWords.sync(ahead: 0, behind: 3) == "↓3" && GitWords.sync(ahead: 0, behind: 0) == "", "sync: arrows, nothing when in step")
check(GitWords.syncSpoken(ahead: 2, behind: 1) == "2 to push, 1 to pull" && GitWords.syncSpoken(ahead: 0, behind: 0) == "In sync with its remote", "sync: spoken")
let now = ISO8601DateFormatter().date(from: "2026-06-10T12:00:00Z")!
func ago(_ iso: String) -> String { GitWords.ago(iso, now: now) }
check(ago("2026-06-10T11:59:40Z") == "now" && ago("2026-06-10T11:55:00Z") == "5 min ago" && ago("2026-06-10T09:00:00Z") == "3 h ago" && ago("2026-06-08T12:00:00Z") == "2 d ago" && ago("2026-05-20T12:00:00Z") == "3 w ago", "ago: now, minutes, hours, days, weeks")
check(ago("2025-01-02T12:00:00Z") == "2 Jan 2025" && ago("nonsense") == "", "ago: old dates are dates, junk is blank")
check(ago("2026-06-10T11:00:00.000+02:00").isEmpty == false, "ago: fractional seconds and offsets parse")
check(GitWords.pushedNote(false) == "not pushed" && GitWords.pushedNote(true) == nil && GitWords.pushedNote(nil) == nil, "log: only a known unpushed commit is flagged")

// Run
func s(_ id: String, _ name: String, _ src: String, _ cmd: String) -> ScriptChoiceEntry { ScriptChoiceEntry(id: id, name: name, source: src, command: cmd) }
let scripts = [s("make:test", "test", "Makefile", "make test"), s("pkg:dev", "dev", "package.json", "bun run dev"), s("pkg:build", "build", "package.json", "bun run build")]
let ch = RunLogic.choices(projectRun: "bun dev\nsecond line", scripts: scripts)
check(ch.map(\.id) == ["run", "pkg:dev", "pkg:build", "make:test"], "run: project script, then package.json, then Makefile")
check(ch[0].detail == "bun dev" && ch[1].detail == "bun run dev", "run: detail is the command, first line only")
check(RunLogic.choices(projectRun: nil, scripts: []).isEmpty && RunLogic.choices(projectRun: "  ", scripts: []).isEmpty, "run: nothing to run, no choices")
check(RunLogic.selected(stored: "pkg:build", choices: ch)?.id == "pkg:build" && RunLogic.selected(stored: "gone", choices: ch)?.id == "run" && RunLogic.selected(stored: nil, choices: []) == nil, "run: remembered choice, else the first")
check(ch[0].terminalName == "run" && ch[1].terminalName == "run:dev", "run: terminal names match belayd's")
check(RunLogic.running(ch[1], terminals: [("run:dev", nil)]) && !RunLogic.running(ch[1], terminals: [("run:dev", 0)]) && !RunLogic.running(ch[0], terminals: [("run:dev", nil)]), "run: running means a live terminal of that name")

print(failures == 0 ? "ALL PASS" : "\(failures) FAILED")
exit(failures == 0 ? 0 : 1)

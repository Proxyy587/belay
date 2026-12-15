import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

func row(_ id: String, _ state: String, failures: [CheckFailureDTO] = [], more: Int = 0) -> CheckRowDTO {
    CheckRowDTO(id: id, kind: "test", name: id, command: "x", dir: "", state: state, startedAt: nil, durationMs: nil, failures: failures, more: more, tail: "", note: nil)
}
func fail(_ kind: String, _ title: String, file: String? = nil, line: Int? = nil) -> CheckFailureDTO {
    CheckFailureDTO(kind: kind, title: title, message: "", file: file, line: line, col: nil, stack: [])
}

// overall and summary
check(ChecksLogic.overall([]) == .idle && ChecksLogic.summary([]) == "No checks found", "no checks")
check(ChecksLogic.summary([row("a", "idle")]) == "Not run yet", "idle")
check(ChecksLogic.overall([row("a", "pass"), row("b", "running")]) == .running && ChecksLogic.summary([row("b", "running")]) == "Running…", "running beats pass")
check(ChecksLogic.summary([row("a", "pass"), row("b", "fail")]) == "1 of 2 failing", "one failing")
check(ChecksLogic.summary([row("a", "pass"), row("b", "pass")]) == "All 2 passing" && ChecksLogic.summary([row("a", "pass")]) == "Passing", "passing")
check(ChecksLogic.overall([row("a", "blocked")]) == .idle, "a blocked check is not a pass")
check(ChecksLogic.overall([row("a", "blocked"), row("b", "pass")]) == .pass, "blocked alongside a pass is a pass")

// durations
check(ChecksLogic.duration(340) == "340 ms" && ChecksLogic.duration(1200) == "1.2 s" && ChecksLogic.duration(125_000) == "2 min 5 s", "durations")

// groups: unhandled first
let fs = [fail("error", "e1"), fail("test", "t1"), fail("unhandled", "u1"), fail("test", "t2")]
let g = ChecksLogic.groups(fs)
check(g.map(\.title) == ["Unhandled error between tests", "Failing tests (2)", "Errors"], "groups in order, counted when several")
check(g[1].failures.map(\.title) == ["t1", "t2"], "a group keeps its order")
check(ChecksLogic.groups([]).isEmpty, "no failures, no groups")

// place and words
check(ChecksLogic.place(fail("test", "x", file: "a/b.ts", line: 4)) == "a/b.ts:4" && ChecksLogic.place(fail("test", "x", file: "a/b.ts")) == "a/b.ts" && ChecksLogic.place(fail("test", "x")) == "", "place")
check(ChecksLogic.stateWord(row("a", "fail", failures: [fail("test", "x")], more: 2)) == "3 failures" && ChecksLogic.stateWord(row("a", "fail", failures: [fail("test", "x")])) == "1 failure" && ChecksLogic.stateWord(row("a", "fail")) == "Failed", "state words")

// pasted list
let l = FanoutLogic.parseList("""
- src/a.ts:12 Remove the console.log
2. Fix the unused import
* lib/b.py:7 handle None

   
Fix the unused import
http://x.y:80 not a place
""")
check(l.count == 4, "four findings: blanks and the duplicate are dropped (\(l.count))")
check(l[0] == FanoutLogic.Finding(title: "Remove the console.log", file: "src/a.ts", line: 12), "a path and line are taken from the front")
check(l[1] == FanoutLogic.Finding(title: "Fix the unused import", file: nil, line: nil), "a numbered line loses its number")
check(l[2].file == "lib/b.py" && l[2].line == 7, "bullets are dropped")
check(l[3].file == nil, "a URL is not a place")
check(FanoutLogic.parseList("").isEmpty, "empty list")
check(FanoutLogic.startLabel(1) == "Fix 1 in its own worktree" && FanoutLogic.startLabel(5) == "Fix 5 in parallel" && FanoutLogic.startLabel(30) == "Fix 12 in parallel", "start label is capped")
check(FanoutLogic.overCap(12) == nil && FanoutLogic.overCap(13) != nil, "over the cap says so")

// group words
func item(_ id: String, _ state: String, ahead: Int = 0, archived: Bool = false) -> FanoutItemDTO {
    FanoutItemDTO(workspaceId: id, title: id, branch: "b", file: nil, line: nil, state: state, waiting: nil, dirty: 0, ahead: ahead, alarms: 0, archived: archived)
}
check(FanoutLogic.stateWord(item("a", "blocked")) == "Waiting for you" && FanoutLogic.stateWord(item("a", "working")) == "Working" && FanoutLogic.stateWord(item("a", "idle", ahead: 1)) == "Done" && FanoutLogic.stateWord(item("a", "idle")) == "Idle" && FanoutLogic.stateWord(item("a", "idle", archived: true)) == "Removed", "item words")
let grp = FanoutGroupDTO(id: "g", projectId: "p", createdAt: "", engine: "claude", items: [item("a", "blocked"), item("b", "working"), item("c", "idle", archived: true)], waiting: 1)
check(FanoutLogic.queueLine(grp) == "1 of 2 waiting for you", "queue line counts only live items")
let quiet = FanoutGroupDTO(id: "g", projectId: "p", createdAt: "", engine: "claude", items: [item("a", "working"), item("b", "idle")], waiting: 0)
check(FanoutLogic.queueLine(quiet) == "1 of 2 working", "working count")

// alarm
let a1 = ScopeAlarmDTO(workspaceId: "w", at: 1, access: "read", tool: "Read", path: "/p/main/x")
let a2 = ScopeAlarmDTO(workspaceId: "w", at: 2, access: "write", tool: "Edit", path: "/p/main/y")
check(FanoutLogic.alarmSummary([]) == nil, "no alarms, no banner")
check(FanoutLogic.alarmSummary([a1]) == "Reached outside its worktree: Read /p/main/x" && FanoutLogic.alarmSummary([a1, a2]) == "Reached outside its worktree: Wrote /p/main/y and 1 more", "alarm words")

// merge headline
let plan = MergePlanDTO(workspaceId: "w", branch: "belay/x", base: "main", commits: [MergeCommitDTO(sha: "a", subject: "s")], files: 2, dirty: 0, blocked: nil)
check(FanoutLogic.mergeHeadline(plan) == "1 commit from belay/x into main, 2 files", "merge headline")

print(failed == 0 ? "all ok" : "\(failed) FAILED")
exit(failed == 0 ? 0 : 1)

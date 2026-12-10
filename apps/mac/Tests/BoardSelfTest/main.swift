import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

// columnFor: every run state, with and without a PR and changes.
typealias C = BoardColumn
check(BoardLogic.columnFor(archived: true, run: .working, prState: nil, changedFiles: 0, ahead: 0) == nil, "archived leaves the board")
for run in BuddyRunState.allCases {
    check(BoardLogic.columnFor(archived: false, run: run, prState: "merged", changedFiles: 3, ahead: 1) == .merged, "merged PR wins over \(run.rawValue)")
}
let table: [(BuddyRunState, Int, Int, BoardColumn)] = [
    (.waiting, 0, 0, .needsYou), (.error, 0, 0, .needsYou), (.working, 5, 2, .working), (.done, 0, 0, .needsReview),
    (.idle, 0, 0, .idle), (.idle, 2, 0, .needsReview), (.idle, 0, 1, .needsReview),
    (.paused, 0, 0, .idle), (.paused, 1, 0, .needsReview),
]
for (run, files, ahead, want) in table {
    check(BoardLogic.columnFor(archived: false, run: run, prState: nil, changedFiles: files, ahead: ahead) == want, "\(run.rawValue) files \(files) ahead \(ahead) is \(want.rawValue)")
}
check(Set(table.map { $0.0 }) == Set(BuddyRunState.allCases), "the table covers every run state")
check(BoardLogic.columnFor(archived: false, run: .working, prState: "open", changedFiles: 0, ahead: 0) == .working, "an open PR does not move a working card")
check(BoardLogic.columnFor(archived: false, run: .idle, prState: "closed", changedFiles: 0, ahead: 0) == .idle, "a closed PR is not merged")
check(BoardColumn.allCases.map(\.title) == ["Idle", "Working", "Needs you", "Needs review", "Merged"], "column order and names")
check(BoardColumn.allCases.allSatisfy { !$0.empty.isEmpty }, "every column has an empty line")

// ordering
let t = Date(timeIntervalSince1970: 1_000_000)
let cards = [
    BoardLogic.Card(id: "a", title: "a", createdAt: t), BoardLogic.Card(id: "b", title: "b", createdAt: t.addingTimeInterval(10)),
    BoardLogic.Card(id: "c", title: "c", createdAt: t.addingTimeInterval(20)), BoardLogic.Card(id: "d", title: "d", createdAt: t.addingTimeInterval(5)),
]
check(BoardLogic.ordered(cards, pinned: [], groups: [:]).map(\.id) == ["c", "b", "d", "a"], "newest first")
check(BoardLogic.ordered(cards, pinned: ["a"], groups: [:]).map(\.id) == ["a", "c", "b", "d"], "pinned first")
check(BoardLogic.ordered(cards, pinned: [], groups: ["d": "Zeta", "a": "alpha"]).map(\.id) == ["a", "d", "c", "b"], "groups in name order, ungrouped last")
check(BoardLogic.ordered(cards, pinned: ["d"], groups: ["a": "alpha"]).map(\.id) == ["d", "a", "c", "b"], "pinned beats group")
check(BoardLogic.groupNames(["a": "Beta", "b": "alpha", "c": "Beta", "d": ""]) == ["alpha", "Beta"], "distinct group names, no empty one")

// selection
check(BoardLogic.toggle("a", in: []) == ["a"], "toggle adds")
check(BoardLogic.toggle("a", in: ["a", "b"]) == ["b"], "toggle removes")
check(BoardLogic.toggleColumn(["a", "b"], in: ["a"]) == ["a", "b"], "column select fills the rest")
check(BoardLogic.toggleColumn(["a", "b"], in: ["a", "b", "z"]) == ["z"], "column select again clears only that column")
check(BoardLogic.toggleColumn([], in: ["a"]) == ["a"], "an empty column changes nothing")
check(BoardLogic.prune(["a", "gone"], existing: ["a", "b"]) == ["a"], "selection drops workspaces that are gone")

// words
func item(_ blocked: String = "", dirty: Int = 0, unpushed: Int = 0, local: Bool = false) -> BulkItemDTO {
    BulkItemDTO(id: "ws-aaaaaa", title: "t", branch: "b", local: local, dirty: dirty, dirtyFiles: [], unpushed: unpushed, blocked: blocked)
}
check(BulkWords.confirmLabel(action: "archive", items: [item(), item(), item("x")]) == "Archive 2 workspaces", "label counts what can go")
check(BulkWords.confirmLabel(action: "delete", items: [item()]) == "Delete 1 workspace", "label is singular for one")
check(!BulkWords.canConfirm([item("x")]) && BulkWords.canConfirm([item("x"), item()]), "confirm needs at least one that can go")
check(BulkWords.risk(item()) == "Nothing unsaved", "nothing at stake says so")
check(BulkWords.risk(item(unpushed: 2)) == "2 commits not on any remote (the branch is kept)", "unpushed commits are named")
check(BulkWords.risk(item(unpushed: 1)).hasPrefix("1 commit "), "one commit is singular")
check(BulkWords.risk(item("3 uncommitted files: commit or discard them first", dirty: 3)) == "3 uncommitted files: commit or discard them first", "a blocked item shows its reason")
check(BulkWords.risk(item(dirty: 1, local: true)).contains("your own folder"), "a dirty Local workspace is reassuring, not alarming")
check(BulkWords.summary(action: "archive", done: 2, skipped: 0) == "Archived 2 workspaces.", "summary, all done")
check(BulkWords.summary(action: "delete", done: 1, skipped: 2) == "Deleted 1 workspace; 2 left alone.", "summary with skips")
print(failed == 0 ? "all passed" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)

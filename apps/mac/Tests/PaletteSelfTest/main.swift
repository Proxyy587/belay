// Self-test for the command palette's matching and ranking. Run: apps/mac/scripts/palette-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

@MainActor func e(_ id: String, _ title: String, group: String = "Actions", sub: String = "", kw: [String] = [], suggested: Bool = true) -> PaletteEntry {
    PaletteEntry(id: id, title: title, subtitle: sub, group: group, keywords: kw, suggested: suggested, run: {})
}

MainActor.assumeIsolated {
    // Matching
    check(Fuzzy.match("", in: "anything")?.score == 0, "empty query matches")
    check(Fuzzy.match("xyz", in: "New workspace") == nil, "no subsequence, no match")
    check(Fuzzy.match("nw", in: "New workspace")?.marks == [0, 4], "word starts: nw marks N and w")
    check(Fuzzy.match("NEW", in: "new workspace") != nil, "case-insensitive")
    check(Fuzzy.match("new", in: "New workspace")!.score > Fuzzy.match("new", in: "Show new tab")!.score, "a prefix beats a mid-word hit")
    check(Fuzzy.match("set", in: "Settings")!.score > Fuzzy.match("set", in: "Open the asset list")!.score, "a run at the start beats scattered letters")
    check(Fuzzy.match("ab", in: "a b")!.score > Fuzzy.match("ab", in: "axxxxxb")!.score, "tight beats loose")
    check(Fuzzy.match("longer than text", in: "short") == nil, "query longer than the text never matches")
    check(Fuzzy.match("é", in: "Café")?.marks == [3], "accents match by character")

    // Several words
    let ws = e("w", "Fix login bug", group: "Workspaces", sub: "belay")
    check(Fuzzy.score("fix bug", entry: ws) != nil, "two words match in the title")
    check(Fuzzy.score("bug fix", entry: ws) != nil, "words may come in any order")
    check(Fuzzy.score("fix nope", entry: ws) == nil, "every word has to match")
    check(Fuzzy.score("fix belay", entry: ws) != nil, "a word may match the subtitle")
    check(Fuzzy.score("fix belay", entry: ws)!.1 == Fuzzy.match("fix", in: "Fix login bug")!.marks, "only title letters are marked")
    let term = e("t", "Open in Finder", kw: ["reveal", "folder"])
    check(Fuzzy.score("reveal", entry: term) != nil, "keywords find an entry")

    // Ranking
    let list = [e("a", "New workspace"), e("b", "Toggle sidebar"), e("c", "Fix new bug", group: "Workspaces"), e("d", "Settings", group: "Settings", suggested: false)]
    check(PaletteRanker.rank(list, query: "new", recents: []).first?.id == "a", "best match first")
    check(PaletteRanker.rank(list, query: "zzz", recents: []).isEmpty, "nothing matches: empty")
    check(PaletteRanker.rank(list, query: "  ", recents: []).count == 3, "blank query is the empty state, minus quiet entries")
    check(!PaletteRanker.rank(list, query: "", recents: []).contains { $0.id == "d" }, "quiet entries wait for a typed query")
    check(PaletteRanker.rank(list, query: "sett", recents: []).first?.id == "d", "quiet entries can be found")
    check(PaletteRanker.rank(list, query: "", recents: ["c", "b"]).map(\.id).prefix(2) == ["c", "b"], "recents come first, most recent first")
    check(PaletteRanker.rank(list, query: "", recents: ["c"]).map(\.id).filter { $0 == "c" }.count == 1, "a recent is not listed twice")
    check(PaletteRanker.rank(list, query: "", recents: ["gone"]).count == 3, "a recent that no longer exists is skipped")
    let tie = [e("x", "Open file", group: "Workspaces"), e("y", "Open file", group: "Actions")]
    check(PaletteRanker.rank(tie, query: "open file", recents: []).first?.id == "y", "ties go to the earlier group")
    let near = [e("p", "Review changes"), e("q", "Review chats")]
    check(PaletteRanker.rank(near, query: "rev ch", recents: ["q"]).first?.id == "q", "a recent item wins a near tie")
    let many = (0..<100).map { e("i\($0)", "Item \($0)") }
    check(PaletteRanker.rank(many, query: "item", recents: []).count == PaletteRanker.resultLimit, "results are capped")
    check(PaletteRanker.rank(many, query: "", recents: []).count == PaletteRanker.emptyLimit, "suggestions are capped")

    check(PaletteGroup.singular("Crew buddies") == "Crew buddy" && PaletteGroup.singular("Workspaces") == "Workspace" && PaletteGroup.singular("Pull requests") == "Pull request", "group labels are singular")

    // Keys and recents
    check(PaletteRanker.move(0, by: -1, count: 5) == 4, "up from the top wraps to the bottom")
    check(PaletteRanker.move(4, by: 1, count: 5) == 0, "down from the bottom wraps to the top")
    check(PaletteRanker.move(0, by: 1, count: 0) == 0, "no results: stays at 0")
    check(PaletteRecents.record("a", in: ["b", "a", "c"]) == ["a", "b", "c"], "a used item moves to the front once")
    check(PaletteRecents.record("n", in: (0..<20).map(String.init)).count == PaletteRecents.cap, "recents are capped")
}

print(failures == 0 ? "PASS" : "FAILED: \(failures)")
exit(failures == 0 ? 0 : 1)

// Self-test for the thread list rules. Run: apps/mac/scripts/sidebar-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let now = Date(timeIntervalSince1970: 1_000_000)
func t(_ id: String, _ phase: ThreadPhase, ago: TimeInterval, title: String = "", project: String = "belay", pinned: Bool = false, archived: Bool = false, agent: String = "claude") -> ThreadItem {
    ThreadItem(id: id, title: title.isEmpty ? id : title, project: project, folder: "dir-\(project)", phase: phase, since: now.addingTimeInterval(-ago), pinned: pinned, archived: archived, agent: agent)
}

check(SidebarLogic.span(5) == "now" && SidebarLogic.span(60) == "1m" && SidebarLogic.span(21 * 60) == "21m", "short spans")
check(SidebarLogic.span(4 * 3600) == "4h" && SidebarLogic.span(3 * 86_400) == "3d" && SidebarLogic.span(-50) == "now", "hours, days, and a clock that ran backwards")
check(SidebarLogic.status(t("a", .working, ago: 14 * 60), now: now) == "working 14m", "working shows how long")
check(SidebarLogic.status(t("a", .working, ago: 3), now: now) == "working", "a brand new run has no length yet")
check(SidebarLogic.status(t("a", .needsYou, ago: 900), now: now) == "needs you", "needs you carries no time")
check(SidebarLogic.status(t("a", .done, ago: 300), now: now) == "done 5m", "done shows how long ago")
check(SidebarLogic.status(t("a", .idle, ago: 300), now: now) == "ready", "idle reads as ready")

let items = [
    t("old1", .done, ago: 86_400 * 3, archived: true), t("old2", .done, ago: 4 * 3600, archived: true), t("old3", .done, ago: 21 * 60, archived: true),
    t("old4", .done, ago: 5 * 3600, archived: true), t("old5", .done, ago: 6 * 3600, archived: true), t("old6", .done, ago: 7 * 3600, archived: true),
    t("rest", .idle, ago: 100), t("work", .working, ago: 800), t("need", .needsYou, ago: 50), t("pin", .idle, ago: 9000, pinned: true),
    t("fin", .done, ago: 20),
]
let l = SidebarLogic.layout(items, query: "", showAllSettled: false)
check(l.live.map(\.id) == ["pin", "need", "work", "fin", "rest"], "pinned, then needs you, then working, then newest first")
check(l.settled.map(\.id) == ["old3", "old2", "old4", "old5", "old6"], "settled shows five, newest first")
check(l.settledTotal == 6 && l.settledHidden == 1, "settled counts the one it is holding back")
check(SidebarLogic.showMoreLabel(l.settledHidden) == "show 1 more", "show more label")
let all = SidebarLogic.layout(items, query: "", showAllSettled: true)
check(all.settled.count == 6 && all.settledHidden == 0, "show more reveals all")

let s = SidebarLogic.layout(items, query: "old", showAllSettled: false)
check(s.settled.count == 6 && s.live.isEmpty, "searching shows every settled match and no live ones")
check(SidebarLogic.layout(items, query: "NEED", showAllSettled: false).live.map(\.id) == ["need"], "search ignores case")
check(SidebarLogic.layout([t("x", .idle, ago: 1, title: "Fix login", project: "clarity")], query: "clar login", showAllSettled: false).live.count == 1, "every word must match, across title and project")
check(SidebarLogic.layout([t("x", .idle, ago: 1, agent: "codex")], query: "codex", showAllSettled: false).live.count == 1, "search finds the agent")
check(SidebarLogic.layout([t("x", .idle, ago: 1)], query: "dir-belay", showAllSettled: false).live.count == 1, "search finds the folder")
check(SidebarLogic.layout(items, query: "zzz", showAllSettled: false).live.isEmpty, "no match, empty")
check(SidebarLogic.matchesProject(name: "Clarity", path: "~/Developer/clarity", query: "clar") && !SidebarLogic.matchesProject(name: "belay", path: "~/b", query: "clar"), "projects filter too")

let ids = SidebarLogic.keyOrder(l, settledOpen: true)
check(ids.count == 10 && ids.first == "pin" && ids.last == "old6", "key order walks live then settled")
check(SidebarLogic.keyOrder(l, settledOpen: false).count == 5, "a closed settled group is skipped")
check(SidebarLogic.step(ids, current: nil, by: 1) == "pin" && SidebarLogic.step(ids, current: nil, by: -1) == "old6", "no row yet: down starts at the top, up at the bottom")
check(SidebarLogic.step(ids, current: "need", by: 1) == "work" && SidebarLogic.step(ids, current: "need", by: -1) == "pin", "one step each way")
check(SidebarLogic.step(ids, current: "pin", by: -1) == "pin" && SidebarLogic.step(ids, current: "old6", by: 1) == "old6", "the ends hold still")
check(SidebarLogic.step([], current: "a", by: 1) == nil, "empty list has no row")
check(SidebarLogic.settle(["a", "b"], current: "b") == "b" && SidebarLogic.settle(["a", "b"], current: "gone") == "a" && SidebarLogic.settle([], current: "a") == nil, "the highlight follows the query")

check(SidebarLogic.menu(t("a", .idle, ago: 1), hasFolder: true) == [.rename, .pin, .archive, .copyID, .openFolder], "live menu")
check(SidebarLogic.menu(t("a", .idle, ago: 1, pinned: true), hasFolder: false) == [.rename, .unpin, .archive, .copyID], "pinned offers unpin; no folder, no open")
check(SidebarLogic.menu(t("a", .done, ago: 1, archived: true), hasFolder: true) == [.rename, .copyID, .openFolder], "settled cannot be pinned or archived again")

check(SidebarLogic.empty(hasProjects: false, query: "").title == "no projects yet", "empty: add a folder")
check(SidebarLogic.empty(hasProjects: true, query: "").title == "no threads yet", "empty: start a thread")
check(SidebarLogic.empty(hasProjects: true, query: "x").title == "nothing matches", "empty: search")
check(SidebarLogic.renamed("  New name \nsecond", old: "Old") == "New name", "rename keeps the first line, trimmed")
check(SidebarLogic.renamed("Old", old: "Old") == nil && SidebarLogic.renamed("  ", old: "Old") == nil, "unchanged or blank is no rename")
check(SidebarLogic.renamed(String(repeating: "x", count: 200), old: "o")?.count == 80, "rename is capped")
check(SidebarLogic.folderName("~/Developer/belay/") == "belay" && SidebarLogic.folderName("") == "", "folder name")

print(failures == 0 ? "all passed" : "\(failures) FAILED")
exit(failures == 0 ? 0 : 1)

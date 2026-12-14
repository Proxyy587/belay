// Self-test for the buddy list marks and the failover marker (T-21). Run: apps/mac/scripts/roster-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

struct B { var id: String; var pinned = false; var hidden = false; var unread = false }
let all = [B(id: "a"), B(id: "b", pinned: true), B(id: "c", hidden: true), B(id: "d", pinned: true), B(id: "e", hidden: true, unread: true), B(id: "f")]

let ids = { (l: [B]) in l.map(\.id) }
check(ids(RosterLogic.visible(all, hidden: \.hidden)) == ["a", "b", "d", "f"], "hidden buddies leave the list")
check(ids(RosterLogic.hiddenOnes(all, hidden: \.hidden)) == ["c", "e"], "the hidden ones are kept apart, in order, so they can be unhidden")
check(ids(RosterLogic.pinnedFirst(all, pinned: \.pinned)) == ["b", "d", "a", "c", "e", "f"], "pinned rise to the top; the rest keep their order")
check(ids(RosterLogic.pinnedFirst([B(id: "x"), B(id: "y")], pinned: \.pinned)) == ["x", "y"], "nothing pinned changes nothing")

check(RosterLogic.hiddenLabel(0) == nil, "no hidden buddies: no row at all")
check(RosterLogic.hiddenLabel(1) == "1 hidden", "one hidden")
check(RosterLogic.hiddenLabel(3) == "3 hidden", "three hidden")

check(RosterLogic.pinTitle(pinned: false) == "Pin" && RosterLogic.pinTitle(pinned: true) == "Unpin", "pin toggles its title")
check(RosterLogic.unreadTitle(unread: false) == "Mark as unread" && RosterLogic.unreadTitle(unread: true) == "Mark as read", "unread toggles its title")
check(RosterLogic.menu(id: "beepo", hidden: false).map(\.action) == [.pin, .unread], "beepo can be pinned and marked, never hidden or copied")
check(RosterLogic.menu(id: "pip", hidden: false).map(\.action) == [.pin, .unread, .duplicate, .hide], "a buddy: pin, unread, duplicate, hide")
check(RosterLogic.menu(id: "pip", hidden: true).map(\.action) == [.unhide], "a hidden buddy offers only Unhide")

check(FailoverLogic.marker("OpenCode") == "continued on OpenCode", "the marker names the answerer, in lowercase quiet words")
check(FailoverLogic.marker("  ") == "continued on another agent", "an empty name never leaves a dangling sentence")
check(FailoverLogic.marker(String(repeating: "x", count: 100)).count <= 60, "a long name is cut")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all passed")

// Self-test for keyboard shortcut rules and attention events. Run: apps/mac/scripts/shortcuts-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let cmd = KeyCombo.Mod.command, shift = KeyCombo.Mod.shift
func c(_ k: String, _ m: Int) -> KeyCombo { KeyCombo(key: k, mods: m) }
let none: [ShortcutID: KeyCombo] = [:]

check(c("w", cmd | shift).text == "⇧⌘W", "chips use Mac order")
check(ShortcutLogic.check(c("n", cmd), for: .newWorkspace, in: none) == .ok, "own default is fine")
check(ShortcutLogic.check(c("j", 0), for: .search, in: none) == .needsModifier, "a bare letter is refused")
check(ShortcutLogic.check(c("j", shift), for: .search, in: none) == .needsModifier, "shift alone is refused")
check(ShortcutLogic.check(c("c", cmd), for: .search, in: none) == .reserved, "copy is reserved")
check(ShortcutLogic.check(c("n", cmd), for: .search, in: none) == .conflict(.newWorkspace), "conflict names the owner")
check(ShortcutLogic.check(c("q", cmd), for: .search, in: none) == .conflict(.quit), "macOS Quit is protected")
check(ShortcutLogic.check(c("t", cmd), for: .search, in: none) == .conflict(.termNewTab), "terminal keys are protected")

let moved = ShortcutLogic.assign(c("j", cmd), to: .search, swap: false, in: none)
check(moved?[.search] == c("j", cmd), "a free key binds")
check(ShortcutLogic.effective(moved ?? [:])[.search] == c("j", cmd), "effective shows the override")
check(ShortcutLogic.effective(moved ?? [:])[.newWorkspace] == c("n", cmd), "others keep defaults")
check(ShortcutLogic.check(c("k", cmd), for: .home, in: moved!) == .ok, "the freed default can be reused")
check(ShortcutLogic.assign(c("n", cmd), to: .search, swap: false, in: none) == nil, "conflict without swap is refused")
let sw = ShortcutLogic.assign(c("n", cmd), to: .search, swap: true, in: none)
check(sw?[.search] == c("n", cmd) && sw?[.newWorkspace] == c("k", cmd), "swap gives the other our old key")
check(ShortcutLogic.assign(c("w", cmd), to: .search, swap: true, in: none) == nil, "cannot swap with a fixed shortcut")
check(ShortcutLogic.assign(c("j", cmd), to: .quit, swap: false, in: none) == nil, "a fixed shortcut cannot be rebound")
let back = ShortcutLogic.assign(c("k", cmd), to: .search, swap: false, in: moved!)
check(back?.isEmpty == true, "rebinding to the default stores nothing")
check(ShortcutLogic.reset(.search, in: moved!).isEmpty, "reset removes the override")
check(ShortcutLogic.effective([.quit: c("j", cmd)])[.quit] == c("q", cmd), "stored overrides of fixed keys are ignored")
let enc = try! JSONEncoder().encode([ShortcutID.search.rawValue: c("j", cmd)])
check((try? JSONDecoder().decode([String: KeyCombo].self, from: enc))?["search"] == c("j", cmd), "combo round-trips as JSON")
var seen: [KeyCombo: [ShortcutID]] = [:]
for (k, v) in ShortcutID.defaults { seen[v, default: []].append(k) }
let dupes = seen.filter { $0.value.count > 1 }.values.map { Set($0) }
check(dupes.allSatisfy { d in d.allSatisfy { !$0.rebindable } }, "no rebindable default shares a key")

check(AttentionLogic.event(from: nil, to: "review") == nil, "a first sighting is silent")
check(AttentionLogic.event(from: "working", to: "review") == .finished, "working to review is a finish")
check(AttentionLogic.event(from: "working", to: "permission") == .needsYou, "a permission ask needs you")
check(AttentionLogic.event(from: "working", to: "failed") == .needsYou, "a failure needs you")
check(AttentionLogic.event(from: "review", to: "review") == nil, "no change is silent")
check(AttentionLogic.event(from: "review", to: "working") == nil, "going back to work is silent")
check(AttentionLogic.badge(count: 3, enabled: true) == "3", "badge shows the count")
check(AttentionLogic.badge(count: 3, enabled: false) == nil, "badge off shows nothing")
check(AttentionLogic.badge(count: 0, enabled: true) == nil, "badge hides at zero")

print(failures == 0 ? "all passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)

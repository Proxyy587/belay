// Self-test for computer use words: lease, hold state, pointer parsing, blocked list, permission gate (UI-D).
// Run: apps/mac/scripts/computer-selftest.sh
import Foundation
import CoreGraphics

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let t0 = Date(timeIntervalSince1970: 1_000_000)
typealias E = ComputerLogic.Event

// lease: start (no detail), start (with app), then ended
let started = [E(title: "Mac lease started", detail: nil, at: t0), E(title: "Mac lease started", detail: "Safari, 5 minutes", at: t0)]
check(ComputerLogic.lease(started)?.app == "Safari", "lease: app comes from the detail line")
check(ComputerLogic.lease(started)?.seconds == 300, "lease: five minutes")
check(ComputerLogic.lease([E(title: "Mac lease started", detail: nil, at: t0)])?.app == "", "lease: bare start still counts")
check(ComputerLogic.lease(started + [E(title: "Mac lease ended", detail: "You stopped it", at: t0)]) == nil, "lease: ended clears it")
check(ComputerLogic.lease([E(title: "Mac lease started", detail: "Google Chrome, 5 minutes", at: t0)])?.app == "Google Chrome", "lease: two-word app")
check(ComputerLogic.lease([E(title: "Mac lease started", detail: "App, with comma, 5 minutes", at: t0)])?.app == "App, with comma", "lease: comma in the name")
let l = ComputerLogic.lease(started)!
check(ComputerLogic.remaining(l, now: t0.addingTimeInterval(10)) == "5 min left", "remaining: 5 min at the start")
check(ComputerLogic.remaining(l, now: t0.addingTimeInterval(125)) == "3 min left", "remaining: rounds up")
check(ComputerLogic.remaining(l, now: t0.addingTimeInterval(290)) == "Under a minute left", "remaining: under a minute")
check(ComputerLogic.remaining(l, now: t0.addingTimeInterval(301)) == "Ending", "remaining: over time")

// hold
check(!ComputerLogic.isHeld(started), "held: not by default")
check(ComputerLogic.isHeld(started + [E(title: "You have control of the Mac", detail: nil, at: t0)]), "held: after Take control")
check(!ComputerLogic.isHeld(started + [E(title: "You have control of the Mac", detail: nil, at: t0), E(title: "The agent has the Mac again", detail: nil, at: t0)]), "held: handed back")
check(!ComputerLogic.isHeld([E(title: "You have control of the Mac", detail: nil, at: t0), E(title: "Mac lease ended", detail: nil, at: t0)]), "held: a lease ending lets go")

// actions
let a = ComputerLogic.action(from: "Click the \"Save\" button in Safari at (120, 340)")
check(a?.kind == .click && a?.point == CGPoint(x: 120, y: 340) && a?.failed == false, "action: click with a point")
check(ComputerLogic.action(from: "Double-click the point in Notes at (5, 6)")?.kind == .doubleClick, "action: double click")
check(ComputerLogic.action(from: "Right-click the point in Notes at (5, 6)")?.kind == .rightClick, "action: right click")
check(ComputerLogic.action(from: "Scroll down 3 lines in Pages at (400, 300)")?.point == CGPoint(x: 400, y: 300), "action: scroll point")
check(ComputerLogic.action(from: "Type \"hello (1, 2)\" in Notes")?.point == nil, "action: typed text with numbers has no point")
check(ComputerLogic.action(from: "Press cmd+s in Notes")?.kind == .key, "action: key")
check(ComputerLogic.action(from: "Open the app Maps")?.kind == .open, "action: open")
check(ComputerLogic.action(from: "Click the point in Notes at (1, 2) (failed)")?.failed == true, "action: failed flag")
check(ComputerLogic.action(from: "Mac lease started") == nil, "action: other lines are not actions")
check(ComputerLogic.action(from: "Click the point in Notes at (a, b)")?.point == nil, "action: garbage numbers give no point")

// screen point
let win = CGRect(x: 100, y: 50, width: 800, height: 600)
check(ComputerLogic.screenPoint(CGPoint(x: 10, y: 20), window: win) == CGPoint(x: 110, y: 70), "screen point: small window is 1:1")
let big = CGRect(x: 0, y: 0, width: 2560, height: 1440)
check(ComputerLogic.screenPoint(CGPoint(x: 100, y: 100), window: big) == CGPoint(x: 200, y: 200), "screen point: wide window is scaled by width/1280")
check(ComputerLogic.clamped(CGPoint(x: 5000, y: -4), to: win) == CGPoint(x: 900, y: 50), "clamped: stays in the window")
check(ComputerLogic.lastLine([E(title: "Mac lease started", detail: nil, at: t0), E(title: "Press cmd+s in Notes", detail: nil, at: t0), E(title: "You have control of the Mac", detail: nil, at: t0)]) == "Press cmd+s in Notes", "lastLine: latest action")
check(ComputerLogic.lastLine([]) == nil, "lastLine: none")

// blocked list
check(ComputerLogic.normalise("  Slack \nother") == "Slack", "normalise: first line, trimmed")
check(ComputerLogic.normalise("   ") == nil, "normalise: empty is nothing")
check(ComputerLogic.normalise(String(repeating: "x", count: 99))?.count == 60, "normalise: capped at 60")
check(ComputerLogic.adding("slack", to: ["Slack"]) == ["Slack"], "adding: duplicate by case is ignored")
check(ComputerLogic.adding("Mail", to: ["Slack"]) == ["Slack", "Mail"], "adding: appends")
check(ComputerLogic.removing("Slack", from: ["Slack", "Mail"]) == ["Mail"], "removing")
check(ComputerLogic.isSensitive("keychain access") && !ComputerLogic.isSensitive("Mail"), "sensitive apps ask before unblocking")
let json = Data(#"{"about":"x","apps":["Terminal"," ","Mail",3]}"#.utf8)
check(ComputerLogic.decodeBlocked(json) == ["Terminal", "Mail"], "decode: keeps strings, drops junk")
check(ComputerLogic.decodeBlocked(Data("nope".utf8)).isEmpty, "decode: junk is empty")
let out = ComputerLogic.encodeBlocked(["Mail"], keeping: json)!
check(ComputerLogic.decodeBlocked(out) == ["Mail"], "encode: round trip")
check(String(decoding: out, as: UTF8.self).contains("\"about\" : \"x\""), "encode: keeps the file's own explanation")
check(ComputerLogic.encodeBlocked([], keeping: nil).map { String(decoding: $0, as: UTF8.self).contains("about") } == true, "encode: writes an explanation when there was no file")

// permissions and gate
check(ComputerLogic.missing(screen: false, accessibility: false) == [.screen, .accessibility], "missing: both, screen first")
check(ComputerLogic.missing(screen: true, accessibility: true).isEmpty, "missing: none")
check(ComputerLogic.gate(engineReady: false, reachOn: true, screen: true, accessibility: true) == .engineOff, "gate: engine off first")
check(ComputerLogic.gate(engineReady: true, reachOn: false, screen: true, accessibility: true) == .reachOff, "gate: reach off")
check(ComputerLogic.gate(engineReady: true, reachOn: true, screen: true, accessibility: false) == .needs(.accessibility), "gate: needs accessibility")
check(ComputerLogic.gate(engineReady: true, reachOn: true, screen: true, accessibility: true) == .ready, "gate: ready")
check(ComputerLogic.gateLine(.ready) == nil && ComputerLogic.gateLine(.needs(.screen))?.contains("Screen Recording") == true, "gate: lines")
check(ComputerLogic.Permission.screen.pane == "Privacy_ScreenCapture" && ComputerLogic.Permission.accessibility.pane == "Privacy_Accessibility", "permission panes")

print(failures == 0 ? "\nall passed" : "\n\(failures) failed")
exit(failures == 0 ? 0 : 1)

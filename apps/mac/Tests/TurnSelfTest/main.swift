// Self-test for belayd's turn times and the stuck-Stop repair. Run: apps/mac/scripts/turn-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

func turn(_ id: String, running: Bool, start: String = "2026-06-01T10:00:00.000Z", end: String? = nil) -> AgentTurnDTO { AgentTurnDTO(workspaceId: id, running: running, startedAt: start, endedAt: end) }
func load(_ turns: [AgentTurnDTO], queued: [String] = []) -> AgentLoadDTO { AgentLoadDTO(running: turns.filter(\.running).count, limit: 6, queued: queued, autoResume: true, turns: turns) }

let fallback = Date(timeIntervalSince1970: 5)
let started = ThreadTurnLogic.date("2026-06-01T10:00:00.000Z")!
let ended = ThreadTurnLogic.date("2026-06-01T10:30:00Z")!
check(ended.timeIntervalSince(started) == 1800, "dates read with and without fractions")
check(ThreadTurnLogic.date("nonsense") == nil && ThreadTurnLogic.date(nil) == nil, "a bad date is nil")

check(ThreadTurnLogic.since(working: true, settled: false, turn: turn("a", running: true), fallback: fallback) == started, "working counts from the real start, not from when the app noticed")
check(ThreadTurnLogic.since(working: true, settled: false, turn: turn("a", running: false, end: "2026-06-01T10:30:00Z"), fallback: fallback) == fallback, "working with a turn that already ended keeps the app's own clock")
check(ThreadTurnLogic.since(working: false, settled: true, turn: turn("a", running: false, end: "2026-06-01T10:30:00Z"), fallback: fallback) == ended, "done counts from the real end")
check(ThreadTurnLogic.since(working: false, settled: true, turn: turn("a", running: true), fallback: fallback) == fallback, "done while belayd says running keeps the fallback")
check(ThreadTurnLogic.since(working: true, settled: false, turn: nil, fallback: fallback) == fallback, "no record yet: the fallback")
check(ThreadTurnLogic.since(working: false, settled: false, turn: turn("a", running: false, end: "2026-06-01T10:30:00Z"), fallback: fallback) == fallback, "needs you or paused: the fallback")

// The stuck Stop square: the app believed ws-a was running, belayd's turn finished while the app was away.
let now = Date(timeIntervalSince1970: 1000)
let old = now.addingTimeInterval(-60)
let believed: [String: Date] = ["ws-a": old, "ws-b": old, "ws-c": old, "ws-d": old]
let answer = load([turn("ws-a", running: false, end: "2026-06-01T10:30:00Z"), turn("ws-b", running: true)], queued: ["ws-c"])
check(ThreadTurnLogic.staleRunning(since: believed, now: now, load: answer) == ["ws-a", "ws-d"], "a finished turn and an unknown thread are no longer working; a running one and a queued one stay")
check(ThreadTurnLogic.staleRunning(since: ["ws-new": now.addingTimeInterval(-1)], now: now, load: answer).isEmpty, "a message sent a second ago is never undone by an answer asked before it")
check(ThreadTurnLogic.staleRunning(since: [:], now: now, load: answer).isEmpty, "nothing believed, nothing to let go")
check(ThreadTurnLogic.staleRunning(since: ["ws-a": old], now: now, load: load([])) == ["ws-a"], "an empty answer clears a stale thread")

print(failures == 0 ? "\nall passed" : "\n\(failures) failed")
exit(failures == 0 ? 0 : 1)

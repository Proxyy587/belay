// Self-test for the app's event cursors (T-46). Run: apps/mac/scripts/cursor-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

typealias C = EventCursors<String>
func feed(_ c: inout C, _ ws: String, _ n: Int, epoch: String = "e1") -> C.Outcome { c.live(ws, seq: n, epoch: epoch, event: "d\(n)") }

var c = C()
check(feed(&c, "a", 5).apply == ["d5"], "first event seen is the baseline, applied")
check(feed(&c, "a", 6).apply == ["d6"], "next in line is applied")
check(feed(&c, "a", 6).apply.isEmpty, "a duplicate is dropped")
check(feed(&c, "a", 2).apply.isEmpty, "an old one is dropped")
check(c.lastSeq("a") == 6, "the cursor stays at 6")
check(c.live("a", seq: nil, epoch: nil, event: "plain").apply == ["plain"], "an event with no number is applied as it is")

// a gap asks for a replay once, holds what is ahead
var o = feed(&c, "a", 9)
check(o.apply.isEmpty && o.replayAfter == 6, "a gap holds the event and asks for the events after 6")
check(feed(&c, "a", 10).replayAfter == nil && feed(&c, "a", 11).apply.isEmpty, "more events while waiting do not ask again and are held")
let r = c.replayed("a", epoch: "e1", latest: 11, reset: false, events: [(7, "d7"), (8, "d8"), (9, "d9")])
check(r.apply == ["d7", "d8", "d9", "d10", "d11"] && !r.reload, "the replay and the held events apply in order, each once")
check(c.lastSeq("a") == 11, "cursor is at 11")
check(feed(&c, "a", 12).apply == ["d12"], "live continues in line after the replay")

// the connection drops mid stream; events 13..20 are missed; some arrive live behind the replay request
let asks = c.reconnected()
check(asks == [C.Ask(workspaceId: "a", after: 12, epoch: "e1")], "reconnect asks for the events after the last number, with the epoch")
check(feed(&c, "a", 19).apply.isEmpty && feed(&c, "a", 20).apply.isEmpty, "while the replay is pending, live events are held")
let r2 = c.replayed("a", epoch: "e1", latest: 20, reset: false, events: (13...19).map { ($0, "d\($0)") })
check(r2.apply == (13...20).map { "d\($0)" } && !r2.reload, "no missing and no duplicate: 13 to 20 once each")
check(c.lastSeq("a") == 20, "cursor at 20")

// a replay that overlaps what we already have
_ = c.reconnected()
let r3 = c.replayed("a", epoch: "e1", latest: 21, reset: false, events: [(19, "d19"), (20, "d20"), (21, "d21")])
check(r3.apply == ["d21"], "a replay that overlaps is trimmed")

// reset: the log no longer reaches back, or belayd restarted
_ = c.reconnected()
let r4 = c.replayed("a", epoch: "e1", latest: 900, reset: true, events: [])
check(r4.reload && r4.apply.isEmpty && c.lastSeq("a") == 900, "reset: reload the history, cursor jumps to the latest")
let r5 = c.live("a", seq: 1, epoch: "e2", event: "new")
check(r5.apply == ["new"] && r5.reload && c.epoch == "e2" && c.lastSeq("a") == 1, "a new epoch (belayd restarted) restarts the cursors and reloads")
check(feed(&c, "a", 2, epoch: "e2").apply == ["d2"], "and continues in the new epoch")

// an unfilled hole does not loop forever
var h = C()
_ = feed(&h, "w", 1)
_ = feed(&h, "w", 5)
let hr = h.replayed("w", epoch: "e1", latest: 5, reset: false, events: [(2, "d2")])
check(hr.apply == ["d2"] && hr.reload, "a hole the replay cannot fill ends in a reload, not a loop")

// workspaces are independent
var m = C()
_ = feed(&m, "x", 1); _ = feed(&m, "y", 1)
check(feed(&m, "x", 2).apply == ["d2"] && feed(&m, "y", 1).apply.isEmpty, "each workspace has its own number")
m.forget("x")
check(m.lastSeq("x") == 0, "forget drops a cursor")

// stress: a stream of 500 events, the connection cut at random points, a replay answering from a log; the applied list must be 1...500 exactly once
var gen = SystemRandomNumberGenerator()
var log: [Int] = []
var s = C()
var applied: [String] = []
var delivered = 0
for round in 0..<20 {
    var produced = 0
    let target = 25
    while produced < target {
        let n = log.count + 1
        log.append(n); produced += 1
        if Int.random(in: 0..<4, using: &gen) == 0 { continue }          // this one is lost while the connection is down
        let o = s.live("w", seq: n, epoch: "e1", event: "d\(n)")
        applied += o.apply
        if let after = o.replayAfter {
            let evs = log.filter { $0 > after }.map { (seq: $0, event: "d\($0)") }
            let rr = s.replayed("w", epoch: "e1", latest: log.count, reset: false, events: evs)
            applied += rr.apply
        }
        delivered += 1
    }
    // reconnect: ask for everything after the last number
    for a in s.reconnected() {
        let evs = log.filter { $0 > a.after }.map { (seq: $0, event: "d\($0)") }
        applied += s.replayed(a.workspaceId, epoch: "e1", latest: log.count, reset: false, events: evs).apply
    }
    _ = round
}
// the very first event seen is a baseline: events before it are not the cursor's business
let first = applied.first.flatMap { Int($0.dropFirst()) } ?? 0
let expected = (first...log.count).map { "d\($0)" }
check(applied == expected, "stress: \(log.count) events, 20 cuts: every event once, in order (\(applied.count) applied)")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("cursor selftest: all passed")

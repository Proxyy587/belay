import Foundation

// Event cursors (T-46), the app's half. belayd numbers every agent event per workspace (`seq`) and keeps the newest ones; after a dropped
// connection the app asks `agent.replay` for everything after the last number it applied, so a streaming turn picks up exactly where it
// stopped: no repeated word, no missing one. The rules are the ones in core/.../agents/cursor.ts:
//   seq <= last        a duplicate (it came both live and in the replay): drop it
//   seq == last + 1    apply it
//   seq >  last + 1    events were missed: hold this one, ask for a replay
//   reset              belayd restarted or the log no longer reaches back: reload the history instead
// Pure logic, generic over the event type, so scripts/cursor-selftest.sh can compile it alone.

struct EventCursors<E> {
    struct Outcome {
        /// Events to apply now, in order.
        var apply: [E] = []
        /// Ask belayd for the events after this number.
        var replayAfter: Int?
        /// The cursor cannot be repaired: reload the workspace's history.
        var reload = false
    }
    struct Ask: Equatable { let workspaceId: String; let after: Int; let epoch: String? }

    private(set) var epoch: String?
    private var last: [String: Int] = [:]
    private var waiting: Set<String> = []
    private var ahead: [String: [Int: E]] = [:]

    /// The last number applied for a workspace (0: none seen).
    func lastSeq(_ ws: String) -> Int { last[ws] ?? 0 }

    /// One live `agent.event`. An event with no number (an answer to a request, not part of the stream) is applied as it is.
    mutating func live(_ ws: String, seq: Int?, epoch e: String?, event: E) -> Outcome {
        guard let seq, let e else { return Outcome(apply: [event]) }
        if let known = epoch, known != e {
            // belayd started again: every number we hold belongs to the old run. Begin again from this event and reload what we cannot trust.
            epoch = e; last = [:]; waiting = []; ahead = [:]
            last[ws] = seq
            return Outcome(apply: [event], reload: true)
        }
        if epoch == nil { epoch = e }
        guard let prev = last[ws] else { last[ws] = seq; return Outcome(apply: [event]) }   // the first event seen is the baseline
        if seq <= prev { return Outcome() }
        if seq == prev + 1 && !waiting.contains(ws) { last[ws] = seq; return Outcome(apply: [event]) }
        ahead[ws, default: [:]][seq] = event
        if waiting.contains(ws) { return Outcome() }   // a replay is already on its way
        waiting.insert(ws)
        return Outcome(replayAfter: prev)
    }

    /// The connection came back: every workspace with a cursor must catch up before anything else is applied.
    mutating func reconnected() -> [Ask] {
        waiting = Set(last.keys)
        return last.keys.sorted().map { Ask(workspaceId: $0, after: last[$0] ?? 0, epoch: epoch) }
    }

    /// belayd's `agent.replay.result`.
    mutating func replayed(_ ws: String, epoch e: String, latest: Int, reset: Bool, events: [(seq: Int, event: E)]) -> Outcome {
        waiting.remove(ws)
        if reset {
            if epoch != e { epoch = e; last = [:]; ahead = [:] }
            last[ws] = latest; ahead[ws] = nil
            return Outcome(reload: true)
        }
        if epoch == nil { epoch = e }
        var out = Outcome()
        var prev = last[ws] ?? 0
        for item in events.sorted(by: { $0.seq < $1.seq }) where item.seq > prev { prev = item.seq; out.apply.append(item.event) }
        // Live events that arrived while the replay was on its way, now in order.
        var pending = ahead[ws] ?? [:]
        ahead[ws] = nil
        for s in pending.keys.sorted() where s > prev {
            if s == prev + 1 { prev = s; out.apply.append(pending[s]!) } else { break }
        }
        pending = pending.filter { $0.key > prev }
        last[ws] = prev
        if !pending.isEmpty {
            // A hole the replay did not fill (it should not happen): do not loop, reload.
            ahead[ws] = nil
            last[ws] = max(prev, pending.keys.max() ?? prev)
            out.reload = true
        }
        return out
    }

    mutating func forget(_ ws: String) { last[ws] = nil; waiting.remove(ws); ahead[ws] = nil }
}

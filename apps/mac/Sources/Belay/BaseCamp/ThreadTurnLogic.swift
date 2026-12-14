import Foundation

// Turn times and the stuck-Stop repair. belayd's run record knows when each thread's newest turn began and ended and whether it is
// running right now; the app reads that instead of guessing from what it happened to see. Foundation only, so the self-test compiles it alone.

enum ThreadTurnLogic {
    /// "2026-06-01T10:00:00.123Z" with or without fractions.
    static func date(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    /// The clock a thread row shows. Working counts from the real start of the turn; settled and ready from its real end; anything else
    /// (needs you, paused, no record yet) from `fallback`, which is what the app saw itself.
    static func since(working: Bool, settled: Bool, turn: AgentTurnDTO?, fallback: Date) -> Date {
        guard let turn else { return fallback }
        if working { return turn.running ? (date(turn.startedAt) ?? fallback) : fallback }
        if settled, !turn.running { return date(turn.endedAt) ?? fallback }
        return fallback
    }

    /// The app can miss a "done" (a dropped connection, a belayd restart, a late text event) and keep a thread "working" for ever: the Stop
    /// square that never goes away. `since` is when the app began believing each thread was running; belayd's answer says what really is.
    /// A thread is let go when belayd says it is neither running nor waiting for a place in line, and the app has believed it for more
    /// than `grace` seconds (so a message you just sent is never undone by an answer that was asked before it).
    static func staleRunning(since: [String: Date], now: Date, load: AgentLoadDTO, grace: TimeInterval = 4) -> Set<String> {
        let real = Set(load.turns.filter(\.running).map(\.workspaceId)).union(load.queued)
        return Set(since.filter { now.timeIntervalSince($0.value) > grace }.keys).subtracting(real)
    }
}

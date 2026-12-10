import Foundation

// Pure rules behind keyboard use of Belay's own controls (B-113): what a key does to a slider, how F6 moves between regions, and
// when a status change is spoken. Foundation only, so scripts/focus-selftest.sh checks them without a window. The views call these
// from key handlers and from accessibility actions, so a key press and VoiceOver's adjust do the same thing.

enum SliderKeys {
    enum Key { case left, right, up, down, home, end, pageUp, pageDown }

    /// The value after `key`. Arrows move one step, Shift (or Page keys) ten, Home and End jump to the ends. The result is always on the
    /// step grid measured from the range's lower bound and inside the range.
    static func apply(_ key: Key, to value: Double, range: ClosedRange<Double>, step: Double, shift: Bool = false) -> Double {
        let s = step > 0 ? step : 0.01
        let big = s * 10
        let raw: Double
        switch key {
        case .left, .down: raw = value - (shift ? big : s)
        case .right, .up: raw = value + (shift ? big : s)
        case .pageDown: raw = value - big
        case .pageUp: raw = value + big
        case .home: raw = range.lowerBound
        case .end: raw = range.upperBound
        }
        return snap(raw, range: range, step: s)
    }

    static func snap(_ raw: Double, range: ClosedRange<Double>, step: Double) -> Double {
        let s = step > 0 ? step : 0.01
        let n = ((raw - range.lowerBound) / s).rounded()
        // Rounding to 1e-9 keeps 0.1 + 0.2 style drift out of the value a setting stores.
        let exact = range.lowerBound + n * s
        return min(range.upperBound, max(range.lowerBound, (exact * 1e9).rounded() / 1e9))
    }
}

/// F6 and Shift+F6: the regions of the Base camp window in the order focus travels.
enum FocusRegion: String, CaseIterable, Equatable {
    case sidebar, thread, sidePanel, composer

    var spoken: String {
        switch self {
        case .sidebar: "Sidebar"
        case .thread: "Conversation"
        case .sidePanel: "Side panel"
        case .composer: "Message box"
        }
    }
}

enum RegionCycle {
    /// The next region that is on screen. `available` lists what is showing (the side panel may be closed, the composer absent on a
    /// settings page). With one or none showing, focus stays where it is.
    static func next(from current: FocusRegion?, forward: Bool, available: Set<FocusRegion>) -> FocusRegion? {
        let order = FocusRegion.allCases.filter { available.contains($0) }
        guard !order.isEmpty else { return nil }
        guard let current, let i = order.firstIndex(of: current) else { return forward ? order.first : order.last }
        let j = forward ? (i + 1) % order.count : (i - 1 + order.count) % order.count
        return order[j]
    }
}

/// What the screen reader hears when an agent's state changes, at most one announcement every three seconds. A change that arrives
/// inside the window is not lost: the latest one is kept and said when the window ends (`flush`).
struct AnnounceGate {
    static let interval: TimeInterval = 3
    private(set) var lastSpoken: Date?
    private(set) var pending: String?

    /// Returns the text to speak now, or nil when it must wait.
    mutating func offer(_ text: String, now: Date) -> String? {
        if let last = lastSpoken, now.timeIntervalSince(last) < Self.interval {
            pending = text
            return nil
        }
        lastSpoken = now
        pending = nil
        return text
    }

    /// When the held announcement may be said, if one is held.
    func dueAt() -> Date? {
        guard pending != nil, let last = lastSpoken else { return nil }
        return last.addingTimeInterval(Self.interval)
    }

    /// Says the held announcement if its time has come.
    mutating func flush(now: Date) -> String? {
        guard let p = pending, let due = dueAt(), now >= due else { return nil }
        lastSpoken = now
        pending = nil
        return p
    }
}

enum StatusWords {
    /// The sentence for a change, or nil when the change is not worth speaking (a steady state, or idle).
    static func phrase(name: String, from old: String?, to new: String) -> String? {
        guard old != new else { return nil }
        switch new {
        case "working": return "\(name) is working"
        case "waiting", "needs-you": return "\(name) needs you"
        case "error": return "\(name) hit a problem"
        case "done": return "\(name) finished"
        default: return nil
        }
    }
}

import Foundation
import Combine

// Chat polish (N-16): day separators, a pinned banner, reactions, a "new messages" divider and the text of a retry.
// The logic is plain Foundation so Tests/ChatPolishSelfTest can run it without the app.

enum ChatDay {
    /// "Today", "Yesterday", a weekday within the last week, else a short date.
    static func label(_ d: Date, now: Date = Date(), calendar cal: Calendar = .current) -> String {
        if cal.isDate(d, inSameDayAs: now) { return "Today" }
        if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: y) { return "Yesterday" }
        let f = DateFormatter(); f.calendar = cal; f.locale = Locale.current
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: d), to: cal.startOfDay(for: now)).day ?? 99
        f.dateFormat = days >= 0 && days < 7 ? "EEEE" : (cal.component(.year, from: d) == cal.component(.year, from: now) ? "d MMM" : "d MMM yyyy")
        return f.string(from: d)
    }

    /// Which lines a day heading goes above: the first dated line, and any line on a different day from the dated line before it.
    /// Lines with no time (history restored from disk has none) never get one and never break a run.
    static func headings(_ lines: [(id: UUID, at: Date?)], calendar cal: Calendar = .current) -> Set<UUID> {
        var out = Set<UUID>(); var last: Date?
        for l in lines {
            guard let at = l.at else { continue }
            if last == nil || !cal.isDate(at, inSameDayAs: last!) { out.insert(l.id) }
            last = at
        }
        return out
    }

    static func clock(_ d: Date) -> String { let f = DateFormatter(); f.timeStyle = .short; f.dateStyle = .none; return f.string(from: d) }
}

enum ChatUnread {
    /// The index a "New messages" divider goes before, when something arrived since you last looked. Never before the first line.
    static func dividerIndex(seen: Int?, count: Int) -> Int? {
        guard let seen, seen > 0, count > seen else { return nil }
        return seen
    }
}

enum ChatRetry {
    /// What to send again for a failed line at `index`: the nearest message of yours before it.
    static func resend(_ lines: [(mine: Bool, text: String)], failedAt index: Int) -> String? {
        guard lines.indices.contains(index) else { return nil }
        for i in stride(from: index - 1, through: 0, by: -1) where lines[i].mine { return lines[i].text }
        return nil
    }
}

/// What you pinned and the reactions you gave, kept per chat. Lines have no stable id across launches, so a mark is tied to the
/// chat and a fingerprint of the text.
@MainActor
final class ChatMarks: ObservableObject {
    static let shared = ChatMarks()
    static let palette = ["👍", "❤️", "😂", "🎉", "👀", "🙏"]
    @Published private(set) var pins: [String: String]
    @Published private(set) var reactions: [String: [String]]
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        pins = defaults.dictionary(forKey: "chatPins") as? [String: String] ?? [:]
        reactions = defaults.dictionary(forKey: "chatReactions") as? [String: [String]] ?? [:]
    }

    static func fingerprint(_ thread: String, _ text: String) -> String {
        var h: UInt64 = 1469598103934665603
        for b in text.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
        return "\(thread)|\(String(h, radix: 16))"
    }

    func pinned(_ thread: String) -> String? { pins[thread] }
    func isPinned(_ thread: String, _ text: String) -> Bool { pins[thread] == text }
    func togglePin(_ thread: String, _ text: String) {
        if pins[thread] == text { pins[thread] = nil } else { pins[thread] = String(text.prefix(2000)) }
        defaults.set(pins, forKey: "chatPins")
    }

    func reacted(_ thread: String, _ text: String) -> [String] { reactions[Self.fingerprint(thread, text)] ?? [] }
    func toggleReaction(_ thread: String, _ text: String, _ emoji: String) {
        let k = Self.fingerprint(thread, text)
        var list = reactions[k] ?? []
        if let i = list.firstIndex(of: emoji) { list.remove(at: i) } else { list.append(emoji) }
        reactions[k] = list.isEmpty ? nil : list
        defaults.set(reactions, forKey: "chatReactions")
    }
}

/// How many lines each chat had when you last left it (this run of the app only: a new launch has nothing "new" to point at).
@MainActor enum ChatSeen { static var counts: [String: Int] = [:] }

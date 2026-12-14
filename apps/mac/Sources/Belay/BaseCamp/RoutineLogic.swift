import Foundation

// The Routines page's words and picks (T-08F). The core parses schedules and records runs; this file only words what it said, so it can be
// checked without a window.

/// What the core answered for a schedule typed in plain words (`crew.routine.parsed`).
struct ScheduleReply: Equatable {
    let text: String
    let ok: Bool
    let next: [String]
    let say: String?
    let why: String?
}

enum SchedulePreview: Equatable {
    case empty
    case checking
    case ok(next: [Date], say: String)
    case unclear(String)
}

/// One run's result: its own icon and word, so it never relies on colour alone.
enum RunResult: String, CaseIterable, Equatable {
    case running, done, failed, waiting, skipped
    static func from(_ raw: String) -> RunResult { RunResult(rawValue: raw) ?? .failed }
    var label: String {
        switch self {
        case .running: "Running"
        case .done: "Done"
        case .failed: "Failed"
        case .waiting: "Waiting for you"
        case .skipped: "Skipped"
        }
    }
    var symbol: String {
        switch self {
        case .running: "circle.dotted"
        case .done: "checkmark.circle.fill"
        case .failed: "xmark.octagon.fill"
        case .waiting: "hand.raised.fill"
        case .skipped: "arrow.uturn.forward.circle"
        }
    }
}

enum RoutineLogic {
    static let unclearFallback = "I don't understand that."

    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let a = ISO8601DateFormatter(); a.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let b = ISO8601DateFormatter(); b.formatOptions = [.withInternetDateTime]
        return a.date(from: iso) ?? b.date(from: iso)
    }

    /// "Today 3:20 PM", "Tomorrow 9:00 AM", "Thu 9:00 AM" within a week, else "30 Dec 9:00 AM".
    static func when(_ d: Date, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let f = DateFormatter(); f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = locale
        f.dateFormat = "h:mm a"
        let time = f.string(from: d)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: d)).day ?? 0
        if days == 0 { return "Today \(time)" }
        if days == 1 { return "Tomorrow \(time)" }
        if days > 1 && days < 7 { f.dateFormat = "EEE"; return "\(f.string(from: d)) \(time)" }
        f.dateFormat = "d MMM"
        return "\(f.string(from: d)) \(time)"
    }

    /// What the schedule field shows under it for the text now in it. A reply only counts for the text it answered.
    static func preview(text: String, reply: ScheduleReply?) -> SchedulePreview {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return .empty }
        guard let r = reply, r.text.trimmingCharacters(in: .whitespacesAndNewlines) == t else { return .checking }
        if r.ok { return .ok(next: r.next.compactMap { date($0) }, say: r.say ?? "") }
        return .unclear(r.why ?? unclearFallback)
    }

    static func canSave(buddy: String, goal: String, preview: SchedulePreview) -> Bool {
        guard !buddy.isEmpty, !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        if case .ok = preview { return true }
        return false
    }

    static func duration(from: Date, to: Date?) -> String? {
        guard let to else { return nil }
        let s = max(0, Int(to.timeIntervalSince(from).rounded()))
        return s < 60 ? "\(s) s" : "\(s / 60) min \(s % 60) s"
    }

    static func triggerNote(_ trigger: String) -> String? {
        switch trigger {
        case "catch-up": "ran once after the Mac was asleep"
        case "manual": "Run now"
        default: nil
        }
    }

    /// The one line under a run: why it was skipped or failed, what it waits on, or the buddy's last words.
    static func detail(result: RunResult, why: String?, message: String?) -> String {
        switch result {
        case .skipped, .failed: if let why, !why.isEmpty { return why } else { return result == .skipped ? "Skipped." : "It did not finish." }
        case .waiting: return "Waiting on: \(why ?? "your answer")"
        case .running: return "Working on it…"
        case .done: if let message, !message.isEmpty { return message } else { return "Finished with nothing to say." }
        }
    }

    /// The chat line a run opens at; nil when the chat is shorter than that (open at the end).
    static func focusIndex(lineStart: Int, lineCount: Int) -> Int? { lineStart < lineCount ? lineStart : nil }

    static func modeSentence(_ mode: String) -> String {
        mode == "fresh" ? "Every run starts a new chat, so it does not carry earlier runs." : "Every run carries on the buddy's own chat, so it remembers earlier runs."
    }
    static func overlapSentence(_ overlap: String) -> String {
        overlap == "queue" ? "If a run is still going when the next is due, the next waits and starts when it ends." : "If a run is still going when the next is due, Belay skips the next and says so in the history."
    }
}

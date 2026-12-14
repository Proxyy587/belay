import Foundation

// Keep the Mac awake while buddies work, and the quit warning (T-19F). Foundation only, so the self-test compiles it with swiftc.

struct AwakeInput {
    var setting: Bool
    var running: Int
    var queued: Int
    var nextRunAt: Date?
    var now: Date
    var batteryPercent: Int?
    var onBattery: Bool
}

struct QuitPrompt: Equatable {
    let title: String
    let detail: String
    let quit: String
    let cancel: String
}

enum AwakeLogic {
    /// A routine due this soon (or just overdue and about to start) keeps the Mac awake.
    static let window: TimeInterval = 5 * 60
    /// Below this on battery, work does not stop the Mac sleeping.
    static let lowBattery = 20

    static func shouldHold(_ i: AwakeInput) -> Bool {
        guard i.setting else { return false }
        if i.onBattery, let p = i.batteryPercent, p < lowBattery { return false }
        if i.running > 0 || i.queued > 0 { return true }
        // An overdue time that never advances must not hold the Mac forever: only the last few minutes count.
        if let next = i.nextRunAt { let d = next.timeIntervalSince(i.now); return d <= window && d >= -window }
        return false
    }

    /// When to look again for a routine that is not due yet: the moment it comes inside the window. Nil when there is nothing to wait for.
    static func nextCheck(nextRunAt: Date?, now: Date) -> Date? {
        guard let next = nextRunAt else { return nil }
        let at = next.addingTimeInterval(-window)
        return at > now ? at : nil
    }

    /// The question before quitting with work running; nil when nothing runs.
    static func quitPrompt(names: [String], working: Int) -> QuitPrompt? {
        guard working > 0 else { return nil }
        let who: String, verb: String
        switch names.count {
        case 0: who = working == 1 ? "A buddy" : "\(working) buddies"; verb = working == 1 ? "is" : "are"
        case 1: who = names[0]; verb = "is"
        case 2: who = "\(names[0]) and \(names[1])"; verb = "are"
        default: who = "\(names[0]) and \(names.count - 1) others"; verb = "are"
        }
        return QuitPrompt(title: "\(who) \(verb) still working. Quit anyway?",
                          detail: "Quitting stops the work that is running. You can ask again when Belay is back.",
                          quit: "Quit", cancel: "Keep working")
    }

    static let menuTitles = ["Open Belay", "Stop all", "Quit Belay"]
    static func stopAllEnabled(working: Int, queued: Int) -> Bool { working > 0 || queued > 0 }
}

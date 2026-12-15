import Foundation

// Notification policy as the core reports it (protocol `notify.ts`), hand-mirrored like the other DTOs until codegen exists
// (ADR 0001). The core decides whether anything interrupts you; these only hold what it said and build what Settings sends back.

struct QuietRangeDTO: Codable, Equatable {
    var start: String
    var end: String
    var json: [String: Any] { ["start": start, "end": end] }
}

struct NotifySettingsDTO: Decodable, Equatable {
    var quietEnabled: Bool
    var quietRange: QuietRangeDTO
    /// Weekday (0 is Sunday) to its own range; a nil value means "no quiet hours that day". Missing days use `quietRange`.
    var quietDays: [String: QuietRangeDTO?]
    var mutedBuddies: [String]
    var silenceWhenFocused: Bool
    var tell: [String]
    var never: [String]
    var mutedRoutines: [String]

    static let initial = NotifySettingsDTO(quietEnabled: false, quietRange: QuietRangeDTO(start: "22:00", end: "07:00"), quietDays: [:], mutedBuddies: [],
                                           silenceWhenFocused: true, tell: [], never: [], mutedRoutines: [])

    init(quietEnabled: Bool, quietRange: QuietRangeDTO, quietDays: [String: QuietRangeDTO?], mutedBuddies: [String], silenceWhenFocused: Bool, tell: [String], never: [String], mutedRoutines: [String]) {
        self.quietEnabled = quietEnabled; self.quietRange = quietRange; self.quietDays = quietDays; self.mutedBuddies = mutedBuddies
        self.silenceWhenFocused = silenceWhenFocused; self.tell = tell; self.never = never; self.mutedRoutines = mutedRoutines
    }

    private struct Quiet: Decodable { let enabled: Bool; let range: QuietRangeDTO; let days: [String: QuietRangeDTO?] }
    enum CodingKeys: String, CodingKey { case quiet, mutedBuddies, silenceWhenFocused, tell, never, mutedRoutines }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        let q = try c.decode(Quiet.self, forKey: .quiet)
        quietEnabled = q.enabled; quietRange = q.range; quietDays = q.days
        mutedBuddies = try c.decode([String].self, forKey: .mutedBuddies)
        silenceWhenFocused = try c.decode(Bool.self, forKey: .silenceWhenFocused)
        tell = try c.decode([String].self, forKey: .tell)
        never = try c.decode([String].self, forKey: .never)
        mutedRoutines = try c.decode([String].self, forKey: .mutedRoutines)
    }

    /// The whole settings object as `notify.set` wants it. The core validates it again.
    var json: [String: Any] {
        var days: [String: Any] = [:]
        for (k, v) in quietDays { days[k] = v?.json ?? NSNull() }
        return ["quiet": ["enabled": quietEnabled, "range": quietRange.json, "days": days] as [String: Any],
                "mutedBuddies": mutedBuddies, "silenceWhenFocused": silenceWhenFocused, "tell": tell, "never": never, "mutedRoutines": mutedRoutines]
    }
}

struct NotifyLinkDTO: Decodable, Equatable {
    let workspaceId: String?
    let taskId: String?
    let automationId: String?
    let runId: String?
    /// A routine run (T-08): the click opens the buddy's chat at that run.
    let routineRunId: String?
}

/// An approval the banner can answer itself (protocol `NotifyShow.approval`).
struct NotifyApprovalDTO: Decodable, Equatable {
    let workspaceId: String; let approvalId: String; let allowOptionId: String?; let denyOptionId: String
}

struct NotifyShowDTO: Decodable, Equatable {
    let id: String
    let kind: String
    let title: String
    let body: String
    let link: NotifyLinkDTO
    let routineId: String?
    let approval: NotifyApprovalDTO?
    let reply: Bool?
}

/// Which buttons a banner gets. The core decides what may be offered (`approval`, `reply`); this only maps that to a category.
enum NotifyActions {
    enum Category: String, Equatable { case allowDeny = "belay.approval", denyOnly = "belay.approval.deny", reply = "belay.reply", routine = "belay.routine", plain = "" }
    static func category(_ n: NotifyShowDTO) -> Category {
        if let a = n.approval { return a.allowOptionId == nil ? .denyOnly : .allowDeny }
        if n.routineId != nil { return .routine }
        if n.reply == true { return .reply }
        return .plain
    }
}

/// Where a notification's click should land. Pure, so it can be checked without a window: the exact workspace, else the buddy of the
/// task, else the routine's page.
enum NotifyTarget: Equatable {
    case workspace(String)
    case buddy(String)
    case automation(String)
    case none

    /// `isBuddy`: a card an agent raised in a buddy's own chat (or a routine run's chat) names the buddy, so the click opens that chat, where the card waits.
    static func resolve(_ link: NotifyLinkDTO, taskBuddy: (String) -> String?, isBuddy: (String) -> Bool = { _ in false }) -> NotifyTarget {
        if let w = link.workspaceId { return isBuddy(w) ? .buddy(w) : .workspace(w) }
        if let t = link.taskId, let b = taskBuddy(t) { return .buddy(b) }
        if let a = link.automationId { return .automation(a) }
        return .none
    }
}

enum NotifyWords {
    /// Half-hour steps for the quiet-hours pickers.
    static let times: [String] = (0..<48).map { String(format: "%02d:%02d", $0 / 2, ($0 % 2) * 30) }
    static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
}

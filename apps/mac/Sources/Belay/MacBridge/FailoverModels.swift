import Foundation

// Backup agents and "send again when the limit resets" (protocol `failover.ts`, T-13/T-14), as belayd reports them. belayd decides
// which agent takes over and when a held message goes; these only hold what it said and build the request to change the setting.

struct FailoverConfigDTO: Decodable, Equatable {
    var backups: [String: [String]]
    var pauseAtLimit: Bool
    static let empty = FailoverConfigDTO(backups: [:], pauseAtLimit: true)
    var json: [String: Any] { ["backups": backups, "pauseAtLimit": pauseAtLimit] }
}
struct PausedTurnDTO: Decodable, Equatable, Identifiable {
    let workspaceId: String; let engine: String; let preview: String; let resumesAt: String
    var id: String { workspaceId }
    var date: Date? { AutoDates.parse(resumesAt) }
}
struct LimitRowDTO: Decodable, Equatable, Identifiable {
    let engine: String; let resetsAt: String?
    var id: String { engine }
    var date: Date? { AutoDates.parse(resetsAt) }
}
struct FailoverStateDTO: Decodable, Equatable {
    let config: FailoverConfigDTO; let paused: [PausedTurnDTO]; let limits: [LimitRowDTO]
}

enum LimitsLogic {
    /// The first backup of `engine`, or "" for none.
    static func backup(_ c: FailoverConfigDTO, _ engine: String) -> String { c.backups[engine]?.first ?? "" }

    /// `engine`'s backup list with its first entry replaced (or removed for ""): later entries stay, and an agent is never its own backup.
    static func setting(_ c: FailoverConfigDTO, engine: String, backup: String) -> FailoverConfigDTO {
        var out = c
        let tail = Array((c.backups[engine] ?? []).dropFirst()).filter { $0 != backup && $0 != engine }
        let list = backup.isEmpty ? tail : [backup] + tail
        out.backups[engine] = list.isEmpty ? nil : list
        return out
    }

    /// "back at 3:40 PM", "back tomorrow 9:05 AM", or "Belay will look again soon" when the agent gave no time.
    static func resetWords(_ date: Date?, now: Date = Date()) -> String {
        guard let date else { return "Belay will look again in a while" }
        let cal = Calendar.current
        if date <= now { return "should be back now" }
        let time = date.formatted(.dateTime.hour().minute())
        if cal.isDate(date, inSameDayAs: now) { return "back at \(time)" }
        return "back \(date.formatted(.dateTime.weekday(.abbreviated))) \(time)"
    }
}

/// One line of `belay doctor` (protocol `DoctorCheck`), as belayd reports it to Settings.
struct DoctorCheckDTO: Decodable, Equatable, Identifiable {
    let group: String; let level: String; let what: String; let fix: String?
    var id: String { group + what }
}
struct DoctorResultDTO: Decodable, Equatable { let checks: [DoctorCheckDTO]; let failed: Int; let warned: Int; let summary: String }

enum DoctorLogic {
    static let groups: [(id: String, title: String)] = [("agents", "Agents"), ("providers", "Providers"), ("ports", "Ports"), ("data", "Saved data")]
    static func rows(_ r: DoctorResultDTO, group: String) -> [DoctorCheckDTO] { r.checks.filter { $0.group == group } }
}

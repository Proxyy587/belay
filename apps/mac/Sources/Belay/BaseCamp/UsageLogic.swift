import Foundation

// Usage and load (B-075, B-021): the wire shapes (hand-mirrored from core/packages/protocol/src/usage.ts and agents.ts, ADR 0001) and the words
// the Usage page, the sidebar rings and the waiting row use. Foundation only, so scripts/widgets-selftest.sh compiles it alone.
// belayd adds up what the agents reported; nothing here estimates a number, and a missing cost reads "not reported", never $0.

/// How busy the agents are (protocol `agent.load.result`): turns running, the limit, the threads whose message waits, and whether an interrupted turn resumes.
struct AgentLoadDTO: Decodable, Equatable { let running: Int; let limit: Int; let queued: [String]; let autoResume: Bool; let turns: [AgentTurnDTO] }

/// One thread's newest turn as belayd's run record has it: `running` is the truth now, `startedAt` when the turn began, `endedAt` when it ended (nil while running).
struct AgentTurnDTO: Decodable, Equatable { let workspaceId: String; let running: Bool; let startedAt: String; let endedAt: String? }

/// What the agents reported using. A nil cost is "not reported", never zero.
struct UsageFiguresDTO: Decodable, Equatable {
    let runs: Int; let inputTokens: Int; let outputTokens: Int; let cacheReadTokens: Int; let cacheWriteTokens: Int
    let costUsd: Double?; let costUnreported: Int
}
struct UsageModelRowDTO: Decodable, Equatable, Identifiable {
    let engine: String; let model: String?
    let runs: Int; let inputTokens: Int; let outputTokens: Int; let cacheReadTokens: Int; let cacheWriteTokens: Int; let costUsd: Double?; let costUnreported: Int
    var id: String { engine + "/" + (model ?? "-") }
}
struct UsageWorkspaceRowDTO: Decodable, Equatable, Identifiable {
    let workspaceId: String; let title: String; let project: String
    let runs: Int; let inputTokens: Int; let outputTokens: Int; let cacheReadTokens: Int; let cacheWriteTokens: Int; let costUsd: Double?; let costUnreported: Int
    var id: String { workspaceId }
}
struct UsageDayRowDTO: Decodable, Equatable, Identifiable {
    let day: String
    let runs: Int; let inputTokens: Int; let outputTokens: Int; let cacheReadTokens: Int; let cacheWriteTokens: Int; let costUsd: Double?; let costUnreported: Int
    var id: String { day }
}
struct UsageReportDTO: Decodable, Equatable {
    let days: Int; let from: String; let to: String
    let totals: UsageFiguresDTO
    let byModel: [UsageModelRowDTO]; let byWorkspace: [UsageWorkspaceRowDTO]; let byDay: [UsageDayRowDTO]
    let note: String?
}
struct UsageReportData: Decodable { let report: UsageReportDTO }

enum UsageLogic {
    /// 842, 12.4k, 3.1M.
    static func tokens(_ n: Int) -> String {
        if n < 1_000 { return "\(n)" }
        if n < 1_000_000 { let v = Double(n) / 1_000; return v < 10 ? String(format: "%.1fk", v) : String(format: "%.0fk", v) }
        let v = Double(n) / 1_000_000
        return v < 10 ? String(format: "%.1fM", v) : String(format: "%.0fM", v)
    }

    /// "$3.21", "<$0.01", or "not reported" when no run said what it cost.
    static func cost(_ usd: Double?) -> String {
        guard let usd else { return "not reported" }
        if usd > 0 && usd < 0.01 { return "<$0.01" }
        return String(format: "$%.2f", usd)
    }

    /// The cost with what is left out of it, in words: "$3.21, 2 without a cost".
    static func costLine(costUsd: Double?, unreported: Int) -> String {
        let c = cost(costUsd)
        guard costUsd != nil, unreported > 0 else { return c }
        return "\(c), \(unreported) without a cost"
    }

    /// A ring's fill, 0 to 1, from a percent an agent reported.
    static func fill(_ percent: Double?) -> Double { min(1, max(0, (percent ?? 0) / 100)) }
    /// ok, warn, danger or none, as the usage bars in Settings turn.
    static func tone(_ percent: Double?) -> String { guard let p = percent else { return "none" }; return p >= 90 ? "danger" : p >= 70 ? "warn" : "ok" }

    /// "2 working of 6", plus "1 waiting" when messages are in line.
    static func load(_ l: AgentLoadDTO) -> String {
        let base = l.running == 0 ? "none working" : "\(l.running) working of \(l.limit)"
        return l.queued.isEmpty ? base : "\(base), \(l.queued.count) waiting"
    }

    /// Where a waiting message stands.
    static func place(_ position: Int) -> String { position <= 1 ? "Waiting for a free place, next in line" : "Waiting for a free place, \(position) in line" }

    /// A day's bar: its reported cost, or its tokens when the bars are scaled by tokens.
    static func barValue(_ d: UsageDayRowDTO, byCost: Bool) -> Double { byCost ? (d.costUsd ?? 0) : Double(d.inputTokens + d.outputTokens) }
    /// Whether cost can be the bars' scale: at least one day reported one.
    static func canUseCost(_ days: [UsageDayRowDTO]) -> Bool { days.contains { ($0.costUsd ?? 0) > 0 } }
    /// The tallest bar, so all share one scale. At least 1, so an empty window draws flat.
    static func peak(_ days: [UsageDayRowDTO], byCost: Bool) -> Double { max(1, days.map { barValue($0, byCost: byCost) }.max() ?? 1) }

    /// "Jan 5" from a day key, "" when it does not parse.
    static func dayLabel(_ key: String) -> String {
        let p = key.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3, (1...12).contains(p[1]) else { return "" }
        let m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][p[1] - 1]
        return "\(m) \(p[2])"
    }
}

import Foundation

// Races (B-022): the wire shapes (hand-mirrored from core/packages/protocol/src/races.ts, ADR 0001) and the small pure helpers the race
// page uses. Foundation only, so scripts/widgets-selftest.sh compiles it alone. belayd decides everything; this only words it.

struct VerifyDTO: Decodable, Equatable {
    let state: String           // none | running | passed | failed | timeout
    let code: Int?
    let tail: String
    let ms: Int?
}

struct ContenderDTO: Decodable, Equatable, Identifiable {
    let n: Int
    let workspaceId: String
    let engine: String
    let model: String?
    let mode: String?
    let effort: String?
    let account: String?
    let branch: String
    let state: String           // queued | working | needs-you | done | failed | stopped
    let startedAt: String?
    let endedAt: String?
    let elapsedMs: Int
    let files: Int
    let additions: Int
    let deletions: Int
    let costUsd: Double?
    let contextPercent: Double?
    let note: String?
    let verify: VerifyDTO
    var id: String { workspaceId }
}

struct RaceDTO: Decodable, Equatable, Identifiable {
    let id: String
    let projectId: String
    let title: String
    let prompt: String
    let base: String
    let baseSha: String
    let createdAt: String
    let status: String          // running | finished | picked
    let winner: String?
    let verifyCommand: String?
    let verifyTimeoutSec: Int
    let contenders: [ContenderDTO]
}

struct CompareCellDTO: Decodable, Equatable { let status: String; let additions: Int; let deletions: Int }
struct CompareFileDTO: Decodable, Equatable, Identifiable {
    let path: String
    let touchedBy: [String]
    let overlap: Bool
    let same: Bool
    let by: [String: CompareCellDTO]
    var id: String { path }
}
struct CompareContenderDTO: Decodable, Equatable, Identifiable {
    let workspaceId: String
    let n: Int
    let engine: String
    let model: String?
    let state: String
    let additions: Int
    let deletions: Int
    var id: String { workspaceId }
}
struct RaceCompareDTO: Decodable, Equatable {
    let raceId: String
    let base: String
    let baseSha: String
    let contenders: [CompareContenderDTO]
    let files: [CompareFileDTO]
    let overlapCount: Int
}

enum RaceLogic {
    static let maxContenders = 5
    static let minContenders = 2

    static func isActive(_ state: String) -> Bool { state == "queued" || state == "working" || state == "needs-you" }

    static func stateLabel(_ state: String) -> String {
        switch state {
        case "queued": "Queued"
        case "working": "Working"
        case "needs-you": "Needs you"
        case "done": "Done"
        case "failed": "Failed"
        default: "Stopped"
        }
    }

    /// "0:42", "12:05", "1:02:10": the clock a column shows while it works.
    static func clock(_ ms: Int) -> String {
        let s = max(0, ms / 1000)
        if s >= 3600 { return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60) }
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    /// Elapsed milliseconds at `now`, from the contender's own times (the core sends a number too, but a column ticks without asking).
    static func elapsed(_ c: ContenderDTO, now: Date) -> Int {
        guard let start = AgentsLogic.date(c.startedAt) else { return 0 }
        let end = AgentsLogic.date(c.endedAt) ?? (isActive(c.state) ? now : start.addingTimeInterval(Double(c.elapsedMs) / 1000))
        return max(0, Int(end.timeIntervalSince(start) * 1000))
    }

    /// "Claude Code, opus": the agent's name and the model when one was chosen.
    static func name(engine: String, engineName: String?, model: String?) -> String {
        let e = engineName ?? engine
        guard let m = model, m != "default" else { return e }
        let short = m.split(separator: "/").last.map(String.init) ?? m
        return "\(e), \(short)"
    }

    /// One line for the page header: "2 working, 1 queued" while it runs, "3 done, 1 failed" after.
    static func summary(_ r: RaceDTO) -> String {
        let order = ["needs-you", "working", "queued", "done", "failed", "stopped"]
        let parts = order.compactMap { s -> String? in
            let n = r.contenders.filter { $0.state == s }.count
            return n == 0 ? nil : "\(n) \(s == "needs-you" ? "need you" : stateLabel(s).lowercased())"
        }
        return parts.joined(separator: ", ")
    }

    static func verifyLabel(_ v: VerifyDTO) -> String? {
        switch v.state {
        case "running": "Checking"
        case "passed": "Checks passed"
        case "failed": "Checks failed"
        case "timeout": "Checks timed out"
        default: nil
        }
    }

    /// Whether picking now would stop someone: the page says so before it does.
    static func pickStops(_ r: RaceDTO, winner: String) -> Int { r.contenders.filter { $0.workspaceId != winner && isActive($0.state) }.count }

    /// The files chosen to take into the winner. A key is "workspaceId|path"; a file can come from one contender only.
    struct Taking: Equatable {
        private(set) var keys: [String: String] = [:]   // path -> from
        mutating func toggle(from: String, path: String) { if keys[path] == from { keys[path] = nil } else { keys[path] = from } }
        func has(from: String, path: String) -> Bool { keys[path] == from }
        /// Choosing a new winner drops anything that would now come from the winner itself.
        mutating func drop(winner: String) { keys = keys.filter { $0.value != winner } }
        var count: Int { keys.count }
        var list: [(from: String, path: String)] { keys.sorted { $0.key < $1.key }.map { (from: $0.value, path: $0.key) } }
    }

    /// "Pick winner" or "Pick winner and take 3 files".
    static func pickTitle(taking: Int) -> String { taking == 0 ? "Pick winner" : "Pick winner and take \(taking) \(taking == 1 ? "file" : "files")" }
}

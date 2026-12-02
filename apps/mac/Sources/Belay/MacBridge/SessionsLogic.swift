import Foundation

// Sessions from agents started outside Belay (B-016, B-017, ADR 0035). Pure data and rules, no UI, so the self-test can run
// them. The shapes mirror `core/packages/protocol/src/sessions.ts` BY HAND until codegen (ADR 0001): keep them in sync.
// belayd decides every status; this file only names and orders what it says.

struct SessionTerminalDTO: Decodable, Equatable {
    let name: String
    let bundleId: String?
}
struct SessionAskDTO: Decodable, Equatable {
    let requestId: String
    let tool: String
    let summary: String
    let holdable: Bool
    let holdUntil: String?
}
struct SessionDTO: Decodable, Equatable, Identifiable {
    let id: String
    let agent: String           // "claude" | "codex"
    let cwd: String
    let project: String
    let status: String          // idle | review | working | failed | permission
    let activity: String?
    let startedAt: String
    let updatedAt: String
    let subagents: Int
    let terminal: SessionTerminalDTO?
    let pending: SessionAskDTO?
}
struct HookStateDTO: Decodable, Equatable, Identifiable {
    let agent: String
    let path: String
    let fileExists: Bool
    let installed: Bool
    let needsRepair: Bool
    let foreignEntries: Int
    let blocked: String?
    var id: String { agent }
}
struct HookPreviewDTO: Decodable, Equatable {
    let agent: String
    let action: String          // install | uninstall
    let path: String
    let changed: Bool
    let diff: String
    let digest: String
}

enum SessionsLogic {
    /// Most urgent first, as the core orders them: permission, failed, working, review, idle.
    static let urgency = ["permission": 0, "failed": 1, "working": 2, "review": 3, "idle": 4]

    /// Needs you: the Dock badge counts these (permission + review + failed).
    static func needsYou(_ status: String) -> Bool { status == "permission" || status == "review" || status == "failed" }
    static func attention(_ sessions: [SessionDTO]) -> Int { sessions.filter { needsYou($0.status) }.count }

    /// Most urgent first; within a status, the one that moved last.
    static func ordered(_ sessions: [SessionDTO]) -> [SessionDTO] {
        sessions.sorted {
            let a = urgency[$0.status] ?? 9, b = urgency[$1.status] ?? 9
            return a != b ? a < b : $0.updatedAt > $1.updatedAt
        }
    }

    static func label(_ status: String) -> String {
        switch status {
        case "permission": "asking you"
        case "failed": "failed"
        case "working": "working"
        case "review": "finished"
        default: "idle"
        }
    }

    static func agentName(_ id: String) -> String { id == "codex" ? "Codex" : id == "claude" ? "Claude Code" : id }

    /// The row's title: the folder the agent works in, or the agent when it did not say.
    static func title(_ s: SessionDTO) -> String { s.project.isEmpty ? agentName(s.agent) : s.project }

    /// The row's second line: what it is doing or asking, else its state, with the agent and terminal.
    static func detail(_ s: SessionDTO) -> String {
        var parts: [String] = []
        if let a = s.activity, !a.isEmpty { parts.append(a) } else { parts.append(label(s.status)) }
        parts.append(agentName(s.agent))
        if let t = s.terminal?.name, !t.isEmpty { parts.append(t) }
        if s.subagents > 0 { parts.append("\(s.subagents) sub-agent\(s.subagents == 1 ? "" : "s")") }
        return parts.joined(separator: " · ")
    }

    static func date(_ iso: String) -> Date? {
        let frac = ISO8601DateFormatter(); frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return frac.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    /// "now", "3 min", "2 h": how long since it last moved.
    static func ago(_ iso: String, now: Date) -> String {
        guard let d = date(iso) else { return "" }
        let s = max(0, Int(now.timeIntervalSince(d)))
        if s < 10 { return "now" }
        if s < 60 { return "\(s) s" }
        if s < 3600 { return "\(s / 60) min" }
        return "\(s / 3600) h"
    }

    /// What the install button for one agent should say, from the core's state.
    static func hookSummary(_ h: HookStateDTO) -> String {
        if let b = h.blocked { return "Belay won't edit this file: \(b)" }
        if h.installed { return "Installed" + (h.foreignEntries > 0 ? " · your \(h.foreignEntries) own hook\(h.foreignEntries == 1 ? "" : "s") untouched" : "") }
        if h.needsRepair { return "Needs repair (Belay moved, or an entry is missing)" }
        return h.fileExists ? "Not installed" : "Not installed · the file doesn't exist yet"
    }

    /// Lines of a unified diff with their kind, for drawing: added, removed, hunk header, or context.
    static func diffLines(_ diff: String) -> [(kind: Character, text: String)] {
        diff.split(separator: "\n", omittingEmptySubsequences: false).dropLast(diff.hasSuffix("\n") ? 1 : 0).map { line in
            if line.hasPrefix("+++") || line.hasPrefix("---") { return ("h", String(line)) }
            if line.hasPrefix("@@") { return ("@", String(line)) }
            if line.hasPrefix("+") { return ("+", String(line)) }
            if line.hasPrefix("-") { return ("-", String(line)) }
            return (" ", String(line))
        }
    }
}

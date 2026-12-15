import Foundation

// The sub-agents panel's logic (B-092): what a list of sub-agents says in words, and how one `subagent` event changes the list.
// belayd decides and keeps the list; this only mirrors the same small rule so the panel is live between loads. Pure Foundation, so it has a self-test.

/// One sub-agent the agent started (protocol `SubagentRow`).
struct SubagentDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    var state: String   // running | waiting | done | failed | stopped
    let last: String?
    /// For the detail pane. Only what belayd saw: a nil is "not reported", never zero or empty.
    var report: String? = nil
    var toolCalls: Int? = nil
    var files: [String]? = nil
    var tokens: Int? = nil
    var startedAt: String? = nil
    var endedAt: String? = nil
}

/// The facts one `subagent` event carries (the same optional fields as the row).
struct SubagentFactsDTO: Equatable {
    var report: String? = nil
    var toolCalls: Int? = nil
    var files: [String]? = nil
    var tokens: Int? = nil
    var startedAt: String? = nil
    var endedAt: String? = nil
}

enum SubagentsLogic {
    static func isLive(_ state: String) -> Bool { state == "running" || state == "waiting" }

    /// The list after one event. A finished sub-agent is not pulled back to running by a late line (the same rule belayd keeps).
    static func apply(_ list: [SubagentDTO], id: String, name: String, state: String, last: String?, facts: SubagentFactsDTO = SubagentFactsDTO()) -> [SubagentDTO] {
        var out = list
        func merged(_ old: SubagentDTO?, name: String, last: String?) -> SubagentDTO {
            var r = SubagentDTO(id: id, name: name, state: state, last: last, report: old?.report, toolCalls: old?.toolCalls, files: old?.files, tokens: old?.tokens, startedAt: old?.startedAt, endedAt: old?.endedAt)
            if let v = facts.report, !v.isEmpty { r.report = v }
            if let v = facts.toolCalls { r.toolCalls = v }
            if let v = facts.files, !v.isEmpty { r.files = v }
            if let v = facts.tokens { r.tokens = v }
            if r.startedAt == nil { r.startedAt = facts.startedAt }
            if let v = facts.endedAt { r.endedAt = v }
            return r
        }
        if let i = out.firstIndex(where: { $0.id == id }) {
            if !isLive(out[i].state) && state == "running" { return list }
            out[i] = merged(out[i], name: name.isEmpty ? out[i].name : name, last: last ?? out[i].last)
        } else {
            out.append(merged(nil, name: name, last: last))
            if out.count > 60 { out.removeFirst(out.count - 60) }
        }
        return out
    }

    /// The turn ended: whatever still ran has ended with it (belayd does the same and says so by its next list).
    static func endTurn(_ list: [SubagentDTO], reason: String) -> [SubagentDTO] {
        list.map { r in
            guard isLive(r.state) else { return r }
            var n = r; n.state = reason == "end" ? "done" : "stopped"; return n
        }
    }

    /// Live ones first (those waiting on you at the very top), then the rest in the order they started.
    static func ordered(_ list: [SubagentDTO]) -> [SubagentDTO] {
        func rank(_ s: String) -> Int { s == "waiting" ? 0 : s == "running" ? 1 : 2 }
        return list.enumerated().sorted { a, b in
            let (ra, rb) = (rank(a.element.state), rank(b.element.state))
            return ra != rb ? ra < rb : a.offset < b.offset
        }.map(\.element)
    }

    /// "12 tool calls · 4.3k tokens · 1m 20s": only the parts that were seen, in this order. Empty when nothing was.
    static func footer(_ r: SubagentDTO, now: Date = Date()) -> String {
        var parts: [String] = []
        if let n = r.toolCalls { parts.append("\(n) tool \(n == 1 ? "call" : "calls")") }
        if let t = r.tokens { parts.append("\(UsageLogic.tokens(t)) tokens") }
        if let d = duration(r, now: now) { parts.append(d) }
        return parts.joined(separator: " · ")
    }

    /// Seconds between its start and its end (or now while it works), as "42s", "1m 20s", "1h 5m". Nil when no start was seen.
    static func duration(_ r: SubagentDTO, now: Date = Date()) -> String? {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let g = ISO8601DateFormatter()
        func parse(_ s: String?) -> Date? { s.flatMap { f.date(from: $0) ?? g.date(from: $0) } }
        guard let a = parse(r.startedAt) else { return nil }
        let b = parse(r.endedAt) ?? (isLive(r.state) ? now : nil)
        guard let b else { return nil }
        let s = max(0, Int(b.timeIntervalSince(a).rounded()))
        if s < 60 { return "\(s)s" }
        if s < 3600 { return "\(s / 60)m \(s % 60)s" }
        return "\(s / 3600)h \((s % 3600) / 60)m"
    }

    /// The report's own paragraphs split into lines of text, and every word that looks like a file path (one with a slash or a known extension)
    /// as a link target. Used to make "src/a.ts" in the report clickable. Pure: no file is touched.
    static func fileLinks(in text: String) -> [String] {
        var seen: [String] = []
        let pattern = #"(?<![\w/.])((?:[\w.-]+/)*[\w.-]+\.(?:swift|ts|tsx|js|jsx|json|md|py|rs|go|rb|java|kt|css|html|yml|yaml|toml|sh|txt|sql|c|h|cpp))(?::\d+)?(?![\w/])"#
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            if let r = Range(m.range(at: 1), in: text) { let p = String(text[r]); if !seen.contains(p) { seen.append(p) } }
        }
        return seen
    }

    static func stateWord(_ state: String) -> String {
        switch state {
        case "running": return "working"
        case "waiting": return "needs you"
        case "done": return "done"
        case "failed": return "failed"
        case "stopped": return "stopped"
        default: return state
        }
    }

    /// One line for a header: "2 working, 1 needs you" or "3 done".
    static func summary(_ list: [SubagentDTO]) -> String {
        if list.isEmpty { return "" }
        let working = list.filter { $0.state == "running" }.count
        let waiting = list.filter { $0.state == "waiting" }.count
        var parts: [String] = []
        if working > 0 { parts.append("\(working) working") }
        if waiting > 0 { parts.append("\(waiting) \(waiting == 1 ? "needs" : "need") you") }
        if parts.isEmpty {
            let failed = list.filter { $0.state == "failed" }.count
            parts.append("\(list.count) finished" + (failed > 0 ? ", \(failed) failed" : ""))
        }
        return parts.joined(separator: ", ")
    }

    /// What the switch-agent answer says in words.
    static func switchNote(from: String?, to: String, turns: Int) -> String {
        let carried = turns == 0 ? "nothing to carry yet" : "\(turns) \(turns == 1 ? "turn" : "turns") carried over as a summary"
        return "Now answering with \(to)" + (from.map { " instead of \($0)" } ?? "") + ": " + carried + "."
    }
}

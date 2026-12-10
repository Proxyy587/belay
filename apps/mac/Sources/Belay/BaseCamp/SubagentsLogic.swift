import Foundation

// The sub-agents panel's logic (B-092): what a list of sub-agents says in words, and how one `subagent` event changes the list.
// belayd decides and keeps the list; this only mirrors the same small rule so the panel is live between loads. Pure Foundation, so it has a self-test.

/// One sub-agent the agent started (protocol `SubagentRow`).
struct SubagentDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let state: String   // running | waiting | done | failed | stopped
    let last: String?
}

enum SubagentsLogic {
    static func isLive(_ state: String) -> Bool { state == "running" || state == "waiting" }

    /// The list after one event. A finished sub-agent is not pulled back to running by a late line (the same rule belayd keeps).
    static func apply(_ list: [SubagentDTO], id: String, name: String, state: String, last: String?) -> [SubagentDTO] {
        var out = list
        if let i = out.firstIndex(where: { $0.id == id }) {
            if !isLive(out[i].state) && state == "running" { return list }
            out[i] = SubagentDTO(id: id, name: name.isEmpty ? out[i].name : name, state: state, last: last ?? out[i].last)
        } else {
            out.append(SubagentDTO(id: id, name: name, state: state, last: last))
            if out.count > 60 { out.removeFirst(out.count - 60) }
        }
        return out
    }

    /// The turn ended: whatever still ran has ended with it (belayd does the same and says so by its next list).
    static func endTurn(_ list: [SubagentDTO], reason: String) -> [SubagentDTO] {
        list.map { isLive($0.state) ? SubagentDTO(id: $0.id, name: $0.name, state: reason == "end" ? "done" : "stopped", last: $0.last) : $0 }
    }

    /// Live ones first (those waiting on you at the very top), then the rest in the order they started.
    static func ordered(_ list: [SubagentDTO]) -> [SubagentDTO] {
        func rank(_ s: String) -> Int { s == "waiting" ? 0 : s == "running" ? 1 : 2 }
        return list.enumerated().sorted { a, b in
            let (ra, rb) = (rank(a.element.state), rank(b.element.state))
            return ra != rb ? ra < rb : a.offset < b.offset
        }.map(\.element)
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

import Foundation

// The "Context" section of the workspace panel: what fills the agent's context window. The wire shapes are hand-mirrored from
// core/packages/protocol/src/context.ts (ADR 0001). belayd asks the agent's own CLI; a number it did not give is nil here and is
// never drawn, listed or filled in. Foundation only, so scripts/context-selftest.sh compiles it alone.

struct ContextCategoryDTO: Decodable, Equatable, Identifiable {
    let id: String          // messages | systemTools | mcpTools | systemPrompt | skills | memoryFiles | customAgents | buffer | free | other
    let label: String?
    let tokens: Int?
}
struct ContextItemDTO: Decodable, Equatable, Identifiable {
    let name: String
    let detail: String?
    let tokens: Int?
    var id: String { (detail ?? "") + "/" + name }
}
struct ContextAutoCompactDTO: Decodable, Equatable { let enabled: Bool?; let atTokens: Int? }
struct ContextBreakdownDTO: Decodable, Equatable {
    let id: String
    let engine: String
    let model: String?
    let windowTokens: Int?
    let usedTokens: Int?
    let percent: Double?
    let autoCompact: ContextAutoCompactDTO
    let source: String      // agent | meter | none
    let categories: [ContextCategoryDTO]
    let mcpTools: [ContextItemDTO]
    let memoryFiles: [ContextItemDTO]
    let customAgents: [ContextItemDTO]
    let skills: [ContextItemDTO]
}
struct ContextBreakdownData: Decodable { let breakdown: ContextBreakdownDTO }

/// One piece of the bar: a category and the share of the window it takes (0...1).
struct ContextSegment: Equatable, Identifiable {
    let id: String
    let fraction: Double
}

enum ContextLogic {
    /// "Messages", "System tools"... The agent's own name for a category we do not know.
    static func name(_ c: ContextCategoryDTO) -> String {
        switch c.id {
        case "messages": return "Messages"
        case "systemTools": return "System tools"
        case "mcpTools": return "MCP tools"
        case "systemPrompt": return "System prompt"
        case "skills": return "Skills"
        case "memoryFiles": return "Memory files"
        case "customAgents": return "Custom agents"
        case "buffer": return "Auto-compact buffer"
        case "free": return "Free space"
        default: return c.label ?? "Other"
        }
    }

    /// 842, 12.4k, 1.0M. Same style as the Usage page.
    static func tokens(_ n: Int) -> String { UsageLogic.tokens(n) }

    /// "26%", "<1%" for a sliver, "0%" for none.
    static func percent(_ tokens: Int, of window: Int) -> String {
        guard window > 0, tokens > 0 else { return "0%" }
        let p = Double(tokens) / Double(window) * 100
        return p < 1 ? "<1%" : String(format: "%.0f%%", p)
    }

    /// The headline: "52k of 200k tokens" when both are known, "52k tokens" when only the use is, nil when nothing is.
    static func headline(_ b: ContextBreakdownDTO) -> String? {
        switch (b.usedTokens, b.windowTokens) {
        case let (u?, w?): return "\(tokens(u)) of \(tokens(w)) tokens"
        case let (u?, nil): return "\(tokens(u)) tokens"
        case let (nil, w?): return "\(tokens(w)) token window"
        default: return nil
        }
    }

    /// "26% used", or nil when the agent gave no figure for it.
    static func usedWord(_ b: ContextBreakdownDTO) -> String? {
        guard let p = b.percent else { return nil }
        return p < 1 && p > 0 ? "<1% used" : String(format: "%.0f%% used", p)
    }

    /// Only categories with a known size, in the agent's order. A category with no number is left out, not shown as zero.
    static func known(_ b: ContextBreakdownDTO) -> [ContextCategoryDTO] { b.categories.filter { $0.tokens != nil } }

    /// The bar's segments: used categories as shares of the window (free space and the buffer are the empty track, not segments).
    /// With no window the bar has no scale, so it has no segments.
    static func segments(_ b: ContextBreakdownDTO) -> [ContextSegment] {
        guard let w = b.windowTokens, w > 0 else { return [] }
        var out: [ContextSegment] = []
        for c in known(b) where c.id != "free" && c.id != "buffer" {
            let t = c.tokens ?? 0
            if t > 0 { out.append(ContextSegment(id: c.id, fraction: min(1, Double(t) / Double(w)))) }
        }
        // Never wider than the whole bar, whatever rounding the agent did.
        var total = 0.0
        return out.compactMap { s in
            let room = max(0, 1 - total)
            guard room > 0 else { return nil }
            let f = min(s.fraction, room); total += f
            return ContextSegment(id: s.id, fraction: f)
        }
    }

    /// "Auto-compact at 167k", "Auto-compact is off", or nil when the agent did not say.
    static func autoCompactWord(_ b: ContextBreakdownDTO) -> String? {
        if b.autoCompact.enabled == false { return "Auto-compact is off" }
        if let at = b.autoCompact.atTokens { return "Auto-compacts at \(tokens(at))" }
        if b.autoCompact.enabled == true { return "Auto-compact is on" }
        return nil
    }

    /// Whether there is anything to draw at all.
    static func hasAnything(_ b: ContextBreakdownDTO?) -> Bool {
        guard let b else { return false }
        return b.usedTokens != nil || b.windowTokens != nil || !b.categories.isEmpty
    }

    /// What to say when nothing is known: it is the truth, not a zero.
    static func emptyWord(_ b: ContextBreakdownDTO?) -> String { b == nil ? "Reading what fills the context" : "The agent has not reported its context yet. It does after its first reply." }

    /// A short note under the list when the agent gave only its meter.
    static func partialNote(_ b: ContextBreakdownDTO) -> String? {
        b.source == "meter" ? "This agent reports how full its context is, not what fills it." : nil
    }

    /// A list's rows, biggest first; rows with no number go last, in the agent's order.
    static func sorted(_ items: [ContextItemDTO]) -> [ContextItemDTO] {
        items.enumerated().sorted { a, b in
            switch (a.element.tokens, b.element.tokens) {
            case let (x?, y?): return x != y ? x > y : a.offset < b.offset
            case (.some, nil): return true
            case (nil, .some): return false
            default: return a.offset < b.offset
            }
        }.map(\.element)
    }

    /// A path as its last two parts: "belay/CLAUDE.md".
    static func shortPath(_ p: String) -> String {
        let parts = p.split(separator: "/")
        return parts.suffix(2).joined(separator: "/")
    }
}

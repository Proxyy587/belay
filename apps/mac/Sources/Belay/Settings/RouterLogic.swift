import Foundation

// Model routing (N-26): the shell's side of the policy. The core decides the kind of task and applies the policy (belayd/src/router);
// this file only holds what it sent, and turns a pick in a menu into the value the core stores. Plain Foundation so Tests/RouterSelfTest runs it.

struct RouteChoiceDTO: Codable, Equatable { let engine: String; let model: String? }
struct RoutePolicyDTO: Decodable, Equatable { let enabled: Bool; let rules: [String: RouteChoiceDTO?] }
struct RoutePreviewDTO: Decodable, Equatable { let kind: String; let why: String; let choice: RouteChoiceDTO? }

enum RouterLogic {
    /// The kinds of task, in the order the page lists them.
    static let kinds: [(id: String, title: String, detail: String, symbol: String)] = [
        ("code", "Code", "Bugs, tests, files and commands.", "chevron.left.forwardslash.chevron.right"),
        ("research", "Research", "Looking things up, comparing, summarising.", "magnifyingglass"),
        ("reasoning", "Hard thinking", "Plans, designs, trade-offs and long briefs.", "brain"),
        ("quick", "Quick", "Short, plain questions.", "bolt"),
        ("private", "Private", "Anything you called private or confidential. Pick a model that stays on this Mac.", "lock"),
    ]

    /// A menu value: empty means "whatever the chat uses"; otherwise `engine` or `engine|model`.
    static func value(_ c: RouteChoiceDTO?) -> String {
        guard let c else { return "" }
        if let m = c.model { return "\(c.engine)|\(m)" }
        return c.engine
    }
    static func choice(_ v: String) -> RouteChoiceDTO? {
        guard !v.isEmpty else { return nil }
        let parts = v.split(separator: "|", maxSplits: 1).map(String.init)
        return RouteChoiceDTO(engine: parts[0], model: parts.count > 1 ? parts[1] : nil)
    }

    /// Everything a rule can name: each usable agent on its own (its default model), then each model it lists.
    static func options(_ agents: [(id: String, name: String, models: [(id: String, name: String)])]) -> [(value: String, title: String)] {
        var out: [(value: String, title: String)] = [("", "The chat's own choice")]
        for a in agents {
            out.append((a.id, "\(a.name) · default model"))
            for m in a.models { out.append(("\(a.id)|\(m.id)", "\(a.name) · \(m.name)")) }
        }
        return out
    }

    /// A stored choice no longer on offer (an agent removed) still shows, so it can be seen and changed.
    static func withCurrent(_ options: [(value: String, title: String)], current: String) -> [(value: String, title: String)] {
        current.isEmpty || options.contains { $0.value == current } ? options : options + [(current, current.replacingOccurrences(of: "|", with: " · ") + " (not available)")]
    }

    static func previewLine(_ p: RoutePreviewDTO) -> String {
        let kind = kinds.first { $0.id == p.kind }?.title ?? p.kind
        var to = "the chat's own choice"
        if let c = p.choice { to = c.model.map { "\(c.engine) · \($0)" } ?? c.engine }
        return "\(kind), because \(p.why). It would go to \(to)."
    }
}

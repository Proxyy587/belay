import Foundation
import CoreGraphics

/// Pure helpers for the Agents page, kept free of views and models so `scripts/widgets-selftest.sh` can check them on their own.
enum AgentsLogic {
    /// "2026-11-30T18:50:00.548874+00:00" to a Date. The fractional seconds are dropped first: the formatter wants at most three digits.
    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let trimmed = iso.replacingOccurrences(of: #"\.\d+"#, with: "", options: .regularExpression)
        return ISO8601DateFormatter().date(from: trimmed)
    }

    /// "Resets in 41 min", "Resets in 2 h 14 min", or the weekday and time when it is more than a day away.
    static func resets(_ iso: String?, now: Date = Date()) -> String? {
        guard let d = date(iso) else { return nil }
        let secs = d.timeIntervalSince(now)
        if secs <= 0 { return "Reset due" }
        let mins = Int((secs / 60).rounded(.up))
        if mins < 60 { return "Resets in \(mins) min" }
        if mins < 24 * 60 { return "Resets in \(mins / 60) h \(mins % 60) min" }
        return "Resets " + d.formatted(.dateTime.weekday(.abbreviated).hour().minute())
    }

    static func asked(_ iso: String) -> String? {
        date(iso).map { $0.formatted(.dateTime.hour().minute()) }
    }

    /// "17%", and "<1%" rather than a misleading 0.
    static func percent(_ p: Double?) -> String {
        guard let p else { return "n/a" }
        if p > 0, p < 1 { return "<1%" }
        return "\(Int(p.rounded()))%"
    }

    static func sentence(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }

    /// A provider id as people write it. Unknown ids keep their own spelling with a capital.
    static func providerName(_ id: String) -> String {
        let known = ["opencode": "OpenCode", "openai": "OpenAI", "anthropic": "Anthropic", "google": "Google", "xai": "xAI", "openrouter": "OpenRouter", "github-copilot": "GitHub Copilot", "deepseek": "DeepSeek"]
        return known[id.lowercased()] ?? sentence(id)
    }

    /// Which tint a usage bar takes: normal, then warning from 80, then danger from 95.
    static func level(_ p: Double?) -> Int {
        guard let p else { return 0 }
        return p >= 95 ? 2 : p >= 80 ? 1 : 0
    }

    /// "2.1.326 (Claude Code)" and "opencode v2.4.1" both read as "2.1.326" and "2.4.1".
    static func shortVersion(_ v: String?) -> String? {
        guard let v, let r = v.range(of: #"\d+\.\d+(\.\d+)?"#, options: .regularExpression) else { return nil }
        return String(v[r])
    }
}

/// Which few models the picker shows first. Everything else is behind "Show all". Pure, so the self-test can check it.
enum ModelRanking {
    struct Item: Equatable { let id: String; let name: String; let hasProvider: Bool }

    /// Up to `limit` models: the ones you used last (still on the list), then the agent's own order when it ranks them (Claude Code lists its
    /// best first), else a ranking by family and version (OpenCode lists hundreds alphabetically, with "free", "mini" and "flash" tiers).
    /// At most two per family, so five slots are not five versions of one model.
    static func featured(_ all: [Item], recent: [String] = [], limit: Int = 5) -> [Item] {
        let pool = all.filter { $0.id != "default" }
        var out: [Item] = []
        func add(_ m: Item) { if out.count < limit, !out.contains(where: { $0.id == m.id }) { out.append(m) } }
        for id in recent { if let m = pool.first(where: { $0.id == id }) { add(m) } }
        let ranked = pool.contains(where: \.hasProvider) ? pool.sorted { score($0) > score($1) } : pool
        var perFamily: [String: Int] = [:]
        for m in ranked {
            let f = family(m.name)
            if perFamily[f, default: 0] >= 2 && !out.contains(where: { $0.id == m.id }) { continue }
            if out.count < limit, !out.contains(where: { $0.id == m.id }) { perFamily[f, default: 0] += 1 }
            add(m)
        }
        return out
    }

    /// "claude-opus-5-5" and "Opus 5.5" are both the "opus" family; "gpt-6.2-sol" is "gpt".
    static func family(_ name: String) -> String {
        let n = name.lowercased().replacingOccurrences(of: "claude-", with: "")
        let letters = n.prefix { $0.isLetter }
        return letters.isEmpty ? n : String(letters)
    }

    static func version(_ name: String) -> Double {
        guard let r = name.range(of: #"\d+([.\-]\d+)?"#, options: .regularExpression) else { return 0 }
        return Double(name[r].replacingOccurrences(of: "-", with: ".")) ?? 0
    }

    static func score(_ m: Item) -> Double {
        let n = m.name.lowercased()
        var s = version(n)
        let flagships = ["opus", "fable", "sonnet", "gpt", "gemini", "grok", "kimi", "glm", "deepseek", "qwen", "mistral"]
        if flagships.contains(family(n)) { s += 20 }
        if ["opus", "fable"].contains(family(n)) { s += 10 }
        if n.hasSuffix("pro") || n.contains("-pro") { s += 3 }
        for weak in ["free", "mini", "nano", "lite", "flash", "haiku", "spark", "preview", "beta"] where n.contains(weak) { s -= 50; break }
        return s
    }
}

/// Where a hover label goes. Always inside the window: beside its control when asked (else under it), flipped to the other side or above
/// when there is no room, and slid along the edge as the last resort.
enum TipGeometry {
    static let margin: CGFloat = 8

    static func origin(anchor: CGRect, size: CGSize, beside: Bool, in bounds: CGSize) -> CGPoint {
        var x: CGFloat, y: CGFloat
        if beside {
            x = anchor.maxX + 8
            if x + size.width > bounds.width - margin { x = anchor.minX - 8 - size.width }
            y = anchor.midY - size.height / 2
        } else {
            x = anchor.midX - size.width / 2
            y = anchor.maxY + 6
            if y + size.height > bounds.height - margin { y = anchor.minY - 6 - size.height }
        }
        x = max(margin, min(x, bounds.width - size.width - margin))
        y = max(margin, min(y, bounds.height - size.height - margin))
        return CGPoint(x: x, y: y)
    }
}

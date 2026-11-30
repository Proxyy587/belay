import Foundation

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

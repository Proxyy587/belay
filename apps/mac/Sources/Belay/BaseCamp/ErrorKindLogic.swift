import Foundation

// What the chat says when an agent's turn fails (T-01 leftover). belayd tags a failed turn with errorKind
// (login | usage-limit | not-started | other); this turns the tag into plain words and one action. Pure text, no UI,
// so Tests/ErrorKindSelfTest can run it without the app. The commands mirror core/packages/belayd/src/engines/catalog.ts.

struct ChatErrorNotice: Equatable {
    /// One plain sentence, shown as the banner's message.
    var headline: String
    /// A second line: what to do with the command.
    var detail: String?
    /// The exact command to run in a terminal (login, not-started). nil when there is nothing to run.
    var command: String?
    /// The button: "Copy sign-in command", "Copy install command", "Show details", or nil.
    var actionLabel: String?
    /// The full text behind "Show details" (other); nil when the headline already says it all.
    var details: String?
}

enum ErrorKindLogic {
    /// Display name and the two commands per engine. Unknown engines fall back to their id and no command.
    private static let engines: [String: (name: String, login: String?, install: String?)] = [
        "claude": ("Claude Code", "claude auth login", "npm install -g @anthropic-ai/claude-code"),
        "codex": ("Codex", "codex login", "npm install -g @openai/codex"),
        "cursor": ("Cursor", "cursor-agent login", "curl https://cursor.com/install -fsS | bash"),
    ]

    static func name(_ engine: String?) -> String {
        guard let engine, !engine.isEmpty else { return "the agent" }
        return engines[engine]?.name ?? engine
    }

    /// `signin` / `install`: the commands belayd found for this provider (providers.setup). They win over the built-in table.
    static func notice(kind: String?, engine: String?, message: String?, now: Date = Date(), signin: String? = nil, install: String? = nil) -> ChatErrorNotice {
        let who = name(engine)
        let trimmed = message?.trimmingCharacters(in: .whitespacesAndNewlines)
        let text: String? = (trimmed?.isEmpty == false) ? trimmed : nil
        switch kind {
        case "login":
            let cmd = signin ?? engine.flatMap { engines[$0]?.login }
            return ChatErrorNotice(headline: "\(who) is signed out",
                                   detail: cmd == nil ? "Open \(who) once in a terminal and sign in there, then try again." : "Run this in a terminal, then try again.",
                                   command: cmd, actionLabel: cmd == nil ? nil : "Copy sign-in command", details: nil)
        case "usage-limit":
            let t = resetTime(text, now: now)
            return ChatErrorNotice(headline: t.map { "Limit reached, resets at \($0)" } ?? "Limit reached, try again after the reset", detail: nil, command: nil, actionLabel: nil, details: nil)
        case "not-started":
            let cmd = install ?? engine.flatMap { engines[$0]?.install }
            return ChatErrorNotice(headline: "\(who) is not installed",
                                   detail: cmd == nil ? "Check that it is installed, then try again." : "Run this in a terminal, then try again.",
                                   command: cmd, actionLabel: cmd == nil ? nil : "Copy install command", details: nil)
        default:
            guard let text else { return ChatErrorNotice(headline: "I couldn't finish. The agent stopped.", detail: nil, command: nil, actionLabel: nil, details: nil) }
            let short = shortMessage(text)
            let more = short == text
            return ChatErrorNotice(headline: "I couldn't finish. " + short, detail: nil, command: nil, actionLabel: more ? nil : "Show details", details: more ? nil : text)
        }
    }

    /// The first sentence, at most 140 characters.
    static func shortMessage(_ text: String) -> String {
        var first = text
        if let r = text.range(of: #"[.!?](\s|$)"#, options: .regularExpression) { first = String(text[..<r.upperBound]).trimmingCharacters(in: .whitespaces) }
        first = first.components(separatedBy: .newlines).first ?? first
        return first.count > 140 ? String(first.prefix(137)) + "..." : first
    }

    /// "3 pm" or "11:30 am (Europe/London)" when the agent's words carry a reset time; an epoch after a bar becomes a local time.
    /// nil when no reset time was given (we never invent one).
    static func resetTime(_ text: String?, now: Date = Date()) -> String? {
        guard let text else { return nil }
        if let r = text.range(of: #"limit reached\s*\|\s*\d{10}\b"#, options: [.regularExpression, .caseInsensitive]) {
            let digits = String(text[r].filter(\.isNumber).suffix(10))
            if let secs = TimeInterval(digits) {
                let d = Date(timeIntervalSince1970: secs)
                return d > now ? d.formatted(.dateTime.hour().minute()) : nil
            }
        }
        if let r = text.range(of: #"resets?\s+(?:at\s+)?(\d{1,2}(?::\d{2})?)\s*(am|pm)\b(\s*\([A-Za-z_/+\-]+\))?"#, options: [.regularExpression, .caseInsensitive]) {
            let s = String(text[r])
            guard let t = s.range(of: #"\d{1,2}(?::\d{2})?\s*(am|pm)\b(\s*\([A-Za-z_/+\-]+\))?"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
            // "3pm" reads as "3 pm"
            return String(s[t]).replacingOccurrences(of: #"(\d)\s*(am|pm)"#, with: "$1 $2", options: [.regularExpression, .caseInsensitive])
        }
        return nil
    }
}

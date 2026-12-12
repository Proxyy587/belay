import Foundation

// What the chat says when an agent's turn fails (T-01 leftover). belayd tags a failed turn with errorKind
// (login | usage-limit | not-started | other); this turns the tag into plain words and one action. Pure text, no UI,
// so Tests/ErrorKindSelfTest can run it without the app. The commands mirror core/packages/belayd/src/engines/catalog.ts.

struct ChatErrorNotice: Equatable {
    /// One plain sentence, shown as the message.
    var headline: String
    /// A second line: what to do with the command, or the reset time.
    var detail: String?
    /// The exact command to run in a terminal (login, not-started). nil when there is nothing to run.
    var command: String?
    /// The button next to the command: "Copy command", or nil.
    var actionLabel: String?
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

    static func notice(kind: String?, engine: String?, message: String?, now: Date = Date()) -> ChatErrorNotice {
        let who = name(engine)
        let trimmed = message?.trimmingCharacters(in: .whitespacesAndNewlines)
        let text: String? = (trimmed?.isEmpty == false) ? trimmed : nil
        switch kind {
        case "login":
            let cmd = engine.flatMap { engines[$0]?.login }
            return ChatErrorNotice(headline: "Sign in to \(who) to continue.",
                                   detail: cmd == nil ? "Open \(who) once in a terminal and sign in there, then try again." : "Run this in a terminal, then try again.",
                                   command: cmd, actionLabel: cmd == nil ? nil : "Copy command")
        case "usage-limit":
            return ChatErrorNotice(headline: "Limit reached, try again after reset.", detail: resetPhrase(text, now: now), command: nil, actionLabel: nil)
        case "not-started":
            let cmd = engine.flatMap { engines[$0]?.install }
            return ChatErrorNotice(headline: "Couldn't start \(who).",
                                   detail: cmd == nil ? "Check that it is installed, then try again." : "If it is not installed, run this in a terminal, then try again.",
                                   command: cmd, actionLabel: cmd == nil ? nil : "Copy command")
        default:
            return ChatErrorNotice(headline: "I couldn't finish. " + (text ?? "The agent stopped."), detail: nil, command: nil, actionLabel: nil)
        }
    }

    /// "Resets 3pm" or "Resets 11:30am (Europe/London)" when the agent's words carry a time; an epoch after a bar becomes a local time.
    /// nil when no reset time was given (we never invent one).
    static func resetPhrase(_ text: String?, now: Date = Date()) -> String? {
        guard let text else { return nil }
        if let r = text.range(of: #"limit reached\s*\|\s*\d{10}\b"#, options: [.regularExpression, .caseInsensitive]) {
            let digits = String(text[r].filter(\.isNumber).suffix(10))
            if let secs = TimeInterval(digits) {
                let d = Date(timeIntervalSince1970: secs)
                return d > now ? "Resets " + d.formatted(.dateTime.hour().minute()) : nil
            }
        }
        if let r = text.range(of: #"resets?\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b(?:\s*\([A-Za-z_/+\-]+\))?"#, options: [.regularExpression, .caseInsensitive]) {
            let s = String(text[r])
            return s.prefix(1).uppercased() + s.dropFirst()
        }
        return nil
    }
}

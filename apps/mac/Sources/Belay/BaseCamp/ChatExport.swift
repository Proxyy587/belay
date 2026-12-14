import Foundation

// Pure helpers for the chat's export and quote-reply. No UI, so they can be checked from the self-test.

enum ChatExport {
    /// The whole chat as Markdown: a title, then each message under the speaker's name. Steps become a short list.
    static func markdown(title: String, buddy: String, lines: [ChatLine], nameOf: (String) -> String) -> String {
        var out = "# \(title)\n\nChat with \(buddy)\n"
        for l in lines {
            if l.marker { out += "\n_\(l.text)_\n"; continue }
            let who = l.from.map(nameOf) ?? "You"
            out += "\n**\(who):**\n\n\(l.text)\n"
            if !l.steps.isEmpty { out += "\n" + l.steps.map { "- \($0.label)" }.joined(separator: "\n") + "\n" }
        }
        return out
    }

    /// A file-safe name from the chat's title.
    static func fileName(_ title: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:?*\"<>|").union(.controlCharacters)
        let clean = title.components(separatedBy: bad).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        return (clean.isEmpty ? "chat" : String(clean.prefix(60))) + ".md"
    }

    /// The text of a message as a Markdown quote, ready for a reply under it. Long messages are cut so the box stays usable.
    static func quote(_ text: String) -> String {
        let body = text.count > 600 ? String(text.prefix(600)) + "…" : text
        return body.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n") + "\n\n"
    }
}

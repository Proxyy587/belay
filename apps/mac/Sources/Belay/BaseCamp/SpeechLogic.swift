import Foundation

// What gets read aloud: the words of a reply, without the markup. Pure, so it has a self-test (scripts/speech-selftest.sh).
enum SpeechLogic {
    static func plain(_ markdown: String) -> String {
        var out: [String] = []
        var fenced = false
        for raw in markdown.replacingOccurrences(of: "\r", with: "").split(separator: "\n", omittingEmptySubsequences: false) {
            var l = String(raw).trimmingCharacters(in: .whitespaces)
            if l.hasPrefix("```") {
                if !fenced { out.append("A code block is on screen.") }
                fenced.toggle(); continue
            }
            if fenced || l.isEmpty { if l.isEmpty, out.last != "" { out.append("") }; continue }
            if l.allSatisfy({ "-=*_| :".contains($0) }) { continue }
            while l.hasPrefix("#") { l.removeFirst() }
            l = l.trimmingCharacters(in: .whitespaces)
            for p in ["- ", "* ", "• ", "> "] where l.hasPrefix(p) { l = String(l.dropFirst(p.count)) }
            l = l.replacingOccurrences(of: #"^\d+[.)]\s+"#, with: "", options: .regularExpression)
            l = l.replacingOccurrences(of: #"!\[[^\]]*\]\([^)]*\)"#, with: "", options: .regularExpression)
            l = l.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            l = l.replacingOccurrences(of: #"https?://\S+"#, with: "a link", options: .regularExpression)
            l = l.replacingOccurrences(of: #"[*_`~|]"#, with: "", options: .regularExpression)
            l = l.trimmingCharacters(in: .whitespaces)
            if !l.isEmpty { out.append(l) }
        }
        return out.joined(separator: "\n").replacingOccurrences(of: "\n\n+", with: "\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    /// Very long replies are read in part: a minute of speech is about 900 characters.
    static func spoken(_ markdown: String, limit: Int = 4000) -> String {
        let t = plain(markdown)
        guard t.count > limit else { return t }
        let cut = t.prefix(limit)
        let end = cut.lastIndex(where: { ".!?\n".contains($0) }) ?? cut.endIndex
        return String(cut[..<end]) + " The rest is on screen."
    }
}

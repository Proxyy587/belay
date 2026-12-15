import Foundation

// What each agent turn changed (protocol v1, core/packages/protocol/src/gitflow.ts: turn.diff.*). Foundation only, so the self-test
// compiles it alone. belayd records and diffs; this holds what it said and words it.

struct TurnDiffFileEntry: Decodable, Equatable, Identifiable {
    var id: String { path }
    let path: String
    let added: Int
    let removed: Int
    let binary: Bool
    /// You put this file back with Undo.
    var undone: Bool? = nil
}

struct TurnDiffEntry: Decodable, Equatable, Identifiable {
    var id: String { turnId }
    let turnId: String
    let workspaceId: String
    /// The words you sent, on one line.
    let prompt: String
    let startedAt: String
    let endedAt: String
    let files: [TurnDiffFileEntry]
    let added: Int
    let removed: Int
    let truncated: Bool
}

/// A commit on a workspace's branch since its base (protocol `CommitInfo`, B-107).
struct CommitEntry: Decodable, Equatable, Identifiable {
    var id: String { sha }
    let sha: String
    let subject: String
    let author: String
    let at: String
    let files: Int
    let added: Int
    let removed: Int
}

enum TurnDiffLogic {
    /// "3 files", "1 file".
    static func fileCount(_ n: Int) -> String { "\(n) \(n == 1 ? "file" : "files")" }

    /// The row's words: "Changed 3 files".
    static func title(_ t: TurnDiffEntry) -> String { "Changed \(fileCount(t.files.count))" }

    /// The file's own name, for a row: "tickets.md".
    static func fileName(_ path: String) -> String { path.split(separator: "/").last.map(String.init) ?? path }

    /// "Edited tickets.md". A file that was undone says so.
    static func rowTitle(_ f: TurnDiffFileEntry) -> String { (f.undone == true ? "Undone " : "Edited ") + fileName(f.path) }

    /// A binary file or one already put back has no Undo.
    static func canUndo(_ f: TurnDiffFileEntry) -> Bool { !f.binary && f.undone != true }

    /// The rows a turn shows under the reply: its first files, then "N more files" when there are many. Never an empty row list for a changed turn.
    static func rows(_ t: TurnDiffEntry, limit: Int = 4) -> (shown: [TurnDiffFileEntry], more: Int) {
        t.files.count <= limit ? (t.files, 0) : (Array(t.files.prefix(limit - 1)), t.files.count - (limit - 1))
    }

    /// One line of one turn, as the prompt belayd keeps it: whitespace collapsed, at most 300 characters.
    static func normalize(_ s: String) -> String {
        String(s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").prefix(300))
    }

    /// Which line of the chat each turn's Changes row sits under. `lines` are the chat in order (`mine` is you). A turn belongs to the first
    /// of your messages after the previous turn's whose words it carries; the row goes under the last line before your next message.
    /// Returns line index -> turn. Turns come in any order; unmatched ones are left out.
    static func attach(lines: [(mine: Bool, text: String)], turns: [TurnDiffEntry]) -> [Int: TurnDiffEntry] {
        var out: [Int: TurnDiffEntry] = [:]
        var from = 0
        for t in turns.sorted(by: { $0.startedAt < $1.startedAt }) {
            guard let i = (from..<lines.count).first(where: { k in
                guard lines[k].mine else { return false }
                let n = normalize(lines[k].text)
                return n == t.prompt || n.hasPrefix(t.prompt) || t.prompt.hasPrefix(n)
            }) else { continue }
            var last = i
            while last + 1 < lines.count, !lines[last + 1].mine { last += 1 }
            if last == i { from = i + 1; continue }  // the agent said nothing yet: no place for the row
            out[last] = t
            from = last + 1
        }
        return out
    }

    /// The button under a diff: "Send 2 comments to the Crew buddy". While it works the message waits for its next turn.
    static func sendLabel(open: Int, working: Bool) -> String {
        guard open > 0 else { return "No comments to send" }
        let what = "\(open) \(open == 1 ? "comment" : "comments")"
        return working ? "Send \(what) when it is done" : "Send \(what) to the Crew buddy"
    }

    /// What belayd said back about a send.
    static func sentNotice(count: Int, queued: Bool) -> String {
        queued ? "Queued. It goes to the Crew buddy as the next message, after it finishes this one."
               : "Sent \(count) \(count == 1 ? "comment" : "comments") to the Crew buddy."
    }

    /// The comments written on this turn's diff, open and resolved.
    static func comments(_ all: [ReviewCommentEntry], turnId: String) -> [ReviewCommentEntry] { all.filter { $0.turnId == turnId } }

    /// "line 4" or "lines 4 to 9".
    static func lineLabel(line: Int, endLine: Int?) -> String {
        if let e = endLine, e > line { return "lines \(line) to \(e)" }
        return "line \(line)"
    }
}

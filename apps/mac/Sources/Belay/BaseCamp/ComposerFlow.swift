import Foundation

// The keyboard flow of the message box (B-105): send and go to the next thread that needs you, recall the last prompt with the up arrow,
// stash a draft and bring it back, and the "@" and "#" menus. Plain Foundation so Tests/ComposerSelfTest runs it without the app.

enum ComposerFlow {
    struct Candidate: Equatable {
        let id: String
        let needsYou: Bool
        let createdAt: Date
    }

    /// The thread to open after Cmd+Enter: the next one that needs you, in the sidebar's order (newest first), wrapping round, never the
    /// thread you just sent from. nil when nothing else needs you (the box then simply stays).
    static func nextNeedsYou(after current: String, in all: [Candidate]) -> String? {
        let waiting = all.filter { $0.needsYou || $0.id == current }.sorted { $0.createdAt != $1.createdAt ? $0.createdAt > $1.createdAt : $0.id < $1.id }
        guard let i = waiting.firstIndex(where: { $0.id == current }) else { return waiting.first?.id }
        for step in 1..<max(1, waiting.count) {
            let c = waiting[(i + step) % waiting.count]
            if c.needsYou { return c.id }
        }
        return nil
    }
}

/// Up arrow on an empty box walks back through what you sent; down walks forward and ends on what you had typed.
struct PromptRecall: Equatable {
    private(set) var cursor: Int?
    private var typed = ""

    var active: Bool { cursor != nil }

    /// `sent`: your earlier prompts, oldest first. Returns the text to show, or nil when the key is not for recall.
    mutating func up(draft: String, sent: [String]) -> String? {
        let prompts = sent.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !prompts.isEmpty else { return nil }
        if let c = cursor {
            guard c > 0, c <= prompts.count else { return cursor.map { prompts[min($0, prompts.count - 1)] } }
            cursor = c - 1
            return prompts[c - 1]
        }
        guard draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        typed = draft
        cursor = prompts.count - 1
        return prompts[prompts.count - 1]
    }

    mutating func down(sent: [String]) -> String? {
        let prompts = sent.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard let c = cursor else { return nil }
        if c + 1 < prompts.count { cursor = c + 1; return prompts[c + 1] }
        cursor = nil
        return typed
    }

    /// Typing, sending or switching thread ends the walk.
    mutating func reset() { cursor = nil; typed = "" }
}

/// Drafts put aside with Cmd+S. Newest first, at most `limit`; an identical text is not kept twice.
struct PromptStash: Codable, Equatable {
    struct Entry: Codable, Equatable, Identifiable {
        let id: String
        let text: String
        let at: Date
    }
    static let limit = 20
    private(set) var entries: [Entry] = []

    init(entries: [Entry] = []) { self.entries = Array(entries.prefix(Self.limit)) }

    /// Returns false when the draft is empty (nothing to keep).
    @discardableResult
    mutating func put(_ text: String, now: Date = Date(), id: String = UUID().uuidString) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return false }
        entries.removeAll { $0.text == t }
        entries.insert(Entry(id: id, text: t, at: now), at: 0)
        if entries.count > Self.limit { entries.removeLast(entries.count - Self.limit) }
        return true
    }

    /// Takes an entry out and returns its text.
    mutating func take(_ id: String) -> String? {
        guard let i = entries.firstIndex(where: { $0.id == id }) else { return nil }
        return entries.remove(at: i).text
    }

    mutating func remove(_ id: String) { entries.removeAll { $0.id == id } }

    /// One line for a list row.
    static func preview(_ text: String) -> String {
        let one = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        return one.count > 80 ? String(one.prefix(79)) + "…" : one
    }
}

/// What the "#" menu completes: a pull request by number or by words of its title.
enum HashLogic {
    /// The word at the end of the draft that starts with "#" (after a space or the start), without the "#".
    static func query(_ draft: String) -> String? {
        guard let h = draft.lastIndex(of: "#") else { return nil }
        if h != draft.startIndex, !draft[draft.index(before: h)].isWhitespace { return nil }
        let tail = draft[draft.index(after: h)...]
        return tail.contains(where: { $0.isWhitespace }) ? nil : String(tail)
    }

    static func replacing(_ draft: String, with text: String) -> String {
        guard let h = draft.lastIndex(of: "#") else { return draft }
        return String(draft[..<h]) + text
    }
}

/// One row of the "@" or "#" menu that is not a file.
struct MentionItem: Equatable, Identifiable {
    enum Kind: String { case workspace, model, pull, skill }
    let kind: Kind
    let key: String
    let title: String
    let detail: String
    /// What goes into the box when it is chosen.
    let insert: String
    var id: String { kind.rawValue + ":" + key }
}

enum MentionRank {
    struct WorkspaceRef { let id: String; let title: String; let branch: String }
    struct ModelRef { let id: String; let name: String; let agent: String }
    struct PullRef { let number: Int; let title: String; let repo: String; let author: String }

    private static func score(_ q: String, _ fields: [String]) -> Int? {
        if q.isEmpty { return 5 }
        var best: Int?
        for (i, f) in fields.enumerated() {
            let s = f.lowercased()
            let r = s == q ? 0 : s.hasPrefix(q) ? 1 : s.contains(q) ? 2 + i : nil
            if let r, best == nil || r < best! { best = r }
        }
        return best
    }

    /// Workspaces (by title or branch) and models for "@". A workspace is written as its branch, which the agent can read with git.
    static func at(_ query: String, workspaces: [WorkspaceRef], models: [ModelRef], excluding current: String? = nil, limit: Int = 6) -> [MentionItem] {
        let q = query.lowercased()
        let ws = workspaces.filter { $0.id != current }.compactMap { w -> (MentionItem, Int)? in
            guard let s = score(q, [w.title, w.branch]) else { return nil }
            return (MentionItem(kind: .workspace, key: w.id, title: w.title, detail: w.branch, insert: "@" + w.branch + " "), s)
        }
        let ms = models.compactMap { m -> (MentionItem, Int)? in
            guard !q.isEmpty, let s = score(q, [m.name, m.id]) else { return nil }   // models show only when asked for, there can be dozens
            return (MentionItem(kind: .model, key: m.agent + "/" + m.id, title: m.name, detail: m.agent, insert: m.name + " "), s + 1)
        }
        return (ws + ms).sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.0.title.lowercased() < $1.0.title.lowercased() }.prefix(limit).map(\.0)
    }

    /// Pull requests for "#": by number prefix or words of the title.
    static func hash(_ query: String, pulls: [PullRef], limit: Int = 6) -> [MentionItem] {
        let q = query.lowercased()
        return pulls.compactMap { p -> (MentionItem, Int)? in
            let n = String(p.number)
            let s: Int?
            if q.isEmpty { s = 5 } else if n == q { s = 0 } else if n.hasPrefix(q) { s = 1 } else { s = score(q, [p.title, p.author]).map { $0 + 2 } }
            guard let s else { return nil }
            return (MentionItem(kind: .pull, key: "\(p.repo)#\(p.number)", title: "#\(p.number) \(p.title)", detail: p.repo, insert: "\(p.repo)#\(p.number) "), s)
        }.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.0.title < $1.0.title }.prefix(limit).map(\.0)
    }
}

/// Cmd+Shift+C: the selected words of a reply as a quote at the end of the draft.
enum CiteLogic {
    static func appending(_ selection: String, to draft: String) -> String? {
        let s = selection.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        let body = s.count > 1200 ? String(s.prefix(1200)) + "…" : s
        let quoted = body.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n") + "\n\n"
        if draft.isEmpty { return quoted }
        let sep = draft.hasSuffix("\n\n") ? "" : draft.hasSuffix("\n") ? "\n" : "\n\n"
        return draft + sep + quoted
    }
}

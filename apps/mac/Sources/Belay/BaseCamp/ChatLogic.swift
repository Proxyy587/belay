import Foundation

// Decisions behind the chat transcript (UI-B), in plain Foundation so Tests/ChatSelfTest runs them without the app:
// how a run of tool steps reads as one quiet row, the "$" skill menu, images an agent produced, when "Jump to latest" shows,
// and which turn a message belongs to for "Fork from here".

enum StepGroupLogic {
    enum Kind: Equatable { case command, read, edit, search, other }

    static func kind(_ label: String) -> Kind {
        switch label.lowercased().split(separator: " ").first.map(String.init) ?? "" {
        case "ran", "running", "executed", "run": return .command
        case "read", "reading", "opened", "looked": return .read
        case "edited", "editing", "created", "wrote", "writing", "moved", "renamed", "deleted": return .edit
        case "searched", "searching", "found", "browsed", "fetched": return .search
        default: return .other
        }
    }

    /// Two or more steps in a row read as one row; a single step stays as it is.
    static func collapses(_ count: Int) -> Bool { count >= 2 }

    private static func noun(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? "1 \(one)" : "\(n) \(many)" }

    /// The step's label without the " · 8 s" timing the agent appends, cut to fit one line.
    static func tidy(_ label: String, limit: Int = 44) -> String {
        let base = label.components(separatedBy: " · ").first ?? label
        let s = base.trimmingCharacters(in: .whitespaces)
        return s.count > limit ? String(s.prefix(limit - 1)) + "…" : s
    }

    /// "Ran 8 commands", "Ran 3 commands, read 2 files", "Running cat". A step still running names itself; failures are counted.
    static func summary(_ steps: [(label: String, status: String)]) -> String {
        let failed = steps.filter { $0.status == "failed" }.count
        let tail = failed > 0 ? ", \(failed) failed" : ""
        if let live = steps.last(where: { $0.status == "running" }) {
            let t = tidy(live.label)
            return t.prefix(1).uppercased() + String(t.dropFirst()) + (steps.count > 1 ? " · \(steps.count - 1) done" : "") + tail
        }
        var c = 0, r = 0, e = 0, s = 0, o = 0
        for st in steps {
            switch kind(st.label) { case .command: c += 1; case .read: r += 1; case .edit: e += 1; case .search: s += 1; case .other: o += 1 }
        }
        var parts: [String] = []
        if c > 0 { parts.append(noun(c, "command", "commands")) }
        if r > 0 { parts.append(noun(r, "file read", "files read")) }
        if e > 0 { parts.append(noun(e, "edit", "edits")) }
        if s > 0 { parts.append(noun(s, "search", "searches")) }
        if o > 0 { parts.append(noun(o, "other step", "other steps")) }
        if parts.count == 1, c == steps.count { return "Ran " + parts[0] + tail }
        if parts.count == 1, r == steps.count { return "Read " + noun(r, "file", "files") + tail }
        if parts.count == 1, e == steps.count { return "Made " + noun(e, "edit", "edits") + tail }
        if parts.count == 1, s == steps.count { return "Searched " + noun(s, "time", "times") + tail }
        return "Ran " + noun(steps.count, "step", "steps") + (parts.count > 1 ? " (" + parts.prefix(3).joined(separator: ", ") + ")" : "") + tail
    }

    /// The glyph on the row: the one kind when all are alike, else the generic one.
    static func symbol(_ steps: [(label: String, status: String)]) -> String {
        let kinds = Set(steps.map { kind($0.label) }.map { "\($0)" })
        guard kinds.count == 1, let k = steps.first.map({ kind($0.label) }) else { return "square.stack.3d.up" }
        switch k { case .command: return "terminal"; case .read: return "eye"; case .edit: return "pencil"; case .search: return "magnifyingglass"; case .other: return "chevron.right" }
    }
}

/// The "$" menu: Belay skills by name, after a "$" at the start of a word.
enum DollarLogic {
    static func query(_ draft: String) -> String? {
        guard let d = draft.lastIndex(of: "$") else { return nil }
        if d != draft.startIndex, !draft[draft.index(before: d)].isWhitespace { return nil }
        let tail = draft[draft.index(after: d)...]
        return tail.contains(where: { $0.isWhitespace }) ? nil : String(tail)
    }
    static func replacing(_ draft: String, with text: String) -> String {
        guard let d = draft.lastIndex(of: "$") else { return draft }
        return String(draft[..<d]) + text
    }

    struct Ref: Equatable { let name: String; let description: String }

    /// Name prefix first, then name contains, then the description; empty query lists them in name order.
    static func rank(_ query: String, skills: [Ref], limit: Int = 8) -> [Ref] {
        let q = query.lowercased()
        let hits = skills.compactMap { s -> (Ref, Int)? in
            let n = s.name.lowercased()
            if q.isEmpty { return (s, 5) }
            if n == q { return (s, 0) }
            if n.hasPrefix(q) { return (s, 1) }
            if n.contains(q) { return (s, 2) }
            if FuzzyLogic.score(q, n) != nil { return (s, 3) }
            if s.description.lowercased().contains(q) { return (s, 4) }
            return nil
        }
        return hits.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.0.name.lowercased() < $1.0.name.lowercased() }.prefix(limit).map(\.0)
    }
    /// What goes in the box: a skill's name with no spaces.
    static func insert(_ name: String) -> String { "$" + name.lowercased().replacingOccurrences(of: " ", with: "-") + " " }
}

enum FuzzyLogic {
    /// nil when the letters of `query` do not appear in order in `text`; lower is better. Runs, word starts and the file name score best.
    static func score(_ query: String, _ text: String) -> Int? {
        let q = Array(query.lowercased()), t = Array(text.lowercased())
        if q.isEmpty { return 0 }
        var qi = 0, cost = 0, last = -2
        let nameStart = (t.lastIndex(of: "/") ?? -1) + 1
        for (i, ch) in t.enumerated() where qi < q.count && ch == q[qi] {
            let boundary = i == 0 || "/-_. ".contains(t[i - 1])
            cost += i == last + 1 ? 0 : (boundary ? 1 : 3)
            if i < nameStart { cost += 1 }
            last = i; qi += 1
        }
        return qi == q.count ? cost + t.count / 8 : nil
    }
}

/// Pictures an agent produced: Markdown images and bare paths ending in a picture extension, in its words and in its step labels.
enum ImageRefs {
    static let exts: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "heic", "tiff"]

    /// Paths in order of appearance, without repeats. `~/` is expanded; relative paths resolve against `base` when given.
    static func find(in texts: [String], base: String? = nil, home: String = NSHomeDirectory()) -> [String] {
        var out: [String] = []
        func add(_ raw: String) {
            var p = raw.trimmingCharacters(in: CharacterSet(charactersIn: "`'\"()<>[]., "))
            guard !p.isEmpty, !p.hasPrefix("http") else { return }
            guard exts.contains((p as NSString).pathExtension.lowercased()) else { return }
            if p.hasPrefix("file://") { p = String(p.dropFirst(7)) }
            if p.hasPrefix("~/") { p = home + p.dropFirst(1) }
            else if !p.hasPrefix("/") { guard let base else { return }; p = (base as NSString).appendingPathComponent(p) }
            if !out.contains(p) { out.append(p) }
        }
        for t in texts {
            // ![alt](path)
            var rest = Substring(t)
            while let r = rest.range(of: "](") {
                let after = rest[r.upperBound...]
                if let close = after.firstIndex(of: ")") { add(String(after[..<close])); rest = after[close...] } else { break }
            }
            // bare paths: any whitespace-separated word that looks like one
            for w in t.split(whereSeparator: { $0.isWhitespace }) where w.contains(".") && !w.contains("](") { add(String(w)) }
        }
        return out
    }

    /// The text without its `![alt](path)` pictures (they are drawn in the grid instead), tidied. Remote images stay as written.
    static func withoutPictures(_ text: String, base: String? = nil) -> String {
        var out = text
        var search = out.startIndex
        while let open = out.range(of: "![", range: search..<out.endIndex),
              let mid = out.range(of: "](", range: open.upperBound..<out.endIndex),
              let close = out.range(of: ")", range: mid.upperBound..<out.endIndex) {
            let path = String(out[mid.upperBound..<close.lowerBound])
            if !find(in: [path], base: base ?? "/").isEmpty && !path.hasPrefix("http") { out.removeSubrange(open.lowerBound..<close.upperBound); search = open.lowerBound }
            else { search = close.upperBound }
        }
        let lines = out.split(separator: "\n", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        return lines.joined(separator: "\n").replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Columns for n pictures: one alone is large, two and four sit in pairs, the rest in threes.
    static func columns(_ n: Int) -> Int { n <= 1 ? 1 : (n == 2 || n == 4) ? 2 : 3 }
}

enum ScrollLogic {
    /// "Jump to latest" shows when you have scrolled up more than this far from the end.
    static func showJump(distanceFromEnd: CGFloat, threshold: CGFloat = 240) -> Bool { distanceFromEnd > threshold }
    /// New lines only pull the view down while you are at (or near) the end; scrolled up, you are reading.
    static func followsEnd(distanceFromEnd: CGFloat) -> Bool { distanceFromEnd <= 80 }
}

enum TurnLogic {
    /// The turn (your messages counted from 0) a line belongs to: its own for your message, the one that asked it for a reply.
    static func turn(of index: Int, lines: [(mine: Bool, text: String)]) -> Int? {
        guard lines.indices.contains(index) else { return nil }
        let before = lines[...index].filter { $0.mine }.count
        return before > 0 ? before - 1 : nil
    }
}

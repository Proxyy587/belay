import Foundation

// The command palette's brain, pure so it can be tested without a window (apps/mac/scripts/palette-selftest.sh).
// Matching is a fuzzy subsequence match with an optimal alignment: runs of letters, word starts and a prefix score higher,
// gaps score lower. Several words in the query must all match. Nothing here knows about SwiftUI or any page.

/// One thing the palette can open or run. Pages build these; the palette never learns what they are.
struct PaletteEntry: Identifiable {
    let id: String
    var title: String
    /// Quiet text after the title: the project a workspace is in, a settings page's name.
    var subtitle: String = ""
    /// The label of the group it belongs to ("Workspaces"). Groups sort by `PaletteGroup.order`; an unknown group goes last.
    var group: String
    /// Extra words that find it without being shown ("terminal" finds "Open in Terminal").
    var keywords: [String] = []
    var symbol: String = "circle"
    /// A buddy face id (raw value), shown in place of the symbol.
    var face: String? = nil
    /// Shown when the box is empty (suggestions). False keeps it for typed searches only (every model, every setting).
    var suggested = true
    var shortcut: String = ""
    let run: @MainActor () -> Void
}

enum PaletteGroup {
    static let order = ["Actions", "Workspaces", "Crew buddies", "Crew rooms", "Races", "Automations", "Settings", "Agents and models"]
    /// The word for one item of a group, shown at the right of a typed result ("Workspace").
    static func singular(_ g: String) -> String {
        switch g {
        case "Crew buddies": "Crew buddy"
        case "Agents and models": "Agent"
        case "Actions": "Action"
        default: g.hasSuffix("s") ? String(g.dropLast()) : g
        }
    }
    static func rank(_ g: String) -> Int { order.firstIndex(of: g) ?? order.count }
}

struct PaletteHit: Identifiable {
    let entry: PaletteEntry
    let score: Int
    /// Character offsets in the title that matched, for emphasis.
    let marks: [Int]
    var id: String { entry.id }
}

enum Fuzzy {
    struct Match: Equatable { let score: Int; let marks: [Int] }

    private static func isBoundary(_ prev: Character) -> Bool { prev == " " || prev == "-" || prev == "_" || prev == "/" || prev == "." || prev == ":" || prev == "·" }

    /// The best alignment of `query` inside `text` as a case-insensitive subsequence, or nil.
    static func match(_ query: String, in text: String) -> Match? {
        let qOrig = Array(query), q = Array(query.lowercased()), tOrig = Array(text), t = Array(text.lowercased())
        let m = q.count, n = t.count
        if m == 0 { return Match(score: 0, marks: []) }
        if m > n || tOrig.count != n || qOrig.count != m { return nil }
        let neg = Int.min / 4
        // best[j][i]: best score with query char j matched at text char i.
        var best = Array(repeating: Array(repeating: neg, count: n), count: m)
        var from = Array(repeating: Array(repeating: -1, count: n), count: m)
        for j in 0..<m {
            for i in j..<n where t[i] == q[j] {
                var gain = 10
                if i == 0 { gain += 12 } else if isBoundary(tOrig[i - 1]) { gain += 9 }
                else if tOrig[i - 1].isLowercase && tOrig[i].isUppercase { gain += 7 }
                if qOrig[j] == tOrig[i] { gain += 1 }
                if j == 0 {
                    best[j][i] = gain - min(i, 6)
                } else {
                    var bestPrev = neg, bestK = -1
                    for k in (j - 1)..<i where best[j - 1][k] > neg {
                        let link = k == i - 1 ? 8 : -min(i - k - 1, 5)
                        let s = best[j - 1][k] + link
                        if s > bestPrev { bestPrev = s; bestK = k }
                    }
                    if bestK >= 0 { best[j][i] = bestPrev + gain; from[j][i] = bestK }
                }
            }
        }
        var end = -1, top = neg
        for i in 0..<n where best[m - 1][i] > top { top = best[m - 1][i]; end = i }
        if end < 0 { return nil }
        var marks = [Int](), i = end
        for j in stride(from: m - 1, through: 0, by: -1) { marks.append(i); i = from[j][i] }
        marks.reverse()
        var score = top
        if t.starts(with: q) { score += 14 }
        if t == q { score += 20 }
        return Match(score: score, marks: marks)
    }

    /// Words of the query that all have to match. A word matching the title counts fully; one that matches only the subtitle or
    /// keywords counts for less and marks nothing.
    static func score(_ query: String, entry e: PaletteEntry) -> (Int, [Int])? {
        let words = query.split(whereSeparator: { $0 == " " }).map(String.init)
        if words.isEmpty { return (0, []) }
        var total = 0, marks = Set<Int>()
        let side = ([e.subtitle] + e.keywords).filter { !$0.isEmpty }
        for w in words {
            if let m = match(w, in: e.title) {
                total += m.score; marks.formUnion(m.marks)
            } else if let s = side.compactMap({ match(w, in: $0) }).max(by: { $0.score < $1.score }) {
                total += s.score / 2
            } else { return nil }
        }
        // A shorter title is the likelier target when two score alike.
        total -= min(e.title.count / 12, 4)
        return (total, marks.sorted())
    }
}

enum PaletteRanker {
    static let emptyLimit = 8
    static let resultLimit = 40

    /// What to show for `query`. `recents` is most recent first. Empty query: recents, then suggestions in group order.
    static func rank(_ entries: [PaletteEntry], query: String, recents: [String]) -> [PaletteHit] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let byId = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        if q.isEmpty {
            var seen = Set<String>(), out = [PaletteHit]()
            for id in recents.prefix(5) { if let e = byId[id], seen.insert(id).inserted { out.append(PaletteHit(entry: e, score: 0, marks: [])) } }
            let rest = entries.enumerated().filter { $0.element.suggested && !seen.contains($0.element.id) }
                .sorted { (PaletteGroup.rank($0.element.group), $0.offset) < (PaletteGroup.rank($1.element.group), $1.offset) }
            for (_, e) in rest where out.count < emptyLimit { out.append(PaletteHit(entry: e, score: 0, marks: [])) }
            return out
        }
        var hits = [(hit: PaletteHit, order: Int)]()
        for (i, e) in entries.enumerated() {
            guard let (s, marks) = Fuzzy.score(q, entry: e) else { continue }
            let recent = recents.firstIndex(of: e.id).map { max(0, 12 - $0 * 3) } ?? 0
            hits.append((PaletteHit(entry: e, score: s + recent, marks: marks), i))
        }
        hits.sort {
            if $0.hit.score != $1.hit.score { return $0.hit.score > $1.hit.score }
            let (a, b) = (PaletteGroup.rank($0.hit.entry.group), PaletteGroup.rank($1.hit.entry.group))
            return a != b ? a < b : $0.order < $1.order
        }
        return hits.prefix(resultLimit).map(\.hit)
    }

    /// The next selection after an arrow key: wraps around, stays 0 when empty.
    static func move(_ index: Int, by step: Int, count: Int) -> Int {
        count == 0 ? 0 : ((index + step) % count + count) % count
    }
}

enum PaletteRecents {
    static let cap = 12
    /// `id` first, no repeats, at most `cap`.
    static func record(_ id: String, in list: [String]) -> [String] { Array(([id] + list.filter { $0 != id }).prefix(cap)) }
}

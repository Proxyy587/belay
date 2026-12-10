import Foundation

// The side-by-side diff and find in a diff (B-107). Foundation only: scripts/widgets-selftest.sh compiles it with DiffLogic.swift.

/// One row of the side-by-side view: a removed line on the left with the added line it became on the right, a context line on both sides,
/// or a hunk header / note across the whole width (`span`).
struct SplitRow: Identifiable, Equatable, Sendable {
    let left: DiffLine?
    let right: DiffLine?
    let span: DiffLine?
    var id: Int { span?.id ?? left?.id ?? right?.id ?? -1 }
}

/// One hit of "find in diff": which file, which line.
struct DiffMatch: Equatable, Sendable {
    let path: String
    let id: Int
    var anchor: String { "\(path)#\(id)" }
}

extension DiffLogic {
    /// Every match across the files, in reading order.
    static func allMatches(_ files: [DiffFile], _ query: String) -> [DiffMatch] {
        files.flatMap { f in matches(f.lines, query).map { DiffMatch(path: f.path, id: $0) } }
    }

    /// Unified lines as side-by-side rows. A run of removed lines followed by a run of added lines is paired line by line; the longer run
    /// leaves blanks opposite its extra lines. Removed-only and added-only runs pair with nothing.
    static func splitRows(_ lines: [DiffLine]) -> [SplitRow] {
        var out: [SplitRow] = []
        var dels: [DiffLine] = [], adds: [DiffLine] = []
        func flush() {
            for i in 0..<max(dels.count, adds.count) {
                out.append(SplitRow(left: i < dels.count ? dels[i] : nil, right: i < adds.count ? adds[i] : nil, span: nil))
            }
            dels = []; adds = []
        }
        for l in lines {
            switch l.kind {
            case .delete:
                // A delete after adds starts a new change.
                if !adds.isEmpty { flush() }
                dels.append(l)
            case .add: adds.append(l)
            case .context: flush(); out.append(SplitRow(left: l, right: l, span: nil))
            case .hunk, .note: flush(); out.append(SplitRow(left: nil, right: nil, span: l))
            }
        }
        flush()
        return out
    }

    /// Ids of the lines whose text contains `query` (case-insensitive), in order. Hunk headers are not searched. An empty query finds nothing.
    static func matches(_ lines: [DiffLine], _ query: String) -> [Int] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        return lines.filter { $0.kind != .hunk && $0.text.localizedCaseInsensitiveContains(q) }.map(\.id)
    }

    /// The next or previous match, wrapping round.
    static func step(_ current: Int, _ delta: Int, count: Int) -> Int {
        count == 0 ? 0 : ((current + delta) % count + count) % count
    }

    /// Where `query` sits in `text`, for highlighting.
    static func ranges(in text: String, _ query: String) -> [Range<String.Index>] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        var out: [Range<String.Index>] = []
        var from = text.startIndex
        while from < text.endIndex, let r = text.range(of: q, options: [.caseInsensitive, .diacriticInsensitive], range: from..<text.endIndex) {
            out.append(r)
            from = r.upperBound > r.lowerBound ? r.upperBound : text.index(after: r.lowerBound)
        }
        return out
    }
}

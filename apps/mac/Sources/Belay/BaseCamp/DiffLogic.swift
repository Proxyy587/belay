import Foundation

// A unified diff as rows (Paradev's Changes pane, docs/workspace-plan.md). Foundation only, so the self-test compiles it alone.
// belayd runs git and returns the text; this only reads it.

enum DiffKind: Equatable, Sendable { case context, add, delete, hunk, note }

struct DiffLine: Identifiable, Equatable, Sendable {
    let id: Int
    let kind: DiffKind
    let old: Int?
    let new: Int?
    let text: String
}

struct DiffFile: Identifiable, Equatable, Sendable {
    var id: String { path }
    let path: String
    var additions = 0
    var deletions = 0
    var lines: [DiffLine] = []
}

enum DiffLogic {
    /// `git diff` output into files with numbered lines. Unknown lines are skipped, never fatal.
    static func parse(_ text: String) -> [DiffFile] {
        var files: [DiffFile] = []
        var oldNo = 0, newNo = 0, next = 0
        func push(_ kind: DiffKind, _ old: Int?, _ new: Int?, _ text: String) {
            guard !files.isEmpty else { return }
            files[files.count - 1].lines.append(DiffLine(id: next, kind: kind, old: old, new: new, text: text))
            next += 1
        }
        for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(raw)
            if line.hasPrefix("diff --git ") {
                let path = line.components(separatedBy: " b/").last ?? line
                files.append(DiffFile(path: path))
                oldNo = 0; newNo = 0
            } else if line.hasPrefix("@@") {
                let nums = line.split(separator: " ").dropFirst().prefix(2).map { $0.dropFirst().split(separator: ",").first.flatMap { Int($0) } ?? 0 }
                oldNo = nums.first ?? 0; newNo = nums.count > 1 ? nums[1] : 0
                push(.hunk, nil, nil, line)
            } else if files.isEmpty {
                continue
            } else if line.hasPrefix("Binary files") {
                push(.note, nil, nil, "Binary file changed")
            } else if line.hasPrefix("+") && !line.hasPrefix("+++") {
                files[files.count - 1].additions += 1
                push(.add, nil, newNo, String(line.dropFirst())); newNo += 1
            } else if line.hasPrefix("-") && !line.hasPrefix("---") {
                files[files.count - 1].deletions += 1
                push(.delete, oldNo, nil, String(line.dropFirst())); oldNo += 1
            } else if line.hasPrefix(" ") {
                push(.context, oldNo, newNo, String(line.dropFirst())); oldNo += 1; newNo += 1
            }
        }
        return files
    }

    /// "+128 −41", as the changes header shows it.
    static func totals(_ additions: Int, _ deletions: Int) -> String { "+\(additions) −\(deletions)" }

    /// "7m", "2h", "3d": how long ago, one unit, as the sidebar shows it.
    static func ago(_ date: Date, now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(date)))
        if s < 60 { return "now" }
        if s < 3600 { return "\(s / 60)m" }
        if s < 86_400 { return "\(s / 3600)h" }
        return "\(s / 86_400)d"
    }

    /// A workspace title from the first line you typed: trimmed, one line, no more than 60 characters.
    static func title(from prompt: String) -> String {
        let first = prompt.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? prompt
        let t = first.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count > 60 ? String(t.prefix(57)).trimmingCharacters(in: .whitespaces) + "…" : t
    }
}

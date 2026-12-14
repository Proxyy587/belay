import Foundation

// The right panel's git decisions (T-44), Foundation only so scripts/gitpanel-selftest.sh compiles it alone: how the branch menu is
// ordered, what the commit button says, how long ago a commit was, and which script Run means. belayd decides everything about git
// itself (what is refused, what runs); this only orders and words what it said.

// MARK: - Branches

enum BranchLogic {
    static let maxShown = 40

    /// The current branch first, then the rest in the order belayd sent (most recent work first), filtered by what you typed.
    static func shown(_ all: [BranchEntry], query: String = "") -> (rows: [BranchEntry], hidden: Int) {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let f = all.filter { q.isEmpty || $0.name.lowercased().contains(q) }
        let ordered = f.filter(\.current) + f.filter { !$0.current }
        return (Array(ordered.prefix(maxShown)), max(0, ordered.count - maxShown))
    }

    /// "Detached" when the workspace stands on no branch.
    static func label(current: String) -> String { current.isEmpty ? "No branch" : current }

    static func canRename(current: String) -> Bool { !current.isEmpty }

    /// The words under the name field. Names are judged by git in belayd; this only keeps an empty one from being sent.
    static func nameProblem(_ raw: String) -> String? {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Give the branch a name." : nil
    }
}

// MARK: - Commit

enum CommitMode: String, CaseIterable, Identifiable {
    case commit, push, pr
    var id: String { rawValue }
    var title: String {
        switch self {
        case .commit: "Commit"
        case .push: "Commit and push"
        case .pr: "Commit and open PR"
        }
    }
    var symbol: String {
        switch self {
        case .commit: "smallcircle.filled.circle"
        case .push: "arrow.up.circle"
        case .pr: "arrow.triangle.pull"
        }
    }
    /// The `then` belayd takes: it commits, then raises the card. Pushing and pull requests are still answered by you.
    var then: String? {
        switch self {
        case .commit: nil
        case .push: "push"
        case .pr: "pr"
        }
    }
    var detail: String {
        switch self {
        case .commit: "Keep it on this Mac"
        case .push: "Then asks before pushing"
        case .pr: "Pushes, then asks to open it"
        }
    }

    /// The main button: "Commit 3 files", "Commit and push 3 files". Long enough to say what it does, short enough to fit.
    func button(files: Int) -> String {
        files > 0 ? "\(title) \(files) \(files == 1 ? "file" : "files")" : title
    }
    /// A mode read back from storage; anything unknown is plain Commit.
    static func stored(_ raw: String?) -> CommitMode { raw.flatMap(CommitMode.init(rawValue:)) ?? .commit }
}

// MARK: - Words

enum GitWords {
    /// "↑2 ↓1" for the header; nothing at all when in sync.
    static func sync(ahead: Int, behind: Int) -> String {
        [ahead > 0 ? "↑\(ahead)" : nil, behind > 0 ? "↓\(behind)" : nil].compactMap { $0 }.joined(separator: " ")
    }

    /// For a screen reader and a tooltip: "2 to push, 1 to pull".
    static func syncSpoken(ahead: Int, behind: Int) -> String {
        if ahead == 0 && behind == 0 { return "In sync with its remote" }
        return [ahead > 0 ? "\(ahead) to push" : nil, behind > 0 ? "\(behind) to pull" : nil].compactMap { $0 }.joined(separator: ", ")
    }

    /// "now", "5 min ago", "3 h ago", "2 d ago", "4 w ago", then the date. Takes belayd's ISO time.
    static func ago(_ iso: String, now: Date = Date()) -> String {
        let f = ISO8601DateFormatter()
        guard let d = f.date(from: iso) ?? { f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.date(from: iso) }() else { return "" }
        let s = Int(now.timeIntervalSince(d))
        if s < 60 { return "now" }
        if s < 3600 { return "\(s / 60) min ago" }
        if s < 86_400 { return "\(s / 3600) h ago" }
        if s < 86_400 * 14 { return "\(s / 86_400) d ago" }
        if s < 86_400 * 60 { return "\(s / (86_400 * 7)) w ago" }
        let out = DateFormatter(); out.dateFormat = "d MMM yyyy"; out.locale = Locale(identifier: "en_US_POSIX")
        return out.string(from: d)
    }

    /// The one-line state under a commit in the log.
    static func pushedNote(_ pushed: Bool?) -> String? { pushed == false ? "not pushed" : nil }
}

// MARK: - Run

/// One thing Run can start: the project's own run script, or a script found in the folder.
struct RunChoice: Identifiable, Equatable {
    /// "run" for the project's run script, else belayd's id ("pkg:dev", "make:test").
    let id: String
    let title: String
    /// What it runs, shown under the title.
    let detail: String
    /// The terminal belayd names it in, so the row can tell whether it is still running.
    var terminalName: String { id == "run" ? "run" : "run:\(title)" }
}

enum RunLogic {
    /// The project's run script first (when you may run it), then package.json scripts, then Makefile targets.
    static func choices(projectRun: String?, scripts: [ScriptChoiceEntry]) -> [RunChoice] {
        var out: [RunChoice] = []
        if let run = projectRun?.trimmingCharacters(in: .whitespacesAndNewlines), !run.isEmpty {
            out.append(RunChoice(id: "run", title: "Run script", detail: run.split(separator: "\n").first.map(String.init) ?? run))
        }
        for s in scripts.filter({ $0.source == "package.json" }) + scripts.filter({ $0.source != "package.json" }) {
            out.append(RunChoice(id: s.id, title: s.name, detail: s.command))
        }
        return out
    }

    /// What you chose last if it is still there; else the project's run script; else the first.
    static func selected(stored: String?, choices: [RunChoice]) -> RunChoice? {
        choices.first { $0.id == stored } ?? choices.first
    }

    /// A choice's terminal is running when belayd lists one by that name that has not exited.
    static func running(_ c: RunChoice, terminals: [(name: String, exit: Int?)]) -> Bool {
        terminals.contains { $0.name == c.terminalName && $0.exit == nil }
    }
}

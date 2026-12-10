import Foundation

// Plain-language mode (B-011). The default says "task" and "its own copy"; a Settings switch (Settings → General → Words) shows the git words.
// Pure text mapping, no UI: views pass a sentence through `PlainWords.t`. Only user-facing prose goes through it, never a real branch name
// or a path (those are shown as they are).

enum PlainWords {
    static let key = "gitWords"
    /// True when the user asked for git words. Default false.
    static var git: Bool { UserDefaults.standard.bool(forKey: key) }

    /// Longest phrases first so "its own git worktree and branch" is not half-rewritten by "worktree".
    private static let table: [(String, String)] = [
        ("its own git worktree and branch", "its own copy"),
        ("its own worktree and branch", "its own copy"),
        ("own git worktree and branch", "own copy"),
        ("own worktree and branch", "own copy"),
        ("a worktree and branch", "a copy"),
        ("worktree and branch", "own copy"),
        ("its own worktree", "its own copy"),
        ("own worktree", "own copy"),
        ("A fresh worktree", "A fresh copy"),
        ("a fresh worktree", "a fresh copy"),
        ("Worktrees", "Task copies"),
        ("worktrees", "task copies"),
        ("worktree", "copy"),
        ("Worktree", "Its own copy"),
        ("base branch", "starting point"),
        ("The branch it starts from", "The version it starts from"),
        ("on their own branches", "as their own versions"),
        ("their own branches", "their own versions"),
        ("branches", "versions"),
        ("branch", "version"),
        ("Workspaces", "Tasks"),
        ("workspaces", "tasks"),
        ("Workspace", "Task"),
        ("workspace", "task"),
    ]

    /// Rewrites `s` into plain words unless `git` is on. Idempotent on text that has none of the git words.
    static func say(_ s: String, git: Bool) -> String {
        if git { return s }
        var out = s
        for (from, to) in table { out = out.replacingOccurrences(of: from, with: to) }
        return out
    }

    /// The same, reading the Settings switch.
    static func t(_ s: String) -> String { say(s, git: git) }
}

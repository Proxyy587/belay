import Foundation

// What the core says about pushing, pull requests and review comments (protocol v1, core/packages/protocol/src/gitflow.ts).
// Foundation only, so the self-test compiles it alone. belayd decides and runs; this holds what it last said and words it.

/// A card waiting for your answer. `lines` are exactly what will run and what it does: the card shows them as they are.
struct PendingActionEntry: Decodable, Identifiable, Equatable {
    let id: String
    let workspaceId: String
    /// push, pr.create, pr.compare, pr.merge, pr.close, pr.thread.reply, pr.thread.resolve, port.kill, checkpoint.restore
    let kind: String
    /// "you" (a button) or "agent" (its git tool asked): either way only your answer runs it.
    let origin: String
    let title: String
    let lines: [String]

    /// The confirm button's words, plain about what it does.
    var confirmLabel: String {
        switch kind {
        case "push": "Push"
        case "pr.create": "Create pull request"
        case "pr.compare": "Open the page"
        case "pr.merge": "Merge"
        case "pr.thread.reply": "Post reply"
        case "pr.thread.resolve": "Resolve thread"
        case "port.kill": "Stop it"
        case "checkpoint.restore": "Rewind files"
        default: "Close pull request"
        }
    }
}

struct PrCheckEntry: Decodable, Equatable, Identifiable {
    var id: String { name }
    let name: String
    /// pass, fail, pending, skipped
    let state: String
    /// The check's details page when gh gave one.
    var link: String? = nil
}

struct PrEntry: Decodable, Equatable {
    let number: Int
    let url: String
    let title: String
    /// open, merged, closed
    let state: String
    let draft: Bool
    /// approved, changes-requested, review-required, none
    let review: String
    /// yes, no, unknown
    let mergeable: String
    let checks: [PrCheckEntry]
    /// pass, fail, pending, none
    let checksState: String
    /// The base branch has commits this branch lacks.
    var behind: Bool = false
    var baseBranch: String = ""
}

/// A failing check's log tail as belayd prepared it (already scrubbed and bounded). Shown to you before it is sent.
struct CiLogEntry: Equatable {
    let prNumber: Int
    let check: String
    let text: String
    let truncated: Bool
}

/// One reviewer's words on a thread. Written by other people: shown as plain text only.
struct PrThreadComment: Decodable, Equatable {
    let author: String
    let body: String
    let createdAt: String
}

/// A review thread on the pull request (belayd reads them through gh; replying and resolving are cards).
struct PrThreadEntry: Decodable, Identifiable, Equatable {
    let id: String
    let path: String
    let line: Int?
    let resolved: Bool
    let outdated: Bool
    let comments: [PrThreadComment]
}

/// The threads belayd last read for a workspace's pull request.
struct PrThreadsEntry: Equatable {
    var prNumber: Int
    var threads: [PrThreadEntry]
}

struct GhStateEntry: Decodable, Equatable { let installed: Bool; let authed: Bool }

/// A git host other than GitHub, as belayd lists it: the token's value never reaches the shell, only whether one is stored.
struct GitHostEntry: Decodable, Identifiable, Equatable {
    var id: String { "\(kind):\(hostname)" }
    /// gitlab, bitbucket, forgejo, azure
    let kind: String
    let hostname: String
    let connected: Bool
    /// How many of your projects live there.
    let projects: Int
}

enum GitHostLogic {
    static let kinds: [(String, String)] = [("gitlab", "GitLab"), ("bitbucket", "Bitbucket"), ("forgejo", "Forgejo or Gitea"), ("azure", "Azure DevOps")]
    static func name(_ kind: String) -> String { kinds.first { $0.0 == kind }?.1 ?? kind }
    /// The hostname to start from for each kind (Forgejo and Gitea have no single home, so it starts empty).
    static func defaultHostname(_ kind: String) -> String {
        switch kind {
        case "gitlab": "gitlab.com"
        case "bitbucket": "bitbucket.org"
        case "azure": "dev.azure.com"
        default: ""
        }
    }
    /// What kind of token to make, in one line.
    static func tokenHelp(_ kind: String) -> String {
        switch kind {
        case "gitlab": "A personal access token with the api scope."
        case "bitbucket": "A repository or workspace access token that can read and write pull requests."
        case "forgejo": "An access token with repository read and write."
        case "azure": "A personal access token with Code (read and write) and Pull Request Threads."
        default: ""
        }
    }
    /// A hostname the core will accept: letters, digits, dots and dashes only (no scheme, no path).
    static func validHostname(_ s: String) -> Bool {
        s.count >= 3 && s.count <= 253 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-") }
    }
    static func canSave(hostname: String, token: String) -> Bool { validHostname(hostname) && token.trimmingCharacters(in: .whitespacesAndNewlines).count >= 6 }
}

struct PrStateEntry: Equatable {
    var gh: GhStateEntry
    /// Set when the project is on GitLab, Bitbucket, Forgejo/Gitea or Azure DevOps (no gh).
    var host: String? = nil
    var pr: PrEntry?
    var compareUrl: String?
    var note: String?
}

struct ReviewCommentEntry: Decodable, Identifiable, Equatable {
    let id: String
    let path: String
    let line: Int
    /// Last line of a range comment.
    var endLine: Int? = nil
    /// The agent turn whose diff it was written on.
    var turnId: String? = nil
    /// "new" (the added or unchanged side) or "old" (a deleted line)
    let side: String
    let text: String
    let lineText: String
    let resolved: Bool
    let sentAt: String?
}

/// What happened to an answered card.
struct ActionResultEntry: Equatable {
    let actionId: String
    let workspaceId: String
    let kind: String
    let ok: Bool
    let message: String
}

enum GitFlowLogic {
    /// The chip beside the buttons: "#12 open · checks passing · approved".
    static func chip(_ pr: PrEntry) -> String {
        var parts = ["#\(pr.number) \(pr.state == "open" && pr.draft ? "draft" : pr.state)"]
        switch pr.checksState {
        case "pass": parts.append("checks passing")
        case "fail": parts.append("\(pr.checks.filter { $0.state == "fail" }.count) failing")
        case "pending": parts.append("checks running")
        default: break
        }
        switch pr.review {
        case "approved": parts.append("approved")
        case "changes-requested": parts.append("changes requested")
        case "review-required": parts.append("needs review")
        default: break
        }
        if pr.state == "open" {
            if pr.mergeable == "no" { parts.append("conflicts") }
            if pr.behind { parts.append("behind \(pr.baseBranch.isEmpty ? "base" : pr.baseBranch)") }
        }
        return parts.joined(separator: " · ")
    }

    /// The comments on one line, in the order they were written.
    static func comments(_ all: [ReviewCommentEntry], path: String, line: Int, side: String) -> [ReviewCommentEntry] {
        all.filter { $0.path == path && $0.line == line && $0.side == side }
    }

    static func openCount(_ all: [ReviewCommentEntry]) -> Int { all.filter { !$0.resolved }.count }

    static func openThreads(_ all: [PrThreadEntry]) -> [PrThreadEntry] { all.filter { !$0.resolved } }

    /// "a.ts:12", or just the file, or "the pull request" for a general thread.
    static func threadWhere(_ t: PrThreadEntry) -> String {
        if t.path.isEmpty { return "the pull request" }
        let name = (t.path as NSString).lastPathComponent
        return t.line.map { "\(name):\($0)" } ?? name
    }

    /// What to tell the user after "Fix failing checks" sent: which checks, and any whose log could not be read.
    static func fixSentNotice(checks: [String], skipped: [String]) -> String {
        var s = checks.count == 1 ? "Sent the failing log of \(checks[0]) to the agent." : "Sent the failing logs of \(checks.count) checks to the agent."
        if !skipped.isEmpty { s += " Could not read \(skipped.count == 1 ? skipped[0] : "\(skipped.count) others")." }
        return s + " Look for its reply in the chat."
    }

    /// Only an https GitHub address is ever opened by the shell.
    static func safeURL(_ s: String) -> URL? {
        guard let u = URL(string: s), u.scheme == "https", let h = u.host, h == "github.com" || h.hasSuffix(".github.com") else { return nil }
        return u
    }
}

// MARK: - The right panel's git (T-44): what belayd said about branches, the log and the folder's scripts

struct BranchEntry: Decodable, Identifiable, Equatable {
    var id: String { name }
    let name: String
    let current: Bool
    let upstream: String?
}

struct BranchesEntry: Equatable {
    var current: String
    var branches: [BranchEntry]
}

struct LogCommitEntry: Decodable, Identifiable, Equatable {
    var id: String { sha }
    let sha: String
    let subject: String
    let author: String
    let at: String
    /// nil: this branch has no remote copy, so pushed is not known.
    let pushed: Bool?
}

struct LogEntry: Equatable {
    var upstream: String?
    var commits: [LogCommitEntry]
}

/// A package.json script or a Makefile target, as belayd listed it. The command is only shown: belayd finds it again from `id` to run it.
struct ScriptChoiceEntry: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    /// "package.json" or "Makefile"
    let source: String
    let command: String
}

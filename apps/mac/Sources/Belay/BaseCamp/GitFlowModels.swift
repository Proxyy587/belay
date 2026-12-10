import Foundation

// What the core says about pushing, pull requests and review comments (protocol v1, core/packages/protocol/src/gitflow.ts).
// Foundation only, so the self-test compiles it alone. belayd decides and runs; this holds what it last said and words it.

/// A card waiting for your answer. `lines` are exactly what will run and what it does: the card shows them as they are.
struct PendingActionEntry: Decodable, Identifiable, Equatable {
    let id: String
    let workspaceId: String
    /// push, pr.create, pr.compare, pr.merge, pr.close, port.kill, checkpoint.restore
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

struct GhStateEntry: Decodable, Equatable { let installed: Bool; let authed: Bool }

struct PrStateEntry: Equatable {
    var gh: GhStateEntry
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

    /// Only an https GitHub address is ever opened by the shell.
    static func safeURL(_ s: String) -> URL? {
        guard let u = URL(string: s), u.scheme == "https", let h = u.host, h == "github.com" || h.hasSuffix(".github.com") else { return nil }
        return u
    }
}

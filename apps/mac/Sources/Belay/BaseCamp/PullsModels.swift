import Foundation

// The pull requests page as belayd reports it (protocol `gitflow.ts`: PrListItem, PrListProblem), hand-mirrored like the other
// DTOs until codegen exists (ADR 0001). Foundation only. belayd lists and decides; this holds what it said and words it.

struct PullEntry: Decodable, Identifiable, Equatable {
    var id: String { "\(repo)#\(number)" }
    let projectId: String
    let projectName: String
    let repo: String
    let number: Int
    let url: String
    let title: String
    let author: String
    let headBranch: String
    let baseBranch: String
    let draft: Bool
    /// approved, changes-requested, review-required, none
    let review: String
    /// yes, no, unknown
    let mergeable: String
    let checks: [PrCheckEntry]
    /// pass, fail, pending, none
    let checksState: String
    let updatedAt: String
    let mine: Bool
    let reviewRequested: Bool
    let workspaceId: String?
    /// gitlab, bitbucket, forgejo or azure; nil: GitHub.
    var host: String? = nil
}

/// none, no-gh, signed-out, offline, no-projects, no-github-projects, failed, needs-token
struct PullsList: Equatable {
    var items: [PullEntry] = []
    var problem = "none"
    var note: String?
    var at: Date?
    var loaded = false
}

enum PullsFilter: String, CaseIterable {
    case mine, review, workspaces
    var title: String {
        switch self {
        case .mine: "Mine"
        case .review: "To review"
        case .workspaces: "From workspaces"
        }
    }
}

enum PullsLogic {
    static func filter(_ items: [PullEntry], _ f: PullsFilter) -> [PullEntry] {
        switch f {
        case .mine: items.filter(\.mine)
        case .review: items.filter(\.reviewRequested)
        case .workspaces: items.filter { $0.workspaceId != nil }
        }
    }

    /// The first filter that has something, so the page never opens on an empty tab when another has rows.
    static func defaultFilter(_ items: [PullEntry]) -> PullsFilter {
        PullsFilter.allCases.first { !filter(items, $0).isEmpty } ?? .mine
    }

    /// "checks passing", "2 failing", "checks running", or nil when there are none.
    static func checksWords(_ p: PullEntry) -> String? {
        switch p.checksState {
        case "pass": "checks passing"
        case "fail": "\(p.checks.filter { $0.state == "fail" }.count) failing"
        case "pending": "checks running"
        default: nil
        }
    }

    static func reviewWords(_ p: PullEntry) -> String? {
        if p.draft { return "draft" }
        switch p.review {
        case "approved": return "approved"
        case "changes-requested": return "changes requested"
        case "review-required": return "needs review"
        default: return nil
        }
    }

    /// One line per problem: what is wrong, and the one thing to do. `action` is nil when there is nothing to press.
    static func problemWords(_ problem: String) -> (line: String, action: String?)? {
        switch problem {
        case "no-gh": ("Install the GitHub command line tool (gh) to see your pull requests here.", "Open install page")
        case "signed-out": ("gh is not signed in. Run gh auth login in Terminal, then come back.", "Check again")
        case "offline": ("Can't reach GitHub right now.", "Try again")
        case "no-projects": ("Add a project and its pull requests will show up here.", "Add a project")
        case "no-github-projects": ("None of your projects live on GitHub.", nil)
        case "failed": ("The host did not answer as expected.", "Try again")
        case "needs-token": ("Add an access token to see pull requests from your GitLab, Bitbucket, Forgejo or Azure DevOps projects.", "Add a token")
        default: nil
        }
    }

    /// The page to open for a row: GitHub's own addresses, or an https address on the row's host. Anything else is not opened.
    static func safeURL(_ p: PullEntry) -> URL? {
        if p.host == nil { return GitFlowLogic.safeURL(p.url) }
        guard let u = URL(string: p.url), u.scheme == "https", let h = u.host, !h.isEmpty else { return nil }
        return u
    }

    /// "2 hours ago" from GitHub's ISO time, or "" when it cannot be read.
    static func ago(_ iso: String, now: Date = Date()) -> String {
        let f = ISO8601DateFormatter()
        guard let d = f.date(from: iso) else { return "" }
        let s = max(0, now.timeIntervalSince(d))
        switch s {
        case ..<90: return "just now"
        case ..<3600: return "\(Int(s / 60)) min ago"
        case ..<86_400: return "\(Int(s / 3600)) h ago"
        default: return "\(Int(s / 86_400)) d ago"
        }
    }
}

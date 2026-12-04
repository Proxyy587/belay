import Foundation

// Issues as the core reports them (protocol `issues.ts`), hand-mirrored like the other DTOs until codegen exists (ADR 0001).
// The core decides everything (what a status means, what the first prompt says, which mode a run may use); these hold what it said.
// The text of an issue is written by other people: the views show it as plain text and never act on it (ADR 0011).

struct IssueDTO: Decodable, Equatable, Identifiable {
    let ref: String
    let source: String          // github | linear
    let key: String
    let title: String
    let url: String
    let status: String
    let state: String           // open | active | done | closed
    let assignees: [String]
    let labels: [String]
    let project: String?
    let author: String?
    let updatedAt: String
    let comments: Int
    var id: String { ref }
}
struct IssueCommentDTO: Decodable, Equatable { let author: String; let body: String; let at: String }
struct IssueDetailDTO: Decodable, Equatable { let issue: IssueDTO; let body: String; let comments: [IssueCommentDTO]; let commentsShown: Int }
struct IssueSourceDTO: Decodable, Equatable {
    let source: String
    let state: String           // ready | not-signed-in | missing | offline | error | off
    let note: String
    let account: String?
}
struct IssueLinkDTO: Decodable, Equatable {
    let workspaceId: String
    let ref: String
    let source: String
    let key: String
    let title: String
    let url: String
    let startedAt: String
}
struct IssueStartedDTO: Decodable, Equatable {
    let workspace: WorkspaceDTO
    let link: IssueLinkDTO
    let prompt: String
    let mode: String?
    static func == (a: IssueStartedDTO, b: IssueStartedDTO) -> Bool { a.workspace.id == b.workspace.id }
}

/// What the Issues page filters by. Sent to the core as it is; the core decides what each part means for each source.
struct IssueFilterState: Equatable {
    var source = "all"          // all | github | linear
    var assignedToMe = true
    var status = "open"         // open | closed | all
    var project: String?
    var query = ""

    var json: [String: Any] {
        var o: [String: Any] = ["source": source, "assignedToMe": assignedToMe, "status": status]
        if let project, !project.isEmpty { o["project"] = project }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { o["query"] = q }
        return o
    }
}

enum IssueLogic {
    /// One calm line and at most one action for a source that is not ready. The core wrote the line; the action is only a label for the button.
    static func action(for s: IssueSourceDTO) -> String? {
        switch s.state {
        case "not-signed-in", "off": return s.source == "linear" ? "Connect Linear" : "Try again"
        case "missing", "offline", "error": return "Try again"
        default: return nil
        }
    }

    static func sourceName(_ s: String) -> String { s == "linear" ? "Linear" : "GitHub" }

    /// "2h ago" style, from the ISO time the tracker gave.
    static func ago(_ iso: String, now: Date = Date()) -> String {
        let f = ISO8601DateFormatter()
        guard let d = f.date(from: iso) else { return "" }
        let s = max(0, Int(now.timeIntervalSince(d)))
        if s < 3600 { return "\(max(1, s / 60))m ago" }
        if s < 86_400 { return "\(s / 3600)h ago" }
        return "\(s / 86_400)d ago"
    }

    /// Only plain github.com and linear.app addresses are opened from an issue; anything else is shown as text.
    static func openable(_ url: String) -> URL? {
        guard let u = URL(string: url), u.scheme == "https", let h = u.host?.lowercased(), h == "github.com" || h == "linear.app" else { return nil }
        return u
    }
}

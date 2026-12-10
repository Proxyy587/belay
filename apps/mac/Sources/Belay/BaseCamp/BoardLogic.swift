import Foundation

// The workspace board's pure rules (B-109): which column a workspace sits in, how cards are ordered, and the words of the bulk
// preview. Foundation only (plus BuddyRunState), so scripts/board-selftest.sh checks them without a window. belayd keeps pins,
// groups and does the bulk work (ADR 0001); this only decides where a card is drawn and what the sheet says.

enum BoardColumn: String, CaseIterable, Equatable {
    case idle, working, needsYou, needsReview, merged

    var title: String {
        switch self {
        case .idle: "Idle"
        case .working: "Working"
        case .needsYou: "Needs you"
        case .needsReview: "Needs review"
        case .merged: "Merged"
        }
    }

    /// What an empty column says, in Belay's quiet voice.
    var empty: String {
        switch self {
        case .idle: "Nothing waiting for a task."
        case .working: "No agent is working right now."
        case .needsYou: "Nothing is asking for you."
        case .needsReview: "No finished work to look at."
        case .merged: "Nothing merged yet."
        }
    }
}

enum BoardLogic {
    /// The column a workspace belongs in; nil for an archived one (it has left the board).
    /// `prState` is the pull request's state as belayd last said it ("open", "merged", "closed") or nil when there is none.
    /// Order matters: a merged pull request wins, then what needs the user, then what is running, then finished work to review.
    static func columnFor(archived: Bool, run: BuddyRunState, prState: String?, changedFiles: Int, ahead: Int) -> BoardColumn? {
        if archived { return nil }
        if prState == "merged" { return .merged }
        switch run {
        case .waiting, .error: return .needsYou
        case .working: return .working
        case .done: return .needsReview
        case .idle, .paused: return changedFiles > 0 || ahead > 0 ? .needsReview : .idle
        }
    }

    struct Card: Equatable {
        let id: String
        let title: String
        let createdAt: Date
    }

    /// Pinned first, then by group name (ungrouped last), then newest first. Stable for equal keys.
    static func ordered(_ cards: [Card], pinned: Set<String>, groups: [String: String]) -> [Card] {
        cards.enumerated().sorted { a, b in
            let pa = pinned.contains(a.element.id), pb = pinned.contains(b.element.id)
            if pa != pb { return pa }
            let ga = groups[a.element.id] ?? "", gb = groups[b.element.id] ?? ""
            if ga != gb {
                if ga.isEmpty != gb.isEmpty { return !ga.isEmpty }
                return ga.localizedCaseInsensitiveCompare(gb) == .orderedAscending
            }
            if a.element.createdAt != b.element.createdAt { return a.element.createdAt > b.element.createdAt }
            return a.offset < b.offset
        }.map(\.element)
    }

    /// The distinct group names in use, alphabetical.
    static func groupNames(_ groups: [String: String]) -> [String] {
        Array(Set(groups.values.filter { !$0.isEmpty })).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// Select or unselect one card.
    static func toggle(_ id: String, in selection: Set<String>) -> Set<String> {
        var s = selection
        if s.contains(id) { s.remove(id) } else { s.insert(id) }
        return s
    }

    /// Every card in a column is selected, or, when they all already are, none of them.
    static func toggleColumn(_ ids: [String], in selection: Set<String>) -> Set<String> {
        let all = Set(ids)
        return !all.isEmpty && all.isSubset(of: selection) ? selection.subtracting(all) : selection.union(all)
    }

    /// Selections only keep workspaces that still exist.
    static func prune(_ selection: Set<String>, existing: Set<String>) -> Set<String> { selection.intersection(existing) }
}

/// One workspace in a bulk preview, as belayd sent it (`workspace.bulk.preview`). Mirrors protocol `BulkItem`.
struct BulkItemDTO: Decodable, Equatable, Identifiable {
    let id: String
    let title: String
    let branch: String
    let local: Bool
    let dirty: Int
    let dirtyFiles: [String]
    let unpushed: Int
    let blocked: String
}

/// A workspace that was left alone, and why. Mirrors protocol `BulkSkip`.
struct BulkSkipDTO: Decodable, Equatable {
    let id: String
    let why: String
}

/// `workspace.board.result`: pins and group names, as belayd keeps them.
struct BoardStateData: Decodable { let pinned: [String]; let groups: [String: String] }
/// `workspace.bulk.preview`: what each workspace stands to lose. Nothing has been changed yet.
struct BulkPreviewData: Decodable, Equatable { let token: String; let action: String; let items: [BulkItemDTO] }
/// `workspace.bulk.result`: what was done and what was left alone.
struct BulkResultData: Decodable, Equatable { let action: String; let done: [String]; let skipped: [BulkSkipDTO] }

enum BulkWords {
    static func verb(_ action: String) -> String { action == "delete" ? "Delete" : "Archive" }

    /// "Archive 3 workspaces", counting only what can go.
    static func confirmLabel(action: String, items: [BulkItemDTO]) -> String {
        let n = items.filter { $0.blocked.isEmpty }.count
        return "\(verb(action)) \(n) workspace\(n == 1 ? "" : "s")"
    }

    static func canConfirm(_ items: [BulkItemDTO]) -> Bool { items.contains { $0.blocked.isEmpty } }

    /// The one line under a title in the preview: what is at stake, or that nothing is.
    static func risk(_ i: BulkItemDTO) -> String {
        if !i.blocked.isEmpty { return i.blocked }
        var parts: [String] = []
        if i.dirty > 0 { parts.append("\(i.dirty) uncommitted file\(i.dirty == 1 ? "" : "s") (kept: it is your own folder)") }
        if i.unpushed > 0 { parts.append("\(i.unpushed) commit\(i.unpushed == 1 ? "" : "s") not on any remote (the branch is kept)") }
        return parts.isEmpty ? "Nothing unsaved" : parts.joined(separator: ", ")
    }

    /// What was done, one sentence.
    static func summary(action: String, done: Int, skipped: Int) -> String {
        let past = action == "delete" ? "Deleted" : "Archived"
        let d = "\(past) \(done) workspace\(done == 1 ? "" : "s")"
        return skipped == 0 ? "\(d)." : "\(d); \(skipped) left alone."
    }

    /// The sentence that says what delete does and does not do.
    static func deleteNote() -> String {
        "Delete removes the workspace and its folder. A branch with commits that are not on a remote is kept, and a folder with uncommitted files is left alone."
    }
}

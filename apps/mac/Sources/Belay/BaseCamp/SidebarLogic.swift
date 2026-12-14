import Foundation

// Pure rules for the Base Camp thread list: what each row says, how the list is grouped and filtered, how the
// arrow keys move, and what the right-click menu offers. No UI and no app types, so the self-test can run it.

enum ThreadPhase: Int, Equatable { case needsYou, working, stopped, done, idle, paused }

struct ThreadItem: Equatable, Identifiable {
    let id: String
    var title: String
    var project: String
    /// The last part of the folder it works in.
    var folder: String
    var phase: ThreadPhase
    /// When it entered this phase, as far as the app has seen; the creation time before that.
    var since: Date
    var pinned = false
    var archived = false
    /// The agent's own name ("claude", "codex", or "" when the app chooses).
    var agent = ""
}

enum SidebarMenuAction: Hashable { case rename, pin, unpin, archive, copyID, openFolder }

enum SidebarLogic {
    /// "now", "14m", "4h", "3d": one unit, no padding.
    static func span(_ s: TimeInterval) -> String {
        let n = max(0, Int(s))
        if n < 60 { return "now" }
        if n < 3600 { return "\(n / 60)m" }
        if n < 86_400 { return "\(n / 3600)h" }
        return "\(n / 86_400)d"
    }

    /// The second line of a live row: what it is doing, and for how long when the length means something.
    static func status(_ t: ThreadItem, now: Date) -> String {
        let age = span(now.timeIntervalSince(t.since))
        switch t.phase {
        case .needsYou: return "needs you"
        case .working: return age == "now" ? "working" : "working \(age)"
        case .stopped: return "stopped"
        case .done: return age == "now" ? "done" : "done \(age)"
        case .idle: return "ready"
        case .paused: return "paused"
        }
    }

    /// What the search box looks at: title, project, folder, agent and the status words.
    static func matches(_ t: ThreadItem, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty { return true }
        let hay = [t.title, t.project, t.folder, t.agent, t.archived ? "settled" : status(t, now: t.since)].joined(separator: " ").lowercased()
        return q.split(separator: " ").allSatisfy { hay.contains($0) }
    }

    static func matchesProject(name: String, path: String, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty || name.lowercased().contains(q) || path.lowercased().contains(q)
    }

    struct Layout: Equatable {
        /// Pinned first, then needs you, working, and the rest, newest first.
        var live: [ThreadItem]
        var settled: [ThreadItem]
        /// How many settled ones the full list holds, and how many "show more" would add.
        var settledTotal: Int
        var settledHidden: Int
    }

    static let settledLimit = 5

    /// Searching shows every match, settled ones included; otherwise settled shows `limit` until asked for more.
    static func layout(_ items: [ThreadItem], query: String, showAllSettled: Bool, limit: Int = settledLimit) -> Layout {
        let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
        let found = items.filter { matches($0, query: query) }
        let live = found.filter { !$0.archived }.sorted { a, b in
            if a.pinned != b.pinned { return a.pinned }
            if a.phase.rawValue != b.phase.rawValue, a.phase.rawValue <= ThreadPhase.working.rawValue || b.phase.rawValue <= ThreadPhase.working.rawValue { return a.phase.rawValue < b.phase.rawValue }
            return a.since > b.since
        }
        let all = found.filter(\.archived).sorted { $0.since > $1.since }
        let show = searching || showAllSettled ? all : Array(all.prefix(limit))
        return Layout(live: live, settled: show, settledTotal: all.count, settledHidden: all.count - show.count)
    }

    /// The order the arrow keys walk: live rows, then settled ones when that group is open.
    static func keyOrder(_ l: Layout, settledOpen: Bool) -> [String] { l.live.map(\.id) + (settledOpen ? l.settled.map(\.id) : []) }

    /// One step up (-1) or down (+1); no current row starts at the first (or last, going up); the ends hold still.
    static func step(_ ids: [String], current: String?, by delta: Int) -> String? {
        guard !ids.isEmpty else { return nil }
        guard let c = current, let i = ids.firstIndex(of: c) else { return delta >= 0 ? ids.first : ids.last }
        return ids[min(max(i + delta, 0), ids.count - 1)]
    }

    /// The highlighted row must still be in the list after the query changes; else the first match.
    static func settle(_ ids: [String], current: String?) -> String? { current.flatMap { ids.contains($0) ? $0 : nil } ?? ids.first }

    static func menu(_ t: ThreadItem, hasFolder: Bool) -> [SidebarMenuAction] {
        var m: [SidebarMenuAction] = [.rename]
        if !t.archived { m.append(t.pinned ? .unpin : .pin) }
        if !t.archived { m.append(.archive) }
        m.append(.copyID)
        if hasFolder { m.append(.openFolder) }
        return m
    }

    static func menuTitle(_ a: SidebarMenuAction) -> String {
        switch a {
        case .rename: "Rename"
        case .pin: "Pin"
        case .unpin: "Unpin"
        case .archive: "Archive"
        case .copyID: "Copy id"
        case .openFolder: "Open folder"
        }
    }

    static func showMoreLabel(_ hidden: Int) -> String { "show \(hidden) more" }

    /// What the empty list says, and what to do about it.
    static func empty(hasProjects: Bool, query: String) -> (title: String, hint: String) {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty { return ("nothing matches", "try a project, a folder or a word from the title") }
        if !hasProjects { return ("no projects yet", "add a folder with the folder button, then start a thread") }
        return ("no threads yet", "start one with the pencil button")
    }

    /// A rename: trimmed, one line, 80 characters; empty or unchanged means no rename.
    static func renamed(_ input: String, old: String) -> String? {
        let one = (input.split(separator: "\n").first.map(String.init) ?? "").trimmingCharacters(in: .whitespaces)
        let t = String(one.prefix(80))
        return t.isEmpty || t == old ? nil : t
    }

    /// The last path component, "~" and slashes ignored.
    static func folderName(_ path: String) -> String { path.split(separator: "/").last.map(String.init) ?? path }
}

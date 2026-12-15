import SwiftUI
import AppKit

// The thread list in the left column: a project chip, the title, then what it is doing and where it lives.
// Rules live in SidebarLogic.swift; this file draws them and talks to the stores.

/// When each thread entered its current phase, as seen by this run of the app. Kept in memory only.
@MainActor final class ThreadClock {
    static let shared = ThreadClock()
    private var seen: [String: (phase: ThreadPhase, at: Date)] = [:]

    /// The first sighting uses the creation time; a change after that uses the moment it was noticed.
    func since(_ id: String, _ phase: ThreadPhase, created: Date) -> Date {
        if let s = seen[id] {
            if s.phase == phase { return s.at }
            seen[id] = (phase, Date()); return Date()
        }
        seen[id] = (phase, created); return created
    }
}

/// Titles typed before belayd could rename a workspace lived on this Mac only. They are handed to belayd once (so every window agrees) and dropped here.
@MainActor enum ThreadTitles {
    private static let key = "belay.threadTitles"
    static var all: [String: String] { UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:] }
    static func migrate(_ workspaces: [WorkspaceEntry], send: (String, String) -> Void) {
        var d = all
        guard !d.isEmpty else { return }
        for (id, title) in d {
            if let w = workspaces.first(where: { $0.id == id }) { if w.title != title { send(id, title) }; d[id] = nil }
            else if workspaces.count > 0 { d[id] = nil }
        }
        UserDefaults.standard.set(d, forKey: key)
    }
}

extension BuddyRunState {
    var phase: ThreadPhase {
        switch self {
        case .waiting: .needsYou
        case .working: .working
        case .error: .stopped
        case .done: .done
        case .idle: .idle
        case .paused: .paused
        }
    }
}

extension CampSidebar {
    /// Every workspace as a plain item, in the app's own order (the layout sorts it).
    func threadItems() -> [ThreadItem] {
        let turns = Dictionary(core.agentLoad.turns.map { ($0.workspaceId, $0) }, uniquingKeysWith: { a, _ in a })
        return work.workspaces.map { w in
            let b = store.buddy(w.buddy).map { store.shown($0) }
            let phase = w.archived ? ThreadPhase.done : (b?.state.phase ?? .idle)
            let p = work.project(w.projectId)
            return ThreadItem(id: w.id, title: w.title, project: p?.name ?? "", folder: SidebarLogic.folderName(w.local ? (p?.path ?? w.path) : w.path),
                              phase: phase, since: w.archived ? w.createdAt : ThreadTurnLogic.since(working: phase == .working, settled: phase == .done || phase == .idle, turn: turns[w.id],
                                                                         fallback: ThreadClock.shared.since(w.id, phase, created: w.createdAt)),
                              pinned: core.boardPinned.contains(w.id), archived: w.archived, agent: b?.provider ?? "")
        }
    }

    func addFolder() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true; p.canChooseFiles = false; p.allowsMultipleSelection = false
        p.prompt = "Add"; p.message = "Choose a project folder"
        if p.runModal() == .OK, let u = p.url { work.addProject(path: u.path) }
    }

    func perform(_ a: SidebarMenuAction, on t: ThreadItem) {
        guard let w = work.workspace(t.id) else { return }
        switch a {
        case .rename: renaming = t.id
        case .pin, .unpin: core.pinWorkspace(t.id, a == .pin)
        case .archive: withAnimation(Tok.hover) { work.archive(t.id) }
        case .copyID:
            NSPasteboard.general.clearContents(); NSPasteboard.general.setString(t.id, forType: .string)
        case .openFolder:
            let path = (w.path as NSString).expandingTildeInPath
            if FileManager.default.fileExists(atPath: path) { NSWorkspace.shared.open(URL(fileURLWithPath: path)) }
        }
    }
}

struct ThreadRow: View {
    let item: ThreadItem
    let project: ProjectEntry?
    let selected: Bool
    let cursor: Bool
    let renaming: Bool
    var stat: (added: Int, removed: Int)? = nil
    let menu: [SidebarMenuAction]
    /// What changed in this workspace, when Settings > Home > "Show +N −N" is on.
    var changes: (additions: Int, deletions: Int)? = nil
    let open: () -> Void
    let act: (SidebarMenuAction) -> Void
    let rename: (String) -> Void
    @State private var hover = false
    @State private var draft = ""
    @FocusState private var editing: Bool

    private var tint: Color {
        switch item.phase {
        case .needsYou: Tok.warning
        case .working: Tok.live
        case .stopped: Tok.danger
        default: Tok.ink3
        }
    }

    var body: some View {
        Button(action: open) {
            HStack(alignment: .center, spacing: 9) {
                if let project { ProjectMark(project: project, size: 22) } else { Color.clear.frame(width: 22, height: 22) }
                VStack(alignment: .leading, spacing: 1) {
                    if renaming {
                        TextField("Title", text: $draft).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                            .focused($editing).onSubmit { rename(draft) }.onExitCommand { rename(item.title) }
                            .onAppear { draft = item.title; editing = true }
                    } else {
                        Text(item.title).font(BC.text(13, item.phase == .needsYou ? .medium : .regular)).foregroundStyle(selected ? Tok.ink : Tok.ink.opacity(0.86)).lineLimit(1).truncationMode(.tail)
                    }
                    HStack(spacing: 5) {
                        if item.phase == .working { ProgressView().controlSize(.mini).scaleEffect(0.7).frame(width: 10, height: 10) }
                        if !item.archived {
                            TimelineView(.everyMinute) { ctx in
                                Text(SidebarLogic.status(item, now: ctx.date)).foregroundStyle(tint)
                            }
                        }
                        if !item.folder.isEmpty { if !item.archived { Text("·").foregroundStyle(Tok.ink3) }; Text(item.folder).foregroundStyle(Tok.ink3).truncationMode(.middle) }
                    }
                    .font(BC.text(11)).lineLimit(1)
                }
                Spacer(minLength: 2)
                if let c = changes, !item.archived {
                    HStack(spacing: 4) {
                        Text("+\(c.additions)").foregroundStyle(BC.add)
                        Text("−\(c.deletions)").foregroundStyle(BC.remove)
                    }.font(BC.text(11, .medium)).lineLimit(1).fixedSize().accessibilityLabel("\(c.additions) added, \(c.deletions) removed")
                }
                if item.pinned { Image(systemName: "pin.fill").font(.system(size: 8)).foregroundStyle(Tok.ink3).accessibilityHidden(true) }
                if let g = glyph { Image(systemName: g).font(.system(size: 10)).foregroundStyle(Tok.ink3).accessibilityHidden(true) }
                if item.archived {
                    TimelineView(.everyMinute) { ctx in Text(SidebarLogic.span(ctx.date.timeIntervalSince(item.since))).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                }
            }
            .padding(.horizontal, 8).frame(height: 44)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(selected ? BC.selected : (hover || cursor) ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .contextMenu {
            ForEach(menu, id: \.self) { a in Button(SidebarLogic.menuTitle(a)) { act(a) } }
        }
        .help("\(item.title)\n\(item.project)")
        .accessibilityLabel("\(item.title), \(item.project), \(SidebarLogic.status(item, now: Date()))")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// A neutral mark for which agent runs it; never a vendor logo.
    private var glyph: String? {
        switch item.agent.lowercased() {
        case "": nil
        case let a where a.contains("claude"): "sparkle"
        case let a where a.contains("codex"): "chevron.left.forwardslash.chevron.right"
        default: "cpu"
        }
    }
}

/// "settled 6" that opens and closes; "show 3 more" under it.
struct SettledHeader: View {
    let count: Int
    let open: Bool
    let toggle: () -> Void
    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                Text("settled").font(BC.text(12, .medium))
                Text("\(count)").font(BC.text(12))
            }
            .foregroundStyle(Tok.ink3).padding(.horizontal, 8).frame(height: 24).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().accessibilityLabel("Settled, \(count) threads, \(open ? "open" : "closed")")
    }
}

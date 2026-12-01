import SwiftUI

// The side of a workspace (Paradev's right sidebar, T3's environment card): where it lives, how to open it, its branch,
// a commit box, its changes with real diffs, and the lineage of buddies this one made. Git runs in belayd; this reads and asks.

enum EnvTab: Hashable { case overview, changes, activity }

struct EnvironmentPanel: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    let workspace: WorkspaceEntry
    let buddy: BuddyEntry
    @Binding var tab: EnvTab
    var openBuddy: (String) -> Void
    var openWorkspace: (String) -> Void = { _ in }
    @State private var committing = false

    private var status: WorkspaceStatusEntry? { work.status(workspace.id) }
    private var children: [BuddyEntry] { store.buddies.filter { $0.madeBy == buddy.id }.map { store.shown($0) } }
    private var changeCount: Int { status?.files.count ?? 0 }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                BCSegmented(items: [(.overview, "Overview"), (.changes, changeCount > 0 ? "Changes \(changeCount)" : "Changes"), (.activity, "Activity")], selection: $tab)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).frame(height: 44)
            switch tab {
            case .overview: overview
            case .changes: ChangesPanel(work: work, workspace: workspace)
            case .activity: ActivityPanel(store: store, work: work, workspace: workspace, openWorkspace: openWorkspace)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Workspace details")
    }

    // MARK: overview

    private var overview: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                VStack(spacing: 0) {
                    row("folder", work.project(workspace.projectId)?.name ?? "Project") {
                        BCIconButton(symbol: "folder", label: "Show in Finder", size: 24) { OpenIn.finder(workspace.path) }
                    }
                    divider
                    EnvMenuRow(symbol: "arrow.up.forward.square", title: "Open in…", items: openItems) { id in
                        switch id {
                        case "finder": OpenIn.finder(workspace.path)
                        case "terminal": OpenIn.terminal(workspace.path)
                        default: if let e = OpenIn.installedEditors.first(where: { $0.name == id }) { AppSettings.shared.preferredEditor = e.name; OpenIn.editor(e.url, path: workspace.path) }
                        }
                    }
                    divider
                    EnvMenuRow(symbol: "terminal", title: "Run your agent here", items: [
                        BCMenuItem(id: "claude", title: "Claude Code", symbol: "terminal"),
                        BCMenuItem(id: "codex", title: "Codex", symbol: "terminal"),
                    ]) { OpenIn.terminal(workspace.path, command: $0) }
                    divider
                    row("arrow.triangle.branch", workspace.branch, sub: "from \(workspace.base)") { EmptyView() }
                    divider
                    Button { withAnimation(Tok.hover) { committing.toggle() } } label: {
                        rowBody("smallcircle.filled.circle", "Commit", trailing: AnyView(Image(systemName: committing ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)))
                    }
                    .buttonStyle(.plain)
                    if committing { CommitBox(work: work, workspace: workspace, files: changeCount).padding(.horizontal, 12).padding(.bottom, 12) }
                    divider
                    Button { withAnimation(Tok.open) { tab = .changes } } label: {
                        rowBody("doc.badge.gearshape", "Changes", trailing: AnyView(totals))
                    }
                    .buttonStyle(.plain)
                }
                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))

                lineage
            }
            .padding(.horizontal, 12).padding(.bottom, 16)
        }
    }

    /// Finder, Terminal, then the editors you have, the last one you used first.
    private var openItems: [BCMenuItem] {
        let pref = AppSettings.shared.preferredEditor
        let editors = OpenIn.installedEditors.sorted { $0.name == pref && $1.name != pref }
        return [BCMenuItem(id: "finder", title: "Finder", symbol: "folder"), BCMenuItem(id: "terminal", title: "Terminal", symbol: "terminal")]
            + (editors.isEmpty ? [] : [.line] + editors.map { BCMenuItem(id: $0.name, title: $0.name, symbol: "chevron.left.forwardslash.chevron.right", detail: $0.name == pref ? "last used" : nil) })
    }

    private var chevron: some View { Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
    private var divider: some View { Rectangle().fill(BC.line).frame(height: 1).padding(.leading, 40) }

    private var totals: some View {
        HStack(spacing: 6) {
            Text("+\(status?.additions ?? 0)").foregroundStyle(BC.add)
            Text("−\(status?.deletions ?? 0)").foregroundStyle(BC.remove)
        }.font(BC.text(12, .medium))
    }

    private func row<T: View>(_ symbol: String, _ title: String, sub: String? = nil, @ViewBuilder trailing: () -> T) -> some View {
        rowBody(symbol, title, sub: sub, trailing: AnyView(trailing()))
    }

    private func rowBody(_ symbol: String, _ title: String, sub: String? = nil, trailing: AnyView) -> some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
            Text(title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
            if let sub { Text(sub).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
            Spacer(minLength: 4)
            trailing
        }
        .padding(.horizontal, 12).frame(height: 36).contentShape(Rectangle())
    }

    // MARK: lineage

    @ViewBuilder private var lineage: some View {
        let working = children.filter { $0.state == .working }.count
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("Lineage").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                Text(children.isEmpty ? "" : working > 0 ? "\(working) running" : "\(children.count)").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 4)
            if children.isEmpty {
                Text("Buddies that \(buddy.name) makes to help appear here, each with its own conversation.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 4).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(children) { c in
                Button { openBuddy(c.id) } label: {
                    HStack(spacing: 10) {
                        BuddyView(id: c.sprite, mood: c.state == .paused ? .sleep : .idle, size: 22, eyeColor: c.state == .working ? Tok.live : nil).frame(width: 24, height: 24)
                        Text(c.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(c.detail.map { bcSentence($0) } ?? c.state.label).font(BC.text(12)).foregroundStyle(c.state == .working ? Tok.live : Tok.ink3).lineLimit(1)
                    }
                    .padding(.horizontal, 8).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain).help("Open \(c.name)").accessibilityLabel("\(c.name), \(c.state.label)")
            }
        }
    }
}

// MARK: - Commit

/// A message and a Commit button. Local only: Belay never pushes from here (pushing is outward and goes through the rope).
struct CommitBox: View {
    @ObservedObject var work: WorkspaceStore
    let workspace: WorkspaceEntry
    let files: Int
    @State private var message = ""

    var body: some View {
        let empty = message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || files == 0
        VStack(alignment: .leading, spacing: 8) {
            TextField(files == 0 ? "Nothing to commit" : "Commit message", text: $message, axis: .vertical)
                .textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(2...5)
                .padding(10).frame(minHeight: 56, alignment: .topLeading)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityLabel("Commit message")
            HStack {
                if let n = work.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
                Spacer(minLength: 0)
                Button { work.commit(workspace.id, message: message); message = "" } label: {
                    Text("Commit\(files > 0 ? " \(files) \(files == 1 ? "file" : "files")" : "")").font(BC.text(12, .medium)).foregroundStyle(BC.frame)
                        .padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                }
                .buttonStyle(.plain).disabled(empty).opacity(empty ? 0.3 : 1)
            }
        }
    }
}

// MARK: - Changes

struct ChangesPanel: View {
    #if DEBUG
    private static let expandFirst = CommandLine.arguments.contains("--changes")
    #endif
    @ObservedObject var work: WorkspaceStore
    let workspace: WorkspaceEntry
    @State private var open: Set<String> = []

    private var status: WorkspaceStatusEntry? { work.status(workspace.id) }

    var body: some View {
        content
            #if DEBUG
            .onAppear { if Self.expandFirst, let f = status?.files.first { open.insert(f.path) } }
            #endif
    }

    private var content: some View {
        VStack(spacing: 0) {
            if let s = status, !s.files.isEmpty {
                HStack(spacing: 8) {
                    Text("+\(s.additions)").foregroundStyle(BC.add)
                    Text("−\(s.deletions)").foregroundStyle(BC.remove)
                    Text("\(s.files.count) \(s.files.count == 1 ? "file" : "files")").foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                }
                .font(BC.text(12, .medium)).padding(.horizontal, 14).padding(.bottom, 8)
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 2) {
                        ForEach(s.files) { f in file(f) }
                    }
                    .padding(.horizontal, 8).padding(.bottom, 8)
                }
                CommitBox(work: work, workspace: workspace, files: s.files.count).padding(12)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text("No changes").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                    Text("Work in this branch's worktree and what changed appears here, with the diff.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    Text(workspace.path).font(BC.mono(11)).foregroundStyle(Tok.ink3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 16).padding(.top, 4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    private func file(_ f: FileChangeEntry) -> some View {
        let isOpen = open.contains(f.path)
        let dir = (f.path as NSString).deletingLastPathComponent
        let name = (f.path as NSString).lastPathComponent
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(Tok.hover) { if isOpen { open.remove(f.path) } else { open.insert(f.path); work.loadDiff(workspace.id) } }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 12)
                    Image(systemName: "doc").font(.system(size: 11)).foregroundStyle(Tok.ink3)
                    (Text(dir.isEmpty ? "" : dir + "/").foregroundStyle(Tok.ink3) + Text(name).foregroundStyle(Tok.ink).fontWeight(.medium))
                        .font(BC.text(12)).lineLimit(1).truncationMode(.head)
                    Spacer(minLength: 4)
                    Text(f.letter).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                    if f.additions > 0 { Text("+\(f.additions)").font(BC.text(11, .medium)).foregroundStyle(BC.add) }
                    if f.deletions > 0 { Text("−\(f.deletions)").font(BC.text(11, .medium)).foregroundStyle(BC.remove) }
                }
                .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if isOpen { DiffFileView(file: work.diffs[workspace.id]?.first { $0.path == f.path }).padding(.bottom, 6) }
        }
    }
}

/// One file's diff, as numbered rows: additions and deletions tinted, a bar beside the added lines (Paradev's Changes pane).
struct DiffFileView: View {
    let file: DiffFile?
    private let limit = 300

    var body: some View {
        if let file, !file.lines.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(file.lines.prefix(limit)) { l in line(l) }
                if file.lines.count > limit {
                    Text("\(file.lines.count - limit) more lines").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(8)
                }
            }
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.frame.opacity(0.6)))
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Diff of \(file.path)")
        } else {
            Text("Loading the diff…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 12).padding(.vertical, 6)
        }
    }

    private func line(_ l: DiffLine) -> some View {
        HStack(alignment: .top, spacing: 0) {
            Rectangle().fill(l.kind == .add ? BC.add : l.kind == .delete ? BC.remove : .clear).frame(width: 2)
            Text(l.old.map(String.init) ?? "").frame(width: 28, alignment: .trailing).foregroundStyle(Tok.ink3)
            Text(l.new.map(String.init) ?? "").frame(width: 28, alignment: .trailing).foregroundStyle(Tok.ink3)
            Text(l.kind == .add ? "+" : l.kind == .delete ? "−" : " ").frame(width: 14).foregroundStyle(l.kind == .add ? BC.add : l.kind == .delete ? BC.remove : Tok.ink3)
            Text(l.text.isEmpty ? " " : l.text).foregroundStyle(l.kind == .hunk || l.kind == .note ? Tok.ink3 : Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(BC.mono(11)).lineLimit(2).truncationMode(.tail)
        .padding(.vertical, 1)
        .background(l.kind == .add ? BC.add.opacity(0.12) : l.kind == .delete ? BC.remove.opacity(0.12) : l.kind == .hunk ? BC.hover : .clear)
    }
}

/// An overview row that opens Belay's menu (not the system's).
private struct EnvMenuRow: View {
    let symbol: String
    let title: String
    let items: [BCMenuItem]
    let pick: (String) -> Void
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    var body: some View {
        Button { host.show(anchor: frame, items: items, trailing: true, minWidth: 200, pick: pick) } label: {
            HStack(spacing: 10) {
                Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                Text(title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: 4)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 12).frame(height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcAnchor($frame)
        .accessibilityLabel(title).accessibilityHint("Opens a list of choices")
    }
}

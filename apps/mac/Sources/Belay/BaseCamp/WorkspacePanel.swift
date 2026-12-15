import SwiftUI

// The side of a workspace (Paradev's right sidebar, T3's environment card): where it lives, how to open it, its branch,
// a commit box, its changes with real diffs, and the lineage of buddies this one made. Git runs in belayd; this reads and asks.

enum EnvTab: Hashable { case overview, changes, git, files, search, checks, activity, runs, terminal, browser }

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
            // Icon-only tabs (the name is each one's tooltip), so the strip is calm and never wider than the panel.
            BCSegmented(items: [(.overview, "sf:square.grid.2x2|Overview"), (.changes, "sf:plus.forwardslash.minus|" + (changeCount > 0 ? "Changes \(changeCount)" : "Changes")), (.git, "sf:arrow.triangle.branch|Git"), (.files, "sf:folder|Files"), (.search, "sf:magnifyingglass|Search"), (.checks, "sf:checklist|Checks"), (.activity, "sf:bolt|Activity"), (.runs, "sf:clock.arrow.circlepath|Runs"), (.terminal, "sf:terminal|Terminal"), (.browser, "sf:globe|Browser")], selection: $tab, pad: 7)
                .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8).frame(height: 44)
            switch tab {
            case .overview: overview
            case .changes: ChangesPanel(work: work, workspace: workspace)
            case .git: GitPanel(work: work, workspace: workspace, showChanges: { withAnimation(Tok.open) { tab = .changes } })
            case .files: FilesPanel(workspace: workspace)
            case .search: SearchPanel(workspace: workspace, openFile: { tab = .files })
            case .checks: ChecksPanel(workspace: workspace, openFile: { tab = .files }, openWorkspace: openWorkspace)
            case .browser: BrowserPanel(workspace: workspace)
            case .activity: ActivityPanel(store: store, work: work, workspace: workspace, openWorkspace: openWorkspace, showTerminal: { id in
                tab = .terminal
                if let id { TerminalSpaces.shared.space(workspace.id).reveal(id) }
            })
            case .runs: ThreadRunsPane(thread: workspace.id)
            case .terminal: TerminalSpaceView(workspace: workspace.id)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .onReceive(NotificationCenter.default.publisher(for: .belayRevealBrowser)) { n in
            // An agent asked for the browser pane (B-094): show the tab so its web view exists and can be driven.
            if (n.object as? String) == workspace.id { tab = .browser }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Workspace details")
    }

    // MARK: overview

    private var overview: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                VStack(spacing: 0) {
                    if CoreLink.shared.issueLink(for: workspace.id) != nil { IssueOriginRow(workspaceId: workspace.id); divider }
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
                    BranchRow(work: work, workspace: workspace)
                    divider
                    Button { withAnimation(Tok.hover) { committing.toggle() } } label: {
                        rowBody("smallcircle.filled.circle", "Commit", trailing: AnyView(Image(systemName: committing ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)))
                    }
                    .buttonStyle(.plain).bcPointer()
                    if committing { CommitBox(work: work, workspace: workspace, files: changeCount).padding(.horizontal, 12).padding(.bottom, 12) }
                    divider
                    Button { withAnimation(Tok.open) { tab = .changes } } label: {
                        rowBody("doc.badge.gearshape", "Changes", trailing: AnyView(totals))
                    }
                    .buttonStyle(.plain).bcPointer()
                }
                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))

                RunScriptRow(work: work, workspace: workspace) { id in
                    tab = .terminal
                    TerminalSpaces.shared.space(workspace.id).reveal(id)
                }

                MetersCard(workspace: workspace.id)

                lineage
            }
            .padding(.horizontal, 12).padding(.bottom, 16)
        }
        // The Run row may be empty (nothing to run), so the questions it needs are asked from here.
        .onAppear { if !work.isDemo { CoreLink.shared.loadScripts(workspace.id); CoreLink.shared.loadTerminals() } }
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
                Text("Crew buddies that \(buddy.name) makes to help appear here, each with its own conversation.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 4).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(children) { c in
                Button { openBuddy(c.id) } label: {
                    HStack(spacing: 10) {
                        BuddyView(id: c.sprite, mood: c.state.mood(detail: c.detail), size: 22).frame(width: 24, height: 24)
                        Text(c.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(c.detail.map { bcSentence($0) } ?? c.state.label).font(BC.text(12)).foregroundStyle(c.state == .working ? Tok.live : Tok.ink3).lineLimit(1)
                    }
                    .padding(.horizontal, 8).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().help("Open \(c.name)").accessibilityLabel("\(c.name), \(c.state.label)")
            }
        }
    }
}

// MARK: - Commit

/// A message and a split Commit button: the main part does what you chose last (Commit, Commit and push, Commit and open PR),
/// the chevron changes it. Committing is local; the push and the pull request that follow are cards you answer (ADR 0005).
/// `onlyStaged`: commits just the ticked files; otherwise everything.
struct CommitBox: View {
    @ObservedObject var work: WorkspaceStore
    let workspace: WorkspaceEntry
    let files: Int
    var onlyStaged = false
    @State private var message = ""
    @State private var suggesting = false
    @AppStorage("commitMode") private var modeRaw = CommitMode.commit.rawValue
    @EnvironmentObject private var host: BCMenuHost
    @State private var chevronFrame: CGRect = .zero

    private var mode: CommitMode { CommitMode.stored(modeRaw) }

    var body: some View {
        let empty = message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || files == 0
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottomTrailing) {
                TextField(files == 0 ? (onlyStaged ? "Tick the files to commit" : "Nothing to commit") : "Commit message", text: $message, axis: .vertical)
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(2...5)
                    .padding(.leading, 10).padding(.trailing, 34).padding(.vertical, 10).frame(minHeight: 56, alignment: .topLeading)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                    .accessibilityLabel("Commit message")
                if files > 0 && !work.isDemo {
                    BCIconButton(symbol: "sparkles", label: "Write a message from the changes", size: 24) { suggest() }
                        .opacity(suggesting ? 0.4 : 1).disabled(suggesting).padding(4)
                }
            }
            HStack {
                if let n = work.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
                Spacer(minLength: 0)
                splitButton(empty: empty)
            }
        }
    }

    private func suggest() {
        suggesting = true
        CoreLink.shared.suggestCommit(workspace.id, onlyStaged: onlyStaged) { text in
            suggesting = false
            if let text { message = text }
        }
    }

    private func splitButton(empty: Bool) -> some View {
        HStack(spacing: 0) {
            Button { work.commit(workspace.id, message: message, onlyStaged: onlyStaged, then: mode.then); message = "" } label: {
                Text(mode.button(files: files)).font(BC.text(12, .medium)).foregroundStyle(BC.frame)
                    .lineLimit(1).padding(.leading, 12).padding(.trailing, 8).frame(height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().disabled(empty)
            Rectangle().fill(BC.frame.opacity(0.25)).frame(width: 1, height: 14)
            Button {
                host.show(anchor: chevronFrame, items: CommitMode.allCases.map { BCMenuItem(id: $0.rawValue, title: $0.title, symbol: $0.symbol, detail: $0.detail, checked: $0 == mode) }, trailing: true, minWidth: 230) { modeRaw = $0 }
            } label: {
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(BC.frame)
                    .frame(width: 26, height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().bcAnchor($chevronFrame)
            .accessibilityLabel("Choose what Commit does").accessibilityHint("Commit, commit and push, or commit and open a pull request")
        }
        .background(Capsule().fill(Tok.ink)).clipShape(Capsule())
        .opacity(empty ? 0.3 : 1)
        .animation(Tok.hover, value: modeRaw)
    }
}

// MARK: - Changes

struct ChangesPanel: View {
    #if DEBUG
    private static let expandFirst = CommandLine.arguments.contains("--changes")
    #endif
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    let workspace: WorkspaceEntry
    @State private var open: Set<String> = []

    private var status: WorkspaceStatusEntry? { work.status(workspace.id) }
    private var comments: [ReviewCommentEntry] { core.reviews[workspace.id] ?? [] }

    var body: some View {
        content
            .onAppear {
                #if DEBUG
                if Self.expandFirst, let f = status?.files.first { open.insert(f.path) }
                #endif
                // The pull request is polled only while this pane is on screen.
                if !work.isDemo { core.watchPR(workspace.id, open: true); core.listReview(workspace.id); core.listPRWatches() }
            }
            .onDisappear { if !work.isDemo { core.watchPR(workspace.id, open: false) } }
    }

    private enum ChangesSource { case working, commits }
    @State private var source = ChangesSource.working
    @ObservedObject private var diffPrefs = DiffViewPrefs.shared

    private var content: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                sourcePill("Working tree", .working)
                sourcePill("Commits", .commits)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.bottom, 6)
            DiffToolbar(files: work.diffs[workspace.id] ?? []).padding(.horizontal, 12).padding(.bottom, 8)
            if source == .commits { CommitsList(core: core, workspace: workspace) } else { workingContent }
        }
    }

    private func sourcePill(_ title: String, _ s: ChangesSource) -> some View {
        Button { withAnimation(Tok.hover) { source = s } } label: {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(source == s ? Tok.ink : Tok.ink3)
                .padding(.horizontal, 10).frame(height: 26)
                .background(Capsule().fill(source == s ? BC.selected : .clear)).contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer().accessibilityAddTraits(source == s ? .isSelected : [])
    }

    private var workingContent: some View {
        VStack(spacing: 0) {
            if let s = status, !s.files.isEmpty {
                let staged = s.files.filter(\.staged)
                HStack(spacing: 8) {
                    Text("+\(s.additions)").foregroundStyle(BC.add)
                    Text("−\(s.deletions)").foregroundStyle(BC.remove)
                    Text("\(s.files.count) \(s.files.count == 1 ? "file" : "files")").foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                    Button {
                        let all = staged.count == s.files.count
                        core.stageFiles(workspace.id, paths: (all ? s.files : s.files.filter { !$0.staged || $0.unstaged }).map(\.path), staged: !all)
                    } label: {
                        Text(staged.count == s.files.count ? "Unstage all" : "Stage all").foregroundStyle(Tok.ink2)
                    }
                    .buttonStyle(.plain).bcPointer()
                }
                .font(BC.text(12, .medium)).padding(.horizontal, 14).padding(.bottom, 8)
                ScrollViewReader { proxy in
                    ScrollView(.vertical, showsIndicators: false) {
                        LazyVStack(alignment: .leading, spacing: 2) {
                            ForEach(s.files) { f in file(f).id(f.path) }
                        }
                        .padding(.horizontal, 8).padding(.bottom, 8)
                        ReviewList(core: core, workspace: workspace).padding(.horizontal, 8).padding(.bottom, 8)
                    }
                    // Find in the diff: open the file the match is in, then bring the line into view.
                    .onChange(of: diffPrefs.current) { _, m in
                        guard let m else { return }
                        open.insert(m.path)
                        withAnimation(Tok.hover) { proxy.scrollTo(m.path, anchor: .top) }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { withAnimation(Tok.hover) { proxy.scrollTo(m.anchor, anchor: .center) } }
                    }
                    .onChange(of: diffPrefs.query) { _, q in if !q.isEmpty { work.loadDiff(workspace.id) } }
                }
                VStack(spacing: 12) {
                    CommitBox(work: work, workspace: workspace, files: staged.count, onlyStaged: true)
                    GitActionsRow(core: core, workspace: workspace, ahead: s.ahead)
                }
                .padding(12)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("No changes").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                            Text(PlainWords.t("Work in this branch's worktree and what changed appears here, with the diff.")).font(BC.text(12)).foregroundStyle(Tok.ink3)
                            Text(workspace.path).font(BC.mono(11)).foregroundStyle(Tok.ink3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        }
                        ReviewList(core: core, workspace: workspace)
                        // Committed work still needs pushing, a pull request and a merge.
                        if !work.isDemo { GitActionsRow(core: core, workspace: workspace, ahead: status?.ahead ?? 0) }
                    }
                    .padding(.horizontal, 16).padding(.top, 4)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    private func file(_ f: FileChangeEntry) -> some View {
        let isOpen = open.contains(f.path)
        let dir = (f.path as NSString).deletingLastPathComponent
        let name = (f.path as NSString).lastPathComponent
        let partial = f.staged && f.unstaged
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Button { core.stageFiles(workspace.id, paths: [f.path], staged: !f.staged || partial) } label: {
                    Image(systemName: partial ? "minus.square.fill" : f.staged ? "checkmark.square.fill" : "square")
                        .font(.system(size: 13)).foregroundStyle(f.staged ? Tok.ink : Tok.ink3)
                        .frame(width: 26, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().help(f.staged && !partial ? "Unstage" : "Stage")
                .accessibilityLabel("\(name), \(partial ? "partly staged" : f.staged ? "staged" : "not staged")")
                Button {
                    withAnimation(Tok.hover) { if isOpen { open.remove(f.path) } else { open.insert(f.path); work.loadDiff(workspace.id) } }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 12)
                        (Text(dir.isEmpty ? "" : dir + "/").foregroundStyle(Tok.ink3) + Text(name).foregroundStyle(Tok.ink).fontWeight(.medium))
                            .font(BC.text(12)).lineLimit(1).truncationMode(.head)
                        Spacer(minLength: 4)
                        let n = GitFlowLogic.openCount(comments.filter { $0.path == f.path })
                        if n > 0 { Text("\(n)").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).accessibilityLabel("\(n) open comments") }
                        Text(f.letter).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                        if f.additions > 0 { Text("+\(f.additions)").font(BC.text(11, .medium)).foregroundStyle(BC.add) }
                        if f.deletions > 0 { Text("−\(f.deletions)").font(BC.text(11, .medium)).foregroundStyle(BC.remove) }
                    }
                    .padding(.trailing, 8).frame(height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
            }
            if isOpen {
                DiffFileView(file: work.diffs[workspace.id]?.first { $0.path == f.path }, review: work.isDemo ? nil : DiffReview(
                    comments: comments.filter { $0.path == f.path },
                    add: { line, side, text, lineText in core.addReviewComment(workspace.id, path: f.path, line: line, side: side, text: text, lineText: lineText) },
                    resolve: { c in core.updateReviewComment(workspace.id, commentId: c.id, resolved: !c.resolved) },
                    delete: { c in core.deleteReviewComment(workspace.id, commentId: c.id) }
                )).padding(.bottom, 6)
            }
        }
    }
}

/// One file's diff, as numbered rows: additions and deletions tinted, a bar beside the added lines (Paradev's Changes pane).
struct DiffFileView: View {
    let file: DiffFile?
    var review: DiffReview? = nil
    private let baseLimit = 300
    @State private var composing: Int?
    @State private var hovered: Int?
    @ObservedObject private var prefs = DiffViewPrefs.shared

    /// Long diffs show their first lines; a find match further down widens the window so it can be reached.
    private func limit(_ file: DiffFile) -> Int {
        guard let c = prefs.current, c.path == file.path, let i = file.lines.firstIndex(where: { $0.id == c.id }) else { return baseLimit }
        return max(baseLimit, i + 60)
    }

    var body: some View {
        if let file, !file.lines.isEmpty {
            let limit = limit(file)
            VStack(alignment: .leading, spacing: 0) {
                if prefs.split {
                    ForEach(DiffLogic.splitRows(Array(file.lines.prefix(limit)))) { r in splitRow(r, file) }
                } else {
                    ForEach(file.lines.prefix(limit)) { l in row(l, file).id("\(file.path)#\(l.id)") }
                }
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

    /// The line a comment attaches to: the new number, or the old one for a deleted line. Hunk headers and notes take none.
    private func anchor(_ l: DiffLine) -> (line: Int, side: String)? {
        switch l.kind {
        case .delete: return l.old.map { ($0, "old") }
        case .add, .context: return l.new.map { ($0, "new") }
        default: return nil
        }
    }

    @ViewBuilder private func row(_ l: DiffLine, _ file: DiffFile) -> some View {
        let a = review == nil ? nil : anchor(l)
        VStack(alignment: .leading, spacing: 0) {
            line(l, commentable: a != nil, path: file.path)
            commentBlock(l, a, file)
        }
    }

    @ViewBuilder private func commentBlock(_ l: DiffLine, _ a: (line: Int, side: String)?, _ file: DiffFile) -> some View {
        if let a, let review {
            ForEach(GitFlowLogic.comments(review.comments, path: file.path, line: a.line, side: a.side)) { c in InlineComment(comment: c, review: review) }
            if composing == l.id {
                CommentComposer { text in
                    composing = nil
                    if let text { review.add(a.line, a.side, text, l.text) }
                }
            }
        }
    }

    /// Side by side: removed lines on the left, the lines that replaced them on the right. Comments open under the row, full width.
    @ViewBuilder private func splitRow(_ r: SplitRow, _ file: DiffFile) -> some View {
        if let s = r.span {
            line(s, commentable: false, path: file.path).id("\(file.path)#\(s.id)")
        } else {
            // A context line is commented on its new side only.
            let target = r.right ?? r.left
            let a = review == nil ? nil : target.flatMap { anchor($0) }
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 1) {
                    half(r.left, file, side: .left, commentable: review != nil && r.left?.kind == .delete)
                    half(r.right, file, side: .right, commentable: review != nil && r.right != nil)
                }
                if let target { commentBlock(target, a, file) }
            }
            .id("\(file.path)#\((r.right ?? r.left)?.id ?? 0)")
        }
    }

    private enum Side { case left, right }

    private func half(_ l: DiffLine?, _ file: DiffFile, side: Side, commentable: Bool) -> some View {
        HStack(alignment: .top, spacing: 0) {
            Rectangle().fill(l?.kind == .add ? BC.add : l?.kind == .delete ? BC.remove : .clear).frame(width: 2)
            if let l {
                Button { composing = composing == l.id ? nil : l.id } label: {
                    Text((side == .left ? l.old : l.new).map(String.init) ?? "").frame(width: 34, alignment: .trailing).foregroundStyle(commentable && hovered == l.id ? Tok.ink : Tok.ink3).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().disabled(!commentable)
                .help(commentable ? "Comment on this line" : "")
                .accessibilityLabel(commentable ? "Comment on line \((side == .left ? l.old : l.new) ?? 0)" : "").accessibilityHidden(!commentable)
                Text(l.kind == .add ? "+" : l.kind == .delete ? "−" : " ").frame(width: 14).foregroundStyle(l.kind == .add ? BC.add : l.kind == .delete ? BC.remove : Tok.ink3)
                diffText(l.text, query: prefs.query).foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .font(BC.mono(11)).lineLimit(2).truncationMode(.tail)
        .padding(.vertical, 1)
        .background(rowTint(l, file.path))
        .onHover { inside in if commentable, let l { hovered = inside ? l.id : (hovered == l.id ? nil : hovered) } }
    }

    /// The tint behind a changed line; the find match you are on gets a stronger one.
    private func rowTint(_ l: DiffLine?, _ path: String) -> Color {
        guard let l else { return BC.hover.opacity(0.5) }
        if let c = prefs.current, c.path == path, c.id == l.id { return Tok.warning.opacity(0.22) }
        return l.kind == .add ? BC.add.opacity(0.12) : l.kind == .delete ? BC.remove.opacity(0.12) : l.kind == .hunk ? BC.hover : .clear
    }

    private func line(_ l: DiffLine, commentable: Bool, path: String) -> some View {
        HStack(alignment: .top, spacing: 0) {
            Rectangle().fill(l.kind == .add ? BC.add : l.kind == .delete ? BC.remove : .clear).frame(width: 2)
            // The gutter: click a line's numbers to comment on it.
            Button { composing = composing == l.id ? nil : l.id } label: {
                HStack(spacing: 0) {
                    Text(l.old.map(String.init) ?? "").frame(width: 28, alignment: .trailing).foregroundStyle(Tok.ink3)
                    Text(commentable && hovered == l.id ? "+" : (l.new.map(String.init) ?? "")).frame(width: 28, alignment: .trailing).foregroundStyle(commentable && hovered == l.id ? Tok.ink : Tok.ink3)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().disabled(!commentable)
            .help(commentable ? "Comment on this line" : "")
            .accessibilityLabel(commentable ? "Comment on line \(l.new ?? l.old ?? 0)" : "")
            .accessibilityHidden(!commentable)
            Text(l.kind == .add ? "+" : l.kind == .delete ? "−" : " ").frame(width: 14).foregroundStyle(l.kind == .add ? BC.add : l.kind == .delete ? BC.remove : Tok.ink3)
            diffText(l.text, query: l.kind == .hunk ? "" : prefs.query).foregroundStyle(l.kind == .hunk || l.kind == .note ? Tok.ink3 : Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(BC.mono(11)).lineLimit(2).truncationMode(.tail)
        .padding(.vertical, 1)
        .background(rowTint(l, path))
        .onHover { inside in if commentable { hovered = inside ? l.id : (hovered == l.id ? nil : hovered) } }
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
        .buttonStyle(.plain).bcPointer().bcAnchor($frame)
        .accessibilityLabel(title).accessibilityHint("Opens a list of choices")
    }
}

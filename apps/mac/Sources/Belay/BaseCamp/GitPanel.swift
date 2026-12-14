import SwiftUI

// The Git tab and the branch picker (T-44): where this workspace stands (branch, ahead and behind), its changes with a stage tick each,
// pull and push, the pull request, and the recent history. belayd runs git and refuses in plain words; nothing outward runs from a
// press alone: a push or a pull request is a card you answer (ADR 0005). Pull only fast-forwards.

/// The branch row: the current branch, a menu of the local ones, and New branch / Rename.
struct BranchRow: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    let workspace: WorkspaceEntry
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    private enum Edit { case create, rename }
    @State private var edit: Edit?
    @State private var name = ""
    @FocusState private var focused: Bool

    private var current: String { work.status(workspace.id)?.branch ?? workspace.branch }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                HStack(spacing: 10) {
                    Image(systemName: "arrow.triangle.branch").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                    Text(BranchLogic.label(current: current)).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                    Text("from \(workspace.base)").font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
                }
                .padding(.horizontal, 12).frame(height: 36).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().bcAnchor($frame)
            .accessibilityLabel("Branch \(BranchLogic.label(current: current))").accessibilityHint("Opens the list of branches")
            if let edit {
                VStack(alignment: .leading, spacing: 8) {
                    TextField(edit == .create ? "New branch name" : "New name for this branch", text: $name)
                        .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).focused($focused)
                        .padding(.horizontal, 10).frame(height: 32)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                        .onSubmit(submit).onExitCommand { self.edit = nil }
                        .accessibilityLabel(edit == .create ? "New branch name" : "New name for this branch")
                    if edit == .create { Text("Starts from where you are now. Uncommitted changes come with you.").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                    HStack(spacing: 8) {
                        Spacer(minLength: 0)
                        GitPill(title: "Cancel") { self.edit = nil }
                        GitPill(title: edit == .create ? "Create" : "Rename", primary: true, enabled: BranchLogic.nameProblem(name) == nil, action: submit)
                    }
                }
                .padding(.horizontal, 12).padding(.bottom, 12)
                .onAppear { focused = true }
            }
            if let why = core.branchProblem[workspace.id] {
                HStack(alignment: .top, spacing: 8) {
                    Text(why).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button { core.clearBranchProblem(workspace.id) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Dismiss")
                }
                .padding(.horizontal, 12).padding(.bottom, 10)
            }
        }
        .animation(Tok.hover, value: edit == nil)
    }

    private func open() {
        if work.isDemo { return }
        core.clearBranchProblem(workspace.id)
        core.loadBranches(workspace.id) { present() }
    }

    private func present() {
        let all = core.workspaceBranches[workspace.id]?.branches ?? []
        let shown = BranchLogic.shown(all)
        var items: [BCMenuItem] = [BCMenuItem(id: "h", title: "Branches", header: true)]
        items += shown.rows.map { BCMenuItem(id: "b:\($0.name)", title: $0.name, checked: $0.current) }
        if shown.hidden > 0 { items.append(BCMenuItem(id: "more", title: "\(shown.hidden) more not shown", header: true)) }
        items += [.line, BCMenuItem(id: "new", title: "New branch…", symbol: "plus")]
        if BranchLogic.canRename(current: current) { items.append(BCMenuItem(id: "rename", title: "Rename this branch…", symbol: "pencil")) }
        host.show(anchor: frame, items: items, trailing: true, minWidth: 240) { id in
            switch id {
            case "new": name = ""; withAnimation(Tok.hover) { edit = .create }
            case "rename": name = current; withAnimation(Tok.hover) { edit = .rename }
            default:
                guard id.hasPrefix("b:") else { return }
                let b = String(id.dropFirst(2))
                if b != current { core.changeBranch(workspace.id, "switch", name: b) }
            }
        }
    }

    private func submit() {
        guard let e = edit, BranchLogic.nameProblem(name) == nil else { return }
        core.changeBranch(workspace.id, e == .create ? "create" : "rename", name: name.trimmingCharacters(in: .whitespaces)) { ok in
            if ok { withAnimation(Tok.hover) { edit = nil }; name = "" }
        }
    }
}

// MARK: - Git tab

struct GitPanel: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    let workspace: WorkspaceEntry
    var showChanges: () -> Void
    @State private var showAll = false

    private var status: WorkspaceStatusEntry? { work.status(workspace.id) }
    private var log: LogEntry? { core.workspaceLog[workspace.id] }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 16) {
                header
                changes
                if !work.isDemo { GitActionsRow(core: core, workspace: workspace, ahead: status?.ahead ?? 0).padding(.horizontal, 4) }
                history
            }
            .padding(.horizontal, 12).padding(.bottom, 16)
        }
        .onAppear {
            work.refreshStatus(workspace.id)
            if !work.isDemo { core.loadLog(workspace.id); core.watchPR(workspace.id, open: true); core.listReview(workspace.id) }
        }
        .onDisappear { if !work.isDemo { core.watchPR(workspace.id, open: false) } }
        .onChange(of: status?.head) { _, _ in if !work.isDemo { core.loadLog(workspace.id) } }
        .accessibilityElement(children: .contain).accessibilityLabel("Git")
    }

    // MARK: where it stands

    private var header: some View {
        let ahead = status?.ahead ?? 0, behind = status?.behind ?? 0
        return VStack(alignment: .leading, spacing: 0) {
            BranchRow(work: work, workspace: workspace)
            Rectangle().fill(BC.line).frame(height: 1).padding(.leading, 40)
            HStack(spacing: 10) {
                Image(systemName: "arrow.up.arrow.down").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                let sync = GitWords.sync(ahead: ahead, behind: behind)
                Text(sync.isEmpty ? "In step" : sync).font(BC.text(13)).foregroundStyle(Tok.ink)
                    .help(GitWords.syncSpoken(ahead: ahead, behind: behind)).accessibilityLabel(GitWords.syncSpoken(ahead: ahead, behind: behind))
                if let up = log?.upstream { Text(up).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle) }
                else if log != nil { Text("not on a remote yet").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                Spacer(minLength: 4)
                GitPill(title: core.pulling.contains(workspace.id) ? "Pulling…" : "Pull", enabled: !core.pulling.contains(workspace.id) && !work.isDemo) { core.pullWorkspace(workspace.id) }
                    .help("Fast-forward from the remote. Never merges.").accessibilityLabel("Pull")
            }
            .padding(.horizontal, 12).frame(height: 40)
            if let n = core.pullNote[workspace.id] {
                HStack(alignment: .top, spacing: 8) {
                    Text(n.text).font(BC.text(12)).foregroundStyle(n.ok ? Tok.ink2 : Tok.warning).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button { core.clearPullNote(workspace.id) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Dismiss")
                }
                .padding(.horizontal, 12).padding(.bottom, 10)
            }
        }
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }

    // MARK: changes, with a stage tick each

    @ViewBuilder private var changes: some View {
        let files = status?.files ?? []
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("Changes").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                if !files.isEmpty {
                    Text("+\(status?.additions ?? 0)").font(BC.text(12, .medium)).foregroundStyle(BC.add)
                    Text("−\(status?.deletions ?? 0)").font(BC.text(12, .medium)).foregroundStyle(BC.remove)
                }
                Spacer(minLength: 0)
                if !files.isEmpty {
                    Button(action: showChanges) { Text("Review").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2) }
                        .buttonStyle(.plain).bcPointer().help("See the diffs").accessibilityLabel("Review the changes")
                }
            }
            .padding(.horizontal, 4)
            if files.isEmpty {
                Text("Nothing has changed since the last commit.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 4)
            } else {
                VStack(spacing: 0) {
                    ForEach(files.prefix(12)) { f in fileRow(f) }
                    if files.count > 12 {
                        Button(action: showChanges) { Text("\(files.count - 12) more").font(BC.text(12)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12).frame(height: 28) }.buttonStyle(.plain).bcPointer()
                    }
                }
                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                CommitBox(work: work, workspace: workspace, files: files.filter(\.staged).count, onlyStaged: true)
            }
        }
    }

    private func fileRow(_ f: FileChangeEntry) -> some View {
        let partial = f.staged && f.unstaged
        let name = (f.path as NSString).lastPathComponent
        return HStack(spacing: 4) {
            Button { CoreLink.shared.stageFiles(workspace.id, paths: [f.path], staged: !f.staged || partial) } label: {
                Image(systemName: partial ? "minus.square.fill" : f.staged ? "checkmark.square.fill" : "square")
                    .font(.system(size: 13)).foregroundStyle(f.staged ? Tok.ink : Tok.ink3).frame(width: 28, height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer().help(f.staged && !partial ? "Unstage" : "Stage")
            .accessibilityLabel("\(name), \(partial ? "partly staged" : f.staged ? "staged" : "not staged")")
            Text(name).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 4)
            Text(f.letter).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
        }
        .padding(.trailing, 12).frame(height: 30)
    }

    // MARK: history

    @ViewBuilder private var history: some View {
        let commits = log?.commits ?? []
        VStack(alignment: .leading, spacing: 4) {
            Text("History").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 4).padding(.bottom, 2)
            if log == nil { Text("Loading…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 4) }
            else if commits.isEmpty { Text("No commits yet.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 4) }
            ForEach(commits.prefix(showAll ? 50 : 12)) { c in
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.subject).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.tail)
                    HStack(spacing: 6) {
                        Text(String(c.sha.prefix(7))).font(BC.mono(11)).foregroundStyle(Tok.ink3)
                        Text("\(c.author) · \(GitWords.ago(c.at))").font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                        if let note = GitWords.pushedNote(c.pushed) { Text(note).font(BC.text(11, .medium)).foregroundStyle(Tok.warning) }
                    }
                }
                .padding(.horizontal, 4).padding(.vertical, 5).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
            if commits.count > 12 && !showAll {
                Button { withAnimation(Tok.hover) { showAll = true } } label: { Text("Show \(commits.count - 12) more").font(BC.text(12)).foregroundStyle(Tok.ink2) }
                    .buttonStyle(.plain).bcPointer().padding(.horizontal, 4).padding(.top, 4)
            }
        }
    }
}

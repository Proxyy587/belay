import SwiftUI

// The "Changes" row under an agent turn in a workspace chat, and the diff it opens. Click a line to comment; the comments go to the
// Crew buddy as one message. belayd records the diffs and sends the message (core/WORKSPACES.md, turn.diff.* and workspace.review.*).

/// What this turn changed, one quiet row per file: "Edited tickets.md +1 −1 ›", with Undo at the right. A row opens the diff; Undo puts
/// that one file back, and only when it is exactly as the turn left it (belayd decides and says why when not). Many files fold into "N more".
struct TurnChangesRow: View {
    @ObservedObject var core: CoreLink
    let workspaceId: String
    let turn: TurnDiffEntry
    let working: Bool
    @State private var open = false

    var body: some View {
        let r = TurnDiffLogic.rows(turn)
        VStack(alignment: .leading, spacing: 2) {
            ForEach(r.shown) { f in ChangeFileRow(core: core, workspaceId: workspaceId, turn: turn, file: f) { open = true } }
            if r.more > 0 {
                MoreFilesRow(count: r.more, comments: TurnDiffLogic.comments(core.reviews[workspaceId] ?? [], turnId: turn.turnId).filter { !$0.resolved }.count) { open = true }
            }
        }
        .padding(.leading, 6)
        .accessibilityElement(children: .contain)
        .sheet(isPresented: $open) { TurnDiffSheet(core: core, workspaceId: workspaceId, turn: turn, working: working, close: { open = false }) }
    }
}

private struct ChangeFileRow: View {
    @ObservedObject var core: CoreLink
    let workspaceId: String
    let turn: TurnDiffEntry
    let file: TurnDiffFileEntry
    let openDiff: () -> Void
    @State private var hover = false
    @State private var undoHover = false

    private var key: String { turn.turnId + "/" + file.path }
    private var busy: Bool { core.undoing.contains(key) }
    private var note: String? { core.undoNotes[key] }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Button(action: openDiff) {
                    HStack(spacing: 8) {
                        Image(systemName: "doc.text").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                        Text(TurnDiffLogic.rowTitle(file)).font(BC.text(12, .medium)).foregroundStyle(file.undone == true ? Tok.ink3 : Tok.ink2)
                            .lineLimit(1).truncationMode(.middle).strikethrough(file.undone == true, color: Tok.ink3)
                        if !file.binary && file.undone != true {
                            Text("+\(file.added)").font(BC.text(12, .medium)).foregroundStyle(BC.add).fixedSize()
                            Text("−\(file.removed)").font(BC.text(12, .medium)).foregroundStyle(BC.remove).fixedSize()
                        }
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8).frame(height: 28)
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : BC.card))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
                .onHover { hover = $0 }
                .help(file.path)
                .accessibilityLabel("\(TurnDiffLogic.rowTitle(file)), \(file.added) added, \(file.removed) removed")
                .accessibilityHint("Opens the changes from this turn")
                if TurnDiffLogic.canUndo(file) {
                    Button { core.undoTurnFile(workspaceId, turnId: turn.turnId, path: file.path) } label: {
                        Text(busy ? "Undoing" : "Undo").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                            .padding(.horizontal, 10).frame(height: 28)
                            .background(Capsule().fill(undoHover ? BC.hover : BC.card)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer().disabled(busy)
                    .onHover { undoHover = $0 }
                    .accessibilityLabel("Undo \(TurnDiffLogic.fileName(file.path))")
                    .accessibilityHint("Puts this file back as it was before this turn, only if you have not changed it since")
                } else if file.undone == true {
                    Text("Put back").font(BC.text(12)).foregroundStyle(Tok.ink3).frame(width: 58, height: 28)
                }
            }
            if let note {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(note.prefix(1).uppercased() + note.dropFirst() + ".").font(BC.text(11)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
                    Button("Dismiss") { core.clearUndoNote(key) }.buttonStyle(.plain).bcPointer().font(BC.text(11)).foregroundStyle(Tok.ink3)
                }
                .padding(.leading, 30)
            }
        }
        .animation(Tok.hover, value: file.undone)
    }
}

private struct MoreFilesRow: View {
    let count: Int
    let comments: Int
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "doc.on.doc").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                Text("\(count) more \(count == 1 ? "file" : "files")").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                if comments > 0 { Text("\(comments) \(comments == 1 ? "comment" : "comments")").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : BC.card))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().onHover { hover = $0 }
        .accessibilityLabel("\(count) more changed files").accessibilityHint("Opens the changes from this turn")
    }
}

/// A turn's files with real diffs. Clicking a line's numbers opens a comment box; "Send" sends every open comment in the workspace.
struct TurnDiffSheet: View {
    @ObservedObject var core: CoreLink
    let workspaceId: String
    let turn: TurnDiffEntry
    let working: Bool
    let close: () -> Void
    @State private var openFiles: Set<String> = []
    @State private var notice: String?
    @ObservedObject private var diffPrefs = DiffViewPrefs.shared

    private var all: [ReviewCommentEntry] { core.reviews[workspaceId] ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(TurnDiffLogic.title(turn)).font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
                    if !turn.prompt.isEmpty { Text(turn.prompt).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(2) }
                }
                Spacer(minLength: 0)
                Text("+\(turn.added)").foregroundStyle(BC.add)
                Text("−\(turn.removed)").foregroundStyle(BC.remove)
                GitPill(title: "Close") { close() }
            }
            .font(BC.text(12, .medium)).padding(16)
            DiffToolbar(files: core.turnPatches[turn.turnId] ?? []).padding(.horizontal, 16).padding(.bottom, 8)
            ScrollViewReader { proxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(turn.files) { f in fileBlock(f).id(f.path) }
                        if turn.truncated { Text("This turn changed more than can be shown here. The rest is in the workspace's Changes.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(8) }
                    }
                    .padding(.horizontal, 12).padding(.bottom, 12)
                }
                .onChange(of: diffPrefs.current) { _, m in
                    guard let m else { return }
                    openFiles.insert(m.path)
                    withAnimation(Tok.hover) { proxy.scrollTo(m.path, anchor: .top) }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { withAnimation(Tok.hover) { proxy.scrollTo(m.anchor, anchor: .center) } }
                }
            }
            footer
        }
        .frame(minWidth: 640, idealWidth: 760, minHeight: 440, idealHeight: 580)
        .background(BC.frame)
        .onAppear {
            core.loadTurnPatch(workspaceId, turnId: turn.turnId)
            if let f = turn.files.first, turn.files.count == 1 { openFiles.insert(f.path) }
        }
    }

    private func fileBlock(_ f: TurnDiffFileEntry) -> some View {
        let isOpen = openFiles.contains(f.path)
        let dir = (f.path as NSString).deletingLastPathComponent
        let name = (f.path as NSString).lastPathComponent
        let mine = all.filter { $0.path == f.path && $0.turnId == turn.turnId }
        return VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(Tok.hover) { if isOpen { openFiles.remove(f.path) } else { openFiles.insert(f.path) } } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 12)
                    (Text(dir.isEmpty ? "" : dir + "/").foregroundStyle(Tok.ink3) + Text(name).foregroundStyle(Tok.ink).fontWeight(.medium))
                        .font(BC.text(12)).lineLimit(1).truncationMode(.head)
                    Spacer(minLength: 4)
                    let n = GitFlowLogic.openCount(mine)
                    if n > 0 { Text("\(n)").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).accessibilityLabel("\(n) open comments") }
                    if f.binary { Text("binary").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                    else {
                        if f.added > 0 { Text("+\(f.added)").font(BC.text(11, .medium)).foregroundStyle(BC.add) }
                        if f.removed > 0 { Text("−\(f.removed)").font(BC.text(11, .medium)).foregroundStyle(BC.remove) }
                    }
                }
                .padding(.horizontal, 8).frame(height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            if isOpen {
                if f.binary {
                    Text("A binary file changed.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 12).padding(.vertical, 6)
                } else {
                    DiffFileView(file: core.turnPatches[turn.turnId]?.first { $0.path == f.path }, review: DiffReview(
                        comments: mine,
                        add: { line, side, text, lineText in core.addReviewComment(workspaceId, path: f.path, line: line, side: side, text: text, lineText: lineText, turnId: turn.turnId) },
                        resolve: { c in core.updateReviewComment(workspaceId, commentId: c.id, resolved: !c.resolved) },
                        delete: { c in core.deleteReviewComment(workspaceId, commentId: c.id) }
                    )).padding(.bottom, 6)
                }
            }
        }
    }

    private var footer: some View {
        let open = GitFlowLogic.openCount(all)
        return HStack(spacing: 10) {
            Text(core.reviewNotice[workspaceId] ?? notice ?? "Click a line's number to leave a comment.")
                .font(BC.text(12)).foregroundStyle(notice == nil ? Tok.ink3 : Tok.warning).lineLimit(2)
            Spacer(minLength: 0)
            GitPill(title: TurnDiffLogic.sendLabel(open: open, working: working), primary: true, enabled: open > 0) {
                guard let pick = AgentPrefs.shared.resolved(thread: workspaceId), pick.canChat else { notice = "Pick a Crew buddy's agent under the chat box first."; return }
                notice = nil
                core.clearReviewNotice(workspaceId)
                core.sendReview(workspaceId, pick: pick)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(BC.card)
    }
}

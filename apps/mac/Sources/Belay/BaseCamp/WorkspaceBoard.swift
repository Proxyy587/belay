import SwiftUI

// The workspace board (B-109): every workspace as a card in one of five columns (Idle, Working, Needs you, Needs review, Merged),
// pin and group them, select several, and archive or delete with a preview of what each stands to lose. belayd keeps pins and
// groups and does the work; the preview changes nothing and the action needs its Confirm (ADR 0001). Columns come from
// BoardLogic.columnFor, so the board and its test agree. No timers: cards redraw when the stores change.

struct WorkspaceBoardScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared
    @State private var selection: Set<String> = []
    /// The action whose preview was asked for and has not come back yet.
    @State private var asking: String?
    @State private var naming = false
    @State private var newGroup = ""
    @FocusState private var groupFocus: Bool

    private func runState(_ w: WorkspaceEntry) -> BuddyRunState { store.buddy(w.buddy).map { store.shown($0).state } ?? .idle }

    private func column(_ w: WorkspaceEntry) -> BoardColumn? {
        let st = work.status(w.id)
        return BoardLogic.columnFor(archived: w.archived, run: runState(w), prState: core.prStates[w.id]?.pr?.state, changedFiles: st?.files.count ?? 0, ahead: st?.ahead ?? 0)
    }

    private func cards(in c: BoardColumn) -> [WorkspaceEntry] {
        let mine = work.workspaces.filter { column($0) == c }
        let order = BoardLogic.ordered(mine.map { BoardLogic.Card(id: $0.id, title: $0.title, createdAt: $0.createdAt) }, pinned: core.boardPinned, groups: core.boardGroups)
        return order.compactMap { o in mine.first { $0.id == o.id } }
    }

    private var onBoard: [WorkspaceEntry] { work.workspaces.filter { !$0.archived } }
    private var sheetShowing: Bool { asking != nil || core.bulkPreview != nil || core.bulkResult != nil }

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 0) {
                header
                if onBoard.isEmpty { empty } else { columns }
            }
            if !selection.isEmpty, !sheetShowing {
                selectionBar.padding(.bottom, 16).transition(Tok.reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            if sheetShowing { BulkSheet(asking: $asking, onDone: { selection = [] }).transition(.opacity) }
            // Escape lets go of the selection.
            if !selection.isEmpty { Button("") { withAnimation(Tok.hover) { selection = [] } }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false) }
        }
        .animation(Tok.hover, value: selection.isEmpty)
        .animation(Tok.hover, value: sheetShowing)
        .onChange(of: work.workspaces.map(\.id)) { _, ids in selection = BoardLogic.prune(selection, existing: Set(ids)) }
        .onAppear { core.listWorkspaces(); core.request("workspace.board.get") }
        .accessibilityElement(children: .contain).accessibilityLabel("Board")
    }

    // MARK: header and empty

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("Board").font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
            Text("\(onBoard.count) workspace\(onBoard.count == 1 ? "" : "s")").font(BC.text(13)).foregroundStyle(Tok.ink3)
            Spacer(minLength: 0)
            if let n = work.notice {
                Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(1).truncationMode(.tail).frame(maxWidth: 360, alignment: .trailing)
            }
        }
        .padding(.horizontal, 24).padding(.top, 22).padding(.bottom, 14)
    }

    private var empty: some View {
        VStack(spacing: 8) {
            Image(systemName: "rectangle.split.3x1").font(.system(size: 26, weight: .light)).foregroundStyle(Tok.ink3)
            Text("No workspaces yet").font(BC.text(15, .medium)).foregroundStyle(Tok.ink2)
            Text("Start one from a project and it shows up here, in the column that fits what it is doing.").font(BC.text(13)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).frame(maxWidth: 320)
            Button { withAnimation(Tok.hover) { nav.open(.new) } } label: {
                Text("New workspace").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32).background(Capsule().fill(Tok.ink))
            }.buttonStyle(.plain).bcPointer().padding(.top, 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, 60)
    }

    // MARK: columns

    private var columns: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 12) {
                ForEach(BoardColumn.allCases, id: \.self) { c in columnView(c) }
            }
            .padding(.horizontal, 24).padding(.bottom, 96)
        }
    }

    private func columnView(_ c: BoardColumn) -> some View {
        let list = cards(in: c)
        let ids = list.map(\.id)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(c.title).font(BC.text(13, .medium)).foregroundStyle(c == .needsYou && !list.isEmpty ? Tok.warning : Tok.ink2)
                Text("\(list.count)").font(BC.text(12)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
                if !list.isEmpty {
                    let all = Set(ids).isSubset(of: selection)
                    Button { withAnimation(Tok.hover) { selection = BoardLogic.toggleColumn(ids, in: selection) } } label: {
                        Text(all ? "Clear" : "Select all").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 6).frame(height: 20).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel(all ? "Clear \(c.title)" : "Select all in \(c.title)")
                }
            }
            .padding(.horizontal, 4)
            if list.isEmpty {
                Text(c.empty).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 12).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, style: StrokeStyle(lineWidth: 1, dash: [4, 4])))
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(spacing: 8) {
                        ForEach(list) { w in
                            BoardCard(workspace: w, store: store, work: work, selected: selection.contains(w.id), selecting: !selection.isEmpty,
                                      pinned: core.boardPinned.contains(w.id), group: core.boardGroups[w.id],
                                      open: { withAnimation(Tok.open) { nav.open(.workspace(w.id)) } },
                                      toggle: { withAnimation(Tok.hover) { selection = BoardLogic.toggle(w.id, in: selection) } },
                                      pin: { core.pinWorkspace(w.id, !core.boardPinned.contains(w.id)) })
                        }
                    }
                }
            }
        }
        .frame(width: 262)
    }

    // MARK: selection bar

    private var selectionBar: some View {
        let ids = Array(selection)
        let allPinned = ids.allSatisfy { core.boardPinned.contains($0) }
        var groupItems: [BCMenuItem] = BoardLogic.groupNames(core.boardGroups).map { BCMenuItem(id: "g:\($0)", title: $0, symbol: "folder") }
        if !groupItems.isEmpty { groupItems.append(.line) }
        groupItems.append(BCMenuItem(id: "new", title: "New group…", symbol: "plus"))
        if ids.contains(where: { core.boardGroups[$0] != nil }) { groupItems.append(BCMenuItem(id: "none", title: "Remove from group", symbol: "xmark")) }
        return HStack(spacing: 8) {
            Text("\(selection.count) selected").font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.leading, 6)
            if naming {
                TextField("Group name", text: $newGroup).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).frame(width: 140).focused($groupFocus)
                    .padding(.horizontal, 10).frame(height: 28).background(Capsule().fill(BC.field))
                    .onSubmit { commitGroup() }.onExitCommand { naming = false; newGroup = "" }
                barButton("Add", primary: true) { commitGroup() }
            } else {
                barButton(allPinned ? "Unpin" : "Pin") { for id in ids { core.pinWorkspace(id, !allPinned) } }
                BCPill(symbol: "folder", title: "Group", items: groupItems, openUp: true) { pick in
                    if pick == "new" { naming = true; DispatchQueue.main.async { groupFocus = true } }
                    else if pick == "none" { core.groupWorkspaces(ids, "") }
                    else if pick.hasPrefix("g:") { core.groupWorkspaces(ids, String(pick.dropFirst(2))) }
                }
                barButton("Archive") { ask("archive") }
                barButton("Delete", danger: true) { ask("delete") }
            }
            BCIconButton(symbol: "xmark", label: "Clear selection  esc", size: 26, round: true) { withAnimation(Tok.hover) { selection = [] } }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(Capsule().fill(BC.card).shadow(color: .black.opacity(0.25), radius: 14, y: 4))
        .overlay(Capsule().strokeBorder(BC.line, lineWidth: 1))
    }

    private func barButton(_ title: String, primary: Bool = false, danger: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(primary ? BC.frame : danger ? Tok.danger : Tok.ink)
                .padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(primary ? Tok.ink : BC.hover)).contentShape(Capsule())
        }.buttonStyle(.plain).bcPointer()
    }

    private func commitGroup() {
        let name = newGroup.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { core.groupWorkspaces(Array(selection), name) }
        naming = false; newGroup = ""
    }

    private func ask(_ action: String) {
        work.notice = nil
        asking = action
        core.bulkPreview(action, Array(selection))
    }
}

// MARK: card

private struct BoardCard: View {
    let workspace: WorkspaceEntry
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    let selected: Bool
    let selecting: Bool
    let pinned: Bool
    let group: String?
    let open: () -> Void
    let toggle: () -> Void
    let pin: () -> Void
    @State private var hover = false

    var body: some View {
        let b = store.buddy(workspace.buddy).map { store.shown($0) }
        let st = work.status(workspace.id)
        let project = work.project(workspace.projectId)?.name ?? ""
        return Button(action: selecting ? toggle : open) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 8) {
                    Button(action: toggle) {
                        Image(systemName: selected ? "checkmark.circle.fill" : "circle").font(.system(size: 15))
                            .foregroundStyle(selected ? Tok.accent : Tok.ink3.opacity(hover || selecting ? 1 : 0.0)).frame(width: 18, height: 18).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel(selected ? "Unselect \(workspace.title)" : "Select \(workspace.title)")
                    Text(workspace.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Button(action: pin) {
                        Image(systemName: pinned ? "pin.fill" : "pin").font(.system(size: 11)).foregroundStyle(pinned ? Tok.ink2 : Tok.ink3)
                            .opacity(pinned || hover ? 1 : 0).frame(width: 18, height: 18).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel(pinned ? "Unpin \(workspace.title)" : "Pin \(workspace.title)")
                }
                HStack(spacing: 6) {
                    BuddyView(id: b?.sprite ?? .beepo, mood: b?.state.mood(detail: b?.detail) ?? .idle, size: 16).frame(width: 18, height: 18)
                    Text(workspace.local ? "\(project) · local" : project).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    Spacer(minLength: 0)
                    if let st, st.additions + st.deletions > 0 {
                        HStack(spacing: 3) { Text("+\(st.additions)").foregroundStyle(BC.add); Text("−\(st.deletions)").foregroundStyle(BC.remove) }.font(BC.text(11, .medium))
                    }
                }
                HStack(spacing: 6) {
                    Text(workspace.branch).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                    if let group, !group.isEmpty {
                        Text(group).font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).lineLimit(1).padding(.horizontal, 7).frame(height: 18).background(Capsule().fill(BC.field))
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : BC.card))
            .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(selected ? Tok.accent.opacity(0.7) : BC.line, lineWidth: selected ? 1.5 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(workspace.title), \(project)\(pinned ? ", pinned" : "")\(group.map { ", group \($0)" } ?? "")")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: bulk preview

/// The preview of a bulk action, then its result. Nothing has happened until Confirm.
private struct BulkSheet: View {
    @Binding var asking: String?
    let onDone: () -> Void
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var work = WorkspaceStore.shared
    @State private var confirming = false

    private func close() { asking = nil; confirming = false; core.bulkDismiss() }

    var body: some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { if !confirming { close() } }
            VStack(alignment: .leading, spacing: 0) {
                if let r = core.bulkResult { result(r) }
                else if let p = core.bulkPreview { preview(p) }
                else { waiting }
            }
            .frame(width: 460)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.35), radius: 30, y: 10)
            .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
            Button("") { if !confirming { close() } }.keyboardShortcut(.cancelAction).opacity(0).allowsHitTesting(false)
        }
    }

    private func titleRow(_ t: String) -> some View {
        HStack {
            Text(t).font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
            Spacer()
            BCIconButton(symbol: "xmark", label: "Close  esc", size: 28, round: true) { close() }
        }.padding(.horizontal, 18).padding(.top, 14).padding(.bottom, 8)
    }

    /// Asked for, not answered yet. If belayd refused, say why and let go.
    private var waiting: some View {
        VStack(alignment: .leading, spacing: 10) {
            titleRow("\(BulkWords.verb(asking ?? "archive")) workspaces")
            if let why = work.notice {
                Text(why).font(BC.text(13)).foregroundStyle(Tok.warning).padding(.horizontal, 18)
                footer { pill("Close", primary: true) { close() } }
            } else {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Looking at what each one holds…").font(BC.text(13)).foregroundStyle(Tok.ink2) }.padding(.horizontal, 18).padding(.bottom, 18)
            }
        }
    }

    private func preview(_ p: BulkPreviewData) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            titleRow("\(BulkWords.verb(p.action)) \(p.items.count) workspace\(p.items.count == 1 ? "" : "s")?")
            Text(p.action == "delete" ? BulkWords.deleteNote() : "Archiving closes the workspace and removes its folder. The branch is kept, so nothing committed is lost.")
                .font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 18).padding(.bottom, 10)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 6) { ForEach(p.items) { itemRow($0) } }.padding(.horizontal, 14)
            }
            .frame(maxHeight: 300)
            footer {
                pill("Cancel") { close() }
                pill(confirming ? "Working…" : BulkWords.confirmLabel(action: p.action, items: p.items), primary: true, danger: p.action == "delete", enabled: BulkWords.canConfirm(p.items) && !confirming) {
                    confirming = true
                    core.bulkConfirm(p)
                }
            }
        }
    }

    private func itemRow(_ i: BulkItemDTO) -> some View {
        let atRisk = !i.blocked.isEmpty
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Image(systemName: atRisk ? "minus.circle" : i.unpushed > 0 ? "exclamationmark.triangle" : "checkmark.circle")
                    .font(.system(size: 12)).foregroundStyle(atRisk ? Tok.ink3 : i.unpushed > 0 ? Tok.warning : Tok.ink3)
                Text(i.title.isEmpty ? i.id : i.title).font(BC.text(13, .medium)).foregroundStyle(atRisk ? Tok.ink3 : Tok.ink).lineLimit(1)
                Spacer(minLength: 0)
                if atRisk { Text("Left alone").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3) }
            }
            Text(BulkWords.risk(i)).font(BC.text(12)).foregroundStyle(atRisk ? Tok.warning : Tok.ink3).fixedSize(horizontal: false, vertical: true)
            if !i.dirtyFiles.isEmpty {
                Text(i.dirtyFiles.joined(separator: ", ") + (i.dirty > i.dirtyFiles.count ? " and \(i.dirty - i.dirtyFiles.count) more" : ""))
                    .font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(2).truncationMode(.middle)
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.hover))
        .accessibilityElement(children: .combine)
    }

    private func result(_ r: BulkResultData) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            titleRow(BulkWords.summary(action: r.action, done: r.done.count, skipped: r.skipped.count))
            if !r.skipped.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(r.skipped, id: \.id) { s in
                        let name = work.workspace(s.id)?.title ?? s.id
                        Text("\(name): \(s.why)").font(BC.text(12.5)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    }
                }.padding(.horizontal, 18)
            }
            footer { pill("Done", primary: true) { onDone(); close() } }
        }
    }

    private func footer<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        HStack(spacing: 8) { Spacer(); content() }.padding(.horizontal, 18).padding(.vertical, 14)
    }

    private func pill(_ title: String, primary: Bool = false, danger: Bool = false, enabled: Bool = true, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(13, .medium))
                .foregroundStyle(!enabled ? Tok.ink3 : primary ? (danger ? Color.white : BC.frame) : Tok.ink)
                .padding(.horizontal, 16).frame(height: 32)
                .background(Capsule().fill(!enabled ? BC.hover : primary ? (danger ? Tok.danger : Tok.ink) : BC.hover))
        }
        .buttonStyle(.plain).bcPointer().disabled(!enabled)
    }
}

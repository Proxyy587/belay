import SwiftUI

extension BuddyStore {
    /// The second line of a buddy's row: what it waits on you for, else what it last said, else what it is doing, else its job.
    func preview(_ e: BuddyEntry) -> (text: String, waiting: Bool) {
        if let t = tasks.first(where: { $0.buddy == e.id && $0.state.needsYou }) { return ("Waiting for you: \(t.note ?? t.goal)", true) }
        if let l = thread(e.id).last(where: { $0.from != nil }) { return (l.text, false) }
        if e.state == .working, let d = e.detail, !d.isEmpty { return (bcSentence(d), false) }
        return (e.job, false)
    }
}

struct CampSidebar: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    let section: CampSection
    @Binding var query: String
    var searching: FocusState<Bool>.Binding
    @State private var settledOpen = false
    @State private var hiddenOpen = false
    @ObservedObject private var core = CoreLink.shared

    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }

    var body: some View {
        listBody
    }

    private var listBody: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                    TextField("Search", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                        .focused(searching).onExitCommand { query = ""; searching.wrappedValue = false }
                }
                .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityElement(children: .contain)
                if section == .buddies {
                    BCIconButton(symbol: "plus", label: "New Crew buddy", size: 30) { withAnimation(Tok.open) { nav.newBuddy = true } }
                } else {
                    BCIconButton(symbol: "square.and.pencil", label: "New workspace  \(ShortcutStore.shared.label(.newWorkspace))", size: 30) { withAnimation(Tok.hover) { nav.open(.new) } }
                }
            }
            .padding(.horizontal, 8).padding(.top, 10).padding(.bottom, 8)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 14) {
                    switch section {
                    case .workspaces: workspaces
                    case .buddies: buddies
                    case .rooms: RoomsList(store: store, nav: nav)
                    case .tasks: tasks
                    case .routines: routines
                    case .automations: AutomationsSidebarList(nav: nav)
                    case .issues: IssuesSidebarList()
                    case .pulls: PullsSidebarList(nav: nav)
                    case .library: LibrarySidebarList()
                    case .usage: UsageSidebarList(nav: nav)
                    }
                }
                .padding(.horizontal, 6).padding(.bottom, 12)
            }
            footer
        }
    }

    private var footer: some View {
        let n = store.buddies.count
        let working = store.buddies.filter { $0.state == .working }.count
        let connected = AppEntry.all.filter { $0.linked(in: CampExtras.shared.connectors) != nil }.count
        _ = (n, working)
        return VStack(alignment: .leading, spacing: 8) {
            UpdateCard()
            // The plan windows the agent itself reports, as rings; nothing here when none is reported.
            UsageRingsRow(nav: nav)
            HStack(spacing: 8) {
            Button { withAnimation(Tok.open) { nav.connectApps = true } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "puzzlepiece.extension.fill").font(.system(size: 12)).foregroundStyle(Tok.ink2)
                    Text("Connect apps").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                    if connected > 0 { Text("\(connected)").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 6).frame(height: 18).background(Capsule().fill(BC.field)) }
                }
                .padding(.horizontal, 12).frame(height: 34).background(Capsule().fill(BC.hover)).contentShape(Capsule())
            }.buttonStyle(.plain).accessibilityLabel("Connect apps")
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
    }

    private func label(_ s: String, count: Int? = nil) -> some View {
        HStack(spacing: 6) {
            Text(s).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
            if let count { Text("\(count)").font(BC.text(12)).foregroundStyle(Tok.ink3) }
        }
        .padding(.horizontal, 8).padding(.bottom, 2)
    }

    // MARK: workspaces

    private func matches(_ w: WorkspaceEntry) -> Bool {
        q.isEmpty || w.title.lowercased().contains(q) || w.branch.lowercased().contains(q) || (store.buddy(w.buddy)?.name.lowercased().contains(q) ?? false)
    }

    private func state(_ w: WorkspaceEntry) -> BuddyRunState { store.buddy(w.buddy).map { store.shown($0).state } ?? .idle }

    @ViewBuilder private var workspaces: some View {
        OutsideSessions()
        // Pinned workspaces (belayd keeps the pins) lead their list; the rest keep their order.
        let live = work.workspaces.filter { !$0.archived && matches($0) }.enumerated()
            .sorted { a, b in let pa = core.boardPinned.contains(a.element.id), pb = core.boardPinned.contains(b.element.id); return pa != pb ? pa : a.offset < b.offset }.map(\.element)
        let needs = live.filter { state($0) == .waiting || state($0) == .error }
        let working = live.filter { state($0) == .working }
        let rest = live.filter { !needs.contains($0) && !working.contains($0) }
        let settled = work.workspaces.filter { $0.archived && matches($0) }
        if live.isEmpty && settled.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                let calm = work.projects.isEmpty ? CalmStates.noProject() : CalmStates.noTask()
                Text(PlainWords.t(work.projects.isEmpty ? "No projects yet" : "No workspaces yet")).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                Text(PlainWords.t(calm.line)).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }.padding(.horizontal, 10).padding(.top, 6)
        }
        let shownRaces = core.races.filter { q.isEmpty || $0.title.lowercased().contains(q) }
        if !shownRaces.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("Races").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).padding(.bottom, 3)
                ForEach(shownRaces.prefix(8)) { r in
                    Button { withAnimation(Tok.hover) { nav.open(.race(r.id)) } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "flag.2.crossed").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 20)
                            Text(r.title).font(BC.text(13)).foregroundStyle(nav.current == .race(r.id) ? Tok.ink : Tok.ink.opacity(0.82)).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(r.status == "picked" ? "picked" : RaceLogic.summary(r)).font(BC.text(11)).foregroundStyle(r.status == "running" ? Tok.live : Tok.ink3).lineLimit(1)
                        }
                        .padding(.horizontal, 8).frame(height: BC.rowHeight)
                        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(nav.current == .race(r.id) ? BC.selected : .clear))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).accessibilityLabel("Race \(r.title)")
                }
            }
        }
        // Sessions: what is alive right now, newest first. Projects: the same work, kept by where it lives.
        let sessions = (needs + working).sorted { $0.createdAt > $1.createdAt }
        if !sessions.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("Sessions").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).lineLimit(1).fixedSize()
                    Text(working.isEmpty ? "\(sessions.count)" : "\(working.count) working").font(BC.text(12)).foregroundStyle(working.isEmpty ? Tok.ink3 : Tok.live).lineLimit(1).fixedSize()
                        .bcTip(runningSummary(working.count))
                    Spacer(minLength: 0)
                    if !working.isEmpty {
                        Button { BuddyStore.shared.stopEverything() } label: { Text("Stop all").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).lineLimit(1).fixedSize().padding(.horizontal, 8).frame(height: 20).background(Capsule().fill(BC.field)) }
                            .buttonStyle(.plain).layoutPriority(1).bcTip("Stops every working Crew buddy and refuses every waiting question").accessibilityLabel("Stop everything")
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 3)
                ForEach(sessions) { row($0) }
            }
        }
        if !work.projects.isEmpty || !rest.isEmpty {
            HStack(spacing: 6) {
                Text("Projects").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                Spacer(minLength: 0)
                BCIconButton(symbol: "rectangle.split.3x1", label: "Board: every workspace by what it needs", size: 24, active: nav.current == .board) { withAnimation(Tok.hover) { nav.open(.board) } }
                BCIconButton(symbol: "folder.badge.plus", label: "Add a project", size: 24) { nav.open(.new) }
            }
            .padding(.horizontal, 8).padding(.top, 2)
        }
        ForEach(work.projects) { p in
            let mine = live.filter { $0.projectId == p.id }
            // Every project gets its header, even with nothing live in it: the header opens the project's page.
            if q.isEmpty || !mine.isEmpty { projectGroup(p, mine, hiding: Set(sessions.map(\.id))) }
        }
        if !settled.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Button { withAnimation(Tok.hover) { settledOpen.toggle() } } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(settledOpen ? 90 : 0))
                        Text("Settled").font(BC.text(12, .medium))
                        Text("\(settled.count)").font(BC.text(12))
                    }
                    .foregroundStyle(Tok.ink3).padding(.horizontal, 8).frame(height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if settledOpen { ForEach(settled) { row($0) } }
            }
        }
    }

    /// "2 working of 6", against the limit set in Settings → Agents.
    /// The core's own count (turns running, and messages waiting for a place), not a guess from the list.
    private func runningSummary(_ n: Int) -> String { core.agentLoad.queued.isEmpty && core.agentLoad.running == 0 ? "none working" : UsageLogic.load(core.agentLoad) }

    /// A session already listed above is not repeated under its project; the project's count still includes it.
    private func projectGroup(_ p: ProjectEntry, _ items: [WorkspaceEntry], hiding shown: Set<String>) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            ProjectHeader(project: p, count: items.count, selected: nav.current == .project(p.id)) { withAnimation(Tok.hover) { nav.open(.project(p.id)) } }
            ForEach(items.filter { !shown.contains($0.id) }) { row($0) }
        }
    }

    private func row(_ w: WorkspaceEntry) -> some View {
        WorkspaceRow(work: work, store: store, workspace: w, selected: nav.current == .workspace(w.id)) { withAnimation(Tok.hover) { nav.open(.workspace(w.id)) } }
    }

    // MARK: buddies

    private struct BuddyGroup: Identifiable { let title: String; let members: [BuddyEntry]; var id: String { title } }

    private var buddyGroups: [BuddyGroup] {
        let shown = RosterLogic.visible(store.buddies.map { store.shown($0) }, hidden: \.hidden)
        let all = q.isEmpty ? shown : shown.filter { $0.name.lowercased().contains(q) || $0.job.lowercased().contains(q) }
        let ordered = RosterLogic.pinnedFirst(AppSettings.shared.buddyOrder == "name" ? all.sorted { $0.name.lowercased() < $1.name.lowercased() } : BuddyLogic.ordered(all, state: \.state), pinned: \.pinned)
        let sets: [(String, Set<BuddyRunState>)] = [("Needs you", [.waiting, .error]), ("Working", [.working]), ("Ready", [.idle, .done]), ("Paused", [.paused])]
        let groups = sets.compactMap { title, states -> BuddyGroup? in
            let m = ordered.filter { states.contains($0.state) }
            return m.isEmpty ? nil : BuddyGroup(title: title, members: m)
        }
        // Pinned buddies lead the flat list whatever they are doing: one group holds them, the state groups hold the rest.
        let pins = ordered.filter(\.pinned)
        return pins.isEmpty ? groups : [BuddyGroup(title: "Pinned", members: pins)] + groups.map { BuddyGroup(title: $0.title, members: $0.members.filter { !$0.pinned }) }.filter { !$0.members.isEmpty }
    }

    private var hiddenBuddies: [BuddyEntry] { RosterLogic.hiddenOnes(store.buddies, hidden: \.hidden) }

    /// One flat, roomy list in dusk bot's order (needs you, then working, then the rest), with no group headings: the row says the rest.
    @ViewBuilder private var buddies: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(buddyGroups.flatMap(\.members)) { e in
                BuddyRow(entry: e, preview: store.preview(e), selected: nav.current == .buddy(e.id), main: e.id == "beepo", store: store) {
                    if e.unread { store.mark(e.id, unread: false) }
                    withAnimation(Tok.hover) { nav.open(.buddy(e.id)) }
                }
            }
        }
        if buddyGroups.isEmpty { Text(hiddenBuddies.isEmpty || !q.isEmpty ? "No Crew buddy called that" : "Everyone is hidden").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10) }
        // The way back: a quiet row, only when something is hidden. It opens in place; Unhide is on each one's menu and is the row's own button.
        if let label = RosterLogic.hiddenLabel(hiddenBuddies.count), q.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Button { withAnimation(Tok.hover) { hiddenOpen.toggle() } } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).rotationEffect(.degrees(hiddenOpen ? 90 : 0))
                        Text(label).font(BC.text(12))
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(Tok.ink3).padding(.horizontal, 10).frame(height: 26).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(hiddenOpen ? "Hide the \(label) list" : "Show the \(label) list")
                if hiddenOpen {
                    ForEach(hiddenBuddies) { e in
                        HStack(spacing: 10) {
                            BuddyView(id: e.sprite, mood: .idle, size: 22).frame(width: 26, height: 26).opacity(0.6)
                            Text(e.name).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 0)
                            Button("Unhide") { withAnimation(Tok.hover) { store.mark(e.id, hidden: false) } }
                                .buttonStyle(.plain).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                                .padding(.horizontal, 10).frame(height: 22).background(Capsule().fill(BC.hover))
                                .accessibilityLabel("Unhide \(e.name)")
                        }
                        .padding(.horizontal, 10).padding(.vertical, 3)
                    }
                }
            }
        }
    }

    // MARK: tasks, routines

    @ViewBuilder private var tasks: some View {
        let list = store.tasks.sorted { $0.state.urgency < $1.state.urgency }
        if list.isEmpty { Text("No tasks. Switch a Crew buddy's box to Task and give it a goal.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10) }
        ForEach(list) { t in
            Button { nav.open(.buddy(t.buddy)) } label: {
                HStack(alignment: .top, spacing: 10) {
                    BuddyView(id: store.sprite(of: t.buddy), mood: t.state == .done ? .happy : .idle, size: 24)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(t.goal).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                        Text("\(store.buddy(t.buddy)?.name ?? t.buddy) · \(t.state.label)").font(BC.text(12)).foregroundStyle(t.state.needsYou ? Tok.warning : Tok.ink2).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var routines: some View {
        if store.routines.isEmpty { Text("Nothing scheduled. Open a Crew buddy, then Routines, then +.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10) }
        TimelineView(.everyMinute) { ctx in
            VStack(alignment: .leading, spacing: 1) {
                ForEach(store.routines) { r in
                    Button { nav.routineId = r.id; nav.open(.routines) } label: {
                        HStack(alignment: .top, spacing: 10) {
                            BuddyView(id: store.sprite(of: r.buddy), mood: r.paused ? .sleep : .idle, size: 24)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.goal).font(BC.text(13, .medium)).foregroundStyle(r.paused ? Tok.ink3 : Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                                Text(r.paused ? "\(r.when) · paused" : "\(r.when) · \(BuddyLogic.until(r.next, now: ctx.date))").font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8).padding(.vertical, 6).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

/// A project's header in the list: its mark, its name, how many are live. Pressing it opens the project's page.
private struct ProjectHeader: View {
    let project: ProjectEntry
    let count: Int
    let selected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                ProjectMark(project: project, size: 20)
                Text(project.name).font(BC.text(12, .medium)).foregroundStyle(selected ? Tok.ink : Tok.ink2).lineLimit(1).truncationMode(.tail)
                if count > 0 { Text("\(count)").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                Spacer(minLength: 0)
                Image(systemName: "slider.horizontal.3").font(.system(size: 11)).foregroundStyle(Tok.ink3).opacity(hover || selected ? 1 : 0)
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help("\(project.name): settings and scripts")
        .accessibilityLabel("\(project.name), project settings")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A workspace in the list, Paradev's way: one 28 pt line with the buddy's face, the title, and on the right what changed or how long ago.
private struct WorkspaceRow: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var store: BuddyStore
    let workspace: WorkspaceEntry
    let selected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        let b = store.buddy(workspace.buddy).map { store.shown($0) }
        let st = work.status(workspace.id)
        return Button(action: action) {
            HStack(spacing: 8) {
                BuddyView(id: b?.sprite ?? .beepo, mood: b?.state.mood(detail: b?.detail) ?? .idle, size: 18)
                    .frame(width: 20, height: 20)
                Text(workspace.title).font(BC.text(13)).foregroundStyle(selected ? Tok.ink : Tok.ink.opacity(0.82)).lineLimit(1).truncationMode(.tail)
                if workspace.parent != nil {
                    // Started by another agent as a helper.
                    Image(systemName: "arrow.turn.down.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3).help("A helper another agent started")
                }
                Spacer(minLength: 4)
                if let dot = b?.state.bcDot, b?.state == .waiting || b?.state == .error {
                    Circle().fill(dot).frame(width: 7, height: 7)
                } else if let st, st.additions + st.deletions > 0, AppSettings.shared.campShowDiffStats, hover || selected {
                    HStack(spacing: 3) {
                        Text("+\(st.additions)").foregroundStyle(BC.add)
                        Text("−\(st.deletions)").foregroundStyle(BC.remove)
                    }.font(BC.text(10, .medium))
                } else {
                    TimelineView(.everyMinute) { ctx in Text(DiffLogic.ago(workspace.createdAt, now: ctx.date)).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                }
            }
            .padding(.horizontal, 8).frame(height: BC.rowHeight)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help("\(workspace.title)\n\(workspace.branch)")
        .accessibilityLabel("\(workspace.title), \(b?.name ?? "no Crew buddy"), \(b?.state.label ?? "")")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A buddy in the list, dusk bot's way: a big face (a small star on the main one), the name, then what it last said (orange when it waits on you).
private struct BuddyRow: View {
    let entry: BuddyEntry
    let preview: (text: String, waiting: Bool)
    let selected: Bool
    var main = false
    let store: BuddyStore
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                BuddyView(id: entry.sprite, mood: entry.state.mood(detail: entry.detail), size: 40)
                    .frame(width: 44, height: 44)
                    .overlay(alignment: .bottomTrailing) {
                        if main { Image(systemName: "star.fill").font(.system(size: 7, weight: .bold)).foregroundStyle(Tok.notch).frame(width: 15, height: 15).background(Circle().fill(Tok.warning)).offset(x: 2, y: 2) }
                    }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 5) {
                        Text(entry.name).font(BC.text(15, entry.unread ? .semibold : .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                        if entry.pinned { Image(systemName: "pin.fill").font(.system(size: 9)).foregroundStyle(Tok.ink3).accessibilityHidden(true) }
                    }
                    Text(preview.text).font(BC.text(13)).foregroundStyle(preview.waiting ? Tok.warning : Tok.ink2).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 0)
                if let dot = entry.state.bcDot { Circle().fill(dot).frame(width: 8, height: 8) }
                else if entry.unread { Circle().fill(Tok.ink).frame(width: 8, height: 8) }
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .contextMenu {
            ForEach(RosterLogic.menu(id: entry.id, hidden: entry.hidden), id: \.action.hashValue) { item in
                switch item.action {
                case .pin: Button(RosterLogic.pinTitle(pinned: entry.pinned)) { withAnimation(Tok.hover) { store.mark(entry.id, pinned: !entry.pinned) } }
                case .unread: Button(RosterLogic.unreadTitle(unread: entry.unread)) { withAnimation(Tok.hover) { store.mark(entry.id, unread: !entry.unread) } }
                case .duplicate: Button("Duplicate") { store.duplicate(entry.id) }
                case .hide: Button("Hide") { withAnimation(Tok.hover) { store.mark(entry.id, hidden: true) } }
                case .unhide: Button("Unhide") { withAnimation(Tok.hover) { store.mark(entry.id, hidden: false) } }
                }
            }
        }
        .accessibilityLabel("\(entry.name), \(entry.unread ? "unread, " : "")\(preview.text)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

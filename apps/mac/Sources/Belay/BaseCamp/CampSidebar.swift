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
    @State private var settledOpen = true
    @State private var showAllSettled = false
    @State private var hiddenOpen = false
    @State private var projectsOpen = true
    /// The row the arrow keys are on while searching, and the one being renamed.
    @State var cursor: String?
    @State var renaming: String?
    @ObservedObject var core = CoreLink.shared
    /// Settings, Home: show +N −N beside each workspace.
    @ObservedObject private var settings = AppSettings.shared

    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }

    var body: some View {
        listBody
    }

    private var listBody: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                    TextField("Search", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                        .focused(searching).onExitCommand { query = ""; cursor = nil; searching.wrappedValue = false }
                        .onKeyPress(.downArrow) { moveCursor(1) }
                        .onKeyPress(.upArrow) { moveCursor(-1) }
                        .onSubmit { openCursor() }
                        .onChange(of: query) { _, _ in cursor = q.isEmpty ? nil : SidebarLogic.settle(keyIDs(), current: cursor) }
                }
                .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityElement(children: .contain)
                if section == .buddies {
                    BCIconButton(symbol: "plus", label: "New Crew buddy", size: 30) { withAnimation(Tok.open) { nav.newBuddy = true } }
                } else {
                    if section == .workspaces { BCIconButton(symbol: "folder.badge.plus", label: "Add a project folder", size: 30) { addFolder() } }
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

    /// One footer: a quiet "Connect apps" row, then who you are on the left and usage and Settings on the right. Both rows share one inset.
    private var footer: some View {
        let connected = AppEntry.all.filter { $0.linked(in: CampExtras.shared.connectors) != nil }.count
        return VStack(alignment: .leading, spacing: 4) {
            ConnectAppsRow(count: connected) { withAnimation(Tok.open) { nav.connectApps = true } }
            CampFooterBar(nav: nav)
        }
        .padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 8)
    }

    private func label(_ s: String, count: Int? = nil) -> some View {
        HStack(spacing: 6) {
            Text(s).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
            if let count { Text("\(count)").font(BC.text(12)).foregroundStyle(Tok.ink3) }
        }
        .padding(.horizontal, 8).padding(.bottom, 2)
    }

    // MARK: workspaces

    @ViewBuilder private var workspaces: some View {
        OutsideSessions()
        // Pinned workspaces (belayd keeps the pins) lead their list; the rest keep their order.
        let layout = SidebarLogic.layout(threadItems(), query: q, showAllSettled: showAllSettled)
        let working = layout.live.filter { $0.phase == .working }.count
        let shownProjects = work.projects.filter { SidebarLogic.matchesProject(name: $0.name, path: $0.path, query: q) }
        if layout.live.isEmpty && layout.settledTotal == 0 && shownProjects.isEmpty {
            let e = SidebarLogic.empty(hasProjects: !work.projects.isEmpty, query: q)
            VStack(alignment: .leading, spacing: 4) {
                Text(e.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                Text(e.hint).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                if work.projects.isEmpty && q.isEmpty {
                    Button { addFolder() } label: { Text("add folder").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 26).background(Capsule().fill(BC.field)) }
                        .buttonStyle(.plain).bcPointer().padding(.top, 4)
                }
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
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("Race \(r.title)")
                }
            }
        }
        if !layout.live.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("threads").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).lineLimit(1).fixedSize()
                    Text(working == 0 ? "\(layout.live.count)" : "\(working) working").font(BC.text(12)).foregroundStyle(working == 0 ? Tok.ink3 : Tok.live).lineLimit(1).fixedSize()
                        .bcTip(runningSummary(working))
                    Spacer(minLength: 0)
                    if working > 0 {
                        Button { BuddyStore.shared.stopEverything() } label: { Text("Stop all").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).lineLimit(1).fixedSize().padding(.horizontal, 8).frame(height: 20).background(Capsule().fill(BC.field)) }
                            .buttonStyle(.plain).bcPointer().layoutPriority(1).bcTip("Stops every working Crew buddy and refuses every waiting question").accessibilityLabel("Stop everything")
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 3)
                ForEach(layout.live) { threadRow($0) }
            }
        }
        if !work.projects.isEmpty && !shownProjects.isEmpty {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Button { withAnimation(Tok.hover) { projectsOpen.toggle() } } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(projectsOpen || !q.isEmpty ? 90 : 0))
                            Text("projects").font(BC.text(12, .medium))
                            Text("\(shownProjects.count)").font(BC.text(12))
                        }.foregroundStyle(Tok.ink3).contentShape(Rectangle())
                    }.buttonStyle(.plain).bcPointer().accessibilityLabel("Projects, \(projectsOpen ? "open" : "closed")")
                    Spacer(minLength: 0)
                    BCIconButton(symbol: "rectangle.split.3x1", label: "Board: every workspace by what it needs", size: 24, active: nav.current == .board) { withAnimation(Tok.hover) { nav.open(.board) } }
                    BCIconButton(symbol: "folder.badge.plus", label: "Add a project folder", size: 24) { addFolder() }
                }
                .padding(.horizontal, 8).padding(.bottom, 2)
                if projectsOpen || !q.isEmpty {
                    ForEach(shownProjects) { p in
                        ProjectHeader(project: p, count: work.workspaces.filter { $0.projectId == p.id && !$0.archived }.count, selected: nav.current == .project(p.id)) { withAnimation(Tok.hover) { nav.open(.project(p.id)) } }
                    }
                }
            }
        }
        if layout.settledTotal > 0 {
            VStack(alignment: .leading, spacing: 1) {
                SettledHeader(count: layout.settledTotal, open: settledOpen || !q.isEmpty) { withAnimation(Tok.hover) { settledOpen.toggle() } }
                if settledOpen || !q.isEmpty {
                    ForEach(layout.settled) { threadRow($0) }
                    if layout.settledHidden > 0 {
                        Button { withAnimation(Tok.hover) { showAllSettled = true } } label: {
                            Text(SidebarLogic.showMoreLabel(layout.settledHidden)).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).frame(height: 24).contentShape(Rectangle())
                        }.buttonStyle(.plain).bcPointer()
                    } else if showAllSettled && layout.settledTotal > SidebarLogic.settledLimit && q.isEmpty {
                        Button { withAnimation(Tok.hover) { showAllSettled = false } } label: {
                            Text("show fewer").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).frame(height: 24).contentShape(Rectangle())
                        }.buttonStyle(.plain).bcPointer()
                    }
                }
            }
        }
    }

    /// `campShowDiffStats` (Settings > Look) decides whether a workspace row shows +N −N.
    private func diffStat(_ id: String) -> (added: Int, removed: Int)? {
        guard settings.campShowDiffStats, let st = work.status(id) else { return nil }
        return (st.additions, st.deletions)
    }

    private func threadRow(_ t: ThreadItem) -> some View {
        ThreadRow(item: t, project: work.workspace(t.id).flatMap { work.project($0.projectId) }, selected: nav.current == .workspace(t.id), cursor: cursor == t.id,
                  renaming: renaming == t.id, menu: SidebarLogic.menu(t, hasFolder: true),
                  changes: settings.campShowDiffStats ? work.status(t.id).flatMap { $0.additions + $0.deletions > 0 ? ($0.additions, $0.deletions) : nil } : nil,
                  open: { withAnimation(Tok.hover) { nav.open(.workspace(t.id)) } },
                  act: { perform($0, on: t) },
                  rename: { text in
                      if let n = SidebarLogic.renamed(text, old: t.title) { work.rename(t.id, n) }
                      renaming = nil
                  })
    }

    private func keyIDs() -> [String] {
        let l = SidebarLogic.layout(threadItems(), query: q, showAllSettled: showAllSettled)
        return SidebarLogic.keyOrder(l, settledOpen: settledOpen || !q.isEmpty)
    }

    private func moveCursor(_ d: Int) -> KeyPress.Result {
        guard section == .workspaces else { return .ignored }
        cursor = SidebarLogic.step(keyIDs(), current: cursor, by: d)
        return .handled
    }

    private func openCursor() {
        guard section == .workspaces, let id = cursor ?? keyIDs().first else { return }
        withAnimation(Tok.hover) { nav.open(.workspace(id)) }
    }

    /// "2 working of 6", against the limit set in Settings → Agents.
    /// The core's own count (turns running, and messages waiting for a place), not a guess from the list.
    private func runningSummary(_ n: Int) -> String { core.agentLoad.queued.isEmpty && core.agentLoad.running == 0 ? "none working" : UsageLogic.load(core.agentLoad) }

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
                .buttonStyle(.plain).bcPointer()
                .accessibilityLabel(hiddenOpen ? "Hide the \(label) list" : "Show the \(label) list")
                if hiddenOpen {
                    ForEach(hiddenBuddies) { e in
                        HStack(spacing: 10) {
                            BuddyView(id: e.sprite, mood: .idle, size: 22).frame(width: 26, height: 26).opacity(0.6)
                            Text(e.name).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 0)
                            Button("Unhide") { withAnimation(Tok.hover) { store.mark(e.id, hidden: false) } }
                                .buttonStyle(.plain).bcPointer().font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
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
            .buttonStyle(.plain).bcPointer()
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
                    .buttonStyle(.plain).bcPointer()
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
        .buttonStyle(.plain).bcPointer()
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help("\(project.name): settings and scripts")
        .accessibilityLabel("\(project.name), project settings")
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
        .buttonStyle(.plain).bcPointer()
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


/// A quiet row, not a pill: it takes a tone only when you point at it.
struct ConnectAppsRow: View {
    let count: Int
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "puzzlepiece.extension").font(.system(size: 12)).foregroundStyle(Tok.ink2).frame(width: 28)
                Text("Connect apps").font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1)
                Spacer(minLength: 0)
                if count > 0 { Text("\(count)").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3) }
            }
            .padding(.horizontal, 2).frame(height: 32)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .onHover { hover = $0 }
        .accessibilityLabel("Connect apps")
    }
}

/// The bottom of the sidebar: who you are (avatar, name, plan) on the left; the usage rings and the one Settings gear on the right.
/// An Update pill shows only while a newer Belay is out (it opens the release page; right-click for "Not now").
struct CampFooterBar: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var updates = UpdateChecker.shared
    @ObservedObject private var core = CoreLink.shared

    /// The plan of the first signed-in agent, as that agent says it ("Pro", "Max"). Nothing when none says.
    private var plan: String? {
        core.engines.first { $0.status.installed && $0.status.auth == "signed-in" && ($0.status.plan ?? "").isEmpty == false }?.status.plan.map { $0.prefix(1).uppercased() + $0.dropFirst() }
    }
    private var name: String { NSFullUserName().isEmpty ? NSUserName() : NSFullUserName() }

    var body: some View {
        HStack(spacing: 6) {
            HStack(spacing: 8) {
                Text(String(name.first.map { String($0) } ?? "B").uppercased())
                    .font(BC.text(12, .semibold)).foregroundStyle(Tok.ink2)
                    .frame(width: 28, height: 28).background(Circle().fill(BC.field))
                VStack(alignment: .leading, spacing: 0) {
                    Text(name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.tail)
                    if let plan { Text(plan).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1) }
                }
            }
            .layoutPriority(0)
            .accessibilityElement(children: .combine).accessibilityLabel(plan.map { "\(name), \($0) plan" } ?? name)
            Spacer(minLength: 4)
            if let f = updates.found {
                Button { updates.download() } label: {
                    Text("Update").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 10).frame(height: 28).background(Capsule().fill(Tok.ink))
                }
                .buttonStyle(.plain).bcPointer().bcTip("Belay \(f.version.hasPrefix("v") ? String(f.version.dropFirst()) : f.version) is out. Opens the release page.", edge: .top)
                .contextMenu { Button("Not now") { withAnimation(Tok.hover) { updates.later() } } }
                .accessibilityLabel("Update to Belay \(f.version)")
                .transition(.opacity)
            }
            UsageRingsButton(nav: nav).fixedSize().layoutPriority(1)
            BCIconButton(symbol: "gearshape", label: "Settings  \(ShortcutStore.shared.label(.settings))", tip: .top, size: 28, active: nav.current == .settings) { withAnimation(Tok.hover) { nav.open(.settings) } }
                .layoutPriority(1)
        }
        .padding(.horizontal, 2).frame(minHeight: 36)
        .animation(Tok.hover, value: updates.found)
    }
}

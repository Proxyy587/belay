import SwiftUI

// Base camp: Paradev's workspace shell with the buddy cast in it (docs/workspace-plan.md, ADR 0027).
//   title bar     window buttons, then tabs for what you have open, then a plus for a new workspace
//   rail          Workspaces, Buddies, Tasks, Routines
//   sidebar       the list for that section (workspaces grouped by what needs you, then by project)
//   content       the thing you opened: a workspace (conversation, and beside it its environment, lineage and changes),
//                 a buddy (conversation and profile), or the new-workspace prompt

enum CampTarget: Hashable {
    case workspace(String)
    case buddy(String)
    case room(String)
    case race(String)
    /// The new-workspace prompt and the Settings page are places, not things to keep open: they never get a tab.
    case new
    case settings
    /// The Automations page: a place, not a thing to keep open.
    case automations
    /// The Routines page: goal, schedule in plain words, run history. A place too.
    case routines
    /// A project's page (icon, base branch, scripts): a place, like Settings.
    case project(String)

    var isProject: Bool { if case .project = self { true } else { false } }
    /// Places never get a tab.
    var isPlace: Bool { self == .board || self == .new || self == .settings || self == .automations || self == .routines || self == .issues || self == .pulls || self == .library || self == .usage || isProject }
    /// The Issues page: a place, not a thing to keep open.
    case issues
    /// The Pull requests page: also a place.
    case pulls
    /// The Library page (reports and reminders): also a place.
    case library
    /// The Usage page: also a place.
    case usage
    /// The workspace board: columns of workspaces, bulk actions. A place.
    case board
}

@MainActor
final class CampNav: ObservableObject {
    @Published var tabs: [CampTarget] = []
    @Published var current: CampTarget = .new
    /// Which Settings section is showing (the list of sections lives in the sidebar).
    @Published var settingsSection = SettingsSection.general
    /// Which agent Settings → Agents is showing in detail (nil: the list).
    @Published var agentId: String?
    /// Which automation the Automations page shows.
    @Published var automationId: String?
    /// Which routine the Routines page shows.
    @Published var routineId: String?
    /// Which Pull requests list is showing.
    @Published var pullsFilter = PullsFilter.mine
    /// The Connect apps sheet is showing.
    @Published var connectApps = false
    /// The New buddy sheet is showing; `buddySnapshot` is who existed when Create was pressed, so the new buddy can be opened.
    @Published var newBuddy = false
    var buddySnapshot: Set<String>?
    /// How many days the Usage page adds up (7, 30 or 90).
    @Published var usageDays = 30

    func open(_ t: CampTarget) {
        if !t.isPlace, !tabs.contains(t) { tabs.append(t) }
        current = t
    }

    /// A buddy or workspace that has gone leaves no dead tab behind.
    func prune(keeping exists: (CampTarget) -> Bool) {
        tabs.removeAll { !exists($0) }
        if !current.isPlace, !exists(current) { current = tabs.last ?? .new }
    }

    func close(_ t: CampTarget) {
        guard let i = tabs.firstIndex(of: t) else { return }
        tabs.remove(at: i)
        if current == t { current = tabs.isEmpty ? .new : tabs[min(i, tabs.count - 1)] }
    }
}

enum CampSection: String, CaseIterable { case workspaces, buddies, rooms, tasks, routines, automations, issues, pulls, library, usage }

struct CampView: View {
    @ObservedObject var store = BuddyStore.shared
    @ObservedObject var work = WorkspaceStore.shared
    @ObservedObject var nav: CampNav
    @ObservedObject var settings = AppSettings.shared
    @ObservedObject var keys = ShortcutStore.shared
    @StateObject private var menus = BCMenuHost()
    let accounts: AIAccounts
    @State private var section = CampSection.workspaces
    @State private var sidebar = true
    @State private var query = ""
    @State private var welcome = !OnboardingState.done && !OnboardingState.suppressed
    @FocusState private var searching: Bool
    @StateObject private var palette = PaletteModel()
    var openWindow: (CampTarget) -> Void
    var settingsVisible: (Bool) -> Void

    /// Settings is a sheet over the window, so the page under it stays the one you were on.
    private var shownTarget: CampTarget { nav.current == .settings ? (nav.tabs.last ?? .new) : nav.current }

    private var frameView: some View {
        VStack(spacing: 0) {
            CampTitleBar(store: store, work: work, nav: nav, sidebar: $sidebar, sidebarWidth: CGFloat(settings.campSidebarWidth), hideTabs: section == .buddies && { if case .buddy = nav.current { return true }; return false }())
            HStack(spacing: 0) {
                CampRail(section: $section, store: store, nav: nav).zIndex(2)
                if sidebar {
                    CampSidebar(store: store, work: work, nav: nav, section: section, query: $query, searching: $searching)
                        .bcRegion(.sidebar)
                        .frame(width: CGFloat(settings.campSidebarWidth))
                        .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.sidebar))
                        .padding(.bottom, BC.inset)
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
                    BCResizeHandle(width: $settings.campSidebarWidth, range: 200...420, reset: 264).padding(.bottom, BC.inset)
                }
                TargetScreen(store: store, work: work, nav: nav, accounts: accounts, target: shownTarget, standalone: false, openWindow: openWindow)
                    .id(shownTarget)
                    .bcRegion(.thread)
                    .background(BC.content)
                    .clipShape(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous))
                    .padding(.leading, sidebar ? 0 : BC.inset).padding(.trailing, BC.inset).padding(.bottom, BC.inset)
            }
        }
    }

    private var windowView: some View {
        frameView
        .overlay { PaletteView(model: palette) }
        .overlay { CallOverlay() }
        .overlay {
            if nav.newBuddy { NewBuddySheet(nav: nav).transition(.opacity) }
        }
        .overlay {
            if nav.connectApps { ConnectAppsSheet(nav: nav).transition(.opacity) }
        }
        .overlay {
            if nav.current == .settings {
                SettingsModal(nav: nav, accounts: accounts).transition(.opacity)
            }
        }
        .overlay {
            if welcome {
                ZStack {
                    Color.black.opacity(0.45).ignoresSafeArea()
                    OnboardingCard(newTask: { nav.open(.new) }, openSettings: { nav.settingsSection = .agents; nav.open(.settings) }, dismiss: { OnboardingState.done = true; withAnimation(Tok.open) { welcome = false } })
                }.transition(.opacity)
            }
        }
        .animation(Tok.open, value: sidebar)
        .ignoresSafeArea(.container, edges: .top)
        .background(BC.frame.ignoresSafeArea())
        .bcMenus(menus)
        .overlay(alignment: .top) { LeaseBanner() }
        .background {
            // Keys: ⌘K opens the command palette, ⌘N starts a workspace, ⌘\ shows or hides the list, ⌘⇧W closes the tab.
            Group {
                Button("") { palette.toggle() }.shortcut(.search, keys)
                Button("") { withAnimation(Tok.hover) { nav.open(.new) } }.shortcut(.newWorkspace, keys)
                Button("") { withAnimation(Tok.open) { sidebar.toggle() } }.shortcut(.toggleList, keys)
                Button("") { nav.close(nav.current) }.shortcut(.closeTab, keys)
                // F6 and Shift+F6 move between the sidebar, the conversation, the side panel and the message box.
                Button("") { RegionFocus.shared.move(forward: true) }.keyboardShortcut(KeyEquivalent(Character(UnicodeScalar(NSF6FunctionKey)!)), modifiers: [])
                Button("") { RegionFocus.shared.move(forward: false) }.keyboardShortcut(KeyEquivalent(Character(UnicodeScalar(NSF6FunctionKey)!)), modifiers: .shift)
            }
            .opacity(0).allowsHitTesting(false)
        }
    }

    var body: some View {
        windowView
        .onAppear {
            DispatchQueue.main.async { searching = false; NSApp.keyWindow?.makeFirstResponder(nil) }   // no caret in the search box at launch
            // `--runs`: open the Library on its Runs tab (screenshots).
            // `--automations`: open the Automations page (screenshots).
            if CommandLine.arguments.contains("--automations") { section = .automations; nav.open(.automations) }
            // `--settings-models`: open Settings on the Models page (screenshots).
            if CommandLine.arguments.contains("--settings-models") { nav.settingsSection = .models; nav.open(.settings) }
            // `--settings-agents`: open Settings on the Agents page (screenshots).
            if CommandLine.arguments.contains("--settings-agents") { nav.settingsSection = .agents; nav.open(.settings) }
            if CommandLine.arguments.contains("--runs") { LibraryNav.shared.tab = .runs; section = .library; nav.open(.library) }
        }
        .onChange(of: nav.current) { _, t in settingsVisible(t == .settings); if t == .pulls { section = .pulls } else if t == .issues { section = .issues } else if t == .automations { section = .automations } else if t == .routines { section = .routines } else if t == .usage { section = .usage } else if t == .library { section = .library } }
        .onChange(of: store.buddies.map(\.id)) { _, ids in
            if let snap = nav.buddySnapshot, let new = ids.first(where: { !snap.contains($0) }) { nav.buddySnapshot = nil; section = .buddies; withAnimation(Tok.open) { nav.open(.buddy(new)) } }
            prune()
        }
        .onChange(of: work.workspaces.map(\.id)) { _, _ in prune() }
        // VoiceOver hears an agent start, need you, fail or finish (one announcement every three seconds at most).
        .onReceive(store.$buddies) { list in for b in list { Announcer.shared.observe(id: b.id, name: b.name, state: b.state.rawValue) } }

        .onAppear { if nav.current == .pulls { section = .pulls } else if nav.current == .usage { section = .usage } else if nav.current == .routines { section = .routines } }
        .onAppear {
            #if DEBUG
            // `--demo-palette [text]`: open the palette (typing `text`) so it can be looked at without keys.
            if let i = CommandLine.arguments.firstIndex(of: "--demo-palette") {
                let text = i + 1 < CommandLine.arguments.count && !CommandLine.arguments[i + 1].hasPrefix("--") ? CommandLine.arguments[i + 1] : ""
                DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { palette.open(); palette.query = text }
            }
            // `--open-ws`: open the demo workspace; `--open-subagent`: and its first helper's report (screenshots).
            if CommandLine.arguments.contains("--open-ws") { section = .workspaces; DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { nav.open(.workspace("ws-theme")) } }
            if CommandLine.arguments.contains("--open-subagent") { DispatchQueue.main.asyncAfter(deadline: .now() + 2.6) { SubagentDetail.shared.open("ws-theme", "t1") } }
            if CommandLine.arguments.contains("--demo-chat") { DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { store.demoLines("beepo", buddy: "beepo") } }
            if CommandLine.arguments.contains("--new-buddy") { section = .buddies; DispatchQueue.main.asyncAfter(deadline: .now() + 2) { nav.newBuddy = true } }
            if CommandLine.arguments.contains("--connect-apps") { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { nav.connectApps = true } }
            // `--demo-menu`: open a sample menu so the component can be looked at without clicking.
            if CommandLine.arguments.contains("--demo-menu") {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    menus.show(anchor: CGRect(x: 560, y: 600, width: 120, height: 28), items: [
                        BCMenuItem(id: "a", title: "Ask", symbol: "bubble.left", detail: "a message", checked: true),
                        BCMenuItem(id: "b", title: "Task", symbol: "checklist", detail: "plans, then asks you"),
                        .line, BCMenuItem(id: "c", title: "Remove", symbol: "trash", destructive: true)]) { _ in }
                }
            }
            #endif
            settingsVisible(nav.current == .settings)
            FilesStore.shared.navigate = { id in withAnimation(Tok.open) { nav.open(.workspace(id)) } }
            registerPalette()
            work.refresh()
            #if DEBUG
            let a = CommandLine.arguments
            if let i = a.firstIndex(of: "--open-project"), i + 1 < a.count { nav.open(.project(a[i + 1])) }
            else if let i = a.firstIndex(of: "--open-workspace"), i + 1 < a.count { nav.open(.workspace(a[i + 1])) }
            else if let i = a.firstIndex(of: "--buddy"), i + 1 < a.count { nav.open(.buddy(a[i + 1])) }
            else if nav.current == .new, !a.contains("--new-workspace"), !a.contains("--settings"), let first = work.workspaces.first(where: { !$0.archived }) { nav.open(.workspace(first.id)) }
            #endif
        }
        .onChange(of: section) { _, _ in query = "" }   // the search box belongs to the list in front of you
        .modifier(OpenCreatedRace(nav: nav))
        .modifier(OpenForkedWorkspace(nav: nav))
        .preferredColorScheme(AppSettings.shared.campColorScheme)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Belay")
    }
}

extension CampView {
    fileprivate func registerPalette() {
        let sidebarBinding = $sidebar
        let toggle: @MainActor () -> Void = { withAnimation(Tok.open) { sidebarBinding.wrappedValue.toggle() } }
        PaletteSources.registerCamp(nav: nav, actions: CampPaletteActions(toggleSidebar: toggle))
    }

    fileprivate func prune() {
        nav.prune { t in
            switch t {
            case .workspace(let id): work.workspace(id) != nil
            case .buddy(let id): store.buddy(id) != nil
            case .room(let id): CampExtras.shared.rooms.contains { $0.id == id }
            case .race(let id): CoreLink.shared.race(id) != nil
            case .new, .settings, .automations, .routines, .issues, .pulls, .library, .usage, .board: true
            case .project(let id): work.project(id) != nil
            }
        }
    }
}

/// A race the core just made opens as a tab.
private struct OpenCreatedRace: ViewModifier {
    @ObservedObject private var core = CoreLink.shared
    let nav: CampNav
    func body(content: Content) -> some View {
        content.onChange(of: core.raceCreated) { _, id in
            guard let id else { return }
            core.consumeRaceCreated()
            withAnimation(Tok.open) { nav.open(.race(id)) }
        }
    }
}

/// A workspace forked from a turn opens as a tab, on the agent chosen for it (its model and mode are that agent's own, so they are kept only when it is the same agent).
private struct OpenForkedWorkspace: ViewModifier {
    @ObservedObject private var core = CoreLink.shared
    let nav: CampNav
    func body(content: Content) -> some View {
        content.onChange(of: core.forkCreated) { _, f in
            guard let f else { return }
            core.consumeFork()
            let was = AgentPrefs.shared.resolved(thread: f.from)
            let pick = was?.engine == f.engine ? was! : AgentPick(engine: f.engine)
            AgentPrefs.shared.adopt(pick, thread: f.workspace.id)
            withAnimation(Tok.open) { nav.open(.workspace(f.workspace.id)) }
        }
    }
}

/// What the content card shows for a target. Shared by Base camp and the per-target windows.
struct TargetScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    var accounts: AIAccounts? = nil
    let target: CampTarget
    let standalone: Bool
    var openWindow: (CampTarget) -> Void

    private func openChat(_ ws: String) {
        if standalone { openWindow(.workspace(ws)) } else { withAnimation(Tok.open) { nav.open(.workspace(ws)) } }
    }

    var body: some View {
        switch target {
        case .settings: SettingsScreen(nav: nav, accounts: accounts ?? AIAccounts())
        case .workspace(let id): WorkspaceScreen(store: store, work: work, id: id, standalone: standalone, openWindow: openWindow)
        case .buddy(let id): BuddyScreen(store: store, id: id, standalone: standalone, openWindow: openWindow)
        case .room(let id): RoomScreen(store: store, id: id)
        case .race(let id): RaceScreen(id: id, openChat: openChat)
        case .new: NewWorkspaceScreen(store: store, work: work, nav: nav)
        case .automations: AutomationsScreen(nav: nav, work: work)
        case .routines: RoutinesScreen(nav: nav, store: store)
        case .project(let id): ProjectScreen(work: work, nav: nav, id: id)
        case .issues: IssuesScreen(store: store, work: work, nav: nav)
        case .pulls: PullsScreen(nav: nav)
        case .library: LibraryScreen()
        case .usage: UsageScreen(nav: nav)
        case .board: WorkspaceBoardScreen(store: store, work: work, nav: nav)
        }
    }
}

/// A workspace or buddy in a window of its own.
struct CampWindowView: View {
    @ObservedObject var store = BuddyStore.shared
    @ObservedObject var work = WorkspaceStore.shared
    @StateObject private var nav = CampNav()
    @StateObject private var menus = BCMenuHost()
    let target: CampTarget
    var body: some View {
        TargetScreen(store: store, work: work, nav: nav, target: target, standalone: true, openWindow: { _ in })
            .background(BC.content)
            .clipShape(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous))
            .padding(.horizontal, BC.inset).padding(.bottom, BC.inset).padding(.top, BC.titleHeight - 8)
            .overlay(alignment: .top) { WindowDragArea().frame(height: BC.titleHeight - 8) }
            .ignoresSafeArea(.container, edges: .top)
            .background(BC.frame.ignoresSafeArea())
            .bcMenus(menus)
            .preferredColorScheme(AppSettings.shared.campColorScheme)
    }
}

// MARK: - Title bar

struct CampTitleBar: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @Binding var sidebar: Bool
    let sidebarWidth: CGFloat
    /// Buddies are personal chats, not documents: dusk bot has no tab strip, so neither does this section.
    var hideTabs = false

    var body: some View {
        HStack(spacing: 0) {
            // Room for the window's own buttons, then the list toggle.
            // The window's own buttons and the list toggle always have room; the tabs start after the list when it is open.
            HStack(spacing: 4) {
                Spacer().frame(width: 84)
                BCIconButton(symbol: "sidebar.left", label: "Show or hide the list  \(ShortcutStore.shared.label(.toggleList))", size: 28, active: sidebar) { withAnimation(Tok.open) { sidebar.toggle() } }
            }
            .frame(width: max(116, BC.railWidth + (sidebar ? sidebarWidth + 8 : 0)), alignment: .leading)
            // The tabs scroll when there are many: the bar never asks the window for more width than it has.
            if hideTabs { HStack(spacing: 4) { BCIconButton(symbol: "plus", label: "New workspace  ⌘N", size: 28, active: nav.current == .new) { withAnimation(Tok.hover) { nav.open(.new) } }; Spacer(minLength: 0) } } else { ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach(nav.tabs, id: \.self) { tab($0) }
                    BCIconButton(symbol: "plus", label: "New workspace  \(ShortcutStore.shared.label(.newWorkspace))", size: 28, active: nav.current == .new) { withAnimation(Tok.hover) { nav.open(.new) } }
                }
                .padding(.trailing, 8)
            }
            .frame(maxWidth: .infinity, alignment: .leading) }
        }
        .frame(height: BC.titleHeight)
        .background(WindowDragArea())
    }

    private func tab(_ t: CampTarget) -> some View {
        let info = title(t)
        let on = nav.current == t
        return Button { withAnimation(Tok.hover) { nav.open(t) } } label: {
            HStack(spacing: 7) {
                BuddyView(id: info.face, size: 16)
                Text(info.title).font(BC.text(13, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2).lineLimit(1).frame(maxWidth: 170)
                if let dot = info.dot { Circle().fill(dot).frame(width: 6, height: 6) }
                Button { withAnimation(Tok.hover) { nav.close(t) } } label: {
                    Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3).frame(width: 16, height: 16).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().opacity(on ? 1 : 0).accessibilityLabel("Close \(info.title)")
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().accessibilityLabel(info.title).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func title(_ t: CampTarget) -> (title: String, face: BuddyID, dot: Color?) {
        switch t {
        case .workspace(let id):
            guard let w = work.workspace(id) else { return ("Workspace", .beepo, nil) }
            let b = store.buddy(w.buddy).map { store.shown($0) }
            return (w.title, b?.sprite ?? .beepo, b?.state.bcDot)
        case .buddy(let id):
            let b = store.buddy(id).map { store.shown($0) }
            return (b?.name ?? id, b?.sprite ?? .beepo, b?.state.bcDot)
        case .room(let id):
            let r = CampExtras.shared.rooms.first { $0.id == id }
            return (r?.name ?? "Crew room", r.flatMap { $0.members.first }.map { store.sprite(of: $0.buddy) } ?? .beepo, nil)
        case .race(let id):
            let r = CoreLink.shared.race(id)
            return (r?.title ?? "Race", .beepo, r?.status == "running" ? Tok.live : nil)
        case .new, .settings, .automations, .routines, .issues, .pulls, .library, .usage, .project, .board: return ("New workspace", .beepo, nil)
        }
    }
}

// MARK: - Rail

struct CampRail: View {
    @Binding var section: CampSection
    @ObservedObject var store: BuddyStore
    @ObservedObject var nav: CampNav

    var body: some View {
        VStack(spacing: 6) {
            item(.workspaces, "square.stack.3d.up", "Workspaces", badge: false)
            item(.buddies, "beepo", "Crew buddies", badge: false)
            item(.rooms, "bubble.left.and.bubble.right", "Crew rooms", badge: false)
            item(.tasks, "checklist", "Tasks", badge: store.needsYouCount > 0)
            item(.routines, "clock.arrow.circlepath", "Routines", badge: false)
            item(.automations, "bolt.horizontal", "Automations", badge: false)
            item(.issues, "tray.full", "Issues", badge: false)
            item(.pulls, "arrow.triangle.branch", "Pull requests", badge: false)
            item(.library, "books.vertical", "Library", badge: false)
            item(.usage, "chart.bar", "Usage", badge: false)
            Spacer(minLength: 0)   // Settings is the gear in the sidebar footer: one gear
        }
        .padding(.top, 4).padding(.bottom, Tok.s3)
        .frame(width: BC.railWidth)
    }

    private func item(_ s: CampSection, _ symbol: String, _ label: String, badge: Bool) -> some View {
        let place: CampTarget? = s == .routines ? .routines : s == .automations ? .automations : s == .issues ? .issues : s == .pulls ? .pulls : s == .library ? .library : s == .usage ? .usage : nil
        let isPlace = nav.current == .routines || nav.current == .automations || nav.current == .issues || nav.current == .pulls || nav.current == .library || nav.current == .usage
        let on = section == s && nav.current != .settings && (place != nil ? nav.current == place! : !isPlace)
        return Button { withAnimation(Tok.hover) { section = s; if let place { nav.open(place) } else if isPlace || nav.current == .settings || nav.current.isProject { nav.current = nav.tabs.last ?? .new } } } label: {
            Group {
                if symbol == "beepo" {
                    // Buddies: beepo as a line drawing, like the other rail icons.
                    BuddyOutline(id: .beepo, size: 22, color: on ? Tok.ink : Tok.ink2)
                } else {
                    Image(systemName: symbol).font(.system(size: 17, weight: .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                }
            }
                .frame(width: 36, height: 36)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? BC.selected : .clear))
                .overlay(alignment: .topTrailing) { if badge { Circle().fill(Tok.warning).frame(width: 7, height: 7).offset(x: -4, y: 4) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().bcTip(label, edge: .trailing).accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
    }
}

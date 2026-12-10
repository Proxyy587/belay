import SwiftUI

// What Base camp itself offers the palette: its places, its things, and what can be done to the thing you are looking at.
// Later pages register their own sources the same way (see PaletteRegistry); this file is the only one that knows Base camp's stores.

/// The few things only the window owns.
struct CampPaletteActions {
    var toggleSidebar: @MainActor () -> Void
}

@MainActor
enum PaletteSources {
    static func registerCamp(nav: CampNav, actions: CampPaletteActions) {
        PaletteRegistry.shared.register(source: "camp") { entries(nav: nav, actions: actions) }
    }

    private static func go(_ nav: CampNav, _ t: CampTarget) { withAnimation(Tok.open) { nav.open(t) } }

    private static func entries(nav: CampNav, actions: CampPaletteActions) -> [PaletteEntry] {
        let store = BuddyStore.shared, work = WorkspaceStore.shared, core = CoreLink.shared
        var out: [PaletteEntry] = []

        // Actions that always make sense.
        out.append(PaletteEntry(id: "act.new", title: "New workspace", group: "Actions", keywords: ["create", "task", "start"], symbol: "square.and.pencil", shortcut: ShortcutStore.shared.label(.newWorkspace), run: { go(nav, .new) }))
        out.append(PaletteEntry(id: "act.race", title: "Start a race", group: "Actions", keywords: ["compare", "agents", "versus"], symbol: "flag.2.crossed", run: {
            PaletteHandoff.shared.race = true
            go(nav, .new)
        }))
        out.append(PaletteEntry(id: "act.stopall", title: "Stop everything", group: "Actions", keywords: ["emergency", "halt", "cancel", "kill", "all", "buddies"], symbol: "stop.circle", run: { BuddyStore.shared.stopEverything() }))
        out.append(PaletteEntry(id: "act.sidebar", title: "Show or hide the list", group: "Actions", keywords: ["sidebar", "toggle"], symbol: "sidebar.left", shortcut: ShortcutStore.shared.label(.toggleList), run: actions.toggleSidebar))
        if nav.tabs.contains(nav.current) {
            out.append(PaletteEntry(id: "act.close", title: "Close this tab", group: "Actions", symbol: "xmark", shortcut: ShortcutStore.shared.label(.closeTab), run: { withAnimation(Tok.hover) { nav.close(nav.current) } }))
        }
        out.append(PaletteEntry(id: "act.automations", title: "Open automations", group: "Actions", keywords: ["schedule", "routines"], symbol: "clock.arrow.circlepath", suggested: false, run: { go(nav, .automations) }))
        out.append(PaletteEntry(id: "act.usage", title: "Open usage and cost", group: "Actions", keywords: ["tokens", "spend", "limits", "meter"], symbol: "chart.bar", run: { go(nav, .usage) }))
        out.append(PaletteEntry(id: "act.pulls", title: "Open pull requests", group: "Actions", keywords: ["github", "review", "checks", "pr"], symbol: "arrow.triangle.branch", run: { go(nav, .pulls) }))
        out.append(PaletteEntry(id: "act.library", title: "Open reports and reminders", group: "Actions", keywords: ["library", "reports", "reminders", "files", "notes"], symbol: "books.vertical", run: { go(nav, .library) }))
    out.append(PaletteEntry(id: "act.issues", title: "Open issues", group: "Actions", keywords: ["github", "linear", "tasks", "tickets"], symbol: "circle.dashed", run: { go(nav, .issues) }))
        for p in work.projects {
            out.append(PaletteEntry(id: "project.\(p.id)", title: p.name, subtitle: "Project settings", group: "Actions", keywords: ["scripts", "branch", "project"], symbol: "folder", suggested: false, run: { go(nav, .project(p.id)) }))
        }
        out.append(PaletteEntry(id: "act.settings", title: "Open settings", group: "Actions", symbol: "gearshape", suggested: false, shortcut: ShortcutStore.shared.label(.settings), run: { go(nav, .settings) }))

        // What can be done to the workspace on screen.
        if case .workspace(let id) = nav.current, let w = work.workspace(id) {
            out += workspaceActions(w, nav: nav)
        }

        // Things.
        for w in work.workspaces where !w.archived {
            let buddy = store.buddy(w.buddy).map { store.shown($0) }
            out.append(PaletteEntry(id: "ws.\(w.id)", title: w.title, subtitle: work.project(w.projectId)?.name ?? "", group: "Workspaces",
                                    keywords: [w.branch, buddy?.name ?? ""], symbol: "square.stack.3d.up", face: buddy?.sprite.rawValue, run: { go(nav, .workspace(w.id)) }))
        }
        for b in store.buddies {
            let s = store.shown(b)
            out.append(PaletteEntry(id: "buddy.\(b.id)", title: b.name, subtitle: b.job, group: "Crew buddies", symbol: "person", face: s.sprite.rawValue, run: { go(nav, .buddy(b.id)) }))
        }
        for r in CampExtras.shared.rooms {
            out.append(PaletteEntry(id: "room.\(r.id)", title: r.name, subtitle: r.members.count == 1 ? "1 Crew buddy" : "\(r.members.count) Crew buddies", group: "Crew rooms", symbol: "bubble.left.and.bubble.right", run: { go(nav, .room(r.id)) }))
        }
        for r in core.races {
            out.append(PaletteEntry(id: "race.\(r.id)", title: r.title, subtitle: r.status == "picked" ? "Picked" : RaceLogic.summary(r), group: "Races", symbol: "flag.2.crossed", run: { go(nav, .race(r.id)) }))
        }
        for a in core.automations {
            out.append(PaletteEntry(id: "auto.\(a.id)", title: a.name, subtitle: a.when, group: "Automations", keywords: [a.prompt], symbol: "clock.arrow.circlepath", run: {
                nav.automationId = a.id
                go(nav, .automations)
            }))
        }

        // Settings pages, found by typing.
        for s in SettingsSection.allCases {
            out.append(PaletteEntry(id: "set.\(s.rawValue)", title: s.title, subtitle: "Settings", group: "Settings", symbol: s.symbol, suggested: false, run: {
                nav.settingsSection = s
                go(nav, .settings)
            }))
        }

        out += agentEntries(nav: nav)
        return out
    }

    private static func workspaceActions(_ w: WorkspaceEntry, nav: CampNav) -> [PaletteEntry] {
        var out: [PaletteEntry] = []
        let pref = AppSettings.shared.preferredEditor
        let editors = OpenIn.installedEditors.sorted { $0.name == pref && $1.name != pref }
        for (i, e) in editors.enumerated() {
            out.append(PaletteEntry(id: "ws.editor.\(e.name)", title: "Open in \(e.name)", subtitle: w.title, group: "Actions", keywords: ["editor", "code", "ide"],
                                    symbol: "chevron.left.forwardslash.chevron.right", suggested: i == 0, run: {
                AppSettings.shared.preferredEditor = e.name
                OpenIn.editor(e.url, path: w.path)
            }))
        }
        out.append(PaletteEntry(id: "ws.finder", title: "Show in Finder", subtitle: w.title, group: "Actions", keywords: ["reveal", "folder"], symbol: "folder", suggested: false, run: { OpenIn.finder(w.path) }))
        out.append(PaletteEntry(id: "ws.terminal", title: "Open in Terminal", subtitle: w.title, group: "Actions", keywords: ["shell", "console"], symbol: "terminal", suggested: false, run: { OpenIn.terminal(w.path) }))
        out.append(PaletteEntry(id: "ws.commit", title: "Review changes and commit", subtitle: w.title, group: "Actions", keywords: ["diff", "git", "save"], symbol: "checkmark.circle", run: {
            PaletteHandoff.shared.changesFor = w.id
            go(nav, .workspace(w.id))
        }))
        return out
    }

    /// Agents for new chats, and models for the conversation on screen. Typed searches only: there can be dozens.
    private static func agentEntries(nav: CampNav) -> [PaletteEntry] {
        let prefs = AgentPrefs.shared
        var out: [PaletteEntry] = []
        for a in prefs.usable {
            out.append(PaletteEntry(id: "agent.\(a.id)", title: "Use \(a.name) for new chats", subtitle: prefs.defaultAgent == a.id ? "Current" : "", group: "Agents and models",
                                    keywords: ["switch", "agent", "engine"], symbol: "terminal", suggested: false, run: { prefs.setDefaultAgent(a.id) }))
        }
        let thread: String?
        switch nav.current {
        case .workspace(let id): thread = id
        case .buddy(let id): thread = id
        default: thread = nil
        }
        if let thread, let pick = prefs.resolved(thread: thread), let agent = prefs.choice(pick.engine) {
            for m in agent.models {
                out.append(PaletteEntry(id: "model.\(agent.id).\(m.id)", title: "Model: \(m.name)", subtitle: pick.model == m.id ? "Current" : agent.name, group: "Agents and models",
                                        keywords: ["switch", "change", m.provider ?? ""], symbol: "cpu", suggested: false, run: {
                    var p = pick; p.model = m.id; p.effort = nil
                    prefs.set(p, thread: thread)
                }))
            }
        }
        return out
    }
}

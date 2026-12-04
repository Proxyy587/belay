import SwiftUI

// The terminals of one workspace as tabs and splits (B-051). The model holds the arrangement (TermLayout), the views that draw each shell, and what is
// waiting to be placed. belayd keeps the arrangement (`terminal.layout.*`) and owns the shells, so both survive quitting Belay. Nothing here runs on a
// timer: the arrangement changes when you act, and the views draw when bytes arrive.

@MainActor
final class TerminalSpace: ObservableObject {
    static let maxShells = 6 // belayd's limit per workspace

    let workspace: String
    @Published private(set) var layout = TermLayout()
    @Published private(set) var loaded = false
    /// The pane that should take keyboard focus the next time it is on screen (set by actions, cleared by the pane when it has taken it).
    var focusWanted: String?

    private enum Placement { case tab, split(String?, SplitAxis) }
    private var placements: [(Placement, Date)] = []
    private var asked = false
    private var views: [String: TerminalView] = [:]
    private let core = CoreLink.shared

    init(workspace: String) { self.workspace = workspace }

    // MARK: Loading

    func load() {
        guard !asked else { reconcile(); return }
        asked = true
        core.loadTerminalLayout(workspace)
    }

    fileprivate func arrived(_ raw: String?) {
        layout = TermLayout.decode(raw) ?? TermLayout()
        loaded = true
        reconcile()
        focusWanted = layout.focusedLeaf
    }

    /// Match the arrangement to the shells belayd really has (agents open some, some end, some were closed by hand).
    func reconcile() {
        guard loaded, core.terminalsListed else { return }
        var next = layout
        next.reconcile(live: shells.map(\.id))
        if next != layout { layout = next; save() }
        for id in views.keys where !next.allLeaves.contains(id) { drop(id) }
    }

    var shells: [TerminalDTO] { core.terminals.filter { $0.workspaceId == workspace } }
    var canOpen: Bool { shells.filter { $0.exit == nil }.count < Self.maxShells }
    func shell(_ id: String) -> TerminalDTO? { core.terminals.first { $0.id == id } }

    // MARK: Actions

    func newTab() { open(.tab) }
    func split(_ axis: SplitAxis) { open(.split(layout.focusedLeaf, axis)) }

    private func open(_ p: Placement) {
        guard loaded, canOpen else { return }
        placements.removeAll { Date().timeIntervalSince($0.1) > 5 }
        placements.append((p, Date()))
        core.openTerminal(workspace)
    }

    fileprivate func opened(_ id: String) {
        placements.removeAll { Date().timeIntervalSince($0.1) > 5 }
        let p = placements.isEmpty ? Placement.tab : placements.removeFirst().0
        var next = layout
        if next.allLeaves.contains(id) { return }
        switch p {
        case .tab: next.addTab(id)
        case .split(let leaf, let axis): next.split(leaf, axis: axis, new: id)
        }
        layout = next
        focusWanted = id
        save()
    }

    func closePane(_ leaf: String) {
        core.closeTerminal(leaf)
        var next = layout
        next.remove(leaf)
        layout = next
        drop(leaf)
        focusWanted = next.focusedLeaf
        save()
    }

    func closeTab(_ id: String) {
        guard let t = layout.tabs.first(where: { $0.id == id }) else { return }
        for leaf in t.root.leaves { closePane(leaf) }
    }

    func selectTab(_ id: String) {
        guard layout.active != id else { return }
        layout.active = id
        focusWanted = layout.activeTab?.focus
        save()
    }

    /// Show a shell: its tab, and the keyboard in it (the Activity list uses this).
    func reveal(_ leaf: String) {
        layout.focus(leaf)
        focusWanted = leaf
        save()
    }

    func setRatio(_ r: Double, tab: String, path: [Bool], commit: Bool) {
        layout.setRatio(r, tab: tab, path: path)
        if commit { save() }
    }

    fileprivate func focused(_ leaf: String) {
        guard layout.focusedLeaf != leaf else { return }
        layout.focus(leaf)
        save()
    }

    func perform(_ c: TerminalCommand) {
        switch c {
        case .newTab: newTab()
        case .splitRight: split(.columns)
        case .splitDown: split(.rows)
        case .closePane: if let f = layout.focusedLeaf { closePane(f) }
        case .nextTab: layout.step(tabs: 1); focusWanted = layout.focusedLeaf; save()
        case .previousTab: layout.step(tabs: -1); focusWanted = layout.focusedLeaf; save()
        case .nextPane: layout.step(panes: 1); focusWanted = layout.focusedLeaf; save()
        case .previousPane: layout.step(panes: -1); focusWanted = layout.focusedLeaf; save()
        }
    }

    // MARK: Views

    func view(for id: String) -> TerminalView {
        if let v = views[id] { return v }
        let v = TerminalView(id: id)
        v.onCommand = { [weak self] c in self?.perform(c) }
        v.onFocus = { [weak self] in self?.focused(id) }
        views[id] = v
        return v
    }

    private func drop(_ id: String) {
        views[id]?.detach()
        views[id] = nil
    }

    /// A tab is named for the shell it has focus in; two tabs with the same name get a number.
    func title(of tab: TermTab) -> String {
        let base = shell(tab.focus)?.name ?? "shell"
        let same = layout.tabs.filter { (shell($0.focus)?.name ?? "shell") == base }
        guard same.count > 1, let n = same.firstIndex(where: { $0.id == tab.id }), n > 0 else { return base }
        return "\(base) \(n + 1)"
    }

    private func save() { core.saveTerminalLayout(workspace, layout.encoded()) }
}

/// One TerminalSpace per workspace, kept while the app runs so switching workspaces or closing the panel loses nothing.
@MainActor
final class TerminalSpaces {
    static let shared = TerminalSpaces()
    private var spaces: [String: TerminalSpace] = [:]

    private init() {
        let core = CoreLink.shared
        core.onTerminalOpened = { [weak self] ws, id in self?.space(ws).opened(id) }
        core.onTerminalLayout = { [weak self] ws, raw in self?.space(ws).arrived(raw) }
    }

    func space(_ workspace: String) -> TerminalSpace {
        if let s = spaces[workspace] { return s }
        let s = TerminalSpace(workspace: workspace)
        spaces[workspace] = s
        return s
    }
}

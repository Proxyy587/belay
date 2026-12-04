import Foundation

// How a workspace's terminals are arranged: tabs, and inside each tab a tree of splits whose leaves are shells (B-051). Pure value types with
// no UI, so the rules (split, close, merge with what is really running) can be checked on their own. belayd keeps the encoded string per
// workspace; it never looks inside.

enum SplitAxis: String, Codable, Equatable { case columns, rows } // columns: side by side. rows: stacked.

indirect enum PaneNode: Codable, Equatable {
    case leaf(String)
    case split(SplitAxis, ratio: Double, first: PaneNode, second: PaneNode)

    var leaves: [String] {
        switch self {
        case .leaf(let id): return [id]
        case .split(_, _, let a, let b): return a.leaves + b.leaves
        }
    }
    func contains(_ id: String) -> Bool { leaves.contains(id) }

    /// This node with `id` split in two: the old shell first, `new` second.
    func splitting(_ id: String, axis: SplitAxis, new: String) -> PaneNode {
        switch self {
        case .leaf(let l): return l == id ? .split(axis, ratio: 0.5, first: .leaf(l), second: .leaf(new)) : self
        case .split(let ax, let r, let a, let b): return .split(ax, ratio: r, first: a.splitting(id, axis: axis, new: new), second: b.splitting(id, axis: axis, new: new))
        }
    }

    /// This node without `id`: its sibling takes the whole space. nil when `id` was all there was.
    func removing(_ id: String) -> PaneNode? {
        switch self {
        case .leaf(let l): return l == id ? nil : self
        case .split(let ax, let r, let a, let b):
            let na = a.removing(id), nb = b.removing(id)
            switch (na, nb) {
            case (nil, nil): return nil
            case (let x?, nil): return x
            case (nil, let y?): return y
            case (let x?, let y?): return .split(ax, ratio: r, first: x, second: y)
            }
        }
    }

    /// Set the ratio of the split found by following `path` (false: first side, true: second) from here.
    func settingRatio(_ ratio: Double, at path: [Bool]) -> PaneNode {
        guard case .split(let ax, let r, let a, let b) = self else { return self }
        guard let step = path.first else { return .split(ax, ratio: min(0.85, max(0.15, ratio)), first: a, second: b) }
        let rest = Array(path.dropFirst())
        return step ? .split(ax, ratio: r, first: a, second: b.settingRatio(ratio, at: rest)) : .split(ax, ratio: r, first: a.settingRatio(ratio, at: rest), second: b)
    }
}

struct TermTab: Codable, Equatable, Identifiable {
    var id: String
    var root: PaneNode
    var focus: String
}

struct TermLayout: Codable, Equatable {
    var tabs: [TermTab] = []
    var active: String?

    static func tabId() -> String { String(UUID().uuidString.prefix(8)).lowercased() }

    var activeTab: TermTab? { tabs.first { $0.id == active } ?? tabs.first }
    var allLeaves: [String] { tabs.flatMap { $0.root.leaves } }
    func tab(of leaf: String) -> TermTab? { tabs.first { $0.root.contains(leaf) } }
    var focusedLeaf: String? { activeTab?.focus }

    /// A new tab holding one shell, shown at once.
    mutating func addTab(_ leaf: String, id: String = TermLayout.tabId()) {
        tabs.append(TermTab(id: id, root: .leaf(leaf), focus: leaf))
        active = id
    }

    /// Split `leaf` (default: the focused one). The new shell takes focus.
    mutating func split(_ leaf: String? = nil, axis: SplitAxis, new: String) {
        guard let target = leaf ?? focusedLeaf, let i = tabs.firstIndex(where: { $0.root.contains(target) }) else { addTab(new); return }
        tabs[i].root = tabs[i].root.splitting(target, axis: axis, new: new)
        tabs[i].focus = new
        active = tabs[i].id
    }

    /// Take a shell out of the arrangement (closed, or gone). Its sibling takes the space and focus; an empty tab goes away.
    mutating func remove(_ leaf: String) {
        guard let i = tabs.firstIndex(where: { $0.root.contains(leaf) }) else { return }
        let before = tabs[i].root.leaves
        if let root = tabs[i].root.removing(leaf) {
            tabs[i].root = root
            if tabs[i].focus == leaf {
                let at = before.firstIndex(of: leaf) ?? 0
                let now = root.leaves
                tabs[i].focus = now[min(max(0, at - 1), now.count - 1)]
            }
        } else {
            let was = tabs[i].id
            tabs.remove(at: i)
            if active == was { active = tabs.isEmpty ? nil : tabs[min(i, tabs.count - 1)].id }
        }
    }

    mutating func focus(_ leaf: String) {
        guard let i = tabs.firstIndex(where: { $0.root.contains(leaf) }) else { return }
        tabs[i].focus = leaf
        active = tabs[i].id
    }

    /// Move to the next (+1) or previous (-1) tab, wrapping.
    mutating func step(tabs by: Int) {
        guard tabs.count > 1, let cur = tabs.firstIndex(where: { $0.id == activeTab?.id }) else { return }
        active = tabs[((cur + by) % tabs.count + tabs.count) % tabs.count].id
    }

    /// Move focus to the next (+1) or previous (-1) pane of the current tab, wrapping.
    mutating func step(panes by: Int) {
        guard let t = activeTab, let i = tabs.firstIndex(where: { $0.id == t.id }) else { return }
        let l = t.root.leaves
        guard l.count > 1, let cur = l.firstIndex(of: t.focus) else { return }
        tabs[i].focus = l[((cur + by) % l.count + l.count) % l.count]
    }

    mutating func setRatio(_ ratio: Double, tab id: String, path: [Bool]) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[i].root = tabs[i].root.settingRatio(ratio, at: path)
    }

    /// Match the arrangement to the shells that really exist: forget the ones that are gone, and give each one nobody placed (an agent opened
    /// it, or the arrangement was lost) a tab of its own.
    mutating func reconcile(live: [String]) {
        let have = Set(live)
        for leaf in allLeaves where !have.contains(leaf) { remove(leaf) }
        let placed = Set(allLeaves)
        let keep = active
        for id in live where !placed.contains(id) { addTab(id) }
        if let keep, tabs.contains(where: { $0.id == keep }) { active = keep }
    }

    func encoded() -> String { (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}" }
    static func decode(_ s: String?) -> TermLayout? { s.flatMap { $0.data(using: .utf8) }.flatMap { try? JSONDecoder().decode(TermLayout.self, from: $0) } }
}

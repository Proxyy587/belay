import Foundation

// Keyboard shortcuts as plain data: what can be bound, what is taken, what a chord looks like. No AppKit here, so the
// self-test (scripts/shortcuts-selftest.sh) can compile it alone.

/// A key plus modifiers. `key` is one lowercase character ("n", ",", "\\"); `mods` is a bit set (see `Mod`).
struct KeyCombo: Codable, Hashable, Sendable {
    var key: String
    var mods: Int

    enum Mod { static let command = 1, shift = 2, option = 4, control = 8 }

    var hasCommand: Bool { mods & Mod.command != 0 }
    var hasShift: Bool { mods & Mod.shift != 0 }
    var hasOption: Bool { mods & Mod.option != 0 }
    var hasControl: Bool { mods & Mod.control != 0 }

    /// Mac order: control, option, shift, command, then the key.
    var chips: [String] {
        var out: [String] = []
        if hasControl { out.append("⌃") }
        if hasOption { out.append("⌥") }
        if hasShift { out.append("⇧") }
        if hasCommand { out.append("⌘") }
        out.append(key.uppercased())
        return out
    }
    var text: String { chips.joined() }
}

/// Every shortcut Belay owns. `rebindable` ones can be changed; the others are listed so conflicts are caught.
enum ShortcutID: String, CaseIterable, Codable, Sendable {
    case search, newWorkspace, toggleList, closeTab, settings, home
    case closeWindow, saveProject, dictate
    case termNewTab, termSplitRight, termSplitDown, termClosePane
    case hide, quit, minimize

    var title: String {
        switch self {
        case .search: "Search"
        case .newWorkspace: "New workspace"
        case .toggleList: "Show or hide the list"
        case .closeTab: "Close the tab"
        case .settings: "Settings"
        case .home: "Belay Home"
        case .closeWindow: "Close the window"
        case .saveProject: "Save project settings"
        case .dictate: "Dictate in the composer"
        case .termNewTab: "New terminal tab"
        case .termSplitRight: "Split terminal right"
        case .termSplitDown: "Split terminal down"
        case .termClosePane: "Close terminal pane"
        case .hide: "Hide Belay"
        case .quit: "Quit Belay"
        case .minimize: "Minimize"
        }
    }

    var rebindable: Bool {
        switch self {
        case .search, .newWorkspace, .toggleList, .closeTab, .settings, .home: true
        default: false
        }
    }

    enum Group: String, CaseIterable { case belay = "Belay", fixed = "Fixed", terminal = "Terminal", system = "macOS" }
    var group: Group {
        switch self {
        case .search, .newWorkspace, .toggleList, .closeTab, .settings, .home: .belay
        case .closeWindow, .saveProject, .dictate: .fixed
        case .termNewTab, .termSplitRight, .termSplitDown, .termClosePane: .terminal
        case .hide, .quit, .minimize: .system
        }
    }

    /// Why a fixed one cannot be changed, shown as the row's detail.
    var fixedNote: String? {
        switch self {
        case .closeWindow, .minimize, .hide, .quit: "Set by macOS."
        case .saveProject: "On the project page only."
        case .dictate: "In the composer only."
        case .termNewTab, .termSplitRight, .termSplitDown, .termClosePane: "While a terminal has focus."
        default: nil
        }
    }

    static let defaults: [ShortcutID: KeyCombo] = [
        .search: KeyCombo(key: "k", mods: KeyCombo.Mod.command),
        .newWorkspace: KeyCombo(key: "n", mods: KeyCombo.Mod.command),
        .toggleList: KeyCombo(key: "\\", mods: KeyCombo.Mod.command),
        .closeTab: KeyCombo(key: "w", mods: KeyCombo.Mod.command | KeyCombo.Mod.shift),
        .settings: KeyCombo(key: ",", mods: KeyCombo.Mod.command),
        .home: KeyCombo(key: "0", mods: KeyCombo.Mod.command),
        .closeWindow: KeyCombo(key: "w", mods: KeyCombo.Mod.command),
        .saveProject: KeyCombo(key: "s", mods: KeyCombo.Mod.command),
        .dictate: KeyCombo(key: "d", mods: KeyCombo.Mod.command | KeyCombo.Mod.shift),
        .termNewTab: KeyCombo(key: "t", mods: KeyCombo.Mod.command),
        .termSplitRight: KeyCombo(key: "d", mods: KeyCombo.Mod.command),
        .termSplitDown: KeyCombo(key: "d", mods: KeyCombo.Mod.command | KeyCombo.Mod.shift),
        .termClosePane: KeyCombo(key: "w", mods: KeyCombo.Mod.command),
        .hide: KeyCombo(key: "h", mods: KeyCombo.Mod.command),
        .quit: KeyCombo(key: "q", mods: KeyCombo.Mod.command),
        .minimize: KeyCombo(key: "m", mods: KeyCombo.Mod.command),
    ]
}

enum ShortcutLogic {
    /// Editing keys macOS text fields rely on. Binding them would break copy and paste everywhere.
    static let reserved: Set<KeyCombo> = Set(["c", "v", "x", "a", "z"].map { KeyCombo(key: $0, mods: KeyCombo.Mod.command) }
        + [KeyCombo(key: "z", mods: KeyCombo.Mod.command | KeyCombo.Mod.shift)])

    enum Verdict: Equatable {
        case ok
        case needsModifier          // a bare letter would steal typing
        case reserved               // copy, paste and friends
        case conflict(ShortcutID)   // another shortcut already has it
    }

    /// The effective binding of every shortcut: the default unless overridden.
    static func effective(_ overrides: [ShortcutID: KeyCombo]) -> [ShortcutID: KeyCombo] {
        var out = ShortcutID.defaults
        for (k, v) in overrides where k.rebindable { out[k] = v }
        return out
    }

    static func check(_ combo: KeyCombo, for id: ShortcutID, in overrides: [ShortcutID: KeyCombo]) -> Verdict {
        if !(combo.hasCommand || combo.hasControl || combo.hasOption) { return .needsModifier }
        if reserved.contains(combo) { return .reserved }
        let all = effective(overrides)
        // Stable order so the warning always names the same owner.
        for other in ShortcutID.allCases where other != id && all[other] == combo { return .conflict(other) }
        return .ok
    }

    /// Bind `combo` to `id`. A conflicting owner gets `id`'s old binding (a swap), so nothing is ever left without a key.
    /// Fixed owners cannot be swapped, so that case is refused (returns nil).
    static func assign(_ combo: KeyCombo, to id: ShortcutID, swap: Bool, in overrides: [ShortcutID: KeyCombo]) -> [ShortcutID: KeyCombo]? {
        guard id.rebindable else { return nil }
        var next = overrides
        switch check(combo, for: id, in: overrides) {
        case .ok: break
        case .conflict(let other):
            guard swap, other.rebindable else { return nil }
            next[other] = effective(overrides)[id]
        default: return nil
        }
        next[id] = combo
        // Drop entries equal to the default, so Reset and the stored data stay minimal.
        for (k, v) in next where ShortcutID.defaults[k] == v { next[k] = nil }
        return next
    }

    static func reset(_ id: ShortcutID, in overrides: [ShortcutID: KeyCombo]) -> [ShortcutID: KeyCombo] {
        var next = overrides; next[id] = nil; return next
    }
}

/// When a session changes, whether that is news worth a sound. Only a real change counts: the first list after a connect,
/// or a repeat of the same status, is silent.
enum AttentionLogic {
    enum Event: Equatable { case finished, needsYou }

    static func event(from old: String?, to new: String) -> Event? {
        guard old != nil, old != new else { return nil }
        switch new {
        case "review": return .finished
        case "permission", "failed": return .needsYou
        default: return nil
        }
    }

    /// What the Dock badge shows: the count, or nothing when it is off or zero.
    static func badge(count: Int, enabled: Bool) -> String? { enabled && count > 0 ? "\(count)" : nil }
}

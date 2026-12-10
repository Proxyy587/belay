import AppKit
import SwiftUI

/// The user's shortcut choices, saved in UserDefaults. The rules live in ShortcutsLogic.swift; this holds the state and
/// turns a chord into what SwiftUI and the menu bar need.
@MainActor
final class ShortcutStore: ObservableObject {
    static let shared = ShortcutStore()
    private let key = "shortcutOverrides"
    @Published private(set) var overrides: [ShortcutID: KeyCombo]

    private init() {
        var out: [ShortcutID: KeyCombo] = [:]
        if let data = UserDefaults.standard.data(forKey: key), let raw = try? JSONDecoder().decode([String: KeyCombo].self, from: data) {
            for (k, v) in raw { if let id = ShortcutID(rawValue: k), id.rebindable { out[id] = v } }
        }
        overrides = out
    }

    func combo(_ id: ShortcutID) -> KeyCombo { ShortcutLogic.effective(overrides)[id] ?? ShortcutID.defaults[id]! }
    func label(_ id: ShortcutID) -> String { combo(id).text }
    func isCustom(_ id: ShortcutID) -> Bool { overrides[id] != nil }

    /// Returns false when the change was refused (see `ShortcutLogic.assign`).
    @discardableResult func assign(_ c: KeyCombo, to id: ShortcutID, swap: Bool) -> Bool {
        guard let next = ShortcutLogic.assign(c, to: id, swap: swap, in: overrides) else { return false }
        set(next); return true
    }
    func reset(_ id: ShortcutID) { set(ShortcutLogic.reset(id, in: overrides)) }
    func resetAll() { set([:]) }

    private func set(_ next: [ShortcutID: KeyCombo]) {
        overrides = next
        let raw = Dictionary(uniqueKeysWithValues: next.map { ($0.key.rawValue, $0.value) })
        if let data = try? JSONEncoder().encode(raw) { UserDefaults.standard.set(data, forKey: key) }
        (NSApp.delegate as? BelayApp)?.refreshMenuShortcuts()
    }

    // MARK: for SwiftUI and AppKit

    static func keyEquivalent(_ c: KeyCombo) -> KeyEquivalent { KeyEquivalent(c.key.first ?? " ") }
    static func eventModifiers(_ c: KeyCombo) -> EventModifiers {
        var m: EventModifiers = []
        if c.hasCommand { m.insert(.command) }
        if c.hasShift { m.insert(.shift) }
        if c.hasOption { m.insert(.option) }
        if c.hasControl { m.insert(.control) }
        return m
    }
    static func flags(_ c: KeyCombo) -> NSEvent.ModifierFlags {
        var m: NSEvent.ModifierFlags = []
        if c.hasCommand { m.insert(.command) }
        if c.hasShift { m.insert(.shift) }
        if c.hasOption { m.insert(.option) }
        if c.hasControl { m.insert(.control) }
        return m
    }
    /// A chord from a key press, or nil for keys that are not one printable character (arrows, function keys).
    nonisolated static func combo(from e: NSEvent) -> KeyCombo? {
        guard let ch = e.charactersIgnoringModifiers?.lowercased(), ch.count == 1, let u = ch.unicodeScalars.first,
              u.value >= 0x21, u.value < 0x7F else { return nil }
        let f = e.modifierFlags
        var mods = 0
        if f.contains(.command) { mods |= KeyCombo.Mod.command }
        if f.contains(.shift) { mods |= KeyCombo.Mod.shift }
        if f.contains(.option) { mods |= KeyCombo.Mod.option }
        if f.contains(.control) { mods |= KeyCombo.Mod.control }
        return KeyCombo(key: ch, mods: mods)
    }
}

extension View {
    /// Bind a hidden button's key to a user-chosen shortcut.
    func shortcut(_ id: ShortcutID, _ store: ShortcutStore) -> some View {
        let c = store.combo(id)
        return keyboardShortcut(ShortcutStore.keyEquivalent(c), modifiers: ShortcutStore.eventModifiers(c))
    }
}

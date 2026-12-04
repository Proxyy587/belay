import SwiftUI

// The command palette's state and its registry. A page that wants to be found calls
//     PaletteRegistry.shared.register(source: "tasks") { [PaletteEntry(...)] }
// once (and `unregister(source:)` when it goes). The provider runs each time the palette opens, so what it returns is always current.
// The palette itself never learns what a page is.

@MainActor
final class PaletteRegistry {
    static let shared = PaletteRegistry()
    private var sources: [(name: String, provider: @MainActor () -> [PaletteEntry])] = []

    /// Registering a name again replaces its provider (a window that reopens does not duplicate its commands).
    func register(source: String, _ provider: @escaping @MainActor () -> [PaletteEntry]) {
        sources.removeAll { $0.name == source }
        sources.append((source, provider))
    }
    func unregister(source: String) { sources.removeAll { $0.name == source } }

    func entries() -> [PaletteEntry] {
        var seen = Set<String>()
        return sources.flatMap { $0.provider() }.filter { seen.insert($0.id).inserted }
    }
}

/// A request the palette makes of a screen that is not in its hands ("open the Changes tab", "start in race mode"). The screen takes it
/// when it appears, or when it changes while it is showing.
@MainActor
final class PaletteHandoff: ObservableObject {
    static let shared = PaletteHandoff()
    @Published var changesFor: String?
    @Published var race = false
    func takeChanges(_ id: String) -> Bool { if changesFor == id { changesFor = nil; return true }; return false }
    func takeRace() -> Bool { let r = race; race = false; return r }
}

@MainActor
final class PaletteModel: ObservableObject {
    @Published private(set) var isOpen = false
    @Published var query = "" { didSet { if query != oldValue { selection = 0; refresh() } } }
    @Published var selection = 0
    @Published private(set) var hits: [PaletteHit] = []
    @Published private(set) var recentIds: [String]

    private var entries: [PaletteEntry] = []
    private static let key = "palette.recent"

    init() { recentIds = UserDefaults.standard.stringArray(forKey: Self.key) ?? [] }

    func toggle() { isOpen ? close() : open() }

    func open() {
        entries = PaletteRegistry.shared.entries()
        query = ""
        selection = 0
        refresh()
        withAnimation(Tok.reveal) { isOpen = true }
    }

    func close() { withAnimation(Tok.hover) { isOpen = false } }

    private func refresh() { hits = PaletteRanker.rank(entries, query: query, recents: recentIds) }

    func move(_ step: Int) { selection = PaletteRanker.move(selection, by: step, count: hits.count) }

    func run(_ index: Int? = nil) {
        let i = index ?? selection
        guard hits.indices.contains(i) else { return }
        let entry = hits[i].entry
        recentIds = PaletteRecents.record(entry.id, in: recentIds)
        UserDefaults.standard.set(recentIds, forKey: Self.key)
        close()
        entry.run()
    }
}

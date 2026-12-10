import Foundation

// The browser pane's tabs, viewport, zoom and history as plain values (B-097). No WebKit and no UI here, so a self-test can run all of it
// (scripts/browsertabs-selftest.sh). What is saved is only addresses and titles: a restored address that is not http or https is dropped,
// so a hand-edited or corrupt file can never make the pane open a file: or javascript: address.

enum BrowserViewport: String, Codable, CaseIterable, Equatable {
    case fit, phone, tablet, desktop
    /// The width of the page container in points; nil fills the pane.
    var width: Double? {
        switch self { case .fit: nil; case .phone: 390; case .tablet: 820; case .desktop: 1280 }
    }
    var title: String {
        switch self { case .fit: "Fit pane"; case .phone: "Phone, 390"; case .tablet: "Tablet, 820"; case .desktop: "Desktop, 1280" }
    }
    var short: String {
        switch self { case .fit: "Fit"; case .phone: "Phone"; case .tablet: "Tablet"; case .desktop: "Desktop" }
    }
    var symbol: String {
        switch self { case .fit: "rectangle.expand.vertical"; case .phone: "iphone"; case .tablet: "ipad"; case .desktop: "desktopcomputer" }
    }
}

enum BrowserZoom {
    static let steps: [Double] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]
    static let minimum = 0.25, maximum = 3.0
    static func clamp(_ z: Double) -> Double { z.isFinite ? min(maximum, max(minimum, z)) : 1 }
    /// The next step up (or the top). A zoom that is between steps snaps to the next one beyond it.
    static func zoomIn(_ z: Double) -> Double { steps.first { $0 > clamp(z) + 0.001 } ?? maximum }
    static func zoomOut(_ z: Double) -> Double { steps.last { $0 < clamp(z) - 0.001 } ?? minimum }
    static func label(_ z: Double) -> String { "\(Int((clamp(z) * 100).rounded()))%" }
}

struct BrowserTab: Codable, Identifiable, Equatable {
    var id: String
    var address: String
    var title: String
}

struct BrowserTabSet: Codable, Equatable {
    static let maxTabs = 12
    var tabs: [BrowserTab]
    var active: String
    var viewport: BrowserViewport
    var zoom: Double

    init() {
        let t = BrowserTab(id: UUID().uuidString, address: "", title: "")
        tabs = [t]; active = t.id; viewport = .fit; zoom = 1
    }

    var current: BrowserTab { tabs.first { $0.id == active } ?? tabs[0] }
    var isFull: Bool { tabs.count >= Self.maxTabs }

    /// A new tab, selected. At the limit nothing opens and the active tab stays (returns nil).
    @discardableResult mutating func open(_ address: String = "") -> String? {
        guard !isFull else { return nil }
        let t = BrowserTab(id: UUID().uuidString, address: Self.web(address) ?? "", title: "")
        // A new tab opens beside the active one, as a browser does.
        let at = (tabs.firstIndex { $0.id == active } ?? tabs.count - 1) + 1
        tabs.insert(t, at: at)
        active = t.id
        return t.id
    }

    /// Close a tab. The one beside it is selected; closing the last leaves one empty tab, never none.
    mutating func close(_ id: String) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs.remove(at: i)
        if tabs.isEmpty { let t = BrowserTab(id: UUID().uuidString, address: "", title: ""); tabs = [t]; active = t.id; return }
        if active == id { active = tabs[min(i, tabs.count - 1)].id }
    }

    mutating func select(_ id: String) { if tabs.contains(where: { $0.id == id }) { active = id } }
    mutating func selectNext() { step(1) }
    mutating func selectPrevious() { step(-1) }
    private mutating func step(_ d: Int) {
        guard let i = tabs.firstIndex(where: { $0.id == active }), tabs.count > 1 else { return }
        active = tabs[(i + d + tabs.count) % tabs.count].id
    }

    mutating func update(_ id: String, address: String? = nil, title: String? = nil) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        if let address { tabs[i].address = Self.web(address) ?? "" }
        if let title { tabs[i].title = String(title.prefix(120)) }
    }

    /// The address if it is a web page (http or https), else nil.
    static func web(_ s: String) -> String? {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let u = URL(string: t), let sc = u.scheme?.lowercased(), sc == "http" || sc == "https", u.host != nil else { return nil }
        return t
    }

    /// What was read from disk, made safe: web addresses only, no repeated ids, at most the limit, a real active tab, zoom in range.
    func sanitized() -> BrowserTabSet {
        var out = BrowserTabSet()
        var seen = Set<String>()
        var kept: [BrowserTab] = []
        for t in tabs where kept.count < Self.maxTabs && !t.id.isEmpty && t.id.count <= 64 && seen.insert(t.id).inserted {
            kept.append(BrowserTab(id: t.id, address: Self.web(t.address) ?? "", title: String(t.title.prefix(120))))
        }
        if !kept.isEmpty { out.tabs = kept }
        out.active = out.tabs.contains { $0.id == active } ? active : out.tabs[0].id
        out.viewport = viewport
        out.zoom = BrowserZoom.clamp(zoom)
        return out
    }
}

/// Pages visited in a workspace's pane, newest first, for the address field's suggestions.
struct BrowserHistory: Codable, Equatable {
    struct Entry: Codable, Equatable { var address: String; var title: String }
    static let cap = 60
    var entries: [Entry] = []

    /// A visit moves an address to the front; the same page is never listed twice. Only web pages are kept.
    mutating func record(_ address: String, title: String) {
        guard let a = BrowserTabSet.web(address) else { return }
        entries.removeAll { $0.address == a }
        entries.insert(Entry(address: a, title: String(title.prefix(120))), at: 0)
        if entries.count > Self.cap { entries.removeLast(entries.count - Self.cap) }
    }

    /// Entries whose address or title contains what was typed (any case), newest first, at most `limit`. Nothing typed gives the latest few.
    func matches(_ typed: String, limit: Int = 6) -> [Entry] {
        let q = typed.trimmingCharacters(in: .whitespaces).lowercased()
        let hits = q.isEmpty ? entries : entries.filter { $0.address.lowercased().contains(q) || $0.title.lowercased().contains(q) }
        return Array(hits.prefix(limit))
    }
}

/// The saved form of every workspace's tabs and history (one small JSON value). Reading is forgiving: garbage gives nothing, not a crash.
struct BrowserSaved: Codable, Equatable {
    var sets: [String: BrowserTabSet] = [:]
    var history: [String: BrowserHistory] = [:]

    func encoded() -> Data? { try? JSONEncoder().encode(self) }
    static func decode(_ data: Data?) -> BrowserSaved {
        guard let data, let s = try? JSONDecoder().decode(BrowserSaved.self, from: data) else { return BrowserSaved() }
        var out = BrowserSaved()
        for (k, v) in s.sets.prefix(200) where !k.isEmpty && k.count <= 60 { out.sets[k] = v.sanitized() }
        for (k, v) in s.history.prefix(200) where !k.isEmpty && k.count <= 60 {
            var h = BrowserHistory()
            for e in v.entries.reversed() { h.record(e.address, title: e.title) }
            out.history[k] = h
        }
        return out
    }
}

import Foundation

/// Everything about how Belay looks and moves, as one Codable value (ADR 0015).
/// `Tok` resolves every token from the active theme, so a user can change fonts, colours, surfaces, shapes, layout and
/// motion, and save or share the result as JSON. Presets follow docs/design.md; user edits are the user's call.
struct Theme: Codable, Equatable {
    var name: String

    // Typography
    var uiFont: String                 // font family, or "System"
    var monoFont: String               // fixed-pitch family, or "System Mono"
    var textScale: Double              // 0.85 … 1.3
    var statusUppercase: Bool
    var statusTracking: Double         // points

    // Colour (hex)
    var ink: String
    var ink2Opacity: Double
    var ink3Opacity: Double
    var accent: String
    var live: String

    // Surface
    var background: Background
    var backgroundColor: String
    var glassTint: Double              // 0 … 1 darkness over the blur
    var shadow: Double                 // 0 … 1

    // Shape and layout
    var width: Double                  // points, 360 … 560
    var roundness: Double              // 0.5 … 1.6 multiplier on corner radii
    var density: Density
    var rows: [RowSetting]

    // Motion
    var speed: Double                  // 0.6 … 1.6 multiplier (higher = faster)
    var blur: Double                   // 0 … 16 points of blur on reveals and swaps
    var bounce: Double                 // 0 … 0.3
    var motion: MotionPreference

    enum Background: String, Codable, CaseIterable, Identifiable { case solid, glass; var id: String { rawValue }
        var name: String { self == .solid ? "Solid" : "Glass" } }
    enum Density: String, Codable, CaseIterable, Identifiable { case compact, regular, comfortable; var id: String { rawValue }
        var name: String { rawValue.capitalized }
        var rowHeight: CGFloat { switch self { case .compact: 36; case .regular: 44; case .comfortable: 52 } } }
    enum MotionPreference: String, Codable, CaseIterable, Identifiable { case system, full, reduced; var id: String { rawValue }
        var name: String { switch self { case .system: "Follow system"; case .full: "Full"; case .reduced: "Reduced" } } }

    struct RowSetting: Codable, Equatable, Identifiable {
        var kind: RowKind
        var visible: Bool
        var id: RowKind { kind }
    }
    enum RowKind: String, Codable, CaseIterable, Identifiable {
        // Wi-Fi, battery and volume rows were cut in the purpose audit (docs/ui-inventory.md §5); saved themes that still
        // list them load through `Theme.decode`, which drops unknown kinds.
        case nowPlaying, screenshot
        var id: String { rawValue }
        var name: String { self == .nowPlaying ? "Now playing" : "Last screenshot" }
    }

    /// Now playing first; the last-screenshot row only renders after Belay copies a screenshot.
    static let defaultRows: [RowSetting] = [
        RowSetting(kind: .nowPlaying, visible: true),
        RowSetting(kind: .screenshot, visible: true),
    ]

    /// Decodes a theme, tolerating row kinds that no longer exist (e.g. "volume"): they're dropped, and any current
    /// kind missing from the saved list is appended with its default visibility. Everything else must decode as-is.
    static func decode(_ data: Data) -> Theme? {
        guard var json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        let known = Set(RowKind.allCases.map(\.rawValue))
        var rows = ((json["rows"] as? [[String: Any]]) ?? []).filter { known.contains($0["kind"] as? String ?? "") }
        for d in defaultRows where !rows.contains(where: { $0["kind"] as? String == d.kind.rawValue }) {
            rows.append(["kind": d.kind.rawValue, "visible": d.visible])
        }
        json["rows"] = rows
        guard let clean = try? JSONSerialization.data(withJSONObject: json) else { return nil }
        return try? JSONDecoder().decode(Theme.self, from: clean)
    }

    static func decodeList(_ data: Data) -> [Theme]? {
        guard let items = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return nil }
        return items.compactMap { (try? JSONSerialization.data(withJSONObject: $0)).flatMap(decode) }
    }

    // MARK: Presets (each passes the anti-slop list in docs/design.md)

    static let midnight = Theme(
        name: "Midnight", uiFont: "System", monoFont: "System Mono", textScale: 1, statusUppercase: true, statusTracking: 0.8,
        ink: "#F5F5F3", ink2Opacity: 0.62, ink3Opacity: 0.48, accent: "#2F7BF2", live: "#5BD08A",
        background: .solid, backgroundColor: "#000000", glassTint: 0.55, shadow: 0.5,
        width: 440, roundness: 1, density: .regular, rows: defaultRows,
        speed: 1, blur: 6, bounce: 0.12, motion: .system)

    static let smoke: Theme = {
        var t = midnight
        t.name = "Smoke"; t.background = .glass; t.glassTint = 0.45; t.blur = 8; t.roundness = 1.2
        return t
    }()

    static let terminal: Theme = {
        var t = midnight
        t.name = "Terminal"; t.uiFont = "System Mono"; t.live = "#7CE38B"; t.accent = "#2E9E4B"
        t.roundness = 0.6; t.density = .compact; t.blur = 0; t.bounce = 0; t.speed = 1.3
        return t
    }()

    static let soft: Theme = {
        var t = midnight
        t.name = "Soft"; t.textScale = 1.08; t.statusUppercase = false; t.statusTracking = 0
        t.roundness = 1.5; t.density = .comfortable; t.width = 480; t.blur = 10; t.bounce = 0.18; t.speed = 0.85
        return t
    }()

    /// Cool neutral grey: the quietest theme, for people who want the notch to disappear into the menu bar.
    static let graphite: Theme = {
        var t = midnight
        t.name = "Graphite"; t.backgroundColor = "#121315"; t.ink = "#ECEDEF"; t.accent = "#5B7BA8"; t.live = "#6FCF97"
        t.shadow = 0.4
        return t
    }()

    /// Warm brown-black with a copper accent.
    static let dusk: Theme = {
        var t = midnight
        t.name = "Dusk"; t.backgroundColor = "#17120F"; t.ink = "#F3EDE6"; t.accent = "#C2703A"; t.live = "#E3B25B"
        t.roundness = 1.1
        return t
    }()

    /// Green-black with a sage accent.
    static let moss: Theme = {
        var t = midnight
        t.name = "Moss"; t.backgroundColor = "#0E1411"; t.ink = "#E8EEE9"; t.accent = "#4F8F6C"; t.live = "#86D6A3"
        return t
    }()

    static let presets: [Theme] = [midnight, graphite, dusk, moss, smoke, soft, terminal]
}

// MARK: - Groups (for Settings' per-section resets)

extension Theme {
    /// The fields each Settings section edits. A section reset copies just its group from the base theme.
    enum Group { case fonts, statusLines, text, accents, surface, shape, openNotch, rows, motion }

    mutating func copy(_ g: Group, from o: Theme) {
        switch g {
        case .fonts: uiFont = o.uiFont; monoFont = o.monoFont; textScale = o.textScale
        case .statusLines: statusUppercase = o.statusUppercase; statusTracking = o.statusTracking
        case .text: ink = o.ink; ink2Opacity = o.ink2Opacity; ink3Opacity = o.ink3Opacity
        case .accents: accent = o.accent; live = o.live
        case .surface: background = o.background; backgroundColor = o.backgroundColor; glassTint = o.glassTint; shadow = o.shadow
        case .shape: roundness = o.roundness
        case .openNotch: width = o.width; density = o.density
        case .rows: rows = Theme.defaultRows
        case .motion: motion = o.motion; speed = o.speed; blur = o.blur; bounce = o.bounce
        }
    }

    func matches(_ g: Group, _ o: Theme) -> Bool {
        var a = self
        a.copy(g, from: o)
        return a == self
    }
}


import Foundation

// Theme files and theme contrast as plain data: how a shared JSON file becomes a Theme, and whether a theme's colours are
// readable. No AppKit here, so the self-test (scripts/themes-selftest.sh) can compile it alone. The format is documented in
// docs/theme-format.md.

enum ThemeFile {
    /// Written into every export so a future format change can be told apart.
    static let version = 1

    /// A theme read from a file, and what had to be corrected on the way.
    struct Parsed: Equatable {
        var theme: Theme
        var notes: [String]
    }

    enum Failure: Error, Equatable {
        case notJSON
        case notATheme
    }

    /// `#RGB`, `#RRGGBB` or the same without `#`, returned as `#RRGGBB` upper case; nil when it is not a colour.
    static func normalizedHex(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespaces).uppercased()
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.allSatisfy({ $0.isHexDigit }) else { return nil }
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        return s.count == 6 ? "#" + s : nil
    }

    /// Reads a theme file. Every key is optional and is laid over `base`, so a file can be as small as a name and an accent.
    /// Numbers outside their range are clamped and unusable values are skipped; each correction is named in `notes`.
    /// Unknown keys (and `rows`, which belongs to the user, not the look) are ignored.
    static func parse(_ data: Data, base: Theme = .midnight) -> Result<Parsed, Failure> {
        guard let any = try? JSONSerialization.jsonObject(with: data) else { return .failure(.notJSON) }
        guard let json = any as? [String: Any] else { return .failure(.notATheme) }
        var t = base
        var notes: [String] = []
        var recognised = 0

        func text(_ k: String, _ set: (String) -> Void) {
            guard let v = json[k] else { return }
            recognised += 1
            if let s = v as? String, !s.trimmingCharacters(in: .whitespaces).isEmpty { set(s) } else { notes.append("\(k) was skipped.") }
        }
        func colour(_ k: String, _ set: (String) -> Void) {
            guard let v = json[k] else { return }
            recognised += 1
            if let s = v as? String, let h = normalizedHex(s) { set(h) } else { notes.append("\(k) is not a colour like #1A2B3C, so it was skipped.") }
        }
        func number(_ k: String, _ r: ClosedRange<Double>, _ set: (Double) -> Void) {
            guard let v = json[k] else { return }
            recognised += 1
            // JSON true/false and 0/1 both bridge to Bool, so ask Core Foundation which one the file really had.
            guard let num = v as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID(), num.doubleValue.isFinite else { notes.append("\(k) is not a number, so it was skipped."); return }
            let n = num.doubleValue
            let c = min(max(n, r.lowerBound), r.upperBound)
            if c != n { notes.append("\(k) was \(trim(n)); using \(trim(c)).") }
            set(c)
        }
        func flag(_ k: String, _ set: (Bool) -> Void) {
            guard let v = json[k] else { return }
            recognised += 1
            if let b = v as? Bool { set(b) } else { notes.append("\(k) must be true or false, so it was skipped.") }
        }
        func choice<E: RawRepresentable & CaseIterable>(_ k: String, _ set: (E) -> Void) where E.RawValue == String {
            guard let v = json[k] else { return }
            recognised += 1
            if let s = v as? String, let e = E(rawValue: s) { set(e) }
            else { notes.append("\(k) must be one of \(E.allCases.map(\.rawValue).joined(separator: ", ")), so it was skipped.") }
        }

        text("name") { t.name = String($0.trimmingCharacters(in: .whitespaces).prefix(40)) }
        text("uiFont") { t.uiFont = $0 }
        text("monoFont") { t.monoFont = $0 }
        number("textScale", 0.85...1.3) { t.textScale = $0 }
        flag("statusUppercase") { t.statusUppercase = $0 }
        number("statusTracking", 0...2) { t.statusTracking = $0 }
        colour("ink") { t.ink = $0 }
        number("ink2Opacity", 0.4...0.9) { t.ink2Opacity = $0 }
        number("ink3Opacity", 0.25...0.7) { t.ink3Opacity = $0 }
        colour("accent") { t.accent = $0 }
        colour("live") { t.live = $0 }
        choice("background") { t.background = $0 }
        colour("backgroundColor") { t.backgroundColor = $0 }
        number("glassTint", 0...0.9) { t.glassTint = $0 }
        number("shadow", 0...1) { t.shadow = $0 }
        number("width", 360...560) { t.width = $0.rounded() }
        number("roundness", 0.5...1.6) { t.roundness = $0 }
        choice("density") { t.density = $0 }
        number("speed", 0.6...1.6) { t.speed = $0 }
        number("blur", 0...16) { t.blur = $0.rounded() }
        number("bounce", 0...0.3) { t.bounce = $0 }
        choice("motion") { t.motion = $0 }

        // A file with none of our keys is not a theme (a package.json, say), however valid its JSON.
        guard recognised > 0 else { return .failure(.notATheme) }
        if json["name"] == nil { t.name = "Imported theme" }
        return .success(Parsed(theme: t, notes: notes))
    }

    /// The JSON to share: the look only, with a format version. Rows (what the notch shows) are the user's own.
    static func export(_ theme: Theme) -> Data? {
        guard let raw = try? JSONEncoder().encode(theme),
              var json = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] else { return nil }
        json["rows"] = nil
        json["belayTheme"] = version
        return try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys])
    }

    /// A name that collides with nothing in `taken` ("Dusk" becomes "Dusk 2").
    static func uniqueName(_ name: String, avoiding taken: [String]) -> String {
        guard taken.contains(name) else { return name }
        var n = 2
        while taken.contains("\(name) \(n)") { n += 1 }
        return "\(name) \(n)"
    }

    private static func trim(_ d: Double) -> String { d == d.rounded() ? String(Int(d)) : String(format: "%.2f", d) }
}

enum ThemeCheck {
    struct Finding: Equatable {
        var label: String
        var ratio: Double
        var needed: Double
        var passes: Bool { ratio >= needed }
    }

    /// Belay lifts tertiary text to at least this opacity on dark surfaces (see `BCLight.darkInk3Floor`).
    static let ink3Floor = 0.60
    private static let white = "#FFFFFF"

    /// Every colour pairing the theme controls, measured the way WCAG 2.x does. Text needs 4.5:1; marks (accent, live dot) need 3:1.
    /// Belay draws a theme's colours on its own dark face, and the same accent and live colour also appear on the light
    /// Base camp window, where live is darkened for text, so both faces are measured.
    static func findings(_ t: Theme) -> [Finding] {
        let bg = t.backgroundColor
        func f(_ label: String, _ fg: String, _ on: String, _ need: Double) -> Finding {
            Finding(label: label, ratio: Contrast.ratio(fg, on), needed: need)
        }
        return [
            f("Text on the notch", t.ink, bg, 4.5),
            f("Secondary text", Contrast.blend(t.ink, alpha: t.ink2Opacity, over: bg), bg, 4.5),
            f("Tertiary text", Contrast.blend(t.ink, alpha: max(t.ink3Opacity, ink3Floor), over: bg), bg, 4.5),
            f("Accent on the notch", t.accent, bg, 3),
            f("Accent in a light window", t.accent, white, 3),
            f("Live status on the notch", t.live, bg, 4.5),
            f("Live status in a light window", Contrast.darker(t.live, 0.5), white, 4.5),
        ]
    }

    static func problems(_ t: Theme) -> [Finding] { findings(t).filter { !$0.passes } }

    /// One plain sentence per failing pairing, for the Settings page.
    static func message(_ f: Finding) -> String {
        "\(f.label) is hard to read (\(String(format: "%.1f", f.ratio)) to 1; \(String(format: "%g", f.needed)) is the minimum)."
    }
}

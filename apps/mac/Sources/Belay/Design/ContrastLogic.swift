import Foundation

/// Base camp's light appearance and the contrast rules both appearances must keep (B-004, B-010). Pure values and maths, no UI, so
/// `widgets-selftest.sh` can prove that every text colour clears WCAG AA (4.5:1) on every surface it is drawn over, in light and dark.
enum BCLight {
    // Ink for the light appearance (the dark ink comes from the active theme) and how opaque secondary and tertiary text are.
    static let ink = "#1C1B1A"
    static let ink2Alpha = 0.74
    static let ink3Alpha = 0.68
    /// The theme's own tertiary opacity (.48) only just clears 4.5:1 on the darkest cards, so Base camp never goes below this.
    static let darkInk3Floor = 0.60
    // Surfaces and status colours, as (dark, light).
    static let frame = (dark: "#121110", light: "#E7E6E3")
    static let sidebar = (dark: "#161514", light: "#F1F0EE")
    static let content = (dark: "#191817", light: "#FCFBFA")
    static let card = (dark: "#211F1E", light: "#EFEEEB")
    static let menu = (dark: "#2E2C2B", light: "#FFFFFF")
    static let add = (dark: "#5FB37F", light: "#17743F")
    static let remove = (dark: "#E5736B", light: "#B8222B")
    /// The colourblind-safe pair for added and removed lines: blue and orange instead of green and red (Settings → Look → Diff colours).
    static let addBlind = (dark: "#6FB1FF", light: "#0B5CAD")
    static let removeBlind = (dark: "#FFA24D", light: "#9A4400")
    static let warning = (dark: "#FFAD42", light: "#8F5200")
    static let danger = (dark: "#FF5C66", light: "#B8222B")
}

/// Which pair of colours marks added and removed lines.
enum DiffPalette: String, CaseIterable {
    case standard, colorblind
    static func from(_ raw: String) -> DiffPalette { DiffPalette(rawValue: raw) ?? .standard }
    var add: (dark: String, light: String) { self == .colorblind ? BCLight.addBlind : BCLight.add }
    var remove: (dark: String, light: String) { self == .colorblind ? BCLight.removeBlind : BCLight.remove }
}

enum Contrast {
    /// The same hue scaled darker by `k` (what `Dyn.darker` does for a colour that must read on white).
    static func darker(_ hex: String, _ k: Double = 0.62) -> String {
        var s = hex.uppercased(); if s.hasPrefix("#") { s.removeFirst() }
        let v = UInt64(s, radix: 16) ?? 0
        return String(format: "#%02X%02X%02X", Int(Double((v >> 16) & 0xFF) * k), Int(Double((v >> 8) & 0xFF) * k), Int(Double(v & 0xFF) * k))
    }

    /// Relative luminance of an sRGB hex colour (WCAG 2.x).
    static func luminance(_ hex: String) -> Double {
        var s = hex.uppercased(); if s.hasPrefix("#") { s.removeFirst() }
        let v = UInt64(s, radix: 16) ?? 0
        func lin(_ c: UInt64) -> Double { let x = Double(c) / 255; return x <= 0.03928 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin((v >> 16) & 0xFF) + 0.7152 * lin((v >> 8) & 0xFF) + 0.0722 * lin(v & 0xFF)
    }

    /// `fg` at `alpha` laid over `bg`, as a hex colour.
    static func blend(_ fg: String, alpha: Double, over bg: String) -> String {
        func parts(_ h: String) -> [Double] {
            var s = h.uppercased(); if s.hasPrefix("#") { s.removeFirst() }
            let v = UInt64(s, radix: 16) ?? 0
            return [Double((v >> 16) & 0xFF), Double((v >> 8) & 0xFF), Double(v & 0xFF)]
        }
        let f = parts(fg), b = parts(bg)
        let m = zip(f, b).map { Int(($0 * alpha + $1 * (1 - alpha)).rounded()) }
        return String(format: "#%02X%02X%02X", m[0], m[1], m[2])
    }

    static func ratio(_ a: String, _ b: String) -> Double {
        let la = luminance(a), lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }
}

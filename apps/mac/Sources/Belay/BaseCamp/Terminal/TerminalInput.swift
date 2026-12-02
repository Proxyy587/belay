import Foundation

// What a terminal sends back to the program: keys, paste and mouse reports as escape sequences. Pure (no AppKit), so the self-test
// can check every one. The view only translates NSEvents into these values.

struct TermMods: OptionSet, Sendable {
    let rawValue: Int
    static let shift = TermMods(rawValue: 1), alt = TermMods(rawValue: 2), ctrl = TermMods(rawValue: 4)
    /// xterm's modifier parameter: 1 + shift(1) + alt(2) + ctrl(4).
    var param: Int { 1 + rawValue }
}

enum TermKey: Equatable, Sendable {
    case up, down, left, right, home, end, pageUp, pageDown, insert, delete, backspace, tab, enter, escape
    case function(Int) // 1...20
}

enum TerminalInput {
    private static let esc = "\u{1b}"

    static func encode(_ key: TermKey, mods: TermMods = [], appCursor: Bool = false) -> String {
        let m = mods.param
        func cursor(_ letter: String) -> String {
            if !mods.isEmpty { return "\(esc)[1;\(m)\(letter)" }
            return appCursor ? "\(esc)O\(letter)" : "\(esc)[\(letter)"
        }
        func tilde(_ n: Int) -> String { mods.isEmpty ? "\(esc)[\(n)~" : "\(esc)[\(n);\(m)~" }
        switch key {
        case .up: return cursor("A")
        case .down: return cursor("B")
        case .right: return cursor("C")
        case .left: return cursor("D")
        case .home: return cursor("H")
        case .end: return cursor("F")
        case .insert: return tilde(2)
        case .delete: return tilde(3)
        case .pageUp: return tilde(5)
        case .pageDown: return tilde(6)
        case .backspace:
            if mods.contains(.ctrl) { return "\u{08}" }
            return mods.contains(.alt) ? "\(esc)\u{7f}" : "\u{7f}"
        case .tab: return mods.contains(.shift) ? "\(esc)[Z" : (mods.contains(.alt) ? "\(esc)\t" : "\t")
        case .enter: return mods.contains(.alt) ? "\(esc)\r" : "\r"
        case .escape: return esc
        case .function(let n):
            switch n {
            case 1...4:
                let l = ["P", "Q", "R", "S"][n - 1]
                return mods.isEmpty ? "\(esc)O\(l)" : "\(esc)[1;\(m)\(l)"
            case 5...20:
                let codes = [5: 15, 6: 17, 7: 18, 8: 19, 9: 20, 10: 21, 11: 23, 12: 24, 13: 25, 14: 26, 15: 28, 16: 29, 17: 31, 18: 32, 19: 33, 20: 34]
                return tilde(codes[n]!)
            default: return ""
            }
        }
    }

    /// Typed text. Control turns a letter into its control code; Alt (Option as Meta) puts ESC in front.
    static func encode(text: String, mods: TermMods = []) -> String {
        var out = text
        if mods.contains(.ctrl), text.unicodeScalars.count == 1, let u = text.unicodeScalars.first {
            switch u.value {
            case 0x40...0x5f: out = String(UnicodeScalar(u.value - 0x40)!)          // @ A-Z [ \ ] ^ _
            case 0x61...0x7a: out = String(UnicodeScalar(u.value - 0x60)!)          // a-z
            case 0x20: out = "\u{0}"
            case 0x3f: out = "\u{7f}"
            case 0x32: out = "\u{0}"                                                 // ctrl-2
            case 0x33...0x37: out = String(UnicodeScalar(u.value - 0x33 + 0x1b)!)    // ctrl-3..7
            case 0x38: out = "\u{7f}"
            default: break
            }
        }
        return mods.contains(.alt) ? esc + out : out
    }

    /// Pasted text. With bracketed paste on, it goes between markers and any marker inside it is cut out (so pasted text can never
    /// close the bracket early and run as typed commands). Otherwise newlines become carriage returns, as typing Return would.
    static func encode(paste text: String, bracketed: Bool) -> String {
        if bracketed {
            let clean = text.replacingOccurrences(of: "\(esc)[201~", with: "").replacingOccurrences(of: "\(esc)[200~", with: "")
            return "\(esc)[200~\(clean)\(esc)[201~"
        }
        return text.replacingOccurrences(of: "\r\n", with: "\r").replacingOccurrences(of: "\n", with: "\r")
    }

    /// Splits text into pieces the protocol accepts for one `terminal.write` (4000 characters).
    static func chunks(_ text: String, limit: Int = 3000) -> [String] {
        var out: [String] = [], cur = "", n = 0
        for ch in text {
            let u = ch.utf16.count
            if n + u > limit { out.append(cur); cur = ""; n = 0 }
            cur.append(ch); n += u
        }
        if !cur.isEmpty { out.append(cur) }
        return out
    }

    enum MouseEvent: Equatable, Sendable { case press, release, drag, wheelUp, wheelDown }

    /// A mouse report (xterm 1000/1002/1003, SGR 1006 or the legacy form). `col` and `row` are 0-based cells. Nil when the mode doesn't
    /// want this event or the legacy form can't hold the position.
    static func mouse(_ event: MouseEvent, button: Int, col: Int, row: Int, mods: TermMods, mode: MouseMode, sgr: Bool) -> String? {
        guard mode != .off else { return nil }
        if event == .drag && mode == .press { return nil }
        var b: Int
        switch event {
        case .wheelUp: b = 64
        case .wheelDown: b = 65
        default: b = max(0, min(2, button))
        }
        if event == .drag { b += 32 }
        if mods.contains(.shift) { b += 4 }
        if mods.contains(.alt) { b += 8 }
        if mods.contains(.ctrl) { b += 16 }
        let x = col + 1, y = row + 1
        if sgr { return "\(esc)[<\(b);\(x);\(y)\(event == .release ? "m" : "M")" }
        if event == .release { b = (b & ~3) | 3 }
        guard x <= 223, y <= 223 else { return nil }
        return "\(esc)[M" + String(UnicodeScalar(UInt8(32 + b))) + String(UnicodeScalar(UInt8(32 + x))) + String(UnicodeScalar(UInt8(32 + y)))
    }
}

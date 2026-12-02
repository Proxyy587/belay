import Foundation

// A VT100/xterm terminal model with no UI and no dependencies (B-013). Feed it bytes as they arrive (an escape sequence or a UTF-8
// character may be cut at any byte); read `rows` to draw. The AppKit view is TerminalView.swift; keys and mouse reports are
// TerminalInput.swift. Test: apps/mac/scripts/terminal-selftest.sh.

enum TermColor: Equatable, Sendable {
    case none                       // the terminal's default foreground or background
    case idx(UInt8)                 // 0..255 palette
    case rgb(UInt8, UInt8, UInt8)
}

struct TermAttr: OptionSet, Equatable, Sendable {
    let rawValue: UInt16
    static let bold = TermAttr(rawValue: 1), dim = TermAttr(rawValue: 2), italic = TermAttr(rawValue: 4)
    static let underline = TermAttr(rawValue: 8), blink = TermAttr(rawValue: 16), inverse = TermAttr(rawValue: 32)
    static let hidden = TermAttr(rawValue: 64), strike = TermAttr(rawValue: 128)
    /// The left half of a double-width character, and its blank right half.
    static let wide = TermAttr(rawValue: 256), wideTail = TermAttr(rawValue: 512)
}

struct TermCell: Equatable, Sendable {
    /// A Unicode scalar; 0 is an empty cell.
    var ch: UInt32 = 0
    var fg: TermColor = .none
    var bg: TermColor = .none
    var attr: TermAttr = []
}

struct TermLine: Sendable {
    var cells: [TermCell]
    /// True when this line ended because the text wrapped onto the next (copying joins such lines).
    var wrapped = false
    init(cols: Int, fill: TermCell = TermCell()) { cells = [TermCell](repeating: fill, count: cols) }
}

enum MouseMode: Int, Sendable { case off = 0, press = 1000, drag = 1002, any = 1003 }

/// Terminal-model API. Not thread-safe: use from one actor.
final class TerminalEmulator {
    private(set) var cols: Int
    private(set) var rows: Int
    private(set) var screen: [TermLine]
    private(set) var scrollback: [TermLine] = []
    let maxScrollback: Int
    /// Lines ever pushed into the scrollback, and lines ever dropped from its top: a selection or a scrolled view can stay on its text.
    private(set) var pushedLines = 0
    private(set) var droppedLines = 0

    // Cursor
    private(set) var cx = 0
    private(set) var cy = 0
    private var wrapPending = false
    private(set) var cursorVisible = true
    private(set) var cursorStyle = 0

    // Modes the view and the key encoder need
    private(set) var appCursorKeys = false
    private(set) var appKeypad = false
    private(set) var bracketedPaste = false
    private(set) var mouseMode: MouseMode = .off
    private(set) var mouseSGR = false
    private(set) var focusReporting = false
    private(set) var reverseVideo = false
    private(set) var onAltScreen = false
    private var autowrap = true
    private var originMode = false
    private var insertMode = false
    private var newlineMode = false

    private(set) var title = ""

    /// Drawing state: rows changed since the view last looked; `allDirty` after a clear, resize or screen switch.
    private(set) var dirty = Set<Int>()
    private(set) var allDirty = true
    /// Answers the terminal sends back to the program (device attributes, cursor position).
    var onResponse: (([UInt8]) -> Void)?
    /// Called once per `feed` that changed something.
    var onChange: (() -> Void)?

    // Pen
    private var fg: TermColor = .none
    private var bg: TermColor = .none
    private var attr: TermAttr = []

    private var top = 0
    private var bottom: Int
    private var tabs: [Bool]

    private struct Saved { var x = 0, y = 0, fg: TermColor = .none, bg: TermColor = .none, attr: TermAttr = [], wrap = false, origin = false, g0 = 0, g1 = 1, gl = 0 }
    private var saved = Saved()
    private var savedAlt = Saved()
    private var altScreen: [TermLine] = []
    private var mainScreenWhileAlt: [TermLine] = []

    // Character sets: 0 = ASCII, 1 = DEC special graphics.
    private var charset = [0, 0]
    private var gl = 0

    // Parser
    private enum PState { case ground, escape, escIntermediate, csi, osc, oscEsc, strIgnore, strIgnoreEsc, charsetSel }
    private var ps = PState.ground
    private var csiParams: [[Int]] = []
    private var csiGroup: [Int] = []
    private var csiNum = -1
    private var csiPrivate: UInt8 = 0
    private var csiInter: UInt8 = 0
    private var escInter: UInt8 = 0
    private var charsetTarget = 0
    private var oscBuf: [UInt8] = []
    private var utfNeed = 0
    private var utfAcc: UInt32 = 0
    private var utfMin: UInt32 = 0
    private var lastPrinted: UInt32 = 0

    init(cols: Int = 80, rows: Int = 24, scrollback: Int = 2000) {
        self.cols = max(1, cols); self.rows = max(1, rows); maxScrollback = scrollback
        screen = (0..<max(1, rows)).map { _ in TermLine(cols: max(1, cols)) }
        bottom = max(1, rows) - 1
        tabs = Array(repeating: false, count: max(1, cols))
        resetTabs()
    }

    // MARK: Feeding

    func feed(_ string: String) { feed(Array(string.utf8)) }

    func feed(_ bytes: [UInt8]) {
        for b in bytes { step(b) }
        if allDirty || !dirty.isEmpty { onChange?() }
    }

    func takeDirty() -> (all: Bool, rows: Set<Int>) {
        let r = (allDirty, dirty); allDirty = false; dirty.removeAll(keepingCapacity: true); return r
    }

    private func mark(_ y: Int) { if !allDirty { dirty.insert(y) } }
    private func markAll() { allDirty = true; dirty.removeAll(keepingCapacity: true) }

    // MARK: Parser

    private func step(_ b: UInt8) {
        // CAN and SUB cancel a sequence; ESC restarts one (in every state but the string states, which handle it themselves).
        switch ps {
        case .ground: ground(b)
        case .escape: escape(b)
        case .escIntermediate: ps = .ground; if b < 0x20 { control(b) } else if b >= 0x30 && b <= 0x7e { escIntermediateFinal(b) } else if b >= 0x20 && b <= 0x2f { /* more intermediates */ ps = .escIntermediate }
        case .charsetSel:
            ps = .ground
            if b != 0x1b { charset[charsetTarget] = (b == UInt8(ascii: "0")) ? 1 : 0 } else { ps = .escape }
        case .csi: csiByte(b)
        case .osc:
            if b == 0x07 { oscEnd(); ps = .ground }
            else if b == 0x1b { ps = .oscEsc }
            else if b == 0x18 || b == 0x1a { ps = .ground; oscBuf.removeAll() }
            else if oscBuf.count < 4096 { oscBuf.append(b) }
        case .oscEsc:
            if b == UInt8(ascii: "\\") { oscEnd(); ps = .ground } else { oscBuf.removeAll(); ps = .escape; escape(b) }
        case .strIgnore:
            if b == 0x07 || b == 0x18 || b == 0x1a { ps = .ground } else if b == 0x1b { ps = .strIgnoreEsc }
        case .strIgnoreEsc:
            if b == UInt8(ascii: "\\") { ps = .ground } else { ps = .escape; escape(b) }
        }
    }

    private func ground(_ b: UInt8) {
        if utfNeed > 0 {
            if b & 0xC0 == 0x80 {
                utfAcc = (utfAcc << 6) | UInt32(b & 0x3F); utfNeed -= 1
                if utfNeed == 0 {
                    let ok = utfAcc >= utfMin && utfAcc <= 0x10FFFF && !(0xD800...0xDFFF).contains(utfAcc)
                    print(ok ? utfAcc : 0xFFFD)
                }
                return
            }
            utfNeed = 0; print(0xFFFD) // cut short: show a replacement, then treat this byte afresh
        }
        switch b {
        case 0x00...0x1f: control(b)
        case 0x20...0x7e: print(UInt32(b), translate: true)
        case 0x7f: break
        case 0xC2...0xDF: utfNeed = 1; utfAcc = UInt32(b & 0x1F); utfMin = 0x80
        case 0xE0...0xEF: utfNeed = 2; utfAcc = UInt32(b & 0x0F); utfMin = 0x800
        case 0xF0...0xF4: utfNeed = 3; utfAcc = UInt32(b & 0x07); utfMin = 0x10000
        default: print(0xFFFD)
        }
    }

    private func control(_ b: UInt8) {
        switch b {
        case 0x07: break                                     // BEL: no sound, no flash
        case 0x08: if cx > 0 { cx -= 1 }; wrapPending = false // BS
        case 0x09: tabForward(1)
        case 0x0a, 0x0b, 0x0c: index(); if newlineMode { cx = 0 } // LF, VT, FF
        case 0x0d: cx = 0; wrapPending = false
        case 0x0e: gl = 1
        case 0x0f: gl = 0
        case 0x1b: ps = .escape
        case 0x18, 0x1a: ps = .ground
        default: break
        }
    }

    private func escape(_ b: UInt8) {
        ps = .ground
        switch b {
        case UInt8(ascii: "["): ps = .csi; csiParams = []; csiGroup = []; csiNum = -1; csiPrivate = 0; csiInter = 0
        case UInt8(ascii: "]"): ps = .osc; oscBuf.removeAll()
        case UInt8(ascii: "P"), UInt8(ascii: "_"), UInt8(ascii: "^"), UInt8(ascii: "X"): ps = .strIgnore
        case UInt8(ascii: "("): ps = .charsetSel; charsetTarget = 0
        case UInt8(ascii: ")"): ps = .charsetSel; charsetTarget = 1
        case UInt8(ascii: "*"), UInt8(ascii: "+"), UInt8(ascii: "-"), UInt8(ascii: "."), UInt8(ascii: "%"), UInt8(ascii: "#"), UInt8(ascii: " "):
            escInter = b; ps = .escIntermediate
        case UInt8(ascii: "7"): saveCursor()
        case UInt8(ascii: "8"): restoreCursor()
        case UInt8(ascii: "D"): index()
        case UInt8(ascii: "E"): index(); cx = 0
        case UInt8(ascii: "M"): reverseIndex()
        case UInt8(ascii: "H"): if cx < tabs.count { tabs[cx] = true }
        case UInt8(ascii: "c"): fullReset()
        case UInt8(ascii: "="): appKeypad = true
        case UInt8(ascii: ">"): appKeypad = false
        case UInt8(ascii: "\\"): break
        case 0x1b: ps = .escape
        case 0x00...0x1f: control(b)
        default: break
        }
    }

    private func escIntermediateFinal(_ b: UInt8) {
        if escInter == UInt8(ascii: "#") && b == UInt8(ascii: "8") { // DECALN: fill with E
            for y in 0..<rows { for x in 0..<cols { screen[y].cells[x] = TermCell(ch: 0x45) } }
            markAll()
        }
    }

    private func csiByte(_ b: UInt8) {
        switch b {
        case 0x30...0x39:
            csiNum = (csiNum < 0 ? 0 : csiNum) * 10 + Int(b - 0x30)
            if csiNum > 100_000 { csiNum = 100_000 }
        case UInt8(ascii: ";"): csiGroup.append(csiNum); csiParams.append(csiGroup); csiGroup = []; csiNum = -1
        case UInt8(ascii: ":"): csiGroup.append(csiNum); csiNum = -1
        case 0x3c...0x3f: if csiParams.isEmpty && csiGroup.isEmpty && csiNum < 0 { csiPrivate = b }
        case 0x20...0x2f: csiInter = b
        case 0x40...0x7e:
            csiGroup.append(csiNum)
            if csiParams.count < 32 { csiParams.append(csiGroup) }
            ps = .ground
            csiDispatch(b)
        case 0x1b: ps = .escape
        case 0x18, 0x1a: ps = .ground
        case 0x00...0x1f: control(b)
        default: break
        }
    }

    private func oscEnd() {
        // Titles (0, 1, 2) are kept as plain text with control characters removed; every other OSC (clipboard, links, cwd) is ignored.
        defer { oscBuf.removeAll() }
        guard let semi = oscBuf.firstIndex(of: UInt8(ascii: ";")) else { return }
        let code = String(decoding: oscBuf[..<semi], as: UTF8.self)
        guard code == "0" || code == "2" else { return }
        let text = String(decoding: oscBuf[(semi + 1)...], as: UTF8.self)
        title = String(text.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7f }.prefix(200).map { Character($0) })
    }

    // MARK: CSI

    private func p(_ i: Int, _ def: Int) -> Int {
        guard i < csiParams.count, let v = csiParams[i].first, v >= 0 else { return def }
        return v
    }
    private func pn(_ i: Int) -> Int { max(1, p(i, 1)) }

    private func csiDispatch(_ f: UInt8) {
        let c = Character(UnicodeScalar(f))
        if csiPrivate == UInt8(ascii: "?") {
            if c == "h" || c == "l" { for g in csiParams { if let v = g.first, v >= 0 { setPrivateMode(v, c == "h") } } }
            return
        }
        if csiPrivate != 0 {
            if csiPrivate == UInt8(ascii: ">") && c == "c" { respond("\u{1b}[>0;0;0c") } // secondary device attributes
            return
        }
        if csiInter == UInt8(ascii: " ") { if c == "q" { cursorStyle = p(0, 0) }; return }
        if csiInter == UInt8(ascii: "!") { if c == "p" { softReset() }; return }
        if csiInter != 0 { return }
        switch c {
        case "A": moveRel(0, -pn(0), clampToRegion: true)
        case "B", "e": moveRel(0, pn(0), clampToRegion: true)
        case "C", "a": moveRel(pn(0), 0, clampToRegion: false)
        case "D": moveRel(-pn(0), 0, clampToRegion: false)
        case "E": moveRel(0, pn(0), clampToRegion: true); cx = 0
        case "F": moveRel(0, -pn(0), clampToRegion: true); cx = 0
        case "G", "`": cx = min(cols - 1, pn(0) - 1); wrapPending = false
        case "H", "f": moveAbs(row: pn(0) - 1, col: pn(1) - 1)
        case "d": moveAbs(row: pn(0) - 1, col: cx)
        case "I": tabForward(pn(0))
        case "Z": tabBackward(pn(0))
        case "J": eraseDisplay(p(0, 0))
        case "K": eraseLine(p(0, 0))
        case "L": insertLines(pn(0))
        case "M": deleteLines(pn(0))
        case "@": insertChars(pn(0))
        case "P": deleteChars(pn(0))
        case "X": eraseChars(pn(0))
        case "S": for _ in 0..<min(pn(0), rows) { scrollUp(top: top, bottom: bottom, toHistory: true) }
        case "T": for _ in 0..<min(pn(0), rows) { scrollDown(top: top, bottom: bottom) }
        case "b": if lastPrinted != 0 { for _ in 0..<min(pn(0), 4096) { print(lastPrinted) } }
        case "m": sgr()
        case "h", "l":
            for g in csiParams {
                switch g.first ?? -1 { case 4: insertMode = c == "h"; case 20: newlineMode = c == "h"; default: break }
            }
        case "r":
            let t = pn(0) - 1, b = (p(1, rows) <= 0 ? rows : p(1, rows)) - 1
            if t < b && b < rows { top = t; bottom = b } else if t < b { top = t; bottom = rows - 1 }
            moveAbs(row: 0, col: 0)
        case "s": saveCursor()
        case "u": restoreCursor()
        case "g": if p(0, 0) == 3 { tabs = Array(repeating: false, count: cols) } else if p(0, 0) == 0, cx < tabs.count { tabs[cx] = false }
        case "n":
            if p(0, 0) == 5 { respond("\u{1b}[0n") }
            else if p(0, 0) == 6 { respond("\u{1b}[\(originMode ? cy - top + 1 : cy + 1);\(cx + 1)R") }
        case "c": if p(0, 0) == 0 { respond("\u{1b}[?1;2c") }
        default: break // window operations, mouse highlight and the rest are ignored
        }
    }

    private func respond(_ s: String) { onResponse?(Array(s.utf8)) }

    private func setPrivateMode(_ m: Int, _ on: Bool) {
        switch m {
        case 1: appCursorKeys = on
        case 5: if reverseVideo != on { reverseVideo = on; markAll() }
        case 6: originMode = on; moveAbs(row: 0, col: 0)
        case 7: autowrap = on
        case 25: cursorVisible = on; mark(cy)
        case 47, 1047: switchScreen(alt: on, clear: m == 1047 && on, saveCursor: false)
        case 1049: switchScreen(alt: on, clear: on, saveCursor: true)
        case 1000: mouseMode = on ? .press : (mouseMode == .press ? .off : mouseMode)
        case 1002: mouseMode = on ? .drag : (mouseMode == .drag ? .off : mouseMode)
        case 1003: mouseMode = on ? .any : (mouseMode == .any ? .off : mouseMode)
        case 1004: focusReporting = on
        case 1006: mouseSGR = on
        case 2004: bracketedPaste = on
        default: break
        }
    }

    // MARK: SGR

    private func sgr() {
        if csiParams.isEmpty { resetPen(); return }
        var i = 0
        while i < csiParams.count {
            let g = csiParams[i]
            let v = max(0, g.first ?? 0)
            switch v {
            case 0: resetPen()
            case 1: attr.insert(.bold)
            case 2: attr.insert(.dim)
            case 3: attr.insert(.italic)
            case 4: if g.count > 1 && g[1] == 0 { attr.remove(.underline) } else { attr.insert(.underline) }
            case 5, 6: attr.insert(.blink)
            case 7: attr.insert(.inverse)
            case 8: attr.insert(.hidden)
            case 9: attr.insert(.strike)
            case 21: attr.insert(.underline)
            case 22: attr.subtract([.bold, .dim])
            case 23: attr.remove(.italic)
            case 24: attr.remove(.underline)
            case 25: attr.remove(.blink)
            case 27: attr.remove(.inverse)
            case 28: attr.remove(.hidden)
            case 29: attr.remove(.strike)
            case 30...37: fg = .idx(UInt8(v - 30))
            case 39: fg = .none
            case 40...47: bg = .idx(UInt8(v - 40))
            case 49: bg = .none
            case 90...97: fg = .idx(UInt8(v - 90 + 8))
            case 100...107: bg = .idx(UInt8(v - 100 + 8))
            case 38, 48:
                var color: TermColor?
                if g.count > 1 { // colon form: 38:5:n, 38:2::r:g:b, 38:2:r:g:b
                    let mode = g[1]
                    if mode == 5, g.count > 2 { color = .idx(UInt8(clamping: max(0, g[2]))) }
                    else if mode == 2 {
                        let rgb = Array(g.dropFirst(2)).suffix(3)
                        if rgb.count == 3 { let a = Array(rgb); color = .rgb(UInt8(clamping: max(0, a[0])), UInt8(clamping: max(0, a[1])), UInt8(clamping: max(0, a[2]))) }
                    }
                } else if i + 1 < csiParams.count { // semicolon form
                    let mode = csiParams[i + 1].first ?? -1
                    if mode == 5, i + 2 < csiParams.count { color = .idx(UInt8(clamping: max(0, csiParams[i + 2][0]))); i += 2 }
                    else if mode == 2, i + 4 < csiParams.count {
                        color = .rgb(UInt8(clamping: max(0, csiParams[i + 2][0])), UInt8(clamping: max(0, csiParams[i + 3][0])), UInt8(clamping: max(0, csiParams[i + 4][0]))); i += 4
                    } else { i = csiParams.count }
                }
                if let color { if v == 38 { fg = color } else { bg = color } }
            default: break
            }
            i += 1
        }
    }

    private func resetPen() { fg = .none; bg = .none; attr = [] }

    // MARK: Printing

    private static let decGraphics: [UInt32] = Array("◆▒␉␌␍␊°±␤␋┘┐┌└┼⎺⎻─⎼⎽├┤┴┬│≤≥π≠£·".unicodeScalars.map(\.value))

    private func print(_ scalar: UInt32, translate: Bool = false) {
        var s = scalar
        if translate, charset[gl] == 1, s >= 0x60 && s <= 0x7e { s = Self.decGraphics[Int(s - 0x60)] }
        let w = TerminalEmulator.width(of: s)
        if w == 0 { return } // combining marks and zero-width characters are not drawn
        lastPrinted = s
        if wrapPending && autowrap {
            screen[cy].wrapped = true
            cx = 0; wrapPending = false; index()
        } else if wrapPending { wrapPending = false }
        if w == 2 && cx == cols - 1 {
            if !autowrap || cols < 2 { return }
            setCell(cx, cy, TermCell(ch: 0, fg: fg, bg: bg, attr: []))
            screen[cy].wrapped = true
            cx = 0; index()
        }
        if insertMode { insertChars(w) }
        var cell = TermCell(ch: s, fg: fg, bg: bg, attr: attr)
        if w == 2 { cell.attr.insert(.wide) }
        setCell(cx, cy, cell)
        if w == 2 && cx + 1 < cols { setCell(cx + 1, cy, TermCell(ch: 0, fg: fg, bg: bg, attr: attr.union(.wideTail))) }
        cx += w
        if cx >= cols { cx = cols - 1; wrapPending = true }
    }

    /// Writes a cell, first breaking any wide character it lands on half of.
    private func setCell(_ x: Int, _ y: Int, _ c: TermCell) {
        if screen[y].cells[x].attr.contains(.wideTail), x > 0 { screen[y].cells[x - 1] = blank() }
        if screen[y].cells[x].attr.contains(.wide), x + 1 < cols { screen[y].cells[x + 1] = blank() }
        screen[y].cells[x] = c
        mark(y)
    }

    private func blank() -> TermCell { TermCell(ch: 0, fg: .none, bg: bg, attr: []) }

    static func width(of s: UInt32) -> Int {
        if s < 0x300 { return 1 }
        switch s {
        case 0x300...0x36F, 0x1AB0...0x1AFF, 0x1DC0...0x1DFF, 0x200B...0x200F, 0x2028...0x202E, 0x2060...0x2064, 0x20D0...0x20FF, 0xFE00...0xFE0F, 0xFE20...0xFE2F, 0xFEFF...0xFEFF, 0xE0100...0xE01EF: return 0
        case 0x1100...0x115F, 0x2E80...0x303E, 0x3041...0x33FF, 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xA000...0xA4CF, 0xA960...0xA97F,
             0xAC00...0xD7A3, 0xF900...0xFAFF, 0xFE30...0xFE6F, 0xFF00...0xFF60, 0xFFE0...0xFFE6,
             0x1F300...0x1F64F, 0x1F680...0x1F6FF, 0x1F900...0x1F9FF, 0x1FA70...0x1FAFF, 0x20000...0x2FFFD, 0x30000...0x3FFFD: return 2
        default: return 1
        }
    }

    // MARK: Cursor and scrolling

    private func moveAbs(row: Int, col: Int) {
        wrapPending = false
        cx = max(0, min(cols - 1, col))
        if originMode { cy = max(top, min(bottom, top + row)) } else { cy = max(0, min(rows - 1, row)) }
    }

    private func moveRel(_ dx: Int, _ dy: Int, clampToRegion: Bool) {
        wrapPending = false
        cx = max(0, min(cols - 1, cx + dx))
        var ny = cy + dy
        if clampToRegion {
            if dy < 0 { ny = cy >= top ? max(top, ny) : max(0, ny) } else { ny = cy <= bottom ? min(bottom, ny) : min(rows - 1, ny) }
        }
        cy = max(0, min(rows - 1, ny))
    }

    /// LF: down one line, scrolling the region at its bottom.
    private func index() {
        wrapPending = false
        if cy == bottom { scrollUp(top: top, bottom: bottom, toHistory: true) } else if cy < rows - 1 { cy += 1 }
    }

    private func reverseIndex() {
        wrapPending = false
        if cy == top { scrollDown(top: top, bottom: bottom) } else if cy > 0 { cy -= 1 }
    }

    private func scrollUp(top t: Int, bottom b: Int, toHistory: Bool) {
        let gone = screen.remove(at: t)
        screen.insert(TermLine(cols: cols, fill: blank()), at: b)
        if toHistory && t == 0 && !onAltScreen && maxScrollback > 0 {
            var l = gone; l.wrapped = gone.wrapped
            scrollback.append(l); pushedLines += 1
            if scrollback.count > maxScrollback + 100 { let n = scrollback.count - maxScrollback; scrollback.removeFirst(n); droppedLines += n }
        }
        for y in t...b { mark(y) }
    }

    private func scrollDown(top t: Int, bottom b: Int) {
        screen.remove(at: b)
        screen.insert(TermLine(cols: cols, fill: blank()), at: t)
        for y in t...b { mark(y) }
    }

    private func insertLines(_ n: Int) {
        guard cy >= top && cy <= bottom else { return }
        wrapPending = false; cx = 0
        for _ in 0..<min(n, bottom - cy + 1) { scrollDown(top: cy, bottom: bottom) }
    }

    private func deleteLines(_ n: Int) {
        guard cy >= top && cy <= bottom else { return }
        wrapPending = false; cx = 0
        for _ in 0..<min(n, bottom - cy + 1) { scrollUp(top: cy, bottom: bottom, toHistory: false) }
    }

    private func insertChars(_ n: Int) {
        wrapPending = false
        let n = min(n, cols - cx)
        screen[cy].cells.removeLast(n)
        screen[cy].cells.insert(contentsOf: [TermCell](repeating: blank(), count: n), at: cx)
        fixWideEdges(cy); mark(cy)
    }

    private func deleteChars(_ n: Int) {
        wrapPending = false
        let n = min(n, cols - cx)
        screen[cy].cells.removeSubrange(cx..<(cx + n))
        screen[cy].cells.append(contentsOf: [TermCell](repeating: blank(), count: n))
        fixWideEdges(cy); mark(cy)
    }

    private func eraseChars(_ n: Int) {
        wrapPending = false
        for x in cx..<min(cols, cx + n) { screen[cy].cells[x] = blank() }
        fixWideEdges(cy); mark(cy)
    }

    /// After cells moved, a half of a wide character may be left alone: blank it.
    private func fixWideEdges(_ y: Int) {
        for x in 0..<cols {
            let a = screen[y].cells[x].attr
            if a.contains(.wide), x + 1 >= cols || !screen[y].cells[x + 1].attr.contains(.wideTail) { screen[y].cells[x] = blank() }
            else if a.contains(.wideTail), x == 0 || !screen[y].cells[x - 1].attr.contains(.wide) { screen[y].cells[x] = blank() }
        }
    }

    private func eraseLine(_ mode: Int) {
        wrapPending = false
        switch mode {
        case 0: for x in cx..<cols { screen[cy].cells[x] = blank() }
        case 1: for x in 0...cx { screen[cy].cells[x] = blank() }
        case 2: for x in 0..<cols { screen[cy].cells[x] = blank() }
        default: return
        }
        screen[cy].wrapped = false
        fixWideEdges(cy); mark(cy)
    }

    private func eraseDisplay(_ mode: Int) {
        switch mode {
        case 0:
            eraseLine(0)
            if cy + 1 < rows { for y in (cy + 1)..<rows { screen[y] = TermLine(cols: cols, fill: blank()); mark(y) } }
        case 1:
            eraseLine(1)
            if cy > 0 { for y in 0..<cy { screen[y] = TermLine(cols: cols, fill: blank()); mark(y) } }
        case 2:
            for y in 0..<rows { screen[y] = TermLine(cols: cols, fill: blank()); mark(y) }
        case 3:
            if !onAltScreen { droppedLines += scrollback.count; scrollback.removeAll() }
        default: break
        }
    }

    private func saveCursor() {
        saved = Saved(x: cx, y: cy, fg: fg, bg: bg, attr: attr, wrap: wrapPending, origin: originMode, g0: charset[0], g1: charset[1], gl: gl)
    }

    private func restoreCursor() {
        cx = min(saved.x, cols - 1); cy = min(saved.y, rows - 1)
        fg = saved.fg; bg = saved.bg; attr = saved.attr; wrapPending = saved.wrap; originMode = saved.origin
        charset = [saved.g0, saved.g1]; gl = saved.gl
    }

    // MARK: Tabs

    private func resetTabs() { tabs = (0..<cols).map { $0 % 8 == 0 && $0 > 0 } }

    private func tabForward(_ n: Int) {
        wrapPending = false
        for _ in 0..<n { var x = cx + 1; while x < cols - 1 && !tabs[x] { x += 1 }; cx = min(x, cols - 1) }
    }

    private func tabBackward(_ n: Int) {
        wrapPending = false
        for _ in 0..<n { var x = cx - 1; while x > 0 && !tabs[x] { x -= 1 }; cx = max(x, 0) }
    }

    // MARK: Screens, reset, resize

    private func switchScreen(alt: Bool, clear: Bool, saveCursor sc: Bool) {
        guard alt != onAltScreen else { return }
        if alt {
            if sc { saveCursor(); savedAlt = saved }
            mainScreenWhileAlt = screen
            onAltScreen = true
            if clear { screen = (0..<rows).map { _ in TermLine(cols: cols, fill: blank()) } }
            else { screen = (0..<rows).map { _ in TermLine(cols: cols, fill: blank()) } } // a fresh page; the main one is kept aside
        } else {
            onAltScreen = false
            screen = mainScreenWhileAlt; mainScreenWhileAlt = []
            if screen.count != rows || screen.first?.cells.count != cols { screen = Self.fit(screen, cols: cols, rows: rows) }
            if sc { saved = savedAlt; restoreCursor() }
        }
        top = 0; bottom = rows - 1
        wrapPending = false
        markAll()
    }

    private static func fit(_ lines: [TermLine], cols: Int, rows: Int) -> [TermLine] {
        var out = lines.map { l -> TermLine in
            var l = l
            if l.cells.count > cols { l.cells.removeLast(l.cells.count - cols) } else if l.cells.count < cols { l.cells += [TermCell](repeating: TermCell(), count: cols - l.cells.count) }
            return l
        }
        if out.count > rows { out.removeFirst(out.count - rows) } else { while out.count < rows { out.append(TermLine(cols: cols)) } }
        return out
    }

    private func softReset() {
        resetPen(); cursorVisible = true; appCursorKeys = false; appKeypad = false; originMode = false; insertMode = false; autowrap = true
        top = 0; bottom = rows - 1; charset = [0, 0]; gl = 0; saved = Saved(); wrapPending = false
    }

    private func fullReset() {
        softReset()
        if onAltScreen { switchScreen(alt: false, clear: false, saveCursor: false) }
        bracketedPaste = false; mouseMode = .off; mouseSGR = false; focusReporting = false; reverseVideo = false; cursorStyle = 0; title = ""
        screen = (0..<rows).map { _ in TermLine(cols: cols) }
        cx = 0; cy = 0; resetTabs(); markAll()
    }

    /// Reflow-light: lines are cut or padded to the new width (not re-wrapped). On the main screen, a shorter window pushes the top lines
    /// into the scrollback and a taller one pulls them back, so the cursor line stays where the shell expects it.
    func resize(cols newCols: Int, rows newRows: Int) {
        let newCols = max(1, newCols), newRows = max(1, newRows)
        guard newCols != cols || newRows != rows else { return }
        func widen(_ l: TermLine) -> TermLine {
            var l = l
            if l.cells.count > newCols { l.cells.removeLast(l.cells.count - newCols) } else if l.cells.count < newCols { l.cells += [TermCell](repeating: TermCell(), count: newCols - l.cells.count) }
            return l
        }
        scrollback = scrollback.map(widen)
        screen = screen.map(widen)
        mainScreenWhileAlt = mainScreenWhileAlt.map(widen)
        if onAltScreen {
            screen = Self.fit(screen, cols: newCols, rows: newRows)
            mainScreenWhileAlt = Self.fit(mainScreenWhileAlt, cols: newCols, rows: newRows)
        } else if newRows < rows {
            // Drop empty lines below the cursor first, then push the top lines to the scrollback.
            var extra = rows - newRows
            while extra > 0, screen.count - 1 > cy, screen.last.map({ $0.cells.allSatisfy { $0.ch == 0 } }) == true { screen.removeLast(); extra -= 1 }
            while extra > 0 {
                let l = screen.removeFirst(); extra -= 1; cy = max(0, cy - 1)
                if maxScrollback > 0 { scrollback.append(l); pushedLines += 1 }
            }
            if scrollback.count > maxScrollback + 100 { let n = scrollback.count - maxScrollback; scrollback.removeFirst(n); droppedLines += n }
        } else if newRows > rows {
            var grow = newRows - rows
            while grow > 0, let l = scrollback.popLast() { screen.insert(l, at: 0); cy += 1; grow -= 1; pushedLines -= 1 }
            while grow > 0 { screen.append(TermLine(cols: newCols)); grow -= 1 }
        }
        // Wide characters cut at the new edge
        for y in 0..<screen.count where !screen[y].cells.isEmpty {
            let last = screen[y].cells.count - 1
            if screen[y].cells[last].attr.contains(.wide) { screen[y].cells[last] = TermCell() }
        }
        cols = newCols; rows = newRows
        cx = min(cx, cols - 1); cy = max(0, min(cy, rows - 1)); wrapPending = false
        top = 0; bottom = rows - 1
        let old = tabs; resetTabs(); for i in 0..<min(old.count, tabs.count) { tabs[i] = old[i] }
        // New columns get the default every 8
        if old.count < tabs.count { for i in old.count..<tabs.count { tabs[i] = i % 8 == 0 } }
        markAll()
        onChange?()
    }

    // MARK: Reading text (for the view, copy and tests)

    /// Lines from the top of the scrollback to the last screen row.
    var totalLines: Int { scrollback.count + rows }

    func line(at absolute: Int) -> TermLine? {
        if absolute < 0 { return nil }
        if absolute < scrollback.count { return scrollback[absolute] }
        let y = absolute - scrollback.count
        return y < rows ? screen[y] : nil
    }

    /// The characters of one screen row, trailing blanks cut (tests and the agent-facing text).
    func rowText(_ y: Int) -> String { Self.text(of: screen[y], from: 0, to: cols - 1) }

    static func text(of line: TermLine, from: Int, to: Int) -> String {
        var s = String.UnicodeScalarView()
        var x = max(0, from)
        let end = min(to, line.cells.count - 1)
        guard x <= end else { return "" }
        while x <= end {
            let c = line.cells[x]
            if !c.attr.contains(.wideTail) { s.append(c.ch == 0 ? " " : (UnicodeScalar(c.ch) ?? "?")) }
            x += 1
        }
        var str = String(s)
        while str.last == " " { str.removeLast() }
        return str
    }

    /// The text between two absolute positions (row, column), inclusive. Lines that wrapped are joined without a newline.
    func text(from a: (row: Int, col: Int), to b: (row: Int, col: Int)) -> String {
        var (s, e) = (a, b)
        if (e.row, e.col) < (s.row, s.col) { swap(&s, &e) }
        var out = ""
        var r = max(0, s.row)
        while r <= min(e.row, totalLines - 1) {
            guard let l = line(at: r) else { break }
            let from = r == s.row ? s.col : 0
            let to = r == e.row ? e.col : cols - 1
            out += Self.text(of: l, from: from, to: to)
            if r < e.row && !l.wrapped { out += "\n" }
            r += 1
        }
        return out
    }
}

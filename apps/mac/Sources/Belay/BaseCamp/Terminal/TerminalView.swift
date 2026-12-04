import AppKit
import SwiftUI
import CoreText

// The AppKit view that draws a TerminalEmulator (B-013). No timers: it draws when bytes arrive, a key is pressed or the size changes,
// and only the rows that changed. Text is drawn with CoreText, one line per run of equal style. The cursor does not blink (a blink
// would be an idle timer). Keys, paste and mouse reports are encoded by TerminalInput.

@MainActor
final class TerminalView: NSView, @preconcurrency NSTextInputClient, NSUserInterfaceValidations, TerminalSink {
    let termId: String
    let emu = TerminalEmulator(cols: 80, rows: 24, scrollback: 2000)
    /// Option sends Escape first (Meta), as shell and editor shortcuts such as Option-b and Option-f expect.
    var optionAsMeta = true
    /// What the arrangement around this view is asked to do (⌘T, ⌘D, ⇧⌘D, ⌘W, tab and pane stepping), and that this view took focus.
    var onCommand: ((TerminalCommand) -> Void)?
    var onFocus: (() -> Void)?
    /// Shown dimmer when another pane of the same tab has focus.
    var isDimmed = false { didSet { if isDimmed != oldValue { needsDisplay = true } } }

    private let pad: CGFloat = 6
    private var fonts: [UInt8: CTFont] = [:]
    private var cellW: CGFloat = 7
    private var cellH: CGFloat = 15
    private var ascent: CGFloat = 12
    private var sentSize = (cols: 0, rows: 0)
    private var attached = false
    private var shownExit: Int?
    private var scrollOffset = 0 { didSet { if scrollOffset != oldValue { needsDisplay = true } } }
    private var wheelRemainder: CGFloat = 0
    private var lastCursor = (x: 0, y: 0)
    private var marked = ""

    private struct Pos: Comparable { var row: Int; var col: Int; static func < (a: Pos, b: Pos) -> Bool { (a.row, a.col) < (b.row, b.col) } }
    private var anchor: Pos?     // `row` is stable: absolute row + emu.droppedLines
    private var head: Pos?
    private var reporting = false // this drag is being sent to the program, not selecting

    private static let bgDefault: UInt32 = 0x14161A
    private static let fgDefault: UInt32 = 0xD4D6DB
    private static let selection: UInt32 = 0x33507A
    private static let palette: [UInt32] = {
        var p: [UInt32] = [0x2E3436, 0xE06C75, 0x98C379, 0xE5C07B, 0x61AFEF, 0xC678DD, 0x56B6C2, 0xABB2BF,
                           0x5C6370, 0xFF7B86, 0xB5E890, 0xF0D08A, 0x82C4FF, 0xDA8EF0, 0x7FD6E0, 0xFFFFFF]
        let steps: [UInt32] = [0, 95, 135, 175, 215, 255]
        for r in 0..<6 { for g in 0..<6 { for b in 0..<6 { p.append(steps[r] << 16 | steps[g] << 8 | steps[b]) } } }
        for i in 0..<24 { let v = UInt32(8 + i * 10); p.append(v << 16 | v << 8 | v) }
        return p
    }()
    private var colorCache: [UInt32: CGColor] = [:]

    init(id: String) {
        termId = id
        super.init(frame: NSRect(x: 0, y: 0, width: 400, height: 240))
        setupFonts()
        wantsLayer = true
        layer?.backgroundColor = Self.cg(Self.bgDefault)
        emu.onChange = { [weak self] in self?.emulatorChanged() }
        emu.onResponse = { [weak self] bytes in self?.send(String(decoding: bytes, as: UTF8.self), snap: false) }
        setAccessibilityRole(.textArea)
        setAccessibilityLabel("Terminal")
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override var isOpaque: Bool { true }

    // MARK: Fonts and metrics

    private func setupFonts() {
        let size: CGFloat = 12
        let regular = NSFont.monospacedSystemFont(ofSize: size, weight: .regular)
        let bold = NSFont.monospacedSystemFont(ofSize: size, weight: .bold)
        let fm = NSFontManager.shared
        fonts[0] = regular
        fonts[1] = bold
        fonts[2] = fm.convert(regular, toHaveTrait: .italicFontMask)
        fonts[3] = fm.convert(bold, toHaveTrait: .italicFontMask)
        cellW = ceil(("M" as NSString).size(withAttributes: [.font: regular]).width * 10) / 10
        ascent = regular.ascender
        cellH = ceil(regular.ascender - regular.descender + regular.leading)
    }

    private static func cg(_ rgb: UInt32) -> CGColor {
        CGColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
    private func color(_ rgb: UInt32) -> CGColor {
        if let c = colorCache[rgb] { return c }
        let c = Self.cg(rgb); colorCache[rgb] = c; return c
    }
    private func resolve(_ c: TermColor, fallback: UInt32) -> UInt32 {
        switch c {
        case .none: return fallback
        case .idx(let i): return Self.palette[Int(i)]
        case .rgb(let r, let g, let b): return UInt32(r) << 16 | UInt32(g) << 8 | UInt32(b)
        }
    }

    // MARK: Attach, detach, size

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil { attach(); fitToSize() } else { detach() }
    }

    func attach() {
        guard !attached else { return }
        attached = true
        sentSize = (0, 0)
        CoreLink.shared.attachTerminal(termId, sink: self)
        fitToSize()
    }

    func detach() {
        guard attached else { return }
        attached = false
        CoreLink.shared.detachTerminal(termId)
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        fitToSize()
    }

    /// Whole cells that fit; the shell is told when the number changes (`terminal.resize`), and the emulator follows at once.
    private func fitToSize() {
        guard cellW > 0, cellH > 0 else { return }
        let cols = max(10, min(500, Int((bounds.width - 2 * pad) / cellW)))
        let rows = max(2, min(300, Int((bounds.height - 2 * pad) / cellH)))
        guard bounds.width > 20, bounds.height > 20 else { return }
        if cols != emu.cols || rows != emu.rows {
            emu.resize(cols: cols, rows: rows)
            scrollOffset = min(scrollOffset, emu.scrollback.count)
            needsDisplay = true
        }
        if attached, (cols, rows) != (sentSize.cols, sentSize.rows) {
            sentSize = (cols, rows)
            CoreLink.shared.resizeTerminal(termId, cols: cols, rows: rows)
        }
    }

    // MARK: Bytes in

    func terminalReplay(_ data: String, exit: Int?) {
        emu.feed("\u{1b}c")      // start from a clean page: the replay is everything the shell has shown
        shownExit = nil
        scrollOffset = 0
        clearSelection()
        emu.feed(data)
        setExit(exit)
    }

    func terminalData(_ data: String) {
        let before = emu.pushedLines
        emu.feed(data)
        if scrollOffset > 0 { scrollOffset = min(emu.scrollback.count, scrollOffset + max(0, emu.pushedLines - before)) }
    }

    /// An ended shell says so on its own screen, once.
    func setExit(_ code: Int?) {
        guard let code, shownExit != code else { return }
        shownExit = code
        emu.feed("\r\n\u{1b}[2m[shell ended with code \(code)]\u{1b}[0m\r\n")
    }

    private func emulatorChanged() {
        let d = emu.takeDirty()
        var rowsToDraw = d.rows
        rowsToDraw.insert(lastCursor.y); rowsToDraw.insert(emu.cy)
        lastCursor = (emu.cx, emu.cy)
        if d.all || scrollOffset > 0 || !(0..<emu.rows).contains(emu.cy) { needsDisplay = true; return }
        for r in rowsToDraw where r >= 0 && r < emu.rows {
            setNeedsDisplay(NSRect(x: 0, y: pad + CGFloat(r) * cellH, width: bounds.width, height: cellH))
        }
    }

    // MARK: Drawing

    override func draw(_ rect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        // Inside a split the system may hand over the whole container's dirty rectangle: draw only inside this view.
        ctx.clip(to: bounds)
        let dirtyRect = rect.intersection(bounds)
        guard !dirtyRect.isNull, !dirtyRect.isEmpty else { return }
        ctx.setFillColor(color(emu.reverseVideo ? Self.fgDefault : Self.bgDefault))
        ctx.fill(dirtyRect)
        let first = max(0, Int((dirtyRect.minY - pad) / cellH))
        let last = min(emu.rows - 1, Int((dirtyRect.maxY - pad) / cellH))
        guard first <= last else { return }
        let base = emu.scrollback.count - scrollOffset
        let focused = window?.firstResponder === self && (window?.isKeyWindow ?? false)
        let showCursor = emu.cursorVisible && scrollOffset == 0
        for r in first...last {
            guard let line = emu.line(at: base + r) else { continue }
            let cursorCol: Int? = (showCursor && r == emu.cy) ? emu.cx : nil
            drawRow(ctx, line, row: r, absolute: base + r, cursorCol: cursorCol, focused: focused)
        }
        if isDimmed { ctx.setFillColor(CGColor(gray: 0, alpha: 0.28)); ctx.fill(dirtyRect) }
    }

    private struct Style: Equatable { var fg: UInt32; var bold: Bool; var italic: Bool; var underline: Bool; var strike: Bool }

    private func drawRow(_ ctx: CGContext, _ line: TermLine, row: Int, absolute: Int, cursorCol: Int?, focused: Bool) {
        let y = pad + CGFloat(row) * cellH
        let n = min(line.cells.count, emu.cols)
        let stableRow = absolute + emu.droppedLines
        let sel = selectionRange()
        let shape = emu.cursorStyle
        let blockCursor = shape <= 2

        // Resolve each cell once.
        var bgs = [UInt32?](repeating: nil, count: n)
        var styles = [Style](repeating: Style(fg: 0, bold: false, italic: false, underline: false, strike: false), count: n)
        for x in 0..<n {
            let c = line.cells[x]
            var fg = resolve(c.fg, fallback: Self.fgDefault)
            var bg: UInt32? = c.bg == .none ? nil : resolve(c.bg, fallback: Self.bgDefault)
            if c.attr.contains(.inverse) != emu.reverseVideo { let f = fg; fg = bg ?? Self.bgDefault; bg = f }
            if c.attr.contains(.dim) { fg = blend(fg, bg ?? Self.bgDefault) }
            if let s = sel, inSelection(s, stableRow, x) { bg = Self.selection }
            if let cc = cursorCol, cc == x, blockCursor, focused { let f = fg; fg = bg ?? Self.bgDefault; bg = f == Self.bgDefault ? Self.fgDefault : f }
            bgs[x] = bg
            styles[x] = Style(fg: c.attr.contains(.hidden) ? (bg ?? Self.bgDefault) : fg, bold: c.attr.contains(.bold), italic: c.attr.contains(.italic),
                              underline: c.attr.contains(.underline), strike: c.attr.contains(.strike))
        }

        // Backgrounds: runs of one colour.
        var x = 0
        while x < n {
            guard let bg = bgs[x] else { x += 1; continue }
            var e = x + 1
            while e < n, bgs[e] == bg { e += 1 }
            ctx.setFillColor(color(bg))
            ctx.fill(CGRect(x: pad + CGFloat(x) * cellW, y: y, width: CGFloat(e - x) * cellW, height: cellH))
            x = e
        }

        // Text: runs of plain narrow characters share one CTLine; anything else is placed on its own cell.
        ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        var run = ""
        var runStart = 0
        var runStyle = styles[0]
        func flush(_ end: Int) {
            guard !run.isEmpty else { return }
            draw(run, at: CGPoint(x: pad + CGFloat(runStart) * cellW, y: y), style: runStyle, ctx: ctx, cells: end - runStart)
            run = ""
        }
        x = 0
        while x < n {
            let c = line.cells[x]
            if c.attr.contains(.wideTail) { x += 1; continue }
            let ch = c.ch == 0 ? 0x20 : c.ch
            let simple = ch >= 0x20 && ch < 0x7f
            if simple {
                if !run.isEmpty && styles[x] != runStyle { flush(x) }
                if run.isEmpty { runStart = x; runStyle = styles[x] }
                run.unicodeScalars.append(UnicodeScalar(ch)!)
            } else {
                flush(x)
                if let u = UnicodeScalar(ch) {
                    draw(String(Character(u)), at: CGPoint(x: pad + CGFloat(x) * cellW, y: y), style: styles[x], ctx: ctx, cells: c.attr.contains(.wide) ? 2 : 1)
                }
            }
            x += 1
        }
        flush(n)

        if let cc = cursorCol, cc < n {
            let r = CGRect(x: pad + CGFloat(cc) * cellW, y: y, width: cellW, height: cellH)
            ctx.setFillColor(color(Self.fgDefault)); ctx.setStrokeColor(color(Self.fgDefault))
            switch shape {
            case 3, 4: if focused { ctx.fill(CGRect(x: r.minX, y: r.maxY - 2, width: r.width, height: 2)) } else { ctx.stroke(r.insetBy(dx: 0.5, dy: 0.5)) }
            case 5, 6: if focused { ctx.fill(CGRect(x: r.minX, y: r.minY, width: 2, height: r.height)) } else { ctx.stroke(r.insetBy(dx: 0.5, dy: 0.5)) }
            default: if !focused { ctx.setLineWidth(1); ctx.stroke(r.insetBy(dx: 0.5, dy: 0.5)) }
            }
        }
    }

    private func blend(_ a: UInt32, _ b: UInt32) -> UInt32 {
        func ch(_ s: Int) -> UInt32 { (((a >> UInt32(s)) & 255) * 6 + ((b >> UInt32(s)) & 255) * 4) / 10 }
        return ch(16) << 16 | ch(8) << 8 | ch(0)
    }

    private func draw(_ text: String, at p: CGPoint, style: Style, ctx: CGContext, cells: Int) {
        let font = fonts[(style.bold ? 1 : 0) | (style.italic ? 2 : 0)] ?? fonts[0]!
        let attrs: [CFString: Any] = [kCTFontAttributeName: font, kCTForegroundColorAttributeName: color(style.fg)]
        let line = CTLineCreateWithAttributedString(CFAttributedStringCreate(nil, text as CFString, attrs as CFDictionary))
        ctx.textPosition = CGPoint(x: p.x, y: p.y + ascent)
        CTLineDraw(line, ctx)
        if style.underline { ctx.setFillColor(color(style.fg)); ctx.fill(CGRect(x: p.x, y: p.y + cellH - 2, width: CGFloat(cells) * cellW, height: 1)) }
        if style.strike { ctx.setFillColor(color(style.fg)); ctx.fill(CGRect(x: p.x, y: p.y + cellH / 2, width: CGFloat(cells) * cellW, height: 1)) }
    }

    // MARK: Keyboard

    override func becomeFirstResponder() -> Bool { needsDisplay = true; onFocus?(); if emu.focusReporting { send("\u{1b}[I", snap: false) }; return true }
    override func resignFirstResponder() -> Bool { needsDisplay = true; if emu.focusReporting { send("\u{1b}[O", snap: false) }; return true }

    private static let specialKeys: [UInt16: TermKey] = [
        126: .up, 125: .down, 123: .left, 124: .right, 115: .home, 119: .end, 116: .pageUp, 121: .pageDown, 114: .insert, 117: .delete,
        51: .backspace, 48: .tab, 36: .enter, 76: .enter, 53: .escape,
        122: .function(1), 120: .function(2), 99: .function(3), 118: .function(4), 96: .function(5), 97: .function(6), 98: .function(7), 100: .function(8),
        101: .function(9), 109: .function(10), 103: .function(11), 111: .function(12), 105: .function(13), 107: .function(14), 113: .function(15),
        106: .function(16), 64: .function(17), 79: .function(18), 80: .function(19), 90: .function(20),
    ]

    private func mods(_ f: NSEvent.ModifierFlags) -> TermMods {
        var m: TermMods = []
        if f.contains(.shift) { m.insert(.shift) }
        if f.contains(.option) { m.insert(.alt) }
        if f.contains(.control) { m.insert(.ctrl) }
        return m
    }

    override func keyDown(with event: NSEvent) {
        let f = event.modifierFlags
        if f.contains(.command) { return } // shortcuts come through performKeyEquivalent and the menu
        if let key = Self.specialKeys[event.keyCode] {
            if f.contains(.shift) && !emu.onAltScreen && (key == .pageUp || key == .pageDown) {
                scrollBy(key == .pageUp ? emu.rows - 1 : -(emu.rows - 1)); return
            }
            send(TerminalInput.encode(key, mods: mods(f), appCursor: emu.appCursorKeys))
            return
        }
        let ctrl = f.contains(.control), opt = f.contains(.option) && optionAsMeta
        if ctrl || opt {
            var m: TermMods = []
            if ctrl { m.insert(.ctrl) }
            if opt { m.insert(.alt) }
            let base = event.charactersIgnoringModifiers ?? ""
            if !base.isEmpty { send(TerminalInput.encode(text: base, mods: m)); return }
        }
        interpretKeyEvents([event])
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard window?.firstResponder === self else { return false }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if let cmd = TerminalCommand(flags: flags, key: event.charactersIgnoringModifiers ?? "", keyCode: event.keyCode), let onCommand { onCommand(cmd); return true }
        guard flags == .command, let k = event.charactersIgnoringModifiers else { return false }
        switch k {
        case "c" where selectedText() != nil: copy(nil); return true
        case "v": paste(nil); return true
        case "a": selectAll(nil); return true
        case "k": emu.feed("\u{1b}[2J\u{1b}[H"); return true
        default: return false
        }
    }

    /// Everything the user types goes through here: back to the bottom of the history, one write per piece the protocol allows.
    private func send(_ text: String, snap: Bool = true) {
        guard !text.isEmpty, shownExit == nil else { return }
        if snap { scrollOffset = 0; if anchor != nil { clearSelection() } }
        for piece in TerminalInput.chunks(text) { CoreLink.shared.writeTerminal(termId, piece) }
    }

    // NSTextInputClient: composed input (accents, input methods) arrives here.
    func insertText(_ string: Any, replacementRange: NSRange) {
        marked = ""
        let s = (string as? NSAttributedString)?.string ?? (string as? String) ?? ""
        send(TerminalInput.encode(text: s))
    }
    func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) { marked = (string as? NSAttributedString)?.string ?? (string as? String) ?? "" }
    func unmarkText() { marked = "" }
    func selectedRange() -> NSRange { NSRange(location: NSNotFound, length: 0) }
    func markedRange() -> NSRange { marked.isEmpty ? NSRange(location: NSNotFound, length: 0) : NSRange(location: 0, length: marked.utf16.count) }
    func hasMarkedText() -> Bool { !marked.isEmpty }
    func attributedSubstring(forProposedRange range: NSRange, actualRange: NSRangePointer?) -> NSAttributedString? { nil }
    func validAttributesForMarkedText() -> [NSAttributedString.Key] { [] }
    func characterIndex(for point: NSPoint) -> Int { 0 }
    func firstRect(forCharacterRange range: NSRange, actualRange: NSRangePointer?) -> NSRect {
        let r = NSRect(x: pad + CGFloat(emu.cx) * cellW, y: pad + CGFloat(emu.cy) * cellH, width: cellW, height: cellH)
        guard let w = window else { return r }
        return w.convertToScreen(convert(r, to: nil))
    }
    override func doCommand(by selector: Selector) {} // keys with a command were already handled by key code

    // MARK: Mouse and selection

    private func cell(at p: NSPoint) -> (col: Int, viewRow: Int) {
        (max(0, min(emu.cols - 1, Int((p.x - pad) / cellW))), max(0, min(emu.rows - 1, Int((p.y - pad) / cellH))))
    }
    private func stable(_ c: (col: Int, viewRow: Int)) -> Pos { Pos(row: emu.scrollback.count - scrollOffset + c.viewRow + emu.droppedLines, col: c.col) }

    private func report(_ e: TerminalInput.MouseEvent, _ event: NSEvent, button: Int) -> Bool {
        guard emu.mouseMode != .off, !event.modifierFlags.contains(.shift) else { return false }
        let c = cell(at: convert(event.locationInWindow, from: nil))
        var m = mods(event.modifierFlags); m.remove(.shift)
        if let s = TerminalInput.mouse(e, button: button, col: c.col, row: c.viewRow, mods: m, mode: emu.mouseMode, sgr: emu.mouseSGR) { send(s, snap: false) }
        return true
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        if report(.press, event, button: 0) { reporting = true; return }
        reporting = false
        let c = stable(cell(at: convert(event.locationInWindow, from: nil)))
        switch event.clickCount {
        case 2: selectWord(at: c)
        case 3...: anchor = Pos(row: c.row, col: 0); head = Pos(row: c.row, col: emu.cols - 1)
        default: anchor = c; head = c
        }
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        if reporting { _ = report(.drag, event, button: 0); return }
        let p = convert(event.locationInWindow, from: nil)
        // Dragging past the top or bottom edge scrolls the history by a line per event.
        if p.y < 0 { scrollBy(1) } else if p.y > bounds.height { scrollBy(-1) }
        head = stable(cell(at: p))
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        if reporting { _ = report(.release, event, button: 0); reporting = false; return }
        if let a = anchor, let h = head, a == h, event.clickCount == 1 { clearSelection() } // a plain click selects nothing
    }

    override func rightMouseDown(with event: NSEvent) {
        if report(.press, event, button: 2) { return }
        super.rightMouseDown(with: event)
    }
    override func rightMouseUp(with event: NSEvent) { _ = report(.release, event, button: 2) }

    override func menu(for event: NSEvent) -> NSMenu? {
        if emu.mouseMode != .off && !event.modifierFlags.contains(.shift) { return nil }
        let m = NSMenu()
        let copyItem = m.addItem(withTitle: "Copy", action: #selector(copy(_:)), keyEquivalent: ""); copyItem.target = self
        let pasteItem = m.addItem(withTitle: "Paste", action: #selector(paste(_:)), keyEquivalent: ""); pasteItem.target = self
        let allItem = m.addItem(withTitle: "Select all", action: #selector(selectAll(_:)), keyEquivalent: ""); allItem.target = self
        return m
    }

    override func scrollWheel(with event: NSEvent) {
        let dy = event.scrollingDeltaY
        guard dy != 0 else { return }
        if emu.mouseMode != .off && !event.modifierFlags.contains(.shift) {
            let c = cell(at: convert(event.locationInWindow, from: nil))
            let lines = max(1, Int(abs(event.hasPreciseScrollingDeltas ? dy / cellH : dy * 3)))
            var m = mods(event.modifierFlags); m.remove(.shift)
            for _ in 0..<min(lines, 5) {
                if let s = TerminalInput.mouse(dy > 0 ? .wheelUp : .wheelDown, button: 0, col: c.col, row: c.viewRow, mods: m, mode: emu.mouseMode, sgr: emu.mouseSGR) { send(s, snap: false) }
            }
            return
        }
        if emu.onAltScreen { // a full-screen program without mouse reporting (less, man): the wheel acts as the arrow keys
            let lines = max(1, Int(abs(event.hasPreciseScrollingDeltas ? dy / cellH : dy * 3)))
            send(String(repeating: TerminalInput.encode(dy > 0 ? .up : .down, appCursor: emu.appCursorKeys), count: min(lines, 6)), snap: false)
            return
        }
        wheelRemainder += event.hasPreciseScrollingDeltas ? dy / cellH : dy * 3
        let whole = Int(wheelRemainder)
        if whole != 0 { wheelRemainder -= CGFloat(whole); scrollBy(whole) }
    }

    private func scrollBy(_ lines: Int) { scrollOffset = max(0, min(emu.scrollback.count, scrollOffset + lines)) }

    // MARK: Selection and clipboard

    private func clearSelection() { if anchor != nil { anchor = nil; head = nil; needsDisplay = true } }

    private func selectionRange() -> (Pos, Pos)? {
        guard let a = anchor, let h = head else { return nil }
        return a <= h ? (a, h) : (h, a)
    }

    private func inSelection(_ s: (Pos, Pos), _ row: Int, _ col: Int) -> Bool {
        let p = Pos(row: row, col: col)
        return p >= s.0 && p <= s.1
    }

    private func selectWord(at c: Pos) {
        let abs = c.row - emu.droppedLines
        guard let line = emu.line(at: abs) else { return }
        func isWord(_ x: Int) -> Bool { let ch = line.cells[x].ch; return ch != 0 && ch != 0x20 }
        let start = max(0, min(c.col, line.cells.count - 1))
        var a = start, b = start
        if isWord(start) {
            while a > 0 && isWord(a - 1) { a -= 1 }
            while b < line.cells.count - 1 && isWord(b + 1) { b += 1 }
        }
        anchor = Pos(row: c.row, col: a); head = Pos(row: c.row, col: b)
    }

    private func selectedText() -> String? {
        guard let a = anchor, let h = head else { return nil }
        let (s, e) = a <= h ? (a, h) : (h, a)
        let t = emu.text(from: (max(0, s.row - emu.droppedLines), s.col), to: (max(0, e.row - emu.droppedLines), e.col))
        return t.isEmpty ? nil : t
    }

    @objc func copy(_ sender: Any?) {
        guard let t = selectedText() else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(t, forType: .string)
    }

    @objc func paste(_ sender: Any?) {
        guard let t = NSPasteboard.general.string(forType: .string), !t.isEmpty else { return }
        send(TerminalInput.encode(paste: t, bracketed: emu.bracketedPaste))
    }

    override func selectAll(_ sender: Any?) {
        anchor = Pos(row: emu.droppedLines, col: 0)
        head = Pos(row: emu.droppedLines + emu.totalLines - 1, col: emu.cols - 1)
        needsDisplay = true
    }

    func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        if item.action == #selector(copy(_:)) { return selectedText() != nil }
        return true
    }
}

/// What the keyboard asks of the arrangement. ⌘T new tab, ⌘D split to the right, ⇧⌘D split below, ⌘W close the pane, ⇧⌘[ and ⇧⌘] step tabs,
/// ⌥⌘← and ⌥⌘→ step panes. They work while a terminal has focus, so nothing is taken from the rest of the app.
enum TerminalCommand: Equatable {
    case newTab, splitRight, splitDown, closePane, nextTab, previousTab, nextPane, previousPane

    init?(flags: NSEvent.ModifierFlags, key: String, keyCode: UInt16) {
        switch (flags, key.lowercased()) {
        case (.command, "t"): self = .newTab
        case (.command, "d"): self = .splitRight
        case ([.command, .shift], "d"): self = .splitDown
        case (.command, "w"): self = .closePane
        case ([.command, .shift], "]"), ([.command, .shift], "}"): self = .nextTab
        case ([.command, .shift], "["), ([.command, .shift], "{"): self = .previousTab
        default:
            guard flags == [.command, .option] else { return nil }
            switch keyCode { case 124: self = .nextPane; case 123: self = .previousPane; default: return nil }
        }
    }
}

/// Puts an existing TerminalView into SwiftUI. The arrangement keeps the views, so a split or a tab change moves the same view (and its
/// attach to belayd) instead of making a new one.
struct TerminalHost: NSViewRepresentable {
    let view: TerminalView
    let exit: Int?
    let dimmed: Bool
    let takeFocus: Bool
    let tookFocus: () -> Void

    func makeNSView(context: Context) -> TerminalView { view }
    func updateNSView(_ v: TerminalView, context: Context) {
        v.setExit(exit)
        v.isDimmed = dimmed
        if takeFocus {
            tookFocus()
            DispatchQueue.main.async { if let w = v.window, w.firstResponder !== v { w.makeFirstResponder(v) } }
        }
    }
    static func dismantleNSView(_ v: TerminalView, coordinator: ()) {}
}

/// The terminal inside a SwiftUI card.
struct TerminalSurface: NSViewRepresentable {
    let id: String
    let exit: Int?

    func makeNSView(context: Context) -> TerminalView { TerminalView(id: id) }
    func updateNSView(_ view: TerminalView, context: Context) { view.setExit(exit) }
    static func dismantleNSView(_ view: TerminalView, coordinator: ()) { view.detach() }
}

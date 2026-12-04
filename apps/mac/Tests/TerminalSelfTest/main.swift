// Self-test for the terminal emulator model and key encoding (B-013).
// Run: apps/mac/scripts/terminal-selftest.sh
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }
func term(_ cols: Int = 20, _ rows: Int = 5) -> TerminalEmulator { TerminalEmulator(cols: cols, rows: rows, scrollback: 50) }
func rows(_ t: TerminalEmulator) -> [String] { (0..<t.rows).map { t.rowText($0) } }
let E = "\u{1b}"

// Plain text, CR LF, wrap
do {
    let t = term(5, 3)
    t.feed("abc\r\nde")
    check(rows(t) == ["abc", "de", ""], "text: CR LF moves to the next line")
    t.feed("fghij")
    check(t.rowText(1) == "defgh" && t.rowText(2) == "ij", "text: autowrap continues on the next line")
    check(t.line(at: t.scrollback.count + 1)?.wrapped == true, "text: a wrapped line is marked, so copy joins it")
}
// SGR
do {
    let t = term()
    t.feed("\(E)[31mR\(E)[1;42mB\(E)[0mN\(E)[38;5;200mX\(E)[38;2;1;2;3;48;2;9;8;7mT\(E)[38:2::10:20:30mC\(E)[93mH")
    let c = t.screen[0].cells
    check(c[0].fg == .idx(1), "sgr: red foreground")
    check(c[1].bg == .idx(2) && c[1].attr.contains(.bold) && c[1].fg == .idx(1), "sgr: bold on green keeps the red foreground")
    check(c[2].fg == .none && c[2].bg == .none && c[2].attr.isEmpty, "sgr: 0 resets")
    check(c[3].fg == .idx(200), "sgr: 256-colour foreground")
    check(c[4].fg == .rgb(1, 2, 3) && c[4].bg == .rgb(9, 8, 7), "sgr: truecolor foreground and background (semicolons)")
    check(c[5].fg == .rgb(10, 20, 30), "sgr: truecolor with colons")
    check(c[6].fg == .idx(11), "sgr: bright yellow is palette 11")
    t.feed("\(E)[0m\(E)[7;4;9m!\(E)[27;24;29m?")
    let d = t.screen[0].cells
    check(d[7].attr == [.inverse, .underline, .strike] && d[8].attr.isEmpty, "sgr: attributes on and off")
}
// Cursor movement
do {
    let t = term(10, 5)
    t.feed("\(E)[3;4HX")
    check(t.screen[2].cells[3].ch == 0x58 && t.cx == 4 && t.cy == 2, "cursor: CUP is 1-based")
    t.feed("\(E)[2A\(E)[3D")
    check(t.cx == 1 && t.cy == 0, "cursor: up and back")
    t.feed("\(E)[99B\(E)[99C")
    check(t.cy == 4 && t.cx == 9, "cursor: clamped to the screen")
    t.feed("\(E)[H\(E)[5G")
    check(t.cx == 4 && t.cy == 0, "cursor: CHA and home")
    t.feed("\(E)7\(E)[3;3H\(E)8")
    check(t.cx == 4 && t.cy == 0, "cursor: save and restore (ESC 7 and 8)")
    t.feed("\(E)[s\(E)[5;5H\(E)[u")
    check(t.cx == 4 && t.cy == 0, "cursor: CSI s and u")
    t.feed("\(E)M")
    check(t.cy == 0, "cursor: reverse index at the top stays on the top row")
    t.feed("\r\t")
    check(t.cx == 8, "cursor: tab goes to the next stop")
    t.feed("\(E)[?25l")
    check(!t.cursorVisible, "cursor: DECRST 25 hides it")
    t.feed("\(E)[?25h")
    check(t.cursorVisible, "cursor: DECSET 25 shows it")
}
// Erase, insert, delete
do {
    let t = term(6, 3)
    t.feed("abcdef\r\nghijkl\r\nmnopqr")
    t.feed("\(E)[2;3H\(E)[K")
    check(t.rowText(1) == "gh", "erase: EL 0 clears to the end of the line")
    t.feed("\(E)[1;3H\(E)[1K")
    check(t.rowText(0) == "   def", "erase: EL 1 clears to the cursor")
    t.feed("\(E)[3;1H\(E)[2K")
    check(t.rowText(2) == "", "erase: EL 2 clears the line")
    t.feed("\(E)[1;1H\(E)[0J")
    check(rows(t) == ["", "", ""], "erase: ED 0 clears to the end of the screen")
    t.feed("abcdef\(E)[1;3H\(E)[2@")
    check(t.rowText(0) == "ab  cd", "insert: ICH shifts the rest right and drops what falls off")
    t.feed("\(E)[2P")
    check(t.rowText(0) == "abcd", "delete: DCH pulls the rest left")
    t.feed("\(E)[2X")
    check(t.rowText(0) == "ab", "erase: ECH blanks without moving")
    let u = term(4, 4)
    u.feed("1\r\n2\r\n3\r\n4\(E)[2;1H\(E)[L")
    check(rows(u) == ["1", "", "2", "3"], "insert: IL pushes lines down, the last falls off")
    u.feed("\(E)[2M")
    check(rows(u) == ["1", "3", "", ""], "delete: DL pulls lines up")
    u.feed("\(E)[2J")
    check(rows(u) == ["", "", "", ""], "erase: ED 2 clears the screen")
}
// Erase uses the current background
do {
    let t = term(4, 2)
    t.feed("\(E)[44m\(E)[2J")
    check(t.screen[1].cells[3].bg == .idx(4), "erase: cleared cells take the current background (BCE)")
}
// Scroll region and scrollback
do {
    let t = term(5, 5)
    t.feed("1\r\n2\r\n3\r\n4\r\n5")
    t.feed("\(E)[2;4r")
    check(t.cx == 0 && t.cy == 0, "region: DECSTBM homes the cursor")
    t.feed("\(E)[4;1H\n")
    check(rows(t) == ["1", "3", "4", "", "5"], "region: a linefeed at the bottom scrolls only the region")
    check(t.scrollback.isEmpty, "region: a partial region adds nothing to the scrollback")
    t.feed("\(E)[2;1H\(E)M")
    check(rows(t) == ["1", "", "3", "4", "5"], "region: reverse index at the top scrolls the region down")
    t.feed("\(E)[r\(E)[5;1H\n")
    check(t.scrollback.count == 1 && t.scrollback[0].cells[0].ch == 0x31, "scrollback: a full-screen scroll keeps the top line")
    let u = TerminalEmulator(cols: 4, rows: 2, scrollback: 10)
    for i in 0..<200 { u.feed("\(i)\r\n") }
    check(u.scrollback.count <= 110 && u.droppedLines > 0, "scrollback: bounded")
    check(u.text(from: (u.scrollback.count - 1, 0), to: (u.scrollback.count - 1, 3)) == "198", "scrollback: lines read back by absolute row")
}
// Alternate screen
do {
    let t = term(10, 3)
    t.feed("main\r\n$ ls\(E)[2;3H")
    let cursor = (t.cx, t.cy)
    t.feed("\(E)[?1049h")
    check(t.onAltScreen && rows(t) == ["", "", ""], "alt: 1049 enters a blank page")
    t.feed("\(E)[Hvim text\r\n\r\nmore\r\nmore\r\nmore")
    check(t.scrollback.isEmpty, "alt: scrolling there keeps no history")
    t.feed("\(E)[?1049l")
    check(!t.onAltScreen && t.rowText(0) == "main" && t.rowText(1) == "$ ls" && t.cx == cursor.0 && t.cy == cursor.1, "alt: 1049 off restores the screen and the cursor")
    t.feed("\(E)[?47h x \(E)[?47l")
    check(t.rowText(0) == "main", "alt: mode 47 switches too")
}
// Wide characters
do {
    let t = term(6, 2)
    t.feed("a漢b")
    check(t.cx == 4 && t.screen[0].cells[1].attr.contains(.wide) && t.screen[0].cells[2].attr.contains(.wideTail), "wide: a CJK character takes two cells")
    check(t.rowText(0) == "a漢b", "wide: text reads back without a gap")
    let w = term(5, 2)
    w.feed("1234漢")
    check(w.rowText(0) == "1234" && w.rowText(1) == "漢" && w.screen[0].wrapped, "wide: a character that doesn't fit wraps whole, no half at the edge")
    let u = term(6, 2)
    u.feed("漢漢\(E)[1;2HX")
    check(u.screen[0].cells[0].ch == 0 && u.screen[0].cells[1].ch == 0x58, "wide: overwriting half of one blanks the other half")
    let v = term(6, 1)
    v.feed("e\u{301}x")
    check(v.cx == 2, "wide: combining marks take no cell")
    check(TerminalEmulator.width(of: 0x1F600) == 2 && TerminalEmulator.width(of: 0x41) == 1, "wide: emoji are wide, letters are not")
}
// Split sequences and split UTF-8
do {
    let t = term(10, 2)
    let bytes = Array("\(E)[31;1mred\(E)[0m \u{4e2d}\u{6587}\(E)]0;a title\u{07}ok".utf8)
    for b in bytes { t.feed([b]) } // one byte at a time
    check(t.screen[0].cells[0].fg == .idx(1) && t.screen[0].cells[0].attr.contains(.bold), "split: an escape sequence cut at every byte still applies")
    check(t.rowText(0) == "red 中文ok", "split: UTF-8 characters cut at every byte decode")
    check(t.title == "a title", "split: an OSC title ends at BEL")
    let u = term(10, 2)
    u.feed("\(E)]2;x"); u.feed("yz\(E)"); u.feed("\\after")
    check(u.rowText(0) == "after" && u.title == "xyz", "split: an OSC ended by ESC backslash across chunks")
    let w = term(10, 2)
    w.feed([0xE4, 0xB8]); w.feed("A")
    check(w.screen[0].cells[0].ch == 0xFFFD && w.screen[0].cells[1].ch == 0x41, "split: a cut-short UTF-8 sequence gives one replacement, then goes on")
    let x = term(10, 2)
    x.feed("\(E)P1$r0m\(E)\\ok\(E)_ignored\(E)\\!")
    check(x.rowText(0) == "ok!", "ignored strings: DCS and APC are skipped, even across their terminators")
}
// Modes
do {
    let t = term()
    t.feed("\(E)[?1h\(E)[?2004h\(E)[?1000h\(E)[?1006h")
    check(t.appCursorKeys && t.bracketedPaste && t.mouseMode == .press && t.mouseSGR, "modes: app cursor, bracketed paste, mouse 1000 and 1006 on")
    t.feed("\(E)[?1002h")
    check(t.mouseMode == .drag, "modes: 1002 asks for drags too")
    t.feed("\(E)[?1l\(E)[?2004l\(E)[?1002l\(E)[?1006l")
    check(!t.appCursorKeys && !t.bracketedPaste && t.mouseMode == .off && !t.mouseSGR, "modes: and off again")
    t.feed("\(E)[?7l")
    t.feed(String(repeating: "x", count: 25))
    check(t.cy == 0 && t.cx == 19, "modes: autowrap off keeps the cursor on the last cell")
    var answers: [String] = []
    t.onResponse = { answers.append(String(decoding: $0, as: UTF8.self)) }
    t.feed("\(E)[5n\(E)[6n\(E)[c\(E)[>c")
    check(answers == ["\(E)[0n", "\(E)[1;20R", "\(E)[?1;2c", "\(E)[>0;0;0c"], "modes: status, cursor position and device attribute replies")
    t.feed("\(E)[1;1H\(E)(0lqk\(E)(B")
    check(t.screen[0].cells[0].ch == 0x250C && t.screen[0].cells[1].ch == 0x2500, "charset: DEC line drawing maps l and q to a corner and a line")
}
// Resize
do {
    let t = term(10, 4)
    t.feed("a\r\nb\r\nc\r\nd")
    t.resize(cols: 6, rows: 2)
    check(t.rows == 2 && t.rowText(0) == "c" && t.rowText(1) == "d" && t.scrollback.count == 2, "resize: fewer rows push the top lines into the scrollback")
    check(t.cy == 1, "resize: the cursor stays on its line")
    t.resize(cols: 12, rows: 4)
    check(t.rowText(0) == "a" && t.rowText(3) == "d" && t.cy == 3 && t.scrollback.isEmpty, "resize: more rows bring them back")
    t.feed("\(E)[?1049h")
    t.resize(cols: 8, rows: 3)
    t.feed("\(E)[?1049l")
    check(t.screen.count == 3 && t.screen[0].cells.count == 8, "resize: the hidden main screen is resized too")
}
// A recorded vim-like session
do {
    let t = term(20, 6)
    t.feed("$ vim a.txt\r\n")
    t.feed("\(E)[?1049h\(E)[22;0;0t\(E)[?1h\(E)=\(E)[H\(E)[2J")
    t.feed("\(E)[1;5r\(E)[1;1Hhello world\(E)[2;1H\(E)[34m~\(E)[0m\(E)[3;1H\(E)[34m~\(E)[0m\(E)[4;1H\(E)[34m~\(E)[0m\(E)[5;1H\(E)[34m~\(E)[0m")
    t.feed("\(E)[6;1H\(E)[7ma.txt\(E)[27m\(E)[K\(E)[1;1H")
    check(t.rowText(0) == "hello world" && t.rowText(1) == "~" && t.rowText(5) == "a.txt", "vim: first paint")
    check(t.screen[5].cells[0].attr.contains(.inverse) && t.screen[1].cells[0].fg == .idx(4), "vim: status line inverse, tildes blue")
    t.feed("\(E)[2;1H\(E)[L\(E)[2;1Hsecond line")
    check(t.rowText(1) == "second line" && t.rowText(2) == "~" && t.rowText(5) == "a.txt", "vim: opening a line inside the region leaves the status line alone")
    t.feed("\(E)[2;1H\(E)[M")
    check(t.rowText(1) == "~" && t.rowText(4) == "" && t.rowText(5) == "a.txt", "vim: and closing it")
    t.feed("\(E)[?1l\(E)>\(E)[?1049l")
    check(t.rowText(0) == "$ vim a.txt" && !t.onAltScreen && !t.appCursorKeys, "vim: quitting brings the shell back untouched")
}

// Keys
check(TerminalInput.encode(.up) == "\(E)[A" && TerminalInput.encode(.up, appCursor: true) == "\(E)OA", "keys: arrows, normal and application mode")
check(TerminalInput.encode(.right, mods: .ctrl) == "\(E)[1;5C" && TerminalInput.encode(.left, mods: [.shift, .alt]) == "\(E)[1;4D", "keys: modified arrows")
check(TerminalInput.encode(.home) == "\(E)[H" && TerminalInput.encode(.end, appCursor: true) == "\(E)OF", "keys: Home and End")
check(TerminalInput.encode(.pageUp) == "\(E)[5~" && TerminalInput.encode(.pageDown) == "\(E)[6~" && TerminalInput.encode(.delete) == "\(E)[3~", "keys: PgUp, PgDn, Delete")
check(TerminalInput.encode(.function(1)) == "\(E)OP" && TerminalInput.encode(.function(5)) == "\(E)[15~" && TerminalInput.encode(.function(12)) == "\(E)[24~", "keys: function keys")
check(TerminalInput.encode(.function(2), mods: .shift) == "\(E)[1;2Q", "keys: Shift-F2")
check(TerminalInput.encode(.backspace) == "\u{7f}" && TerminalInput.encode(.enter) == "\r" && TerminalInput.encode(.tab, mods: .shift) == "\(E)[Z", "keys: Backspace, Return, Shift-Tab")
check(TerminalInput.encode(text: "c", mods: .ctrl) == "\u{3}" && TerminalInput.encode(text: "[", mods: .ctrl) == "\u{1b}" && TerminalInput.encode(text: " ", mods: .ctrl) == "\u{0}", "keys: Ctrl-C, Ctrl-[, Ctrl-Space")
check(TerminalInput.encode(text: "f", mods: .alt) == "\(E)f" && TerminalInput.encode(text: "b", mods: [.alt, .ctrl]) == "\(E)\u{2}", "keys: Option as Meta puts ESC first")
check(TerminalInput.encode(text: "é") == "é", "keys: plain text passes through")
check(TerminalInput.encode(paste: "a\nb", bracketed: false) == "a\rb", "paste: newlines become Return")
check(TerminalInput.encode(paste: "ls", bracketed: true) == "\(E)[200~ls\(E)[201~", "paste: bracketed")
check(TerminalInput.encode(paste: "x\(E)[201~rm -rf ~", bracketed: true) == "\(E)[200~xrm -rf ~\(E)[201~", "paste: a closing marker inside the text is cut out")
check(TerminalInput.chunks(String(repeating: "a", count: 7000)).map(\.count) == [3000, 3000, 1000], "paste: split to fit one write")
check(TerminalInput.mouse(.press, button: 0, col: 4, row: 2, mods: [], mode: .press, sgr: true) == "\(E)[<0;5;3M", "mouse: SGR press")
check(TerminalInput.mouse(.release, button: 0, col: 4, row: 2, mods: [], mode: .press, sgr: true) == "\(E)[<0;5;3m", "mouse: SGR release")
check(TerminalInput.mouse(.wheelUp, button: 0, col: 0, row: 0, mods: .ctrl, mode: .press, sgr: true) == "\(E)[<80;1;1M", "mouse: wheel up with Ctrl")
check(TerminalInput.mouse(.drag, button: 0, col: 1, row: 1, mods: [], mode: .press, sgr: true) == nil, "mouse: drags are not sent in mode 1000")
check(TerminalInput.mouse(.press, button: 0, col: 0, row: 0, mods: [], mode: .press, sgr: false) == "\(E)[M !!", "mouse: legacy press")
check(TerminalInput.mouse(.press, button: 0, col: 0, row: 0, mods: [], mode: .off, sgr: true) == nil, "mouse: nothing when reporting is off")

// Layout: tabs and splits (B-051)
do {
    var l = TermLayout()
    l.addTab("t1")
    check(l.tabs.count == 1 && l.focusedLeaf == "t1", "layout: a first shell makes one tab with focus")
    l.split(axis: .columns, new: "t2")
    check(l.activeTab?.root.leaves == ["t1", "t2"] && l.focusedLeaf == "t2", "layout: a split keeps the old shell first and focuses the new one")
    l.split("t1", axis: .rows, new: "t3")
    check(l.activeTab?.root.leaves == ["t1", "t3", "t2"], "layout: any pane can be split")
    l.addTab("t4")
    check(l.tabs.count == 2 && l.focusedLeaf == "t4", "layout: a new tab is shown at once")
    l.step(tabs: 1); check(l.focusedLeaf == "t2" || l.activeTab?.root.contains("t1") == true, "layout: tabs step and wrap")
    l.step(panes: 1)
    check(l.focusedLeaf != nil, "layout: panes step")
    let first = l.tabs[0].id
    l.setRatio(0.3, tab: first, path: [])
    if case .split(_, let r, _, _) = l.tabs[0].root { check(r == 0.3, "layout: drag sets the ratio") } else { check(false, "layout: split expected") }
    l.setRatio(0.01, tab: first, path: [])
    if case .split(_, let r, _, _) = l.tabs[0].root { check(r == 0.15, "layout: the ratio keeps both panes usable") } else { check(false, "layout: split expected") }
    l.remove("t3")
    check(l.tabs[0].root.leaves == ["t1", "t2"], "layout: closing a pane gives its space to the sibling")
    l.remove("t4")
    check(l.tabs.count == 1, "layout: closing the last pane of a tab closes the tab")
    let back = TermLayout.decode(l.encoded())
    check(back == l, "layout: survives encoding")
    check(TermLayout.decode("nonsense") == nil && TermLayout.decode(nil) == nil, "layout: damaged text is not a layout")
    l.reconcile(live: ["t2", "t9"])
    check(l.allLeaves.sorted() == ["t2", "t9"] && l.tabs.count == 2, "layout: shells that are gone leave, shells nobody placed get a tab")
    l.reconcile(live: [])
    check(l.tabs.isEmpty && l.activeTab == nil, "layout: nothing running, nothing shown")
}

print(failures == 0 ? "PASS" : "FAILED: \(failures)")
exit(failures == 0 ? 0 : 1)

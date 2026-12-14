// Self-test for the widget span grid, pages and settings decode (ADR 0023, 0021).
// Run: apps/mac/scripts/widgets-selftest.sh
import Foundation

var failures = 0
@MainActor func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }
func shape(_ rows: [[PlacedWidget]]) -> String {
    rows.map { $0.map { "\($0.kind.rawValue):\($0.columns)" }.joined(separator: "+") }.joined(separator: " | ")
}
let np = WidgetKind.nowPlaying, tm = WidgetKind.timer, ss = WidgetKind.screenshot, cl = WidgetKind.clock, nt = WidgetKind.notes

// Span grid (ADR 0023): spans flow in order; nothing is promoted, reordered or dropped.
check(WidgetLayout.rows([], columns: 2).isEmpty, "grid: empty input gives no rows")
check(shape(WidgetLayout.rows([(tm, .small), (ss, .small)], columns: 2)) == "timer:1+screenshot:1", "grid: two smalls share a row")
check(shape(WidgetLayout.rows([(tm, .small)], columns: 2)) == "timer:1", "grid: a lone small stays small (no promotion)")
check(shape(WidgetLayout.rows([(tm, .small), (np, .wide), (ss, .small)], columns: 2)) == "timer:1 | nowPlaying:2 | screenshot:1", "grid: a wide between smalls leaves them as arranged")
check(shape(WidgetLayout.rows([(np, .wide), (tm, .small), (ss, .small)], columns: 2)) == "nowPlaying:2 | timer:1+screenshot:1", "grid: wide then a pair")
check(shape(WidgetLayout.rows([(np, .full), (tm, .wide)], columns: 2)) == "nowPlaying:2 | timer:2", "grid: full and wide are the same in 2 columns")
check(shape(WidgetLayout.rows([(np, .wide), (tm, .small), (ss, .full), (cl, .small), (nt, .wide)], columns: 3)) == "nowPlaying:2+timer:1 | screenshot:3 | clock:1+notes:2", "grid: 3 columns hold a wide and a small, and a full takes a row")
check(shape(WidgetLayout.rows([(np, .wide), (tm, .wide)], columns: 3)) == "nowPlaying:2 | timer:2", "grid: a span that doesn't fit the rest of the row starts the next one")
check(shape(WidgetLayout.rows([(np, .wide)], columns: 1)) == "nowPlaying:1", "grid: a one-column grid clamps every span")

// Every order, span mix and column count: order kept, nothing dropped, no row overfull, each widget as wide as its span
// (or the grid), and the rows are as tight as the user's order allows (a widget starts a new row only if it didn't fit).
var allOk = true
let kinds = Array(WidgetKind.allCases.prefix(5))
func perms<T>(_ a: [T]) -> [[T]] { a.count <= 1 ? [a] : a.indices.flatMap { i -> [[T]] in var r = a; let x = r.remove(at: i); return perms(r).map { [x] + $0 } } }
for columns in 1...4 {
    for order in perms(kinds) {
        for mask in 0..<(1 << (kinds.count * 2)) {
            var items: [(kind: WidgetKind, span: WidgetSpan)] = []
            for (i, k) in order.enumerated() {
                switch (mask >> (2 * i)) & 3 { case 0: continue; case 1: items.append((k, .small)); case 2: items.append((k, .wide)); default: items.append((k, .full)) }
            }
            let rows = WidgetLayout.rows(items, columns: columns)
            let flat = rows.flatMap { $0 }
            if flat.map(\.kind) != items.map(\.kind) { allOk = false }
            if rows.contains(where: { $0.map(\.columns).reduce(0, +) > columns }) { allOk = false }
            if zip(flat, items).contains(where: { $0.columns != ($1.span == .full ? columns : min($1.span.rawValue, columns)) }) { allOk = false }
            for (r, next) in zip(rows, rows.dropFirst()) where r.map(\.columns).reduce(0, +) + next[0].columns <= columns { allOk = false }
        }
    }
}
check(allOk, "grid: every order, span mix and 1-4 columns: order kept, no overfull row, spans honoured (full is a whole row), rows tight")

// Sizes a widget may take, and cycling through them.
check(WidgetKind.allCases.allSatisfy { $0.spans.contains($0.defaultSpan) && !$0.spans.isEmpty }, "spans: every kind's default is one it allows")
check(WidgetSpan.small.form == .tile && WidgetSpan.wide.form == .wide && WidgetSpan.full.form == .wide, "spans: small draws the tile, wider ones the wide layout")
let all3: [WidgetSpan] = [.small, .wide, .full]
check(WidgetSpan.next(after: .small, allowed: all3, columns: 3) == .wide && WidgetSpan.next(after: .wide, allowed: all3, columns: 3) == .full && WidgetSpan.next(after: .full, allowed: all3, columns: 3) == .small, "cycle: 3 columns goes small, wide, full, and wraps")
check(WidgetSpan.next(after: .small, allowed: all3, columns: 2) == .wide && WidgetSpan.next(after: .wide, allowed: all3, columns: 2) == .small, "cycle: 2 columns goes small, wide (full looks the same)")
check(WidgetSpan.next(after: .full, allowed: all3, columns: 2) == .small, "cycle: a stored full shows as wide in 2 columns, so the next is small")
check(WidgetSpan.next(after: .wide, allowed: [.wide, .full], columns: 2) == .wide, "cycle: a widget with one visible size stays put")
check(WidgetSpan.next(after: .wide, allowed: [.wide, .full], columns: 3) == .full, "cycle: a minimum span is respected")
var cyc = Pages.defaults
Pages.cycleSpan(.timer, columns: 2, in: &cyc)
check(Pages.span(of: .timer, in: cyc) == .wide, "cycle: Pages.cycleSpan stores the next span")
Pages.setSpan(.clock, .full, in: &cyc)
check(Pages.span(of: .clock, in: cyc) == .full, "setSpan stores a span")

// Expanded: one more column of the same width (widgets keep their size; the extra room holds more of them).
check(WidgetLayout.columns(expanded: false) == 2 && WidgetLayout.columns(expanded: true) == 4, "expanded: 2 columns become 4")
check(WidgetLayout.expandedWidth(base: 360, inner: 320, gap: 8, rail: 148, cap: 940) == 836 && WidgetLayout.expandedWidth(base: 440, inner: 400, gap: 8, rail: 148, cap: 940) == 940, "expanded: width grows by two columns, their gaps and the page rail, up to the cap")
check(WidgetLayout.expandedWidth(base: 560, inner: 520, gap: 8, rail: 148, cap: 940) == 940, "expanded: capped so the shadow fits")
check(WidgetLayout.columnWidth(inner: 940 - 24 - 148 - 16, columns: 4, gap: 8) >= 175 && WidgetLayout.columnWidth(inner: 940 - 24 - 148 - 16, columns: 4, gap: 8) < WidgetLayout.columnWidth(inner: 400, columns: 2, gap: 8), "expanded: four columns of at least 175 pt, a little narrower than compact's 196")
check(shape(WidgetLayout.rows([(cl, .wide), (np, .wide), (ss, .full), (tm, .small)], columns: 4)) == "clock:2+nowPlaying:2 | screenshot:4 | timer:1", "grid: four columns hold two wide widgets in a row, and a full takes the whole row")
let hasRoom = WidgetLayout.rows([(cl, .small), (ss, .small), (tm, .small), (np, .wide)], columns: 3).count
check(hasRoom == 2 && WidgetLayout.rows([(cl, .small), (ss, .small), (tm, .small), (np, .wide)], columns: 2).count == 3, "expanded: three smalls fit one row instead of two")
check(WidgetLayout.minHeight(.tile, button: 28, inset: 12) == 84 && WidgetLayout.minHeight(.wide, button: 28, inset: 12) == 60, "min height: tile and wide floors")

// 7. Old `widgets` decode: unknown kinds dropped, duplicates collapsed, user order kept.
let json = #"[{"kind":"screenshot","enabled":false},{"kind":"volume","enabled":true},{"kind":"screenshot","enabled":true},{"kind":"nowPlaying","enabled":true}]"#
let decoded = WidgetSetting.decode(Data(json.utf8)) ?? []
check(decoded.map(\.kind) == [.screenshot, .nowPlaying], "old decode drops unknown, keeps first duplicate")
check(decoded.first?.enabled == false, "old decode keeps enabled flags")

// 8. Pages (ADR 0021). Invariant: every page once, every widget exactly once.
func invariant(_ pages: [PageSetting]) -> Bool {
    let ws = pages.flatMap { $0.widgets.map(\.kind) }
    return Set(pages.map(\.kind)) == Set(PageKind.allCases) && pages.count == PageKind.allCases.count
        && ws.count == WidgetKind.allCases.count && Set(ws) == Set(WidgetKind.allCases)
}
check(invariant(Pages.defaults), "defaults hold the invariant")
check(Pages.defaults.allSatisfy { p in p.widgets.allSatisfy { $0.kind.home == p.kind } }, "defaults put each widget on its home page")

// 9. Migration keeps the old Now order and switches, and adds everything else.
let migrated = Pages.migrated(from: decoded)
check(invariant(migrated), "migration holds the invariant")
let nowOrder = migrated.first { $0.kind == .now }!.widgets.map(\.kind).filter { decoded.map(\.kind).contains($0) }
check(nowOrder == [.screenshot, .nowPlaying], "migration keeps the user's order on Now")
check(migrated.first { $0.kind == .now }!.widgets.first { $0.kind == .screenshot }?.enabled == false, "migration keeps switches")

// 10. Pages decode: unknown page and widget kinds dropped, cross-page duplicates keep the first, missing added back.
let pjson = #"[{"kind":"day","enabled":false,"widgets":[{"kind":"timer","enabled":true},{"kind":"weather2","enabled":true}]},{"kind":"mars","enabled":true,"widgets":[]},{"kind":"now","enabled":true,"widgets":[{"kind":"timer","enabled":false},{"kind":"nowPlaying","enabled":true}]}]"#
let pages = Pages.decode(Data(pjson.utf8)) ?? []
check(invariant(pages), "pages decode holds the invariant")
check(pages.first?.kind == .day && pages.first?.enabled == false, "pages decode keeps page order and switch")
check(Pages.page(of: .timer, in: pages) == .day, "a widget listed twice keeps its first page")
check(Pages.decode(Data("nonsense".utf8)) == nil, "garbage is rejected")

// 10b. Spans in saved pages (ADR 0023). Pages saved before spans existed are laid out once as the old rule packed them.
// Only the widgets that existed when these layouts were saved; later kinds are appended hidden with their own default span.
let originalKinds: Set<WidgetKind> = [.clock, .nowPlaying, .timer, .stopwatch, .screenshot, .notes, .weather, .calendar]
func spanMap(_ pages: [PageSetting], _ page: PageKind) -> String { pages.first { $0.kind == page }!.widgets.filter { originalKinds.contains($0.kind) }.map { "\($0.kind.rawValue):\($0.span.rawValue)" }.joined(separator: " ") }
let legacy = #"[{"kind":"now","enabled":true,"widgets":[{"kind":"clock","enabled":true},{"kind":"nowPlaying","enabled":true},{"kind":"timer","enabled":true},{"kind":"stopwatch","enabled":false},{"kind":"screenshot","enabled":true}]},{"kind":"notes","enabled":true,"widgets":[{"kind":"notes","enabled":true}]},{"kind":"day","enabled":true,"widgets":[{"kind":"calendar","enabled":true},{"kind":"weather","enabled":true}]}]"#
let lp = Pages.decode(Data(legacy.utf8)) ?? []
check(spanMap(lp, .now) == "clock:2 nowPlaying:2 timer:1 stopwatch:1 screenshot:1", "migration: old Now (clock alone, music, then a pair) keeps its old look as spans")
check(spanMap(lp, .day) == "calendar:2 weather:2", "migration: a lone tile after a wide widget was promoted, so it becomes wide")
check(Pages.decode(Data(legacy.utf8), clockHasZones: true).map { spanMap($0, .now) } == "clock:2 nowPlaying:2 timer:1 stopwatch:1 screenshot:1", "migration: clock with zones is wide")
check(spanMap(Pages.defaults, .now) == "clock:2 nowPlaying:2 timer:1 stopwatch:1 screenshot:2", "defaults: Now looks as ADR 0019 packed it")
check(spanMap(Pages.defaults, .day) == "weather:1 calendar:1 notes:2" && spanMap(Pages.defaults, .notes) == "", "defaults: Day holds weather and calendar side by side with notes wide beneath; the old Notes page is empty")
check(Pages.defaults.filter(\.enabled).map(\.kind) == [.now, .day, .agents], "defaults: three pages are on; Notes and the spare pages are off")
let withSpans = #"[{"kind":"now","enabled":true,"widgets":[{"kind":"clock","enabled":true,"span":1},{"kind":"nowPlaying","enabled":true,"span":3},{"kind":"timer","enabled":true,"span":9},{"kind":"screenshot","enabled":true,"span":"wide"}]}]"#
let sp = Pages.decode(Data(withSpans.utf8)) ?? []
check(invariant(sp), "spans decode holds the invariant")
check(spanMap(sp, .now) == "clock:1 nowPlaying:3 timer:1 stopwatch:1 screenshot:1", "spans decode: kept as saved, a bad value falls back to the kind's default, no auto packing")
check(spanMap(sp, .day) == "weather:1 calendar:1 notes:2", "spans decode: widgets missing from the data come back with their defaults")
let roundTrip = (try? JSONEncoder().encode(sp)).flatMap { Pages.decode($0) }
check(roundTrip == sp, "spans survive encode then decode unchanged")
var keep = sp
Pages.move(.nowPlaying, to: .day, in: &keep)
check(Pages.span(of: .nowPlaying, in: keep) == .full, "move to another page keeps the widget's size")
var cleared = sp
Pages.setEnabled(.clock, false, in: &cleared)
check(Pages.span(of: .clock, in: cleared) == .small, "hiding a widget keeps its size")

// 11. Moves and visibility.
var moved = Pages.defaults
Pages.move(.timer, to: .day, in: &moved)
check(invariant(moved) && Pages.page(of: .timer, in: moved) == .day, "move between pages keeps the invariant")
check(Pages.visible(moved, present: { _ in true }) == [.now, .day, .agents], "visible: pages that are on and have a shown widget, in order")
check(Pages.visible(Pages.defaults, present: { $0 == .notes }) == [.day], "visible: Day shows whenever the Notes field is present")
check(Pages.visible(moved, present: { $0 == .nowPlaying }) == [.now], "visible: a page with nothing present is skipped")
var off = moved; off[0].enabled = false
check(Pages.visible(off, present: { _ in true }) == [.day, .agents], "visible: a page switched off is skipped")
check(Pages.resolve(.notes, visible: [.now, .day]) == .now, "resolve falls back to the first visible page")
check(Pages.resolve(.day, visible: [.now, .day]) == .day, "resolve keeps the remembered page")
check(Pages.neighbour(of: .now, by: 1, visible: [.now, .day]) == .day && Pages.neighbour(of: .day, by: 1, visible: [.now, .day]) == nil, "neighbour has no wrap")
var stepped = Pages.defaults
Pages.step(.screenshot, by: -1, skippingDisabled: false, in: &stepped)
check(Array(stepped[0].widgets.map(\.kind).prefix(5)) == [.clock, .nowPlaying, .timer, .screenshot, .stopwatch], "step moves within the page")
check(!Pages.canStep(.clock, by: -1, in: Pages.defaults), "step stops at the page's start")

// 12. Overflow: a page taller than the room scrolls inside it; otherwise it hugs its rows.
check(PanelFit.fit(natural: 200, limit: 300) == (200, false), "fit: short page hugs its rows")
check(PanelFit.fit(natural: 300, limit: 300) == (300, false), "fit: exact fit does not scroll")
check(PanelFit.fit(natural: 450, limit: 300) == (300, true), "fit: tall page is capped and scrolls")
check(PanelFit.fit(natural: 450, limit: -5) == (0, true), "fit: no room never goes negative")
check(PanelFit.maxContent(canvas: 620, screen: 1243, notch: 37) == 551, "maxContent: canvas bound on a tall screen")
check(PanelFit.maxContent(canvas: 620, screen: 600, notch: 37) == 323, "maxContent: 60% of a short screen")
check(PanelFit.edges(offset: 0, natural: 400, visible: 300) == (false, true), "edges: at top, more below")
check(PanelFit.edges(offset: 50, natural: 400, visible: 300) == (true, true), "edges: middle fades both")
check(PanelFit.edges(offset: 100, natural: 400, visible: 300) == (true, false), "edges: at end, more above only")
// Every enabled widget of the busiest page, drawn as tiles or wide: the rows account for each one once.
let busy = WidgetLayout.rows(WidgetKind.allCases.map { ($0, WidgetSpan.small) }, columns: 2)
check(busy.flatMap { $0 }.map(\.kind) == WidgetKind.allCases, "overflow: nothing is dropped when rows exceed the room")

// 13. Page swipe (docs/widget-hub.md §1.3). Deltas are finger-direction: negative = fingers left = next page.
// The page follows the fingers one to one (page width 600 here) and commits past a fifth of it, or on a flick.
func swipe(_ steps: [(CGFloat, CGFloat)], hasNeighbour: Bool = true, follow: Bool = true, dt: TimeInterval = 0.2) -> (results: [SwipeTracker.Result], tracker: SwipeTracker) {
    var t = SwipeTracker(), out: [SwipeTracker.Result] = []
    for (i, d) in steps.enumerated() {
        let phase: SwipeTracker.Phase = i == 0 ? .began : i == steps.count - 1 ? .ended : .changed
        out.append(t.feed(dx: d.0, dy: d.1, phase: phase, followsFingers: follow, width: 600, time: Double(i) * dt) { _ in hasNeighbour })
    }
    return (out, t)
}
let drag = swipe([(-10, 0), (-30, 0), (-30, 0), (-60, 0), (0, 0)])
check(drag.results.dropLast().allSatisfy(\.consumed), "swipe: horizontal gesture is consumed")
check(drag.results.dropLast().compactMap(\.offset) == [-10, -40, -70, -130], "swipe: the page follows the fingers one to one")
check(drag.results.last?.commit == 1 && drag.results.last?.settle == true, "swipe: slowly dragging past a fifth of the page commits to the next page")
check(swipe([(40, 0), (40, 0), (40, 0), (40, 0), (0, 0)]).results.last?.commit == -1, "swipe: fingers right past a fifth of the page commits to the previous page")
let short = swipe([(-20, 0), (-30, 0), (0, 0)])
check(short.results.last?.commit == nil && short.results.last?.settle == true, "swipe: a short slow drag springs back without committing")
let flick = swipe([(-8, 0), (-14, 0), (-22, 0), (0, 0)], dt: 0.02)
check(flick.results.last?.commit == 1, "swipe: a quick flick commits even from a short drag")
let tiny = swipe([(-4, 0), (-4, 0), (-4, 0), (0, 0)], dt: 0.005)
check(tiny.results.last?.commit == nil, "swipe: a twitch under 14 pt never commits")
let wrongWay = swipe([(-40, 0), (-40, 0), (30, 0), (0, 0)], dt: 0.02)
check(wrongWay.results.last?.commit == nil, "swipe: a flick back the other way does not commit")
let huge = swipe([(-500, 0), (-500, 0), (0, 0)])
check(huge.results.compactMap(\.offset).allSatisfy { abs($0) <= 600 }, "swipe: a huge swipe moves the page at most one page width")
let edge = swipe([(-80, 0), (-80, 0), (0, 0)], hasNeighbour: false)
check(edge.results.last?.commit == nil, "swipe: no commit past the last page (no wrap)")
check(edge.results.compactMap(\.offset).allSatisfy { abs($0) < 600 * SwipeTracker.endGive }, "swipe: the end rubber-bands under 6% of the page")
let vertical = swipe([(-2, 10), (-3, 30), (-60, 40), (0, 0)])
check(vertical.results.allSatisfy { !$0.consumed && $0.offset == nil && $0.commit == nil }, "swipe: a vertical scroll is never consumed, even if it drifts sideways")
check(swipe([(-10, 0), (-40, 0), (0, 0)], follow: false).results.allSatisfy { $0.offset == nil }, "swipe: reduced motion has no follow")
check(swipe([(-100, 0), (-100, 0), (0, 0)], follow: false).results.last?.commit == 1, "swipe: reduced motion still commits")
var mt = drag.tracker
check(mt.momentum(ended: false) && mt.momentum(ended: true) && !mt.momentum(ended: false), "swipe: momentum after a swipe is swallowed, then released")
var v2 = SwipeTracker(); _ = v2.feed(dx: 0, dy: 20, phase: .began, followsFingers: true) { _ in true }; _ = v2.feed(dx: 0, dy: 0, phase: .ended, followsFingers: true) { _ in true }
check(!v2.momentum(ended: false), "swipe: momentum after a vertical scroll is left to the scroll view")

// Hover and grace (docs/widget-hub.md §1.7): the open notch must not close under the user's hands.
do {
    let panel = CGRect(x: 760, y: 900, width: 440, height: 300)   // y up: spans 900 ... 1200
    let hit = HoverPolicy.hitRect(panel)
    check(hit.contains(CGPoint(x: 740, y: 1000)) && hit.contains(CGPoint(x: 980, y: 880)), "hover: 20 pt at the sides and 28 pt below still count as on the panel")
    check(!hit.contains(CGPoint(x: 700, y: 1000)) && !hit.contains(CGPoint(x: 980, y: 860)), "hover: further out does not")
    let t0 = Date(timeIntervalSince1970: 1_000_000)
    func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }
    var g = HoverGuard()
    g.reset(visited: true)
    check(!g.shouldClose(now: at(0), inside: true, pinned: false, busy: false, closeDelay: 0), "hover: inside never closes")
    check(!g.shouldClose(now: at(1), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: the instant the pointer leaves does not close (even with a 0 close delay)")
    check(!g.shouldClose(now: at(1.2), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: still inside the minimum 0.3 s delay")
    check(g.shouldClose(now: at(1.31), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: a genuine leave closes after the minimum delay")
    var g2 = HoverGuard(); g2.reset(visited: true)
    _ = g2.shouldClose(now: at(0), inside: false, pinned: false, busy: false, closeDelay: 1)
    check(!g2.shouldClose(now: at(0.9), inside: false, pinned: false, busy: false, closeDelay: 1) && g2.shouldClose(now: at(1.0), inside: false, pinned: false, busy: false, closeDelay: 1), "hover: a longer close delay in Settings is honoured")
    var g3 = HoverGuard(); g3.reset(visited: true)
    _ = g3.shouldClose(now: at(0), inside: false, pinned: false, busy: false, closeDelay: 0)
    g3.interact(at: at(0.25))   // a swipe starts while the pointer is just outside
    check(!g3.shouldClose(now: at(1.0), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: scrolling keeps the notch open while the pointer is outside")
    check(!g3.shouldClose(now: at(1.7), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: the hold lasts 1.5 s past the last scroll or key")
    check(!g3.shouldClose(now: at(1.8), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: the leave timer restarts after the hold, it does not carry over")
    check(g3.shouldClose(now: at(2.2), inside: false, pinned: false, busy: false, closeDelay: 0), "hover: ...and a genuine leave afterwards closes")
    var g4 = HoverGuard(); g4.reset(visited: true)
    check(!g4.shouldClose(now: at(0), inside: false, pinned: false, busy: true, closeDelay: 0) && !g4.shouldClose(now: at(5), inside: false, pinned: false, busy: true, closeDelay: 0), "hover: a button held down, a drag or typing never closes")
    var g5 = HoverGuard(); g5.reset(visited: false)
    check(!g5.shouldClose(now: at(0), inside: false, pinned: true, busy: false, closeDelay: 0) && !g5.shouldClose(now: at(9), inside: false, pinned: true, busy: false, closeDelay: 0), "hover: a notch opened from the menu stays until the pointer has been on it")
    _ = g5.shouldClose(now: at(10), inside: true, pinned: true, busy: false, closeDelay: 0)
    _ = g5.shouldClose(now: at(11), inside: false, pinned: true, busy: false, closeDelay: 0)
    check(g5.shouldClose(now: at(11.5), inside: false, pinned: true, busy: false, closeDelay: 0), "hover: after the pointer visited, a pinned notch closes on leave")
    var h = HeightHold()
    check(h.update(300, now: at(0)) == 300 && h.update(200, now: at(0.5)) == 300, "height: a shorter page keeps the taller hit area for a moment")
    check(h.update(200, now: at(2)) == 200, "height: ...then lets go")
    check(h.update(400, now: at(2.1)) == 400, "height: a taller page counts at once")
}

// Clock (docs/widget-hub.md §3.1)
do {
    let utc = TimeZone(identifier: "UTC")!, lon = TimeZone(identifier: "Europe/London")!, tok = TimeZone(identifier: "Asia/Tokyo")!
    let ny = TimeZone(identifier: "America/New_York")!, kol = TimeZone(identifier: "Asia/Kolkata")!
    // 2026-11-25 (Wednesday) 14:32 UTC
    let t = Date(timeIntervalSince1970: 1_795_617_120)
    check(ClockLogic.time(t, in: utc, is24: true) == "14:32", "clock: 24-hour time")
    check(ClockLogic.time(t, in: utc, is24: false) == "2:32 PM", "clock: 12-hour time")
    check(ClockLogic.dateLine(t, in: utc) == "WED 25 NOV", "clock: date line is WED 25 NOV")
    check(ClockLogic.offset(t, zone: tok, local: utc) == "+9h", "clock: Tokyo is +9h from UTC")
    check(ClockLogic.offset(t, zone: kol, local: utc) == "+5:30h", "clock: Kolkata is +5:30h")
    check(ClockLogic.offset(t, zone: ny, local: utc) == "-5h", "clock: New York is -5h in November")
    check(ClockLogic.offset(t, zone: lon, local: utc) == "same", "clock: London equals UTC in November")
    check(ClockLogic.note(t, zone: tok, local: utc) == "+9h", "clock: 23:32 in Tokyo is still today, so the offset shows")
    let late = t.addingTimeInterval(5.5 * 3600)   // 20:02 UTC = 05:02 next day in Tokyo, 15:02 in New York
    check(ClockLogic.note(late, zone: tok, local: utc) == "Tomorrow", "clock: a zone on the next day says Tomorrow")
    let early = t.addingTimeInterval(-12 * 3600)  // 02:32 UTC = 21:32 the day before in New York
    check(ClockLogic.note(early, zone: ny, local: utc) == "Yesterday", "clock: a zone on the previous day says Yesterday")
    check(ClockLogic.city("America/Port_of_Spain") == "Port of Spain" && ClockLogic.city("Europe/London") == "London", "clock: city names from identifiers")
    check(ClockLogic.clean(["Europe/London", "Nope/Zone", "Europe/London", "Asia/Tokyo", "Asia/Kolkata", "America/New_York"]) == ["Europe/London", "Asia/Tokyo", "Asia/Kolkata"], "clock: zones are validated, distinct and capped at 3")
    check(ClockLogic.search("lond").first == "Europe/London", "clock: search finds London by prefix")
    check(ClockLogic.search("new york").contains("America/New_York") && ClockLogic.search("").isEmpty, "clock: multi-word search; empty query gives nothing")
    check(ClockLogic.spoken(t, zones: ["Europe/London"], is24: true).contains("London 14:32."), "clock: spoken label names the zones")
}

// Stopwatch (docs/widget-hub.md §3.3)
do {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }
    var w = StopwatchState()
    check(w.isReady && w.elapsed(at: at(50)) == 0, "stopwatch: ready shows zero")
    check(!w.lap(at: at(1)) && w.laps.isEmpty, "stopwatch: no lap while ready")
    w.start(at: at(0))
    check(w.isRunning && w.elapsed(at: at(12)) == 12, "stopwatch: running counts from start")
    w.pause(at: at(30))
    check(!w.isRunning && w.elapsed(at: at(500)) == 30, "stopwatch: paused holds its value")
    check(!w.lap(at: at(500)), "stopwatch: no lap while paused")
    w.resume(at: at(100))
    check(w.elapsed(at: at(110)) == 40, "stopwatch: resume continues from the paused value, not wall time")
    w.start(at: at(200))
    check(w.elapsed(at: at(110)) == 40, "stopwatch: start while running is ignored")
    var l = StopwatchState(); l.start(at: at(0))
    l.lap(at: at(41.37)); l.lap(at: at(60)); l.lap(at: at(61)); l.lap(at: at(100))
    check(l.laps.count == 4 && abs(l.laps[0] - 41.37) < 1e-4 && abs(l.laps[1] - 18.63) < 1e-4, "stopwatch: laps are measured from the previous lap")
    check(l.recentLaps.map(\.number) == [4, 3, 2], "stopwatch: last three laps, newest first, numbered")
    l.reset()
    check(l.isReady && l.laps.isEmpty && l.elapsed(at: at(999)) == 0, "stopwatch: reset returns to ready and clears laps")
    check(StopwatchFormat.elapsed(724) == "12:04" && StopwatchFormat.elapsed(3725) == "1:02:05" && StopwatchFormat.elapsed(5) == "0:05", "stopwatch: elapsed format")
    check(StopwatchFormat.precise(41.37) == "0:41.37" && StopwatchFormat.precise(3725.5) == "1:02:05.50", "stopwatch: lap format shows hundredths")
    check(StopwatchFormat.wing(30) == "<1m" && StopwatchFormat.wing(724) == "12m", "stopwatch: closed notch label")
    check(StopwatchFormat.spoken(724, running: true) == "Stopwatch, 12 minutes 4 seconds, running", "stopwatch: spoken label")
}

// Notes (docs/widget-hub.md §3.4)
do {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    func note(_ text: String, _ ago: Double) -> Note { Note(id: UUID(), text: text, created: t0.addingTimeInterval(-ago)) }
    check(NotesLogic.capture("  hello \n") == "hello" && NotesLogic.capture("  \n ") == nil && NotesLogic.capture("") == nil, "notes: capture trims; empty saves nothing")
    let a = note("Run bun test in core", 100), b = note("Café opens at nine", 50), c = note("tell Porter to convert the PDF", 10)
    check(NotesLogic.search([a, b, c], query: "").map(\.text) == [c.text, b.text, a.text], "notes: no query lists newest first")
    check(NotesLogic.search([a, b, c], query: "BUN CORE").map(\.text) == [a.text], "notes: every word must match, case-insensitively")
    check(NotesLogic.search([a, b, c], query: "cafe").map(\.text) == [b.text], "notes: accent-insensitive")
    check(NotesLogic.search([a, b, c], query: "zzz").isEmpty, "notes: no match gives nothing")
    let w1 = note("xxtest at the end", 10), w2 = note("test first", 100)
    check(NotesLogic.search([w1, w2], query: "test").map(\.text) == [w2.text, w1.text], "notes: a word-start match outranks a mid-word match")
    var many: [Note] = []
    for i in 0..<5_002 { many = NotesLogic.adding(Note(id: UUID(), text: "n\(i)", created: t0.addingTimeInterval(Double(i))), to: many) }
    check(many.count == 5_000 && many.first?.text == "n2" && many.last?.text == "n5001", "notes: capped at 5,000, oldest dropped")
    check(NotesLogic.age(t0.addingTimeInterval(-30), now: t0) == "now" && NotesLogic.age(t0.addingTimeInterval(-240), now: t0) == "4 min"
          && NotesLogic.age(t0.addingTimeInterval(-7200), now: t0) == "2 h" && NotesLogic.age(t0.addingTimeInterval(-172_800), now: t0) == "2 d", "notes: age labels")
    check(NotesLogic.count(total: 12, matches: nil) == "12 NOTES" && NotesLogic.count(total: 1, matches: nil) == "1 NOTE" && NotesLogic.count(total: 12, matches: 3) == "3 MATCH", "notes: count status")

    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("belay-notes-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = NotesStorage(url: dir.appendingPathComponent("sub/notes.json"))
    check(store.load() == .missing, "notes: no file reads as missing")
    check(store.save([a, b]) && store.load() == .notes([a, b]), "notes: save creates the folder and round-trips")
    let raw = (try? String(contentsOf: store.url, encoding: .utf8)) ?? ""
    check(raw.contains("\"version\" : 1") && raw.contains("\"created\" : \"2027-"), "notes: file has version 1 and ISO 8601 dates")
    try? "not json".write(to: store.url, atomically: true, encoding: .utf8)
    check(store.load() == .corrupt, "notes: a damaged file reads as corrupt, not empty")
    store.setCorruptAside(now: t0)
    check(store.load() == .missing && FileManager.default.fileExists(atPath: store.url.deletingLastPathComponent().appendingPathComponent("notes.json.bad-1800000000").path), "notes: a damaged file is moved aside, never overwritten")
    let ro = NotesStorage(url: URL(fileURLWithPath: "/dev/null/notes.json"))
    check(!ro.save([a]), "notes: an unwritable location reports failure")
}

// Weather (docs/widget-hub.md §3.7): fixtures shaped like Open-Meteo's real responses (checked 2026-11-26).
do {
    let geo = Data("""
    {"results":[{"name":"London","admin1":"England","country":"United Kingdom","latitude":51.50853,"longitude":-0.12574,"timezone":"Europe/London"},
                {"name":"London","admin1":"Ontario","country":"Canada","latitude":42.98339,"longitude":-81.23304},{"id":1}]}
    """.utf8)
    let cities = WeatherLogic.parseCities(geo)
    check(cities.count == 2 && cities[0].label == "London, England, United Kingdom", "weather: geocoding gives labelled cities, skipping malformed rows")
    check(WeatherLogic.parseCities(Data("{}".utf8)).isEmpty && WeatherLogic.parseCities(Data("nope".utf8)).isEmpty, "weather: no results is an empty list, not a crash")
    check(WeatherLogic.searchURL("São Paulo")?.absoluteString.contains("name=S%C3%A3o%20Paulo") == true, "weather: search URL percent-encodes the query")
    let u = WeatherLogic.forecastURL(cities[0])?.absoluteString ?? ""
    check(u.hasPrefix("https://api.open-meteo.com/v1/forecast?") && u.contains("timeformat=unixtime") && u.contains("timezone=auto") && !u.contains("api_key"), "weather: forecast URL uses the public API, no key")

    // 2026-11-26 00:00 UTC is 1795651200; "now" is 13:20 UTC that day.
    let mid = 1_795_651_200.0
    func hours(rain: [Int]) -> String { "[" + rain.enumerated().map { "\(Int(mid) + $0.offset * 3600)" }.joined(separator: ",") + "]" }
    func fixture(rain: [Int]) -> Data {
        Data("""
        {"utc_offset_seconds":0,"current":{"time":\(Int(mid) + 48000),"temperature_2m":6.4,"weather_code":2},
         "daily":{"time":[\(Int(mid))],"temperature_2m_max":[8.2,7],"temperature_2m_min":[2.6,1]},
         "hourly":{"time":\(hours(rain: rain)),"precipitation_probability":[\(rain.map(String.init).joined(separator: ","))]}}
        """.utf8)
    }
    let now = Date(timeIntervalSince1970: mid + 13 * 3600 + 1200)
    var dry = Array(repeating: 10, count: 48)
    let f1 = WeatherLogic.parseForecast(fixture(rain: dry), fetched: now)
    check(f1 != nil && f1?.hourly.count == 48 && f1?.code == 2 && f1?.high == 8.2 && f1?.low == 2.6, "weather: forecast parses current, daily and hourly")
    check(WeatherLogic.parseForecast(Data("{\"current\":{}}".utf8), fetched: now) == nil, "weather: a malformed forecast is rejected")
    check(f1.map { WeatherLogic.rainHint($0, now: now) } == "Dry until 01:00", "weather: dry window ends 12 hours after the current hour")
    dry[15] = 60; dry[16] = 90
    check(WeatherLogic.parseForecast(fixture(rain: dry), fetched: now).map { WeatherLogic.rainHint($0, now: now) } == "Rain from 15:00", "weather: first hour at 50% or more starts the rain")
    var edge = Array(repeating: 10, count: 48); edge[13] = 50
    check(WeatherLogic.parseForecast(fixture(rain: edge), fetched: now).map { WeatherLogic.rainHint($0, now: now) } == "Rain now", "weather: rain in the current hour says now")
    var late = Array(repeating: 10, count: 48); late[25] = 100
    check(WeatherLogic.parseForecast(fixture(rain: late), fetched: now).map { WeatherLogic.rainHint($0, now: now) } == "Dry until 01:00", "weather: rain beyond 12 hours is ignored")
    check(WeatherLogic.degrees(6.4, fahrenheit: false) == "6°" && WeatherLogic.degrees(-0.3, fahrenheit: false) == "0°" && WeatherLogic.degrees(0, fahrenheit: true) == "32°", "weather: degrees round, never -0")
    let c0 = cities[0]
    check(f1.map { WeatherLogic.status(city: c0, $0, fahrenheit: false, offline: false) } == "LONDON · H 8 L 3", "weather: status line")
    check(f1.map { WeatherLogic.status(city: c0, $0, fahrenheit: false, offline: true) } == "LONDON · H 8 L 3 · OFFLINE", "weather: offline keeps the forecast and says so")
    check(f1.map { WeatherLogic.spoken(city: c0, $0, fahrenheit: false, now: now) } == "Weather in London: 6 degrees, partly cloudy, high 8, low 3. Dry until 01:00.", "weather: spoken label")
    check(WeatherUnits.celsius.isFahrenheit() == false && WeatherUnits.fahrenheit.isFahrenheit() && WeatherUnits.auto.isFahrenheit(locale: Locale(identifier: "en_US")) && !WeatherUnits.auto.isFahrenheit(locale: Locale(identifier: "en_GB")), "weather: units, automatic follows the locale")
    check(WeatherLogic.needsFetch(nil, now: now) && !WeatherLogic.needsFetch(f1, now: now.addingTimeInterval(29 * 60)) && WeatherLogic.needsFetch(f1, now: now.addingTimeInterval(31 * 60)), "weather: fetch when missing or older than 30 minutes")
    check(f1.map { !WeatherLogic.isTooStale($0, now: now.addingTimeInterval(2.9 * 3600)) && WeatherLogic.isTooStale($0, now: now.addingTimeInterval(3.1 * 3600)) } == true, "weather: too stale after 3 hours")
    check(WeatherLogic.condition(0).symbol == "sun.max" && WeatherLogic.condition(63).symbol == "cloud.rain" && WeatherLogic.condition(95).symbol == "cloud.bolt.rain" && WeatherLogic.condition(999).symbol == "cloud", "weather: condition symbols, unknown codes fall back to cloud")
}

// Calendar (docs/widget-hub.md §3.8)
do {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    func ev(_ id: String, _ title: String, start: Double, mins: Double = 30, allDay: Bool = false, url: String? = nil, loc: String? = nil, notes: String? = nil) -> CalEvent {
        CalEvent(id: id, title: title, start: t0.addingTimeInterval(start * 60), end: t0.addingTimeInterval((start + mins) * 60), allDay: allDay,
                 url: url.flatMap(URL.init(string:)), location: loc, notes: notes)
    }
    // Join links
    check(CalendarLogic.joinLink(url: URL(string: "https://zoom.us/j/123"), location: nil, notes: nil)?.host == "zoom.us", "calendar: the event URL wins when it is a meeting host")
    check(CalendarLogic.joinLink(url: URL(string: "https://example.com/agenda"), location: "Room 4 https://meet.google.com/abc-defg-hij", notes: nil)?.host == "meet.google.com", "calendar: a meeting link in the location is found")
    check(CalendarLogic.joinLink(url: nil, location: nil, notes: "Agenda: https://example.com/doc\nJoin: https://acme.zoom.us/j/9?pwd=x")?.host == "acme.zoom.us", "calendar: a subdomain of a meeting host counts; the first non-meeting link is skipped")
    check(CalendarLogic.joinLink(url: nil, location: "http://zoom.us/j/1", notes: "https://notzoom.us/j/1 https://example.com/zoom.us") == nil, "calendar: http, look-alike hosts and paths are not joinable")
    check(CalendarLogic.joinLink(url: nil, location: nil, notes: nil) == nil, "calendar: no link, no Join")
    // Which events
    let past = ev("a", "Past", start: -90), now1 = ev("b", "On now", start: -10), soon = ev("c", "Soon", start: 12), later = ev("d", "Later", start: 300)
    let far = ev("e", "Tomorrow noon", start: 1500), day = ev("f", "Holiday", start: -60, mins: 1440, allDay: true), x4 = ev("g", "Fourth", start: 400)
    check(CalendarLogic.upcoming([far, later, past, soon, now1, day, x4], now: t0).map(\.id) == ["b", "c", "d"], "calendar: not-ended timed events within 24 h, soonest first, at most 3")
    check(CalendarLogic.upcoming([far, day, past], now: t0).isEmpty, "calendar: nothing in 24 h (or only all-day) is empty, so the widget is gone")
    check(CalendarLogic.upcoming([later, x4, soon, now1], now: t0, limit: 10).count == 4, "calendar: the limit is a parameter")
    // Countdown
    check(CalendarLogic.countdown(soon, now: t0) == "in 12 min" && CalendarLogic.countdown(now1, now: t0) == "now" && CalendarLogic.countdown(past, now: t0) == nil, "calendar: countdown, now, and none once ended")
    check(CalendarLogic.countdown(ev("h", "h", start: 120), now: t0) == "in 2 h" && CalendarLogic.countdown(ev("i", "i", start: 65), now: t0) == "in 1 h 5 min", "calendar: hours in the countdown")
    check(CalendarLogic.countdown(ev("j", "j", start: 0.2), now: t0) == "in 1 min", "calendar: seconds round up to a minute, never 'in 0 min'")
    check(CalendarLogic.isImminent(ev("k", "k", start: 5), now: t0) && !CalendarLogic.isImminent(ev("l", "l", start: 5.1), now: t0) && !CalendarLogic.isImminent(now1, now: t0), "calendar: live green within 5 minutes before the start only")
    let utc = TimeZone(identifier: "UTC")!
    check(CalendarLogic.timeRange(ev("m", "m", start: 0), is24: true, zone: utc) == "\(ClockLogic.time(t0, in: utc, is24: true))–\(ClockLogic.time(t0.addingTimeInterval(1800), in: utc, is24: true))", "calendar: time range")
    check(CalendarLogic.spoken(ev("n", "Design review", start: 12, url: "https://zoom.us/j/1"), now: t0, is24: true, zone: utc).hasSuffix("in 12 minutes. Join call."), "calendar: spoken label includes the countdown and Join call")
    // Closed notch
    check(CalendarLogic.soon([ev("o", "o", start: 6)], now: t0) == nil && CalendarLogic.soon([ev("p", "p", start: 5)], now: t0)?.id == "p", "calendar: the wing opens 5 minutes before")
    check(CalendarLogic.soon([ev("q", "q", start: -1)], now: t0)?.id == "q" && CalendarLogic.soon([ev("r", "r", start: -1.1)], now: t0) == nil, "calendar: the wing closes 1 minute after the start")
    check(CalendarLogic.soon([ev("s", "s", start: 3, allDay: true)], now: t0) == nil, "calendar: all-day events never trigger the wing")
    check(CalendarLogic.soon([ev("u", "late", start: 4), ev("t", "early", start: 2)], now: t0)?.id == "t", "calendar: the earliest event owns the wing")
    check(CalendarLogic.wingLabel(ev("v", "v", start: 4.2), now: t0) == "5m" && CalendarLogic.wingLabel(ev("w", "w", start: 0.5), now: t0) == "<1m" && CalendarLogic.wingLabel(ev("x", "x", start: -0.5), now: t0) == "now", "calendar: wing label counts down to now")
    check(CalendarLogic.nextWake([ev("y", "y", start: 30), ev("z", "z", start: 10)], now: t0) == t0.addingTimeInterval(5 * 60), "calendar: one wake-up, at the next window opening")
    check(CalendarLogic.nextWake([ev("y", "y", start: 2)], now: t0) == t0.addingTimeInterval(3 * 60), "calendar: inside a window the next wake is its close")
    check(CalendarLogic.nextWake([past, day], now: t0) == nil, "calendar: nothing to wake for")
}

// System widget logic (docs/widget-hub.md §3.9): ticks to percentages, counters to rates, bytes to text.
MainActor.assumeIsolated {
    let a = CPUTicks(user: 100, system: 50, idle: 850, nice: 0)
    let b = CPUTicks(user: 130, system: 60, idle: 910, nice: 0)   // +40 busy, +60 idle
    check(abs(SystemLogic.coreUsage(a, b) - 0.4) < 1e-9, "system: core usage is busy over elapsed ticks")
    check(SystemLogic.coreUsage(a, a) == 0, "system: no elapsed ticks reads 0, never NaN")
    let wrapped = CPUTicks(user: 10, system: 0, idle: 20, nice: 0)   // 32-bit counters wrapped past UInt32.max
    check(abs(SystemLogic.coreUsage(CPUTicks(user: UInt32.max - 9, system: 0, idle: UInt32.max - 79, nice: 0), wrapped) - 20.0 / 120.0) < 1e-9, "system: CPU counters wrap safely")
    let two = SystemLogic.cpuUsage(prev: [a, a], cur: [b, CPUTicks(user: 100, system: 50, idle: 950, nice: 0)])
    check(two != nil && abs(two!.overall - 0.2) < 1e-9 && two!.perCore.count == 2 && two!.perCore[1] == 0, "system: overall is the ticks-weighted mean of the cores")
    check(SystemLogic.cpuUsage(prev: [], cur: [a]) == nil && SystemLogic.cpuUsage(prev: [a], cur: [a, a]) == nil, "system: first sample or a core-count change has no usage yet")
    check(SystemLogic.coreUsage(CPUTicks(user: 0, system: 0, idle: 0, nice: 0), CPUTicks(user: 0, system: 0, idle: 50, nice: 50)) == 0.5, "system: nice time counts as busy")

    let mem = MemoryPages(internalPages: 1000, purgeable: 200, wired: 300, compressed: 100, pageSize: 16384)
    check(SystemLogic.memoryUsed(mem) == (800 + 300 + 100) * 16384, "system: memory used = app + wired + compressed")
    check(SystemLogic.memoryUsed(MemoryPages(internalPages: 5, purgeable: 9, wired: 1, compressed: 1, pageSize: 4096)) == 2 * 4096, "system: purgeable above internal never underflows")
    check(SystemLogic.pressure(fromSysctl: 1) == .normal && SystemLogic.pressure(fromSysctl: 2) == .warning && SystemLogic.pressure(fromSysctl: 4) == .critical && SystemLogic.pressure(fromSysctl: 9) == .normal, "system: pressure levels, unknown reads normal")

    check(SystemLogic.rate(prev: 1_000, cur: 3_000, seconds: 2) == 1_000, "system: network rate is bytes over seconds")
    check(SystemLogic.rate(prev: UInt32.max - 99, cur: 100, seconds: 1) == 200, "system: network counter wraps safely")
    check(SystemLogic.rate(prev: 0, cur: 10, seconds: 0) == 0, "system: zero elapsed time gives 0")

    check(SystemLogic.bytes(0) == "0 B" && SystemLogic.bytes(512) == "512 B" && SystemLogic.bytes(1_200) == "1.2 KB", "system: bytes, small")
    check(SystemLogic.bytes(12_400_000) == "12 MB" && SystemLogic.bytes(1_240_000_000) == "1.2 GB", "system: bytes, one decimal under 10 only")
    check(SystemLogic.bytes(999_950) == "1.0 MB" && SystemLogic.bytes(-5) == "0 B", "system: bytes carries 1000 up a unit, clamps negatives")
    check(SystemLogic.rateText(1_200_000) == "1.2 MB/s" && SystemLogic.rateText(0) == "0 B/s", "system: rate text")
    check(SystemLogic.percent(0.234) == "23%" && SystemLogic.percent(1.4) == "100%" && SystemLogic.percent(-1) == "0%", "system: percent clamps")
    check(SystemLogic.duration(minutes: 45) == "45 min" && SystemLogic.duration(minutes: 60) == "1 h" && SystemLogic.duration(minutes: 184) == "3 h 4 min", "system: durations")
    check(SystemLogic.batteryStatus(BatteryInfo(percent: 50, charging: true, pluggedIn: true, minutes: 80)) == "Charging · 1 h 20 min to full", "system: charging with an estimate")
    check(SystemLogic.batteryStatus(BatteryInfo(percent: 50, charging: true, pluggedIn: true, minutes: nil)) == "Charging", "system: charging while calculating")
    check(SystemLogic.batteryStatus(BatteryInfo(percent: 100, charging: false, pluggedIn: true, minutes: nil)) == "Charged" && SystemLogic.batteryStatus(BatteryInfo(percent: 80, charging: false, pluggedIn: true, minutes: nil)) == "Plugged in", "system: plugged in")
    check(SystemLogic.batteryStatus(BatteryInfo(percent: 40, charging: false, pluggedIn: false, minutes: 184)) == "3 h 4 min left" && SystemLogic.batteryStatus(BatteryInfo(percent: 40, charging: false, pluggedIn: false, minutes: nil)) == "On battery", "system: on battery")
    check(SystemLogic.about(chip: "Apple M2", cores: 8, memoryBytes: 17_179_869_184) == "Apple M2 · 8 cores · 16 GB" && SystemLogic.about(chip: "", cores: 0, memoryBytes: 0) == "", "system: about line, with gaps")
    check(SystemLogic.spoken(cpu: 0.23, memUsed: 8_000_000_000, memTotal: 16_000_000_000, pressure: .warning, diskFree: 200_000_000_000, down: 1_200_000, up: 0, battery: nil)
          == "CPU 23%. Memory 8.0 GB of 16 GB, pressure high. Disk 200 GB free. Network down 1.2 MB/s, up 0 B/s.", "system: spoken label")
}

// Keep awake logic (docs/widget-hub.md §3.10).
MainActor.assumeIsolated {
    check(AwakeLength.allCases.map(\.label) == ["30m", "1h", "2h", "4h", "∞"], "awake: the choices and their chips")
    check(AwakeLength.m30.next == .h1 && AwakeLength.unlimited.next == .m30, "awake: one click cycles the length and wraps")
    let t0 = Date(timeIntervalSince1970: 1_700_000_000)
    check(AwakeLength.h2.end(from: t0) == t0.addingTimeInterval(7200) && AwakeLength.unlimited.end(from: t0) == nil, "awake: the end time, none for no limit")
    let utc = TimeZone(identifier: "UTC")!
    check(KeepAwakeLogic.status(endsAt: t0.addingTimeInterval(3600), is24: true, zone: utc) == "Until 23:13" && KeepAwakeLogic.status(endsAt: nil, is24: true) == "No limit", "awake: status is a clock time, so nothing has to tick")
    check(KeepAwakeLogic.isExpired(t0, now: t0) && !KeepAwakeLogic.isExpired(t0.addingTimeInterval(1), now: t0) && !KeepAwakeLogic.isExpired(nil, now: t0), "awake: expiry, never for no limit")
    check(KeepAwakeLogic.spoken(active: false, endsAt: nil, length: .h1, is24: true) == "Keep awake, off. Length 1h." && KeepAwakeLogic.spoken(active: true, endsAt: nil, length: .h1, is24: true) == "Keep awake, on. no limit.", "awake: spoken")
}

// Moon logic (docs/widget-hub.md §3.11): fixtures are real new and full moons (UTC), allowed the mean-month error of about a day.
MainActor.assumeIsolated {
    func utc(_ y: Int, _ mo: Int, _ d: Int, _ h: Int = 0, _ mi: Int = 0) -> Date {
        var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!
        return c.date(from: DateComponents(year: y, month: mo, day: d, hour: h, minute: mi))!
    }
    check(MoonLogic.illumination(utc(2000, 1, 6, 18, 14)) < 0.001 && MoonLogic.phase(utc(2000, 1, 6, 18, 14)) == .new, "moon: the reference new moon is new, 0% lit")
    check(MoonLogic.illumination(utc(2024, 1, 11, 11, 57)) < 0.02 && MoonLogic.phase(utc(2024, 1, 11, 11, 57)) == .new, "moon: new moon 2024-01-11")
    check(MoonLogic.illumination(utc(2024, 1, 25, 17, 54)) > 0.98 && MoonLogic.phase(utc(2024, 1, 25, 17, 54)) == .full, "moon: full moon 2024-01-25")
    check(MoonLogic.phase(utc(2024, 1, 18, 3, 52)) == .firstQuarter && abs(MoonLogic.illumination(utc(2024, 1, 18, 3, 52)) - 0.5) < 0.1, "moon: first quarter 2024-01-18, about half lit")
    check(MoonLogic.phase(utc(2024, 2, 2, 23, 18)) == .lastQuarter, "moon: last quarter 2024-02-02")
    check(MoonLogic.phase(utc(2024, 1, 14)) == .waxingCrescent && MoonLogic.phase(utc(2024, 1, 21)) == .waxingGibbous && MoonLogic.phase(utc(2024, 1, 29)) == .waningGibbous && MoonLogic.phase(utc(2024, 2, 7)) == .waningCrescent, "moon: the four in-between phases")
    check(MoonLogic.age(utc(1990, 6, 1)) >= 0 && MoonLogic.age(utc(1990, 6, 1)) < MoonLogic.synodic, "moon: age is in range before the reference date too")
    let nf = MoonLogic.next(cycle: 0.5, after: utc(2024, 1, 20))
    check(abs(nf.timeIntervalSince(utc(2024, 1, 25, 17, 54))) < 36 * 3600, "moon: the next full moon is found within a day and a half")
    check(MoonLogic.next(cycle: 0, after: utc(2024, 1, 11, 11, 57)) > utc(2024, 2, 1), "moon: asking at the moment itself returns the next one, not now")
    let zone = TimeZone(identifier: "UTC")!
    check(MoonLogic.nextLine(utc(2024, 1, 21, 12), zone: zone) == "Full moon in 5 days", "moon: the line names the next full moon with days to go")
    check(MoonLogic.nextLine(utc(2024, 1, 26, 1), zone: zone).hasPrefix("Full moon today") && MoonLogic.nextLine(utc(2024, 1, 25, 6), zone: zone) == "Full moon tomorrow" && MoonLogic.nextLine(utc(2024, 1, 5), zone: zone).hasPrefix("New moon in"), "moon: today, and new moon when it is the nearer one")
    check(MoonLogic.litText(utc(2024, 1, 25, 17, 54)) == "100% lit", "moon: lit text")
    let wax = MoonLogic.litOutline(cycle: 0.1), wane = MoonLogic.litOutline(cycle: 0.9)
    check(wax.allSatisfy { $0.x >= -1e-9 } && wane.allSatisfy { $0.x <= 1e-9 }, "moon: waxing is lit on the right, waning on the left")
    let full = MoonLogic.litOutline(cycle: 0.5)
    check(full.allSatisfy { abs($0.x * $0.x + $0.y * $0.y - 1) < 1e-9 }, "moon: at full the outline is the whole limb")
    check(MoonLogic.litOutline(cycle: 0.0).allSatisfy { abs($0.x) < 1e-9 || abs($0.x * $0.x + $0.y * $0.y - 1) < 1e-9 }, "moon: at new the outline is a sliver on the limb")
}

// Roll logic (docs/widget-hub.md §3.12): a seeded generator makes the rolls repeatable.
struct SplitMix: RandomNumberGenerator {
    var s: UInt64
    mutating func next() -> UInt64 { s &+= 0x9E37_79B9_7F4A_7C15; var z = s; z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9; z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB; return z ^ (z >> 31) }
}
MainActor.assumeIsolated {
    var rng = SplitMix(s: 42)
    for mode in RollMode.allCases {
        var seen = Set<Int>(), inRange = true
        for _ in 0..<2_000 { let v = RollLogic.roll(mode, using: &rng); seen.insert(v); if !(0..<mode.sides).contains(v) { inRange = false } }
        check(inRange && seen.count == mode.sides, "roll: \(mode.label) stays in range and reaches every face")
    }
    var counts = [Int](repeating: 0, count: 2)
    for _ in 0..<10_000 { counts[RollLogic.roll(.coin, using: &rng)] += 1 }
    check(abs(counts[0] - 5_000) < 300, "roll: the coin is fair within noise (\(counts[0]) heads of 10000)")
    var a = SplitMix(s: 7), b = SplitMix(s: 7)
    check((0..<20).map { _ in RollLogic.roll(.d20, using: &a) } == (0..<20).map { _ in RollLogic.roll(.d20, using: &b) }, "roll: the same seed gives the same rolls")
    check(RollLogic.text(.coin, 0) == "Heads" && RollLogic.text(.coin, 1) == "Tails" && RollLogic.text(.d6, 0) == "1" && RollLogic.text(.d20, 19) == "20", "roll: outcome text, faces count from 1")
    check(RollMode.coin.next == .d6 && RollMode.d20.next == .coin, "roll: the mode cycles and wraps")
    let h = (1...7).reduce([String]()) { RollLogic.pushed($0, String($1)) }
    check(h == ["7", "6", "5", "4", "3"] && RollLogic.historyText(["4", "3"]) == "4 · 3", "roll: history keeps the newest five")
    check(RollLogic.spoken(.d6, last: "4") == "D6 roll: 4." && RollLogic.spoken(.coin, last: nil) == "Roll a coin.", "roll: spoken")
}

// Buddies (docs/buddies.md): ordering, wording, roster strip, thread tails, routine countdown.
do {
    let order = BuddyLogic.ordered([("a", BuddyRunState.idle), ("b", .working), ("c", .waiting), ("d", .error), ("e", .working), ("f", .paused), ("g", .done)], state: \.1).map(\.0)
    check(order == ["c", "d", "b", "e", "g", "a", "f"], "buddies: needs-you, then stopped, then working (ties keep order), done, idle, paused")
    check(BuddyLogic.statusText(.working, detail: "running tests") == "working · running tests" && BuddyLogic.statusText(.idle, detail: nil) == "idle" && BuddyLogic.statusText(.waiting, detail: "") == "needs you", "buddies: status wording")
    check(BuddyLogic.strip(count: 4, selected: 0, fit: 7).visible == [0, 1, 2, 3] && BuddyLogic.strip(count: 4, selected: 0, fit: 7).more == 0, "buddies: a short roster shows everyone")
    check(BuddyLogic.strip(count: 10, selected: 2, fit: 7).visible == [0, 1, 2, 3, 4, 5, 6] && BuddyLogic.strip(count: 10, selected: 2, fit: 7).more == 3, "buddies: a long roster collapses into +n")
    check(BuddyLogic.strip(count: 10, selected: 9, fit: 7).visible.last == 9 && BuddyLogic.strip(count: 10, selected: 9, fit: 7).visible.count == 7, "buddies: the selected buddy is always in the strip")
    check(BuddyLogic.strip(count: 0, selected: 0, fit: 7).visible.isEmpty, "buddies: no buddies, no strip")
    check(BuddyLogic.characters.count == 15 && BuddyLogic.nextCharacter(count: 1) == "sprout" && BuddyLogic.nextCharacter(count: 15) == "beepo" && BuddyLogic.nextCharacter(count: 16) == "sprout", "buddies: the 15 characters cycle")
    check(BuddyLogic.suggestName(character: "sprout", taken: ["beepo"]) == "sprout" && BuddyLogic.suggestName(character: "sprout", taken: ["Sprout"]) == "bramble", "buddies: a repeat gets the next name in its pool")
    check(BuddyLogic.suggestName(character: "sprout", taken: ["sprout", "bramble", "clover", "fern"]) == "sprout 2", "buddies: only a spent pool gets a number")
    check(BuddyLogic.namePoolsAreUnique, "buddies: no name is in two pools")
    let sample = "diff --git a/a.swift b/a.swift\nindex 1..2 100644\n--- a/a.swift\n+++ b/a.swift\n@@ -10,3 +10,4 @@ func f() {\n let x = 1\n-let y = 2\n+let y = 3\n+let z = 4\ndiff --git a/b.txt b/b.txt\nBinary files a/b.txt and b/b.txt differ\n"
    let parsed = DiffLogic.parse(sample)
    check(parsed.count == 2 && parsed[0].path == "a.swift" && parsed[0].additions == 2 && parsed[0].deletions == 1, "diff: files and +/- counts")
    check(parsed[0].lines.first?.kind == .hunk && parsed[0].lines[1].old == 10 && parsed[0].lines[1].new == 10 && parsed[0].lines[2].kind == .delete && parsed[0].lines[2].old == 11 && parsed[0].lines[3].new == 11 && parsed[0].lines[4].new == 12, "diff: line numbers follow the hunk header")
    check(parsed[1].lines.first?.kind == .note && DiffLogic.parse("garbage").isEmpty, "diff: binary files get a note, junk is ignored")
    check(DiffLogic.totals(128, 41) == "+128 −41", "diff: totals wording")
    let t0 = Date(timeIntervalSince1970: 1_000_000)
    check(DiffLogic.ago(t0, now: t0.addingTimeInterval(30)) == "now" && DiffLogic.ago(t0, now: t0.addingTimeInterval(7 * 60)) == "7m" && DiffLogic.ago(t0, now: t0.addingTimeInterval(7200)) == "2h" && DiffLogic.ago(t0, now: t0.addingTimeInterval(3 * 86_400)) == "3d", "workspaces: how long ago")
    check(DiffLogic.title(from: "  Fix the flaky test\nmore detail") == "Fix the flaky test" && DiffLogic.title(from: String(repeating: "a", count: 90)).count == 58, "workspaces: a title comes from the first line")
    check(BuddyLogic.tail(Array(1...9), columns: 3) == [4, 5, 6, 7, 8, 9] && BuddyLogic.tail(Array(1...9), columns: 2) == [8, 9] && BuddyLogic.tail([1], columns: 1).isEmpty, "buddies: thread tail per form")
    let now = Date(timeIntervalSince1970: 1_000_000)
    check(BuddyLogic.until(nil, now: now) == "on event" && BuddyLogic.until(now.addingTimeInterval(30), now: now) == "now" && BuddyLogic.until(now.addingTimeInterval(-5), now: now) == "now", "buddies: routine countdown, now and event")
    check(BuddyLogic.until(now.addingTimeInterval(12 * 60 + 5), now: now) == "in 12 min" && BuddyLogic.until(now.addingTimeInterval(3 * 3600 + 5), now: now) == "in 3 h" && BuddyLogic.until(now.addingTimeInterval(3 * 86_400 + 5), now: now) == "in 3 d", "buddies: routine countdown units")
    check(WidgetKind.buddies.home == .agents && WidgetKind.routines.home == .agents && PageKind.allCases.filter { !$0.isExtra }.last == .agents, "buddies: widgets live on the Agents page, the last built-in page")
    let pages = Pages.migrated(from: WidgetSetting.defaults)
    check(Pages.visible(pages) { $0 != .buddies && $0 != .routines && $0 != .tasks && $0 != .sessions }.allSatisfy { $0 != .agents }, "buddies: the Agents page is hidden when none of its widgets has anything to show")
    check(Pages.visible(pages) { _ in true }.contains(.agents), "buddies: the Agents page shows once a buddy is present (beepo always is)")
    check(WidgetKind.tasks.home == .agents && WidgetKind.tasks.defaultSpan == .wide, "tasks: the Tasks widget lives on Agents, wide")
    check(TaskRunState.planOK.needsYou && TaskRunState.needsYou.needsYou && !TaskRunState.running.needsYou, "tasks: the plan and a step wait on you; running doesn't")
    check(Set(TaskRunState.allCases.filter(\.isFinished)) == [.blocked, .done, .stopped, .failed], "tasks: finished states are blocked, done, stopped and failed")
    check(TaskRunState.needsYou.urgency < TaskRunState.running.urgency && TaskRunState.running.urgency < TaskRunState.done.urgency, "tasks: what needs you sorts first, finished last")
    check(BuddyLogic.parseLimit("150") == 150 && BuddyLogic.parseLimit(" 99.5 ") == 99.5 && BuddyLogic.parseLimit("") == nil && BuddyLogic.parseLimit("1e3") == nil && BuddyLogic.parseLimit("-5") == nil && BuddyLogic.parseLimit("0") == nil, "tasks: a limit is a positive number, typed plainly")
    check(BuddyLogic.money(120, currency: "USD") == "120 USD" && BuddyLogic.money(12.5, currency: nil) == "12.50" && BuddyLogic.progress(done: 2, total: 3) == "2 of 3 steps" && BuddyLogic.progress(done: 0, total: 0) == nil, "tasks: money and progress words")
}

// Your own pages: add, name, remove (layout pass 2).
do {
    var p = Pages.defaults
    check(Pages.nextSpare(in: p) == .extra1, "pages: the first spare page is offered")
    p[p.firstIndex { $0.kind == .extra1 }!].enabled = true
    check(Pages.nextSpare(in: p) == .extra2, "pages: then the next one")
    check(PageKind.extra1.isExtra && !PageKind.agents.isExtra && PageKind.extra1.name == "Page 5", "pages: spare pages are named Page 5 and up")
    PageNames.custom = ["extra1": "Trips"]
    check(PageKind.extra1.name == "Trips", "pages: your name wins")
    PageNames.custom = ["extra1": ""]
    check(PageKind.extra1.name == "Page 5", "pages: an empty name falls back")
    PageNames.custom = [:]
    Pages.move(.timer, to: .extra1, in: &p)
    check(Pages.page(of: .timer, in: p) == .extra1, "pages: a widget can live on a page you made")
    let heir = Pages.remove(.extra1, in: &p)
    check(heir == .agents && Pages.page(of: .timer, in: p) == .agents && p.first { $0.kind == .extra1 }?.enabled == false, "pages: removing a page moves its widgets to the neighbour before it and switches it off")
    check(invariant(p), "pages: removing keeps the invariant (every widget exactly once)")
    var one = Pages.defaults
    for k in [PageKind.day, .agents] { one[one.firstIndex { $0.kind == k }!].enabled = false }
    check(Pages.remove(.now, in: &one) == nil, "pages: the last page can't be removed")
    var first = Pages.defaults
    check(Pages.remove(.now, in: &first) == .day, "pages: removing the first page hands over to the next")
}

// Agents page logic: usage windows read from the agents' own CLIs, shown as percents and reset times.
do {
    let now = ISO8601DateFormatter().date(from: "2026-11-30T12:00:00Z")!
    check(AgentsLogic.percent(17.4) == "17%" && AgentsLogic.percent(0.4) == "<1%" && AgentsLogic.percent(0) == "0%" && AgentsLogic.percent(nil) == "n/a", "agents: percent text")
    check(AgentsLogic.date("2026-11-30T18:50:00.548874+00:00") != nil, "agents: six-digit fractional seconds parse")
    check(AgentsLogic.date("2026-11-30T18:50:00Z") != nil && AgentsLogic.date("nope") == nil && AgentsLogic.date(nil) == nil, "agents: plain and bad dates")
    check(AgentsLogic.resets("2026-11-30T12:41:00Z", now: now) == "Resets in 41 min", "agents: minutes away")
    check(AgentsLogic.resets("2026-11-30T14:14:00Z", now: now) == "Resets in 2 h 14 min", "agents: hours away")
    check(AgentsLogic.resets("2026-11-30T11:00:00Z", now: now) == "Reset due", "agents: a past reset is due")
    check(AgentsLogic.resets("2026-12-02T14:00:00Z", now: now)?.hasPrefix("Resets ") == true && AgentsLogic.resets("2026-12-02T14:00:00Z", now: now)?.contains(" in ") == false, "agents: more than a day away shows the day")
    check(AgentsLogic.resets(nil, now: now) == nil, "agents: no reset time says nothing")
    check(AgentsLogic.level(10) == 0 && AgentsLogic.level(79.9) == 0 && AgentsLogic.level(80) == 1 && AgentsLogic.level(94) == 1 && AgentsLogic.level(95) == 2 && AgentsLogic.level(nil) == 0, "agents: bar tint steps at 80 and 95")
    check(AgentsLogic.level(nil) == 0, "agents: no percent is the normal tint")
    check(AgentsLogic.shortVersion("2.1.326 (Claude Code)") == "2.1.326" && AgentsLogic.shortVersion("opencode v2.4.1") == "2.4.1" && AgentsLogic.shortVersion("nope") == nil && AgentsLogic.shortVersion(nil) == nil, "agents: short versions")
    check(AgentsLogic.providerName("opencode") == "OpenCode" && AgentsLogic.providerName("OpenAI") == "OpenAI" && AgentsLogic.providerName("groq") == "Groq", "agents: provider names")
}

// Model picker: the few models shown first, the rest behind "Show all".
do {
    let claude = ["default", "opus", "sonnet", "fable", "haiku", "claude-fable-5-1", "claude-sonnet-5"].map { ModelRanking.Item(id: $0, name: $0.capitalized, hasProvider: false) }
    check(ModelRanking.featured(claude).map(\.id) == ["opus", "sonnet", "fable", "haiku", "claude-fable-5-1"], "models: an agent that ranks its own list is kept in its order, without Default")
    check(ModelRanking.featured(claude, recent: ["claude-sonnet-5"]).first?.id == "claude-sonnet-5", "models: the one you used last comes first")
    check(ModelRanking.featured(claude, recent: ["gone"]).count == 5 && ModelRanking.featured(claude, limit: 3).count == 3, "models: a stale recent is ignored; the limit holds")
    let oc = ["beam-free", "claude-haiku-5-5", "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-sonnet-5-5", "gemini-3.8-flash", "gemini-4-neon", "gpt-5.1-codex-mini", "gpt-5.5", "gpt-6.2-sol", "grok-4.7", "kimi-k3.1-pro", "iceman-free"].map { ModelRanking.Item(id: "opencode/\($0)", name: $0, hasProvider: true) }
    let top = ModelRanking.featured(oc).map(\.name)
    check(top.count == 5 && !top.contains("beam-free") && !top.contains("iceman-free") && !top.contains("gpt-5.1-codex-mini") && !top.contains("claude-haiku-5-5"), "models: free, mini and haiku tiers are not featured")
    check(top.filter { ModelRanking.family($0) == "opus" }.count <= 2 && top.first == "claude-opus-5-5", "models: at most two per family, newest flagship first")
    check(ModelRanking.family("claude-opus-5-5") == "opus" && ModelRanking.family("Opus 5.5") == "opus" && ModelRanking.family("gpt-6.2-sol") == "gpt", "models: family names")
    check(ModelRanking.version("claude-opus-5-5") == 5.5 && ModelRanking.version("gpt-6.2-sol") == 6.2 && ModelRanking.version("nope") == 0, "models: version numbers")
}

// Hover labels never leave the window.
do {
    let win = CGSize(width: 1000, height: 700), tip = CGSize(width: 190, height: 24)
    func inside(_ o: CGPoint) -> Bool { o.x >= 8 && o.y >= 8 && o.x + tip.width <= win.width - 8 && o.y + tip.height <= win.height - 8 }
    let toggle = CGRect(x: 84, y: 12, width: 28, height: 28)   // the list toggle, by the window buttons: a centred label would start at x = -3
    check(inside(TipGeometry.origin(anchor: toggle, size: tip, beside: false, in: win)), "tips: a long label under a control at the left edge stays inside")
    check(inside(TipGeometry.origin(anchor: CGRect(x: 960, y: 12, width: 28, height: 28), size: tip, beside: false, in: win)), "tips: and at the right edge")
    check(inside(TipGeometry.origin(anchor: CGRect(x: 500, y: 670, width: 28, height: 28), size: tip, beside: false, in: win)), "tips: at the bottom it goes above, inside")
    let above = TipGeometry.origin(anchor: CGRect(x: 500, y: 670, width: 28, height: 28), size: tip, beside: false, in: win)
    check(above.y + tip.height <= 670, "tips: above means above the control")
    let rail = TipGeometry.origin(anchor: CGRect(x: 8, y: 300, width: 36, height: 36), size: tip, beside: true, in: win)
    check(rail.x == 52 && inside(rail), "tips: beside a rail button, 8 pt to its right")
    let far = TipGeometry.origin(anchor: CGRect(x: 950, y: 300, width: 36, height: 36), size: tip, beside: true, in: win)
    check(inside(far) && far.x + tip.width <= 950, "tips: no room on the right, so it goes to the left of the control")
}

// Races: wire shapes decode, clocks and wording, and the files chosen for a pick.
do {
    let json = """
    {"id":"race-ab12cd","projectId":"p","title":"Fix","prompt":"go","base":"main","baseSha":"abc1234","createdAt":"2026-12-02T10:00:00.000Z","status":"running","winner":null,"verifyCommand":"bun test","verifyTimeoutSec":120,
     "contenders":[
      {"n":1,"workspaceId":"ws-aaaaaa","engine":"claude","model":"opus","mode":null,"effort":null,"account":null,"branch":"belay/fix-1","state":"working","startedAt":"2026-12-02T10:00:00Z","endedAt":null,"elapsedMs":0,"files":2,"additions":5,"deletions":1,"costUsd":null,"contextPercent":null,"note":null,"verify":{"state":"none","code":null,"tail":"","ms":null}},
      {"n":2,"workspaceId":"ws-bbbbbb","engine":"opencode","model":"x/gpt-6","mode":null,"effort":null,"account":null,"branch":"belay/fix-2","state":"queued","startedAt":null,"endedAt":null,"elapsedMs":0,"files":0,"additions":0,"deletions":0,"costUsd":null,"contextPercent":null,"note":null,"verify":{"state":"passed","code":0,"tail":"ok","ms":900}}]}
    """
    let race = try? JSONDecoder().decode(RaceDTO.self, from: Data(json.utf8))
    check(race?.contenders.count == 2 && race?.winner == nil && race?.contenders[0].costUsd == nil, "races: the core's race decodes")
    if let race {
        let now = ISO8601DateFormatter().date(from: "2026-12-02T10:01:05Z")!
        check(RaceLogic.elapsed(race.contenders[0], now: now) == 65_000 && RaceLogic.elapsed(race.contenders[1], now: now) == 0, "races: a working column counts from its start, a queued one is 0")
        check(RaceLogic.summary(race) == "1 working, 1 queued", "races: header summary")
        check(RaceLogic.pickStops(race, winner: "ws-bbbbbb") == 1 && RaceLogic.pickStops(race, winner: "ws-aaaaaa") == 1, "races: picking says how many it will stop")
        check(RaceLogic.verifyLabel(race.contenders[1].verify) == "Checks passed" && RaceLogic.verifyLabel(race.contenders[0].verify) == nil, "races: verify wording")
    }
    check(RaceLogic.clock(42_000) == "0:42" && RaceLogic.clock(725_000) == "12:05" && RaceLogic.clock(3_730_000) == "1:02:10" && RaceLogic.clock(-5) == "0:00", "races: clock")
    check(RaceLogic.name(engine: "claude", engineName: "Claude Code", model: "opus") == "Claude Code, opus" && RaceLogic.name(engine: "opencode", engineName: nil, model: "x/gpt-6") == "opencode, gpt-6" && RaceLogic.name(engine: "claude", engineName: "Claude Code", model: "default") == "Claude Code", "races: contender names")
    check(RaceLogic.stateLabel("needs-you") == "Needs you" && RaceLogic.isActive("queued") && !RaceLogic.isActive("done"), "races: state words")
    var t = RaceLogic.Taking()
    t.toggle(from: "ws-b", path: "a.txt"); t.toggle(from: "ws-c", path: "b.txt")
    check(t.count == 2 && t.has(from: "ws-b", path: "a.txt"), "races: files chosen")
    t.toggle(from: "ws-c", path: "a.txt")
    check(t.count == 2 && t.has(from: "ws-c", path: "a.txt") && !t.has(from: "ws-b", path: "a.txt"), "races: a file comes from one contender only")
    t.toggle(from: "ws-c", path: "a.txt")
    check(t.count == 1, "races: choosing it again clears it")
    t.drop(winner: "ws-c")
    check(t.count == 0, "races: a new winner drops files that would come from itself")
    check(RaceLogic.pickTitle(taking: 0) == "Pick winner" && RaceLogic.pickTitle(taking: 1) == "Pick winner and take 1 file" && RaceLogic.pickTitle(taking: 3) == "Pick winner and take 3 files", "races: pick button wording")
}

// Git flow wording and safety (B-023): the PR chip, comment lookup, and which addresses the shell may open.
MainActor.assumeIsolated {
    func pr(_ state: String, draft: Bool = false, review: String = "none", checks: String = "none", failing: Int = 0) -> PrEntry {
        PrEntry(number: 12, url: "https://github.com/a/b/pull/12", title: "T", state: state, draft: draft, review: review, mergeable: "yes",
                checks: (0..<failing).map { PrCheckEntry(name: "c\($0)", state: "fail") }, checksState: checks)
    }
    check(GitFlowLogic.chip(pr("open", review: "approved", checks: "pass")) == "#12 open · checks passing · approved", "pr chip: open, passing, approved")
    check(GitFlowLogic.chip(pr("open", draft: true, checks: "pending")) == "#12 draft · checks running", "pr chip: a draft with running checks")
    check(GitFlowLogic.chip(pr("open", review: "changes-requested", checks: "fail", failing: 2)) == "#12 open · 2 failing · changes requested", "pr chip: failing checks are counted")
    check(GitFlowLogic.chip(pr("merged")) == "#12 merged", "pr chip: merged says only that")
    var behind = pr("open", review: "approved", checks: "pass"); behind.behind = true; behind.baseBranch = "main"
    check(GitFlowLogic.chip(behind) == "#12 open · checks passing · approved · behind main", "pr chip: behind the base branch")
    let cs = [ReviewCommentEntry(id: "c1", path: "a.txt", line: 3, side: "new", text: "x", lineText: "", resolved: false, sentAt: nil),
              ReviewCommentEntry(id: "c2", path: "a.txt", line: 3, side: "old", text: "y", lineText: "", resolved: true, sentAt: nil)]
    check(GitFlowLogic.comments(cs, path: "a.txt", line: 3, side: "new").map(\.id) == ["c1"], "comments: found by file, line and side")
    check(GitFlowLogic.openCount(cs) == 1, "comments: resolved ones are not open")
    check(GitFlowLogic.safeURL("https://github.com/a/b/compare/main...x?expand=1") != nil, "open: a GitHub https address is fine")
    check(GitFlowLogic.safeURL("http://github.com/a") == nil && GitFlowLogic.safeURL("https://evil.com/github.com") == nil && GitFlowLogic.safeURL("file:///etc/passwd") == nil && GitFlowLogic.safeURL("https://github.com.evil.com/") == nil, "open: nothing else is ever opened")
}

// Sessions from agents outside Belay (B-017): decode what belayd sends, order by urgency, count the badge, read the diff.
do {
    let json = """
    [{"id":"claude:a","agent":"claude","cwd":"/Users/me/app","project":"app","status":"review","activity":"All done.","startedAt":"2026-12-02T10:00:00.000Z","updatedAt":"2026-12-02T10:05:00.000Z","subagents":0,"terminal":{"name":"iTerm2","bundleId":"com.googlecode.iterm2"},"pending":null},
     {"id":"codex:b","agent":"codex","cwd":"/w","project":"w","status":"permission","activity":"wants shell: ls","startedAt":"2026-12-02T10:00:00.000Z","updatedAt":"2026-12-02T10:01:00.000Z","subagents":2,"terminal":null,"pending":{"requestId":"r1","tool":"shell","summary":"ls","holdable":false,"holdUntil":null}},
     {"id":"claude:c","agent":"claude","cwd":"","project":"","status":"working","activity":null,"startedAt":"2026-12-02T10:00:00Z","updatedAt":"2026-12-02T10:06:00Z","subagents":0,"terminal":null,"pending":null},
     {"id":"claude:d","agent":"claude","cwd":"/d","project":"d","status":"idle","activity":null,"startedAt":"2026-12-02T10:00:00Z","updatedAt":"2026-12-02T10:07:00Z","subagents":0,"terminal":null,"pending":null}]
    """
    let list = (try? JSONDecoder().decode([SessionDTO].self, from: Data(json.utf8))) ?? []
    check(list.count == 4, "sessions: the core's JSON decodes")
    check(SessionsLogic.ordered(list).map(\.id) == ["codex:b", "claude:c", "claude:a", "claude:d"], "sessions: asking first, then working, finished, idle")
    check(SessionsLogic.attention(list) == 2, "sessions: the Dock badge counts asking and finished, not working or idle")
    check(SessionsLogic.title(list[2]) == "Claude Code" && SessionsLogic.title(list[0]) == "app", "sessions: title is the folder, else the agent")
    check(SessionsLogic.detail(list[1]) == "wants shell: ls · Codex · 2 sub-agents", "sessions: detail names what it asks, the agent and its sub-agents")
    let now = SessionsLogic.date("2026-12-02T10:05:00.000Z")!.addingTimeInterval(125)
    check(SessionsLogic.ago(list[0].updatedAt, now: now) == "2 min" && SessionsLogic.ago(list[2].updatedAt, now: now) != "", "sessions: time since it moved")
    let hs = HookStateDTO(agent: "claude", path: "/p", fileExists: true, installed: true, needsRepair: false, foreignEntries: 2, blocked: nil)
    check(SessionsLogic.hookSummary(hs).contains("2 own hooks untouched"), "hooks: summary says your own hooks are untouched")
    check(SessionsLogic.hookSummary(HookStateDTO(agent: "codex", path: "/p", fileExists: true, installed: false, needsRepair: false, foreignEntries: 0, blocked: "it is not plain JSON")).hasPrefix("Belay won't edit"), "hooks: a blocked file is named, not edited")
    let kinds = SessionsLogic.diffLines("--- a\n+++ a\n@@ -1,1 +1,2 @@\n x\n+y\n-z\n").map { String($0.kind) }.joined()
    check(kinds == "hh@ +-", "diff: header, hunk, context, added, removed lines are told apart")
}

MainActor.assumeIsolated {
    let json = #"{"quiet":{"enabled":true,"range":{"start":"22:00","end":"07:00"},"days":{"5":null,"6":{"start":"23:00","end":"09:00"}}},"mutedBuddies":["porter"],"silenceWhenFocused":true,"tell":["deploy"],"never":[],"mutedRoutines":["au-abc123"]}"#
    let d = try? JSONDecoder().decode(NotifySettingsDTO.self, from: Data(json.utf8))
    check(d?.quietEnabled == true && d?.mutedBuddies == ["porter"] && d?.mutedRoutines == ["au-abc123"], "notify: the core's settings decode")
    check(d?.quietDays["5"] != nil && d?.quietDays["5"]! == nil && d?.quietDays["6"]??.start == "23:00", "notify: a day can be off or have its own range")
    let back = (d?.json["quiet"] as? [String: Any])?["days"] as? [String: Any]
    check(back?["5"] is NSNull && (back?["6"] as? [String: Any])?["end"] as? String == "09:00", "notify: settings go back to the core as they came (null stays null)")
    let tasks = ["t-1": "porter"]
    check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: "ws-a", taskId: "t-1", automationId: nil, runId: nil, routineRunId: nil), taskBuddy: { tasks[$0] }) == .workspace("ws-a"), "notify: a click lands on the exact workspace")
    check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: nil, taskId: "t-1", automationId: nil, runId: nil, routineRunId: nil), taskBuddy: { tasks[$0] }) == .buddy("porter"), "notify: a task's notice opens its buddy")
    check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: nil, taskId: "gone", automationId: "au-1", runId: "run-1", routineRunId: nil), taskBuddy: { tasks[$0] }) == .automation("au-1"), "notify: a gone task falls back to the routine")
    check(NotifyWords.times.count == 48 && NotifyWords.times[1] == "00:30" && NotifyWords.times.last == "23:30", "notify: half-hour steps for quiet hours")
}

// Contrast (B-004, B-010): every text colour clears WCAG AA (4.5:1) on every surface it sits on, light and dark; status colours too.
do {
    check(abs(Contrast.ratio("#000000", "#FFFFFF") - 21) < 0.01, "contrast: black on white is 21:1")
    func worst(ink: String, a2: Double, a3: Double, surfaces: [String]) -> (Double, Double, Double) {
        var w = (99.0, 99.0, 99.0)
        for s in surfaces {
            for bg in [s, Contrast.blend(ink, alpha: 0.10, over: s)] {   // plain, and under a selected row
                w.0 = min(w.0, Contrast.ratio(ink, bg))
                w.1 = min(w.1, Contrast.ratio(Contrast.blend(ink, alpha: a2, over: bg), bg))
                w.2 = min(w.2, Contrast.ratio(Contrast.blend(ink, alpha: a3, over: bg), bg))
            }
        }
        return w
    }
    let lightSurfaces = [BCLight.frame.light, BCLight.sidebar.light, BCLight.content.light, BCLight.card.light, BCLight.menu.light]
    let darkSurfaces = [BCLight.frame.dark, BCLight.sidebar.dark, BCLight.content.dark, BCLight.card.dark, BCLight.menu.dark]
    let l = worst(ink: BCLight.ink, a2: BCLight.ink2Alpha, a3: BCLight.ink3Alpha, surfaces: lightSurfaces)
    check(l.0 >= 4.5 && l.1 >= 4.5 && l.2 >= 4.5, "contrast light: ink, secondary and tertiary text >= 4.5:1 (worst \(String(format: "%.2f", l.2)))")
    let d = worst(ink: "#F5F5F3", a2: 0.62, a3: BCLight.darkInk3Floor, surfaces: darkSurfaces)
    check(d.0 >= 4.5 && d.1 >= 4.5 && d.2 >= 4.5, "contrast dark: ink, secondary and tertiary text >= 4.5:1 (worst \(String(format: "%.2f", d.2)))")
    for (name, c) in [("live", Contrast.darker("#5BD08A", 0.5)), ("warning", BCLight.warning.light), ("danger", BCLight.danger.light), ("add", BCLight.add.light), ("remove", BCLight.remove.light)] {
        check(lightSurfaces.allSatisfy { Contrast.ratio(c, $0) >= 4.5 }, "contrast light: \(name) >= 4.5:1 on every light surface")
    }
    for (name, c) in [("add", BCLight.add.dark), ("remove", BCLight.remove.dark), ("warning", BCLight.warning.dark), ("danger", BCLight.danger.dark), ("live", "#5BD08A")] {
        check(darkSurfaces.allSatisfy { Contrast.ratio(c, $0) >= 4.5 }, "contrast dark: \(name) >= 4.5:1 on every dark surface")
    }
}

// Usage and load: the words and scales the Usage page, rings and waiting row use (B-075, B-021).
do {
    check(UsageLogic.tokens(842) == "842" && UsageLogic.tokens(12_400) == "12k" && UsageLogic.tokens(1_250) == "1.2k" && UsageLogic.tokens(3_100_000) == "3.1M", "usage: token counts are short")
    check(UsageLogic.cost(nil) == "not reported" && UsageLogic.cost(0.004) == "<$0.01" && UsageLogic.cost(3.214) == "$3.21" && UsageLogic.cost(0) == "$0.00", "usage: a missing cost is never $0")
    check(UsageLogic.costLine(costUsd: 3.2, unreported: 2) == "$3.20, 2 without a cost" && UsageLogic.costLine(costUsd: nil, unreported: 4) == "not reported", "usage: a cost says what is left out of it")
    check(UsageLogic.fill(nil) == 0 && UsageLogic.fill(250) == 1 && UsageLogic.fill(42) == 0.42, "usage: a ring fill is clamped")
    check(UsageLogic.tone(nil) == "none" && UsageLogic.tone(69.9) == "ok" && UsageLogic.tone(70) == "warn" && UsageLogic.tone(95) == "danger", "usage: rings turn warm then red")
    check(UsageLogic.load(AgentLoadDTO(running: 0, limit: 6, queued: [], autoResume: true, turns: [])) == "none working" && UsageLogic.load(AgentLoadDTO(running: 2, limit: 2, queued: ["a", "b"], autoResume: true, turns: [])) == "2 working of 2, 2 waiting", "usage: load summary")
    check(UsageLogic.place(1) == "Waiting for a free place, next in line" && UsageLogic.place(3) == "Waiting for a free place, 3 in line", "usage: place in line")
    check(UsageLogic.dayLabel("2026-12-07") == "Dec 7" && UsageLogic.dayLabel("nope") == "", "usage: day labels")
    let json = """
    {"days":2,"from":"a","to":"b","note":null,
     "totals":{"runs":2,"inputTokens":10,"outputTokens":5,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":null,"costUnreported":2},
     "byModel":[{"engine":"codex","model":null,"runs":2,"inputTokens":10,"outputTokens":5,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":null,"costUnreported":2}],
     "byWorkspace":[],
     "byDay":[{"day":"2026-12-09","runs":0,"inputTokens":0,"outputTokens":0,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":null,"costUnreported":0},
              {"day":"2026-12-10","runs":2,"inputTokens":10,"outputTokens":5,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":null,"costUnreported":2}]}
    """
    if let r = try? JSONDecoder().decode(UsageReportDTO.self, from: Data(json.utf8)) {
        check(r.totals.costUsd == nil && r.byModel[0].model == nil && r.byModel[0].id == "codex/-", "usage: a report decodes with null costs and models")
        check(!UsageLogic.canUseCost(r.byDay) && UsageLogic.peak(r.byDay, byCost: false) == 15 && UsageLogic.peak(r.byDay, byCost: true) == 1, "usage: bars fall back to tokens when no day has a cost")
    } else { check(false, "usage: a report decodes") }
}

// Diff polish (B-107): side-by-side rows, find in a diff, the colourblind palette.
do {
    func L(_ id: Int, _ k: DiffKind, _ t: String, old: Int? = nil, new: Int? = nil) -> DiffLine { DiffLine(id: id, kind: k, old: old, new: new, text: t) }
    let uneven = [L(0, .hunk, "@@"), L(1, .context, "a", old: 1, new: 1), L(2, .delete, "b", old: 2), L(3, .delete, "c", old: 3), L(4, .add, "B", new: 2),
                  L(5, .context, "d", old: 4, new: 3), L(6, .add, "e", new: 4), L(7, .delete, "f", old: 5), L(8, .note, "Binary file changed")]
    let rows = DiffLogic.splitRows(uneven)
    check(rows.count == 8, "split: uneven hunk gives 8 rows (got \(rows.count))")
    check(rows[0].span?.id == 0 && rows[0].left == nil, "split: the hunk header spans both sides")
    check(rows[1].left?.id == 1 && rows[1].right?.id == 1, "split: context sits on both sides")
    check(rows[2].left?.id == 2 && rows[2].right?.id == 4, "split: first removed line pairs with the added line")
    check(rows[3].left?.id == 3 && rows[3].right == nil, "split: the longer run leaves a blank opposite")
    check(rows[5].left?.id == nil && rows[5].right?.id == 6 && rows[6].left?.id == 7 && rows[6].right == nil, "split: a removed line after an add starts a new change")
    check(rows[7].span?.id == 8, "split: a note spans both sides")
    check(DiffLogic.splitRows([]).isEmpty, "split: no lines, no rows")
    check(DiffLogic.splitRows([L(1, .add, "x", new: 1), L(2, .add, "y", new: 2)]).allSatisfy { $0.left == nil && $0.right != nil }, "split: a pure addition is all on the right")
    check(Set(rows.map(\.id)).count == rows.count, "split: row ids are unique")

    check(DiffLogic.matches(uneven, "B") == [2, 4, 8], "find: case-insensitive, in order (\(DiffLogic.matches(uneven, "B")))")
    check(DiffLogic.matches(uneven, "@@").isEmpty, "find: hunk headers are not searched")
    check(DiffLogic.matches(uneven, "  ").isEmpty && DiffLogic.matches(uneven, "").isEmpty, "find: an empty query finds nothing")
    check(DiffLogic.step(0, -1, count: 3) == 2 && DiffLogic.step(2, 1, count: 3) == 0 && DiffLogic.step(0, 1, count: 0) == 0, "find: stepping wraps round")
    let text = "Foo foo FOO"
    check(DiffLogic.ranges(in: text, "foo").count == 3 && DiffLogic.ranges(in: text, "").isEmpty, "find: every occurrence is highlighted")

    check(DiffPalette.from("nonsense") == .standard && DiffPalette.from("colorblind") == .colorblind, "palette: unknown names fall back to standard")
    let lightS = [BCLight.frame.light, BCLight.sidebar.light, BCLight.content.light, BCLight.card.light, BCLight.menu.light]
    let darkS = [BCLight.frame.dark, BCLight.sidebar.dark, BCLight.content.dark, BCLight.card.dark, BCLight.menu.dark]
    for p in DiffPalette.allCases {
        for (name, c) in [("add", p.add.light), ("remove", p.remove.light)] {
            // plain, and under the 12% tint a changed row gets
            let ok = lightS.allSatisfy { s in Contrast.ratio(c, s) >= 4.5 && Contrast.ratio(c, Contrast.blend(c, alpha: 0.12, over: s)) >= 3.0 }
            check(ok, "palette \(p.rawValue): \(name) >= 4.5:1 on light surfaces, 3:1 on tinted rows")
        }
        for (name, c) in [("add", p.add.dark), ("remove", p.remove.dark)] {
            let ok = darkS.allSatisfy { s in Contrast.ratio(c, s) >= 4.5 && Contrast.ratio(c, Contrast.blend(c, alpha: 0.12, over: s)) >= 3.0 }
            check(ok, "palette \(p.rawValue): \(name) >= 4.5:1 on dark surfaces, 3:1 on tinted rows")
        }
    }
    check(DiffPalette.colorblind.add.dark != DiffPalette.standard.add.dark && DiffPalette.colorblind.remove.dark != DiffPalette.standard.remove.dark, "palette: colourblind pair differs from the standard one")
}


print(failures == 0 ? "PASS" : "FAILED: \(failures)")
exit(failures == 0 ? 0 : 1)

import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

// tabs
var s = BrowserTabSet()
check(s.tabs.count == 1 && s.current.address == "" && s.viewport == .fit && s.zoom == 1, "a new set is one empty tab at fit and 100%")
let first = s.active
let b = s.open("localhost:3000")!   // not a full web address: kept empty, never guessed into a scheme here
check(s.current.id == b && s.current.address == "" && s.tabs.count == 2, "an address with no scheme is not stored raw")
s.update(b, address: "http://localhost:3000/x", title: "App")
check(s.current.address == "http://localhost:3000/x" && s.current.title == "App", "update sets address and title")
s.update(b, address: "javascript:alert(1)")
check(s.current.address == "", "update drops a non-web address")
s.update(b, address: "file:///etc/passwd")
check(s.current.address == "", "update drops a file address")
let c = s.open("https://example.com")!
check(s.tabs.map(\.id) == [first, b, c] && s.active == c, "a new tab opens beside the active one and is selected")
s.select(first)
let d = s.open("https://d.dev")!
check(s.tabs.map(\.id) == [first, d, b, c], "beside the active one, not at the end")
s.select(b); s.close(b)
check(s.active == c && !s.tabs.contains { $0.id == b }, "closing the active tab selects its neighbour")
s.close(c)
check(s.active == d, "closing the last one selects the one before")
s.close("missing")
check(s.tabs.count == 2, "closing an unknown tab does nothing")
s.close(d); s.close(first)
check(s.tabs.count == 1 && s.current.address == "", "closing the last tab leaves one empty tab, never none")
s.selectNext(); s.selectPrevious()
check(s.tabs.count == 1, "one tab: next and previous stay put")
var many = BrowserTabSet()
while many.open("https://a.dev") != nil {}
check(many.tabs.count == BrowserTabSet.maxTabs && many.open() == nil, "the tab limit holds")
let startAt = many.active
many.selectNext()
check(many.active != startAt, "next moves on")
many.selectPrevious()
check(many.active == startAt, "previous moves back, wrapping at the ends")

// zoom
check(BrowserZoom.zoomIn(1) == 1.1 && BrowserZoom.zoomOut(1) == 0.9, "zoom steps from 100%")
check(BrowserZoom.zoomIn(3) == 3 && BrowserZoom.zoomOut(0.25) == 0.25, "zoom stops at 25% and 300%")
check(BrowserZoom.zoomIn(1.12) == 1.25 && BrowserZoom.zoomOut(1.12) == 1.1, "an off-step zoom snaps to the next step")
check(BrowserZoom.clamp(9) == 3 && BrowserZoom.clamp(0) == 0.25 && BrowserZoom.clamp(.nan) == 1, "clamp covers the range and nonsense")
check(BrowserZoom.label(1.25) == "125%" && BrowserZoom.label(0.33) == "33%", "zoom labels are percents")
var z = 1.0
for _ in 0..<40 { z = BrowserZoom.zoomIn(z) }
check(z == 3, "repeated zoom in ends at 300%")
for _ in 0..<40 { z = BrowserZoom.zoomOut(z) }
check(z == 0.25, "repeated zoom out ends at 25%")

// viewport
check(BrowserViewport.fit.width == nil && BrowserViewport.phone.width == 390 && BrowserViewport.tablet.width == 820 && BrowserViewport.desktop.width == 1280, "viewport widths")

// history
var h = BrowserHistory()
h.record("http://localhost:3000/", title: "Home")
h.record("http://localhost:3000/about", title: "About us")
h.record("http://localhost:3000/", title: "Home again")
check(h.entries.map(\.address) == ["http://localhost:3000/", "http://localhost:3000/about"] && h.entries[0].title == "Home again", "a revisit moves to the front, no duplicates")
h.record("file:///etc/passwd", title: "x"); h.record("javascript:1", title: "x"); h.record("about:blank", title: "x")
check(h.entries.count == 2, "only web pages are remembered")
check(h.matches("abo").map(\.title) == ["About us"] && h.matches("HOME").count == 1 && h.matches("").count == 2 && h.matches("zzz").isEmpty, "suggestions match address or title, any case")
for i in 0..<200 { h.record("https://x.dev/\(i)", title: "p\(i)") }
check(h.entries.count == BrowserHistory.cap && h.entries[0].address == "https://x.dev/199", "history is capped, newest first")
check(h.matches("", limit: 3).count == 3, "suggestions are limited")

// saving and restoring
var saved = BrowserSaved()
var set = BrowserTabSet()
set.update(set.active, address: "http://localhost:5173/", title: "Vite")
let t2 = set.open("https://example.com")!
set.update(t2, title: "Example")
set.viewport = .phone; set.zoom = 1.5; set.select(t2)
saved.sets["ws-1"] = set
saved.history["ws-1"] = h
let round = BrowserSaved.decode(saved.encoded())
check(round.sets["ws-1"]?.tabs.map(\.address) == ["http://localhost:5173/", "https://example.com"] && round.sets["ws-1"]?.active == t2, "tabs come back after a restart")
check(round.sets["ws-1"]?.viewport == .phone && round.sets["ws-1"]?.zoom == 1.5, "viewport and zoom come back")
check(round.history["ws-1"]?.entries.first?.address == h.entries.first?.address, "history comes back in order")

// hostile or damaged files
check(BrowserSaved.decode(nil) == BrowserSaved() && BrowserSaved.decode(Data("not json".utf8)) == BrowserSaved() && BrowserSaved.decode(Data("{\"sets\": 5}".utf8)) == BrowserSaved(), "garbage reads as nothing")
let evil = """
{"sets":{"ws-1":{"tabs":[{"id":"a","address":"file:///etc/passwd","title":"x"},{"id":"a","address":"https://dup.dev","title":"dup"},{"id":"b","address":"javascript:alert(1)","title":"y"},{"id":"c","address":"https://ok.dev","title":"ok"}],"active":"nope","viewport":"phone","zoom":99}},"history":{"ws-1":{"entries":[{"address":"file:///x","title":"x"},{"address":"https://h.dev","title":"h"}]}}}
"""
let e = BrowserSaved.decode(Data(evil.utf8))
check(e.sets["ws-1"]?.tabs.map(\.address) == ["", "", "https://ok.dev"], "restored non-web addresses are emptied, duplicate ids dropped")
check(e.sets["ws-1"]?.active == "a" && e.sets["ws-1"]?.zoom == 3, "a missing active tab and an absurd zoom are repaired")
check(e.history["ws-1"]?.entries.map(\.address) == ["https://h.dev"], "restored history keeps web pages only")
var bigTabs = "["
for i in 0..<50 { bigTabs += "{\"id\":\"t\(i)\",\"address\":\"https://a.dev/\(i)\",\"title\":\"\"}" + (i < 49 ? "," : "") }
bigTabs += "]"
let big = BrowserSaved.decode(Data("{\"sets\":{\"w\":{\"tabs\":\(bigTabs),\"active\":\"t3\",\"viewport\":\"fit\",\"zoom\":1}},\"history\":{}}".utf8))
check(big.sets["w"]?.tabs.count == BrowserTabSet.maxTabs && big.sets["w"]?.active == "t3", "a file with too many tabs is cut to the limit")

print(failed == 0 ? "browser tabs self-test: PASS" : "browser tabs self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)

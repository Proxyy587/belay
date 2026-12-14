// Self-test for the workspace panel's logic (UI-C): file icons, meters, search grouping, empty-state words.
// Run: apps/mac/scripts/panel-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

// Icons
check(FileIcon.ext("a.TSX") == "tsx" && FileIcon.ext(".gitignore") == "" && FileIcon.ext("Makefile") == "" && FileIcon.ext("a.tar.gz") == "gz", "ext: lower-case, dotfiles have none, last dot wins")
check(FileIcon.spec(name: "main.swift", dir: false).symbol == "swift", "icon: swift")
check(FileIcon.spec(name: "App.tsx", dir: false).symbol == "chevron.left.forwardslash.chevron.right", "icon: code")
check(FileIcon.spec(name: "package.json", dir: false).symbol == "shippingbox", "icon: package.json beats the json rule")
check(FileIcon.spec(name: "tsconfig.json", dir: false).symbol == "curlybraces", "icon: json")
check(FileIcon.spec(name: "run.sh", dir: false).symbol == "terminal", "icon: shell")
check(FileIcon.spec(name: "logo.PNG", dir: false).tone == "media", "icon: image tone")
check(FileIcon.spec(name: ".env.local", dir: false).symbol == "key", "icon: env file")
check(FileIcon.spec(name: "README.md", dir: false).symbol == "book", "icon: readme")
check(FileIcon.spec(name: "notes.md", dir: false).symbol == "doc.richtext", "icon: markdown")
check(FileIcon.spec(name: "weird.zzz", dir: false) == FileIconSpec(symbol: "doc", tone: "quiet"), "icon: unknown is a plain doc")
check(FileIcon.spec(name: "src", dir: true).symbol == "folder" && FileIcon.spec(name: "src", dir: true, open: true).symbol == "folder.fill", "icon: folder open and closed")

// Meters
check(PanelMeters.tokens(842) == "842" && PanelMeters.tokens(1500) == "1.5k" && PanelMeters.tokens(170_000) == "170k" && PanelMeters.tokens(258_000) == "258k" && PanelMeters.tokens(1_500_000) == "1.5M", "tokens read short")
let ctx = PanelMeters.context(used: 170_000, max: 258_000)
check(ctx?.value == "170k / 258k" && ctx?.tone == "calm" && abs((ctx?.fill ?? 0) - 0.659) < 0.01, "context: 170k / 258k, calm")
check(PanelMeters.context(used: 240_000, max: 258_000)?.tone == "danger" && PanelMeters.context(used: 200_000, max: 258_000)?.tone == "warn", "context: warns at 75%, loud at 90%")
check(PanelMeters.context(used: 5, max: 0) == nil, "context: no window reported, no row")
check(PanelMeters.context(used: 900, max: 100)?.fill == 1, "context: fill never past full")
check(PanelMeters.weekly(windows: [("5-hour", 80), ("Weekly", 41.6)])?.value == "42%", "weekly: picks the weekly window")
check(PanelMeters.weekly(windows: [("5-hour", 80)]) == nil && PanelMeters.weekly(windows: [("Weekly", nil)]) == nil && PanelMeters.weekly(windows: []) == nil, "weekly: nothing reported, no row")
check(PanelMeters.cpu(nil).value == "–" && PanelMeters.cpu(nil).fill == nil, "cpu: before the first sample")
check(PanelMeters.cpu(0.034).value == "3%" && PanelMeters.cpu(1.4).value == "100%", "cpu: percent, clamped")
check(PanelMeters.memory(used: 8_200_000_000, total: 16_000_000_000).value == "8.2 GB / 16.0 GB", "memory: used / total")
check(PanelMeters.memory(used: 1, total: 0).fill == nil, "memory: no total, no bar")
let disk = PanelMeters.disk(free: 412_000_000_000, total: 994_000_000_000)
check(disk.value == "412 GB free" && disk.tone == "calm", "disk: says free space")
check(PanelMeters.disk(free: 20_000_000_000, total: 994_000_000_000).tone == "danger", "disk: nearly full is loud")
check(PanelMeters.disk(free: nil, total: nil).value == "–", "disk: unknown")
check(PanelMeters.gb(1_900_000_000_000) == "1.9 TB" && PanelMeters.gb(300_000_000) == "300 MB", "gb: units")

// Search
let g = PanelSearch.group([("a.ts", 1, "x"), ("b.ts", 3, "y"), ("a.ts", 9, "z")])
check(g.map(\.path) == ["a.ts", "b.ts"] && g[0].lines.map(\.line) == [1, 9], "search: grouped by file, first-seen order")
check(PanelSearch.group([]).isEmpty, "search: empty")
check(PanelSearch.summary(matches: 3, files: 2, truncated: false) == "3 matches in 2 files" && PanelSearch.summary(matches: 1, files: 1, truncated: false) == "1 match in 1 file", "search: summary words")
check(PanelSearch.summary(matches: 100, files: 12, truncated: true) == "100+ matches in 12 files" && PanelSearch.summary(matches: 0, files: 0, truncated: false) == "No matches", "search: truncated and none")

// Words
check(PanelWords.loadFailure(host: "localhost:3000", code: -1004).title == "Nothing is answering at localhost:3000", "browser: refused connection in words")
check(PanelWords.loadFailure(host: "x", code: -9999).title == "Could not open x", "browser: unknown failure still says something")
check([PanelWords.filesEmpty.detail, PanelWords.browserEmpty.detail, PanelWords.terminalEmpty.detail, PanelWords.changesEmpty.detail].allSatisfy { !$0.isEmpty && !$0.contains("  ") }, "empty states: every tab says what it does")

print(failures == 0 ? "panel-selftest: PASS" : "panel-selftest: \(failures) FAILED")
exit(failures == 0 ? 0 : 1)

import Foundation

// The workspace panel's small decisions (UI-C), Foundation only so scripts/panel-selftest.sh compiles it alone: which icon a file gets,
// how the meters read, how search hits group, and what each empty tab says. The views only draw what this returns.

// MARK: - File icons

/// A file's icon: an SF Symbol and a tone name the view maps to a colour. Few tones on purpose (calm, not a rainbow).
struct FileIconSpec: Equatable { let symbol: String; let tone: String }

enum FileIcon {
    private static let code: Set<String> = ["swift", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "kt", "c", "h", "cpp", "hpp", "m", "mm", "cs", "php", "lua", "sh", "zsh", "bash", "fish", "sql", "css", "scss", "html", "vue", "svelte"]
    private static let data: Set<String> = ["json", "yaml", "yml", "toml", "xml", "plist", "ini", "env", "lock", "csv", "tsv"]
    private static let text: Set<String> = ["md", "mdx", "txt", "rtf", "rst", "log"]
    private static let image: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "ico", "icns", "bmp", "tiff"]
    private static let media: Set<String> = ["mp3", "wav", "m4a", "aac", "flac", "mp4", "mov", "mkv", "webm"]
    private static let archive: Set<String> = ["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "dmg", "pkg"]

    /// The lower-case extension of a name ("" when there is none; a leading dot alone, like ".gitignore", is not an extension).
    static func ext(_ name: String) -> String {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return "" }
        return String(name[name.index(after: dot)...]).lowercased()
    }

    static func spec(name: String, dir: Bool, open: Bool = false) -> FileIconSpec {
        if dir {
            return FileIconSpec(symbol: open ? "folder.fill" : "folder", tone: "folder")
        }
        let lower = name.lowercased()
        switch lower {
        case "package.json", "package-lock.json", "bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml", "cargo.toml", "cargo.lock", "package.swift", "gemfile", "go.mod", "requirements.txt", "pyproject.toml":
            return FileIconSpec(symbol: "shippingbox", tone: "accent")
        case "dockerfile", "makefile", "justfile": return FileIconSpec(symbol: "gearshape", tone: "accent")
        case ".gitignore", ".gitattributes", ".gitmodules": return FileIconSpec(symbol: "arrow.triangle.branch", tone: "quiet")
        case "license", "license.md", "license.txt", "copying": return FileIconSpec(symbol: "checkmark.seal", tone: "quiet")
        case "readme", "readme.md", "readme.txt": return FileIconSpec(symbol: "book", tone: "accent")
        default: break
        }
        if lower.hasPrefix(".env") { return FileIconSpec(symbol: "key", tone: "quiet") }
        let e = ext(name)
        if e == "swift" { return FileIconSpec(symbol: "swift", tone: "accent") }
        if e == "html" || e == "css" || e == "scss" { return FileIconSpec(symbol: "chevron.left.forwardslash.chevron.right", tone: "accent") }
        if code.contains(e) { return FileIconSpec(symbol: e == "sh" || e == "zsh" || e == "bash" || e == "fish" ? "terminal" : "chevron.left.forwardslash.chevron.right", tone: "accent") }
        if e == "json" { return FileIconSpec(symbol: "curlybraces", tone: "quiet") }
        if data.contains(e) { return FileIconSpec(symbol: "list.bullet.rectangle", tone: "quiet") }
        if e == "md" || e == "mdx" { return FileIconSpec(symbol: "doc.richtext", tone: "quiet") }
        if text.contains(e) { return FileIconSpec(symbol: "doc.text", tone: "quiet") }
        if image.contains(e) { return FileIconSpec(symbol: "photo", tone: "media") }
        if media.contains(e) { return FileIconSpec(symbol: e.hasPrefix("m") && ["mp4", "mov", "mkv", "webm"].contains(e) ? "film" : "waveform", tone: "media") }
        if e == "pdf" { return FileIconSpec(symbol: "doc.richtext", tone: "media") }
        if archive.contains(e) { return FileIconSpec(symbol: "archivebox", tone: "quiet") }
        return FileIconSpec(symbol: "doc", tone: "quiet")
    }
}

// MARK: - Meters

/// One line of the Meters card: a label, a 0...1 fill (nil: no bar), the value text and how loud to draw it.
struct PanelMeterRow: Equatable, Identifiable {
    let id: String
    let label: String
    let fill: Double?
    let value: String
    /// "calm", "warn" or "danger".
    let tone: String
}

enum PanelMeters {
    static func tone(_ f: Double?) -> String {
        guard let f else { return "calm" }
        return f >= 0.9 ? "danger" : f >= 0.75 ? "warn" : "calm"
    }

    /// 842, 12k, 170k, 1.5M. Whole thousands from 10k up, one decimal below.
    static func tokens(_ n: Int) -> String {
        if n >= 1_000_000 { return String(format: "%.1fM", Double(n) / 1_000_000) }
        if n >= 10_000 { return "\(Int((Double(n) / 1000).rounded()))k" }
        if n >= 1000 { return String(format: "%.1fk", Double(n) / 1000) }
        return "\(n)"
    }

    /// "Context   170k / 258k". Nothing when the agent has not reported a window yet (a fresh chat shows no meter, never a guessed one).
    static func context(used: Int, max: Int) -> PanelMeterRow? {
        guard max > 0, used >= 0 else { return nil }
        let f = Swift.min(1, Double(used) / Double(max))
        return PanelMeterRow(id: "context", label: "Context", fill: f, value: "\(tokens(used)) / \(tokens(max))", tone: tone(f))
    }

    /// The weekly plan window, from what the agent reported (a label with "week" in it). Nothing when it reported none or no percent.
    static func weekly(windows: [(label: String, percent: Double?)]) -> PanelMeterRow? {
        guard let w = windows.first(where: { $0.label.lowercased().contains("week") }), let p = w.percent else { return nil }
        let f = Swift.min(1, Swift.max(0, p / 100))
        return PanelMeterRow(id: "weekly", label: "Weekly usage", fill: f, value: "\(Int(p.rounded()))%", tone: tone(f))
    }

    static func cpu(_ f: Double?) -> PanelMeterRow {
        guard let f else { return PanelMeterRow(id: "cpu", label: "CPU", fill: nil, value: "–", tone: "calm") }
        let c = Swift.min(1, Swift.max(0, f))
        return PanelMeterRow(id: "cpu", label: "CPU", fill: c, value: "\(Int((c * 100).rounded()))%", tone: tone(c))
    }

    static func memory(used: UInt64, total: UInt64) -> PanelMeterRow {
        guard total > 0 else { return PanelMeterRow(id: "memory", label: "Memory", fill: nil, value: "–", tone: "calm") }
        let f = Swift.min(1, Double(used) / Double(total))
        return PanelMeterRow(id: "memory", label: "Memory", fill: f, value: "\(gb(used)) / \(gb(total))", tone: tone(f))
    }

    /// Disk is "used of total", so a nearly full disk reads loud. Free space is the thing you care about, so the value says it.
    static func disk(free: UInt64?, total: UInt64?) -> PanelMeterRow {
        guard let free, let total, total > 0 else { return PanelMeterRow(id: "disk", label: "Disk", fill: nil, value: "–", tone: "calm") }
        let used = total > free ? total - free : 0
        let f = Swift.min(1, Double(used) / Double(total))
        return PanelMeterRow(id: "disk", label: "Disk", fill: f, value: "\(gb(free)) free", tone: tone(f))
    }

    /// "8.2 GB", "412 GB", "1.9 TB" (decimal units, as macOS shows storage).
    static func gb(_ bytes: UInt64) -> String {
        let g = Double(bytes) / 1_000_000_000
        if g >= 1000 { return String(format: "%.1f TB", g / 1000) }
        if g >= 100 { return "\(Int(g.rounded())) GB" }
        if g >= 1 { return String(format: "%.1f GB", g) }
        return "\(Int((Double(bytes) / 1_000_000).rounded())) MB"
    }
}

// MARK: - Search

struct SearchGroup: Equatable, Identifiable {
    let path: String
    let lines: [(line: Int, text: String)]
    var id: String { path }
    static func == (a: SearchGroup, b: SearchGroup) -> Bool { a.path == b.path && a.lines.map(\.line) == b.lines.map(\.line) }
}

enum PanelSearch {
    /// Hits grouped by file in first-seen order (the order belayd sent), so a file with five matches is one heading and five lines.
    static func group(_ hits: [(path: String, line: Int, text: String)]) -> [SearchGroup] {
        var order: [String] = []
        var by: [String: [(line: Int, text: String)]] = [:]
        for h in hits {
            if by[h.path] == nil { order.append(h.path) }
            by[h.path, default: []].append((h.line, h.text))
        }
        return order.map { SearchGroup(path: $0, lines: by[$0] ?? []) }
    }

    /// "3 matches in 2 files".
    static func summary(matches: Int, files: Int, truncated: Bool) -> String {
        if matches == 0 { return "No matches" }
        let m = "\(matches)\(truncated ? "+" : "") \(matches == 1 && !truncated ? "match" : "matches")"
        return "\(m) in \(files) \(files == 1 ? "file" : "files")"
    }
}

// MARK: - Words

/// What each tab does, said once, where it is empty. Quiet and plain.
enum PanelWords {
    static let filesEmpty = (title: "No files yet", detail: "Files in this workspace show up here. Open one to read or edit it, press ⌘P to find one by name, or search the text of all of them.")
    static let browserEmpty = (title: "No dev server running", detail: "Start one in this workspace's terminal and it shows up here, or type an address above.")
    static let terminalEmpty = (title: "No terminal open", detail: "Shells run in this workspace's folder. They keep running if you quit Belay, and are here when you open it again.")
    static let changesEmpty = (title: "No changes", detail: "Work in this branch's worktree and what changed appears here, with the diff.")

    /// A page that would not load, in words. `host` is what you typed ("localhost:3000").
    static func loadFailure(host: String, code: Int) -> (title: String, detail: String) {
        switch code {
        case -1004: return ("Nothing is answering at \(host)", "The server is not running, or it is on another port. Start it in the terminal and press reload.")
        case -1003: return ("Cannot find \(host)", "Check the address for a typo.")
        case -1001: return ("\(host) took too long", "The server did not answer in time. Try reload.")
        case -1009: return ("You are offline", "Check your connection, then press reload.")
        default: return ("Could not open \(host)", "Press reload to try again.")
        }
    }
}

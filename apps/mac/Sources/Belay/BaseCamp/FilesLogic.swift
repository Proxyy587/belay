import Foundation

// Pure rules for the Files tab's new abilities (B-111): git marks in the tree (and on the folders that hold a changed file), what
// kind of preview a file gets, the words around create, rename and delete, and the paths they produce. belayd decides what a path
// may be (inside the workspace, never .git); this only keeps obvious mistakes from being sent and words what comes back.

/// One path git has a mark for. Mirrors protocol `FileMark`.
struct FileMarkDTO: Decodable, Hashable { let path: String; let status: String }

enum FileMarkLogic {
    /// "M", "A", "D", "R" or "U" (new and not tracked): what the tree shows beside a name.
    static func letter(_ status: String) -> String {
        switch status {
        case "added": "A"
        case "deleted": "D"
        case "renamed": "R"
        case "untracked": "U"
        default: "M"
        }
    }

    static func words(_ status: String) -> String {
        switch status {
        case "added": "added"
        case "deleted": "deleted"
        case "renamed": "renamed"
        case "untracked": "new, not tracked"
        default: "modified"
        }
    }

    /// Marks by path, and for each folder the number of changed files inside it (a quiet dot on the folder).
    static func index(_ marks: [FileMarkDTO]) -> (files: [String: String], folders: [String: Int]) {
        var files: [String: String] = [:]
        var folders: [String: Int] = [:]
        for m in marks {
            files[m.path] = m.status
            var parts = m.path.split(separator: "/").map(String.init)
            parts.removeLast()
            var dir = ""
            for p in parts { dir = dir.isEmpty ? p : dir + "/" + p; folders[dir, default: 0] += 1 }
        }
        return (files, folders)
    }
}

enum FilePreviewKind: Equatable { case text, image, markdown, binary }

enum FilePreview {
    static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "tif"]

    /// How a file opens. `binary` is what belayd said about the file's content.
    static func kind(path: String, binary: Bool) -> FilePreviewKind {
        let ext = (path as NSString).pathExtension.lowercased()
        if imageExtensions.contains(ext) { return .image }
        if binary { return .binary }
        if ["md", "markdown", "mdx"].contains(ext) { return .markdown }
        return .text
    }
}

enum FileNaming {
    /// Why a typed name cannot be used, or nil when it can. It is the short, human check; belayd checks the path again.
    static func problem(_ raw: String) -> String? {
        let n = raw.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { return "Type a name." }
        if n == "." || n == ".." { return "That is not a name." }
        if n.contains("\0") { return "That name is not valid." }
        if n.lowercased() == ".git" { return "Belay does not change the .git folder." }
        if n.count > 255 { return "That name is too long." }
        return nil
    }

    /// A path typed in the new-file box: slashes make folders. Leading or trailing slashes and empty parts are refused.
    static func pathProblem(_ raw: String) -> String? {
        let t = raw.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return "Type a name." }
        if t.hasPrefix("/") { return "Use a path inside the workspace, without a leading slash." }
        let parts = t.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if parts.contains("") { return "A path has no empty parts." }
        for p in parts { if let why = problem(p) { return why } }
        return nil
    }

    static func join(_ dir: String, _ name: String) -> String {
        let n = name.trimmingCharacters(in: .whitespaces)
        return dir.isEmpty ? n : dir + "/" + n
    }

    /// The path after renaming the last component of `path`.
    static func renamed(_ path: String, to name: String) -> String {
        join((path as NSString).deletingLastPathComponent, name)
    }

    /// Where a path of an open file goes when `from` (a file or a folder) is renamed to `to`; nil when it is not affected.
    static func moved(_ open: String, from: String, to: String) -> String? {
        if open == from { return to }
        if open.hasPrefix(from + "/") { return to + String(open.dropFirst(from.count)) }
        return nil
    }

    /// Whether a path is `deleted` or inside it.
    static func isInside(_ open: String, deleted: String) -> Bool { open == deleted || open.hasPrefix(deleted + "/") }
}

enum DeleteWords {
    static func title(_ paths: [String]) -> String {
        if paths.count == 1 { return "Delete \((paths[0] as NSString).lastPathComponent)?" }
        return "Delete \(paths.count) items?"
    }

    /// The line under the title: where it goes, and when more than five items are at stake, how many.
    static func detail(count: Int?, paths: [String]) -> String {
        let base = "It moves to the Trash, so you can put it back."
        guard let count, count > 5 else { return base }
        return "This is \(count) items in all, including what is inside folders. " + base
    }

    static func summary(_ n: Int) -> String { n == 1 ? "Moved 1 item to the Trash." : "Moved \(n) items to the Trash." }
}

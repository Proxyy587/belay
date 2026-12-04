import Foundation

/// The `belay` command line tool ships inside the app (Contents/Resources/belay). Settings, General can link it into
/// ~/.local/bin, but only when the person clicks: nothing here runs at launch, and it never touches a file it did not make.
/// What the tool may do is decided by belayd (docs/cli.md); this file only places and removes the link.
enum CommandLineTool {
    enum State: Equatable {
        case missing                 // this build does not carry the tool (a dev build without build-core.sh)
        case notInstalled
        case installed(onPath: Bool)
        case blocked(String)         // something else is at the link's place; we leave it alone
    }

    static var bundled: URL? {
        guard let u = Bundle.main.url(forResource: "belay", withExtension: nil), FileManager.default.isExecutableFile(atPath: u.path) else { return nil }
        return u
    }
    static var linkURL: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin/belay") }

    private static func isOnPath(_ dir: String) -> Bool {
        (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").contains { String($0) == dir }
    }

    static func state() -> State {
        guard let tool = bundled else { return .missing }
        let fm = FileManager.default
        let link = linkURL.path
        if let dest = try? fm.destinationOfSymbolicLink(atPath: link) {
            return dest == tool.path ? .installed(onPath: isOnPath(linkURL.deletingLastPathComponent().path)) : .blocked("~/.local/bin/belay already points somewhere else")
        }
        return fm.fileExists(atPath: link) ? .blocked("~/.local/bin/belay is a file Belay did not make") : .notInstalled
    }

    /// Returns an error line for Settings, or nil.
    static func install() -> String? {
        guard let tool = bundled else { return "This build of Belay does not include the command line tool." }
        switch state() {
        case .notInstalled: break
        case .installed: return nil
        default: return "Something else is already at ~/.local/bin/belay, so Belay left it alone."
        }
        do {
            try FileManager.default.createDirectory(at: linkURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try FileManager.default.createSymbolicLink(atPath: linkURL.path, withDestinationPath: tool.path)
            return nil
        } catch { return "Could not add the link: \(error.localizedDescription)" }
    }

    /// Removes the link, and only if it is ours (points into this app).
    static func remove() -> String? {
        guard case .installed = state() else { return nil }
        do { try FileManager.default.removeItem(at: linkURL); return nil } catch { return "Could not remove the link: \(error.localizedDescription)" }
    }
}

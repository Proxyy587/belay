import AppKit

/// Open a workspace somewhere else: Finder, Terminal, an editor, or your own agent CLI in a Terminal at its worktree.
/// Plain macOS actions; nothing here reads an agent's credentials or sign-in (ADR 0004).
@MainActor
enum OpenIn {
    static func expand(_ path: String) -> String { (path as NSString).expandingTildeInPath }

    static func finder(_ path: String) {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: expand(path))])
    }

    static let editors: [(name: String, bundle: String)] = [
        ("VS Code", "com.microsoft.VSCode"), ("Cursor", "com.todesktop.230313mzl4w4u92"), ("Zed", "dev.zed.Zed"), ("Xcode", "com.apple.dt.Xcode"),
    ]

    /// The editors that are installed, in a stable order.
    static var installedEditors: [(name: String, url: URL)] {
        editors.compactMap { e in NSWorkspace.shared.urlForApplication(withBundleIdentifier: e.bundle).map { (e.name, $0) } }
    }

    static func editor(_ app: URL, path: String) {
        NSWorkspace.shared.open([URL(fileURLWithPath: expand(path))], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration())
    }

    /// A Terminal window at the worktree, running `command` if given. The user sees what runs and types into the CLI's own prompt.
    static func terminal(_ path: String, command: String? = nil) {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Belay", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let file = dir.appendingPathComponent("open-\(UUID().uuidString.prefix(8)).command")
        let quoted = "'" + expand(path).replacingOccurrences(of: "'", with: "'\\''") + "'"
        let script = "#!/bin/zsh\ncd \(quoted) || exit 1\n" + (command.map { "exec \($0)\n" } ?? "exec $SHELL -l\n")
        do {
            try script.write(to: file, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
            NSWorkspace.shared.open(file)
        } catch {}
    }
}

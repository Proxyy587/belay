import AppKit
import SwiftUI

/// Base camp and the per-target windows (docs/buddies.md §3, ADR 0027). The notch is for glances; these are for work.
/// All are ordinary windows over the same stores, so a message sent in one shows in the others.
@MainActor
final class BaseCampController: NSObject, NSWindowDelegate {
    static let shared = BaseCampController()
    /// What Base camp has open. Owned here so the menu bar, the notch and the Dock can all point it somewhere.
    let nav = CampNav()
    let accounts = AIAccounts()
    private var main: NSWindow?
    private var windows: [String: NSWindow] = [:]
    /// Told when the Settings page comes or goes, so the notch can preview changes live.
    var onSettingsVisible: (Bool) -> Void = { _ in }

    /// Opens Base camp.
    func show() {
        if main == nil {
            main = makeWindow(title: "Belay", size: NSSize(width: 1320, height: 820), minimum: NSSize(width: 960, height: 560),
                              autosave: "BelayCamp5",
                              root: CampView(nav: nav, accounts: accounts, openWindow: { [weak self] in self?.open($0) },
                                             settingsVisible: { [weak self] in self?.onSettingsVisible($0) }))
        }
        accounts.refresh()
        bringFront(main)
    }

    func showSettings() { nav.open(.settings); show() }
    func showNew() { nav.open(.new); show() }

    /// A workspace or a buddy in a window of its own.
    func open(_ target: CampTarget) {
        let key: String, title: String
        switch target {
        case .workspace(let id): key = "ws-\(id)"; title = WorkspaceStore.shared.workspace(id)?.title ?? "Workspace"
        case .buddy(let id): key = "b-\(id)"; title = BuddyStore.shared.buddy(id)?.name ?? id
        case .room(let id): key = "r-\(id)"; title = CampExtras.shared.rooms.first { $0.id == id }?.name ?? "Crew room"
        case .new, .settings, .automations, .routines, .issues, .pulls, .library, .usage, .race, .project, .board: show(); nav.open(target); return
        }
        if windows[key] == nil {
            windows[key] = makeWindow(title: title, size: NSSize(width: 1100, height: 720), minimum: NSSize(width: 640, height: 460),
                                      autosave: "BelayCamp-\(key)", root: CampWindowView(target: target))
        }
        bringFront(windows[key])
    }

    private func makeWindow<V: View>(title: String, size: NSSize, minimum: NSSize, autosave: String, root: V) -> NSWindow {
        let host = NSHostingController(rootView: root)
        // The window's size is the user's, never the content's: a wide tab bar or panel must not widen the window.
        host.sizingOptions = []
        let w = NSWindow(contentViewController: host)
        w.title = title
        w.titleVisibility = .hidden
        w.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        w.titlebarAppearsTransparent = true
        // No toolbar: a window with one is rounded by about 26 pt on macOS 26, a plain titled window by less, and the cards inside follow
        // the window (BC.windowRadius). The buttons are placed by `alignButtons` so they still sit level with our tabs.
        w.isMovableByWindowBackground = false
        w.appearance = AppSettings.shared.campNSAppearance
        w.backgroundColor = BC.frameNS
        w.setContentSize(size)
        w.contentMinSize = minimum
        w.isReleasedWhenClosed = false
        w.isRestorable = false
        w.delegate = self
        DispatchQueue.main.async { [weak self] in self?.alignButtons(w) }
        if !w.setFrameUsingName(autosave) { w.center() }
        w.setFrameAutosaveName(autosave)
        #if DEBUG
        // `--window-size 960x560`: size the window for clipping checks, without saving it as the user's size.
        let a = CommandLine.arguments
        if let i = a.firstIndex(of: "--window-size"), i + 1 < a.count {
            let p = a[i + 1].split(separator: "x").compactMap { Double($0) }
            if p.count == 2 { w.setFrameAutosaveName(""); w.setContentSize(NSSize(width: p[0], height: p[1])); w.center() }
        }
        #endif
        return w
    }

    private func bringFront(_ w: NSWindow?) {
        // The user asked for it, so taking focus is right; order front explicitly in case activation is refused.
        NSApp.activate()
        NSRunningApplication.current.activate(options: [.activateAllWindows])
        w?.makeKeyAndOrderFront(nil)
        w?.orderFrontRegardless()
    }

    /// Centre the close, minimise and zoom buttons in our 52 pt title bar. AppKit lays them out for its own shorter bar, so this runs
    /// whenever the window is resized or changes state.
    private func alignButtons(_ w: NSWindow) {
        guard let close = w.standardWindowButton(.closeButton), let bar = close.superview else { return }
        let h = BC.titleHeight
        if w.styleMask.contains(.fullScreen) { return }
        if let container = bar.superview, bar.frame.height != h {
            bar.setFrameSize(NSSize(width: bar.frame.width, height: h))
            bar.setFrameOrigin(NSPoint(x: bar.frame.origin.x, y: container.bounds.height - h))
        }
        for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            guard let b = w.standardWindowButton(kind) else { continue }
            b.setFrameOrigin(NSPoint(x: b.frame.origin.x, y: (h - b.frame.height) / 2))
        }
    }
    func windowDidResize(_ notification: Notification) { if let w = notification.object as? NSWindow { alignButtons(w) } }
    func windowDidBecomeKey(_ notification: Notification) { if let w = notification.object as? NSWindow { alignButtons(w) } }
    func windowDidEndLiveResize(_ notification: Notification) { if let w = notification.object as? NSWindow { alignButtons(w) } }

    func windowWillClose(_ notification: Notification) {
        guard let w = notification.object as? NSWindow else { return }
        if w === main { onSettingsVisible(false) }
        windows = windows.filter { $0.value !== w }
    }
}

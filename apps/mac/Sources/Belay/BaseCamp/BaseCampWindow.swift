import AppKit
import SwiftUI

/// Base camp and the per-buddy windows (docs/buddies.md §3, ADR 0027). The notch is for glances; these are for work.
/// Both are ordinary windows over one `BuddyStore`, so a message sent in one shows in the other.
@MainActor
final class BaseCampController: NSObject, NSWindowDelegate {
    static let shared = BaseCampController()
    private var main: NSWindow?
    private var buddyWindows: [String: NSWindow] = [:]
    /// Set by the app: Settings lives there.
    var openSettings: () -> Void = {}

    /// Opens Base camp.
    func show() {
        if main == nil {
            main = makeWindow(title: "Belay Base camp", size: NSSize(width: 1320, height: 820), minimum: NSSize(width: 980, height: 580),
                              autosave: "BelayCamp3",
                              root: CampView(openWindow: { [weak self] in self?.open($0) }, openSettings: { [weak self] in self?.openSettings() }))
        }
        bringFront(main)
    }

    /// A workspace or a buddy in a window of its own.
    func open(_ target: CampTarget) {
        let key: String, title: String
        switch target {
        case .workspace(let id): key = "ws-\(id)"; title = WorkspaceStore.shared.workspace(id)?.title ?? "Workspace"
        case .buddy(let id): key = "b-\(id)"; title = BuddyStore.shared.buddy(id)?.name ?? id
        case .new: show(); return
        }
        if buddyWindows[key] == nil {
            buddyWindows[key] = makeWindow(title: title, size: NSSize(width: 1100, height: 720), minimum: NSSize(width: 640, height: 460),
                                           autosave: "BelayCamp-\(key)", root: CampWindowView(target: target))
        }
        bringFront(buddyWindows[key])
    }

    private func makeWindow<V: View>(title: String, size: NSSize, minimum: NSSize, autosave: String, root: V) -> NSWindow {
        let w = NSWindow(contentViewController: NSHostingController(rootView: root))
        w.title = title
        w.titleVisibility = .hidden
        w.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        w.titlebarAppearsTransparent = true
        w.isMovableByWindowBackground = true
        w.appearance = NSAppearance(named: .darkAqua)
        w.backgroundColor = NSColor(Tok.notch)
        w.setContentSize(size)
        w.contentMinSize = minimum
        w.isReleasedWhenClosed = false
        w.isRestorable = false
        w.delegate = self
        if !w.setFrameUsingName(autosave) { w.center() }
        w.setFrameAutosaveName(autosave)
        return w
    }

    private func bringFront(_ w: NSWindow?) {
        // The user asked for it, so taking focus is right; a dock-less app may be refused activation, so order front explicitly.
        NSApp.activate()
        w?.makeKeyAndOrderFront(nil)
        w?.orderFrontRegardless()
    }

    func windowWillClose(_ notification: Notification) {
        guard let w = notification.object as? NSWindow else { return }
        buddyWindows = buddyWindows.filter { $0.value !== w }
    }
}

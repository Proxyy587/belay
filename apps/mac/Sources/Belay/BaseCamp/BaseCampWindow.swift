import AppKit
import SwiftUI

/// Base camp and the per-buddy windows (docs/buddies.md §3, ADR 0027). The notch is for glances; these are for work.
/// Both are ordinary windows over one `BuddyStore`, so a message sent in one shows in the other.
@MainActor
final class BaseCampController: NSObject, NSWindowDelegate {
    static let shared = BaseCampController()
    private var main: NSWindow?
    private var buddyWindows: [String: NSWindow] = [:]

    /// Opens Base camp, on `buddy` if one is named.
    func show(selecting buddy: String? = nil) {
        if let buddy, BuddyStore.shared.buddy(buddy) != nil { BuddyStore.shared.select(buddy) }
        if main == nil {
            main = makeWindow(title: "Belay Base camp", size: NSSize(width: 1320, height: 820), minimum: NSSize(width: 900, height: 560),
                              autosave: "BelayBaseCamp2",
                              root: BaseCampView(openWindow: { [weak self] in self?.openBuddy($0) }))
        }
        bringFront(main)
    }

    /// One buddy in a window of its own: its conversation and what it is doing, nothing else.
    func openBuddy(_ id: String) {
        guard let entry = BuddyStore.shared.buddy(id) else { return }
        if buddyWindows[id] == nil {
            buddyWindows[id] = makeWindow(title: entry.name, size: NSSize(width: 940, height: 680), minimum: NSSize(width: 620, height: 460),
                                          autosave: "BelayBuddy-\(id)", root: BuddyWindowView(id: id))
        }
        bringFront(buddyWindows[id])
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

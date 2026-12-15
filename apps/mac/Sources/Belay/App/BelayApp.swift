import AppKit
import os

/// Belay: a normal Mac app (Dock, menu bar, windows) whose home is Base camp. The notch is a feature inside it ("Smart notch" in
/// Settings), not the app. Installed from a DMG (scripts/make-dmg.sh).
@main
@MainActor
final class BelayApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var notch: NotchController?
    private var statusItem: NSStatusItem?

    static func main() {
        #if DEBUG
        Logger(subsystem: "app.belay.mac", category: "perf").notice("main \(msSinceProcessStart(), privacy: .public) ms after launch")
        #endif
        let app = NSApplication.shared
        let delegate = BelayApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        BeepoMark.renderIconIfAsked()
        #if DEBUG
        let perf = Logger(subsystem: "app.belay.mac", category: "perf")
        perf.notice("didFinishLaunching \(Self.msSinceProcessStart(), privacy: .public) ms")
        defer { perf.notice("setup done \(Self.msSinceProcessStart(), privacy: .public) ms") }
        #endif
        AppSettings.shared.observePowerState()
        installMainMenu()
        UpdateChecker.shared.start()
        let camp = BaseCampController.shared
        let controller = NotchController()
        controller.onOpenSettings = { camp.showSettings() }
        controller.onOpenBaseCamp = { camp.show() }
        // Live preview: keep the notch open while the Settings page is showing, so changes can be seen as they are made.
        camp.onSettingsVisible = { [weak controller] visible in
            guard AppSettings.shared.previewWhileEditing else { return }
            if visible { controller?.open() } else { controller?.close() }
        }
        notch = controller
        #if DEBUG
        controller.start(openOnLaunch: CommandLine.arguments.contains("--expand"))
        #else
        controller.start(openOnLaunch: false)
        #endif
        installStatusItem()
        BelayNotifier.shared.attach()
        CoreLink.shared.startIfRequested()
        WorkAwake.shared.start()
        BuddyStore.shared.attach(CoreLink.shared)
        WorkspaceStore.shared.attach(CoreLink.shared)
        CampExtras.shared.attach(CoreLink.shared)
        ComputerDesk.shared.start()

        var openedByFlag = false
        #if DEBUG
        let args = CommandLine.arguments
        if let name = Self.argument("--settings-pane"), let s = SettingsSection.allCases.first(where: { $0.rawValue.hasPrefix(name.lowercased()) }) { camp.nav.settingsSection = s }
        if let id = Self.argument("--agent") { camp.nav.agentId = id }
        if args.contains("--pulls") { camp.open(.pulls) }
        if args.contains("--library") { camp.open(.library) }
        if args.contains("--usage") { camp.open(.usage) }
        if args.contains("--issues") { camp.open(.issues) }
        if args.contains("--routines") { camp.open(.routines) }
        if let id = Self.argument("--buddy") { camp.open(.buddy(id)) }
        if args.contains("--settings") { camp.showSettings(); openedByFlag = true }
        if args.contains("--no-window") { openedByFlag = true }
        #endif
        if !openedByFlag, !Self.launchedAsLoginItem, AppSettings.shared.openCampAtLaunch { camp.show() }
        #if DEBUG
        if let id = Self.argument("--buddy-window") { camp.open(.buddy(id)) }
        if let id = Self.argument("--workspace-window") { camp.open(.workspace(id)) }
        BuddyReviewWindow.showIfRequested()
        MoodSheet.showIfRequested()
        #endif
        // Launch time from process start to here (docs/performance.md budget: < 300 ms). Counts only.
        DispatchQueue.main.async {
            Logger(subsystem: "app.belay.mac", category: "perf").notice("ready \(Self.msSinceProcessStart(), privacy: .public) ms after launch")
        }
    }

    /// Opened at login: stay quiet (the notch is there; Base camp opens from the Dock or the menu bar).
    private static var launchedAsLoginItem: Bool {
        NSAppleEventManager.shared().currentAppleEvent?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
    }

    /// `belay://` links (Info.plist registers the scheme): they only navigate, see `DeepLink`.
    func application(_ application: NSApplication, open urls: [URL]) {
        let core = CoreLink.shared
        for url in urls {
            guard let link = DeepLink.parse(url, automationOfRun: { run in core.automationRuns.first { $0.value.contains { $0.id == run } }?.key }) else { continue }
            if link.automationId == nil, link.runId != nil { BaseCampController.shared.show(); BaseCampController.shared.nav.open(.automations) }
            else { BelayNotifier.shared.open(link) }
        }
    }

    /// A click on the Dock icon with no window open brings Base camp back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { BaseCampController.shared.show() }
        return true
    }

    /// With the notch on, Belay keeps running when you close Base camp. With it off there would be nothing left, so it quits.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { !AppSettings.shared.smartNotch }

    #if DEBUG
    /// `--flag value` from the command line (debug launches).
    private static func argument(_ flag: String) -> String? {
        let a = CommandLine.arguments
        guard let i = a.firstIndex(of: flag), i + 1 < a.count else { return nil }
        return a[i + 1]
    }
    #endif

    /// Quitting with work running asks first; Quit stops the turns, then the core (T-19F).
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let work = WorkAwake.shared
        guard let q = AwakeLogic.quitPrompt(names: CoreLink.shared.workingNames, working: work.working + work.queued) else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = q.title
        alert.informativeText = q.detail
        alert.alertStyle = .warning
        alert.addButton(withTitle: q.cancel)   // first = Return = the safe answer
        alert.addButton(withTitle: q.quit)
        guard alert.runModal() == .alertSecondButtonReturn else { return .terminateCancel }
        CoreLink.shared.agentStopAll()
        // Give belayd a moment to cancel the turns cleanly before the core goes (never longer than 2 seconds).
        let started = Date()
        func check() {
            if CoreLink.shared.agentLoad.running == 0 || Date().timeIntervalSince(started) > 2 { NSApp.reply(toApplicationShouldTerminate: true) }
            else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { MainActor.assumeIsolated { check() } } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { MainActor.assumeIsolated { check() } }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) { CoreLink.shared.stop() }

    private static func msSinceProcessStart() -> Int {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return -1 }
        let start = info.kp_proc.p_starttime
        let started = Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000
        return Int((Date().timeIntervalSince1970 - started) * 1000)
    }

    // MARK: menus

    /// A real menu bar, so Edit shortcuts (copy, paste, undo) work in every text field and the app behaves like a Mac app.
    /// Menu items whose key the user can change, so a new shortcut applies at once.
    private var shortcutItems: [ShortcutID: NSMenuItem] = [:]
    func refreshMenuShortcuts() {
        let store = ShortcutStore.shared
        for (id, item) in shortcutItems {
            let c = store.combo(id)
            item.keyEquivalent = c.key
            item.keyEquivalentModifierMask = ShortcutStore.flags(c)
        }
    }

    private func installMainMenu() {
        let main = NSMenu()
        func add(_ title: String, _ items: (NSMenu) -> Void) {
            let item = NSMenuItem(); main.addItem(item)
            let menu = NSMenu(title: title); item.submenu = menu; items(menu)
        }
        func entry(_ menu: NSMenu, _ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) {
            let i = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            if let target { i.target = target }
        }
        add("Belay") { m in
            entry(m, "About Belay", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
            m.addItem(.separator())
            entry(m, "Settings…", #selector(openSettings), ",", target: self); shortcutItems[.settings] = m.items.last
            m.addItem(.separator())
            entry(m, "Hide Belay", #selector(NSApplication.hide(_:)), "h")
            entry(m, "Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option])
            m.addItem(.separator())
            entry(m, "Quit Belay", #selector(NSApplication.terminate(_:)), "q")
        }
        add("File") { m in
            entry(m, "New Workspace", #selector(newWorkspace), "n", target: self); shortcutItems[.newWorkspace] = m.items.last
            m.addItem(.separator())
            entry(m, "Close Window", #selector(NSWindow.performClose(_:)), "w")
        }
        add("Edit") { m in
            entry(m, "Undo", Selector(("undo:")), "z")
            entry(m, "Redo", Selector(("redo:")), "z", [.command, .shift])
            m.addItem(.separator())
            entry(m, "Cut", #selector(NSText.cut(_:)), "x")
            entry(m, "Copy", #selector(NSText.copy(_:)), "c")
            entry(m, "Paste", #selector(NSText.paste(_:)), "v")
            entry(m, "Select All", #selector(NSText.selectAll(_:)), "a")
        }
        add("Window") { m in
            entry(m, "Belay Home", #selector(openBaseCamp), "0", target: self); shortcutItems[.home] = m.items.last
            entry(m, "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")
            entry(m, "Zoom", #selector(NSWindow.performZoom(_:)))
        }
        NSApp.mainMenu = main
        refreshMenuShortcuts()
    }

    /// A small menu bar item beside the clock: open Base camp or the notch from anywhere.
    private func installStatusItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = BeepoMark.menuBarImage()
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Belay", action: #selector(openBaseCamp), keyEquivalent: "").target = self
        menu.addItem(withTitle: AwakeLogic.menuTitles[1], action: #selector(stopAllWork), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: AwakeLogic.menuTitles[2], action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        menu.autoenablesItems = false   // Stop all is switched by menuNeedsUpdate, not by the responder chain
        menu.delegate = self
        item.menu = menu
        statusItem = item
    }

    /// Stop all is greyed unless something runs or waits.
    func menuNeedsUpdate(_ menu: NSMenu) {
        let work = WorkAwake.shared
        menu.items.first(where: { $0.title == AwakeLogic.menuTitles[1] })?.isEnabled = AwakeLogic.stopAllEnabled(working: work.working, queued: work.queued)
    }

    @objc private func stopAllWork() { CoreLink.shared.agentStopAll() }
    @objc private func openNotch() { notch?.open() }
    @objc private func openBaseCamp() { BaseCampController.shared.show() }
    @objc private func openSettings() { BaseCampController.shared.showSettings() }
    @objc private func newWorkspace() { BaseCampController.shared.showNew() }
}

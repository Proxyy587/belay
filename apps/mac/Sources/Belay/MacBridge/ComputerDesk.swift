import AppKit
import Carbon.HIToolbox
import Combine
import SwiftUI

// Computer use, on screen. While an agent holds a Mac lease this shows three things and nothing else: a small bar at the bottom of the
// screen (which window is lent, how long is left, what it just did, Take control and Stop), a pointer ring where it last acted, and, on
// a shortcut, a small chat for asking for something on your Mac in one sentence. belayd decides what may be touched and asks before
// every action; this only shows what it said and sends your stop. Esc ends every lease from anywhere (MacAccess).
//
// UNVERIFIED on screen: the panels were built and compiled but a live lease was not run here (no agent was started on this Mac).

/// Where the summon chat and the stop controls remember your choices.
enum ComputerPrefs {
    private static let summonKey = "computer.summonOn"
    static var summonOn: Bool {
        get { UserDefaults.standard.object(forKey: summonKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: summonKey) }
    }
    static var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
}

/// A global hotkey of its own (⌃⌥Space). The Carbon event handler answers every hotkey the app owns, so this one reads which one fired.
@MainActor
final class SummonHotKey {
    private var ref: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private static var action: (@MainActor () -> Void)?
    static let signature = OSType(0x424C4159)   // 'BLAY'
    static let hotKeyID: UInt32 = 2

    func register(action: @escaping @MainActor () -> Void) -> Bool {
        unregister()
        Self.action = action
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            if id.signature == SummonHotKey.signature, id.id == SummonHotKey.hotKeyID {
                DispatchQueue.main.async { MainActor.assumeIsolated { SummonHotKey.action?() } }
            }
            return noErr
        }, 1, &spec, nil, &handler)
        let id = EventHotKeyID(signature: Self.signature, id: Self.hotKeyID)
        let status = RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &ref)
        if status != noErr { unregister() }
        return status == noErr
    }

    func unregister() {
        if let ref { UnregisterEventHotKey(ref) }
        if let handler { RemoveEventHandler(handler) }
        ref = nil; handler = nil
    }
}

/// A borderless panel that never takes focus from the app you are using, except the chat, which must (you type into it).
final class ComputerPanel: NSPanel {
    var wantsKey = false
    override var canBecomeKey: Bool { wantsKey }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class ComputerDesk: ObservableObject {
    static let shared = ComputerDesk()
    private let core = CoreLink.shared
    private var cancellables = Set<AnyCancellable>()
    private var bar: ComputerPanel?
    private var pointer: ComputerPanel?
    private var chat: ComputerPanel?
    private let hotKey = SummonHotKey()
    private var hotKeyOn = false
    private var fade: Task<Void, Never>?
    @Published private(set) var pointerShown = false
    @Published private(set) var pointerLabel = ""
    @Published private(set) var summonTaken = false

    /// The thread whose lease the bar shows (the first, in a fixed order), and how many more there are.
    var shownThread: String? { core.macLeases.sorted().first }

    func start() {
        core.$macLeases.removeDuplicates().receive(on: RunLoop.main).sink { [weak self] _ in self?.leasesChanged() }.store(in: &cancellables)
        core.$activity.receive(on: RunLoop.main).sink { [weak self] _ in self?.activityChanged() }.store(in: &cancellables)
        applySummon()
    }

    // MARK: summon

    func applySummon() {
        let want = ComputerPrefs.summonOn
        if !want { hotKey.unregister(); hotKeyOn = false; summonTaken = false; return }
        if hotKeyOn { return }
        hotKeyOn = hotKey.register { [weak self] in self?.toggleChat() }
        summonTaken = !hotKeyOn
    }

    func toggleChat() {
        if let chat, chat.isVisible { closeChat(); return }
        showChat()
    }

    func showChat() {
        MacAccess.shared.refresh()
        let p = chat ?? makePanel(size: NSSize(width: 520, height: 160), key: true)
        chat = p
        let host = NSHostingView(rootView: ComputerChat(close: { [weak self] in self?.closeChat() }))
        p.contentView = host
        host.layoutSubtreeIfNeeded()
        let size = NSSize(width: 520, height: max(120, host.fittingSize.height))
        if let s = NSScreen.main {
            let f = s.visibleFrame
            p.setFrame(NSRect(x: f.midX - size.width / 2, y: f.maxY - size.height - f.height * 0.22, width: size.width, height: size.height), display: true)
        }
        p.alphaValue = 0
        p.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        NSAnimationContext.runAnimationGroup { c in c.duration = ComputerPrefs.reduceMotion ? 0 : 0.16; p.animator().alphaValue = 1 }
    }

    func closeChat() {
        guard let p = chat else { return }
        NSAnimationContext.runAnimationGroup({ c in c.duration = ComputerPrefs.reduceMotion ? 0 : 0.12; p.animator().alphaValue = 0 }, completionHandler: { MainActor.assumeIsolated { p.orderOut(nil) } })
    }

    // MARK: the bar and the pointer

    private func leasesChanged() {
        let held = !core.macLeases.isEmpty
        MacAccess.shared.watchEscape(active: held)   // Esc works even when no Base camp window is open
        if held { showBar() } else { hideBar(); hidePointer() }
    }

    private func showBar() {
        let p = bar ?? makePanel(size: NSSize(width: 460, height: 72), key: false)
        bar = p
        if p.contentView == nil { p.contentView = NSHostingView(rootView: ComputerBar()) }
        if let host = p.contentView as? NSHostingView<ComputerBar> {
            host.layoutSubtreeIfNeeded()
            let size = NSSize(width: 460, height: max(56, host.fittingSize.height))
            if let s = NSScreen.main {
                let f = s.visibleFrame
                p.setFrame(NSRect(x: f.midX - size.width / 2, y: f.minY + 28, width: size.width, height: size.height), display: true)
            }
        }
        if !p.isVisible { p.alphaValue = 0; p.orderFrontRegardless() }
        NSAnimationContext.runAnimationGroup { c in c.duration = ComputerPrefs.reduceMotion ? 0 : 0.2; p.animator().alphaValue = 1 }
    }

    private func hideBar() {
        guard let p = bar, p.isVisible else { return }
        NSAnimationContext.runAnimationGroup({ c in c.duration = ComputerPrefs.reduceMotion ? 0 : 0.15; p.animator().alphaValue = 0 }, completionHandler: { MainActor.assumeIsolated { p.orderOut(nil) } })
    }

    private var lastPointerEvent: UUID?

    /// The agent just did something: move the ring to where, if the engine's sentence said where and the window can be found.
    private func activityChanged() {
        guard let thread = shownThread, !core.macLeases.isEmpty else { return }
        let events = ComputerBarModel.events(core.activity[thread] ?? [])
        guard let line = (core.activity[thread] ?? []).last(where: { $0.kind == "computer" && ComputerLogic.action(from: $0.title) != nil }), line.id != lastPointerEvent else { return }
        lastPointerEvent = line.id
        guard !ComputerLogic.isHeld(events), let act = ComputerLogic.action(from: line.title) else { return }
        guard let lease = ComputerLogic.lease(events), let frame = Self.windowFrame(app: lease.app) else { return }
        guard let pt = act.point else { return }   // typing and keys have no place to point at
        let screen = ComputerLogic.clamped(ComputerLogic.screenPoint(pt, window: frame), to: frame)
        movePointer(to: screen, label: act.failed ? "Refused" : Self.verb(act.kind))
    }

    private static func verb(_ k: ComputerLogic.Kind) -> String {
        switch k { case .click: "Click"; case .doubleClick: "Double-click"; case .rightClick: "Right-click"; case .scroll: "Scroll"; case .type: "Type"; case .key: "Key"; case .open: "Open" }
    }

    /// The front-most normal window of an app, in screen points with the top-left origin (`CGWindowList`'s own).
    private static func windowFrame(app: String) -> CGRect? {
        guard !app.isEmpty, let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for w in list where (w[kCGWindowOwnerName as String] as? String) == app && (w[kCGWindowLayer as String] as? Int) == 0 {
            if let b = w[kCGWindowBounds as String] as? [String: Double], let x = b["X"], let y = b["Y"], let wd = b["Width"], let ht = b["Height"], wd > 40, ht > 40 {
                return CGRect(x: x, y: y, width: wd, height: ht)
            }
        }
        return nil
    }

    private func movePointer(to cg: CGPoint, label: String) {
        guard let primary = NSScreen.screens.first else { return }
        let size = NSSize(width: 120, height: 64)
        let appKit = CGPoint(x: cg.x, y: primary.frame.height - cg.y)
        let target = NSRect(x: appKit.x - size.width / 2, y: appKit.y - size.height / 2 + 6, width: size.width, height: size.height)
        let p = pointer ?? makePanel(size: size, key: false)
        p.ignoresMouseEvents = true
        pointerLabel = label
        if pointer == nil {
            pointer = p
            p.contentView = NSHostingView(rootView: PointerRing(desk: self))
            p.setFrame(target, display: false)
            p.alphaValue = 0
        }
        pointerShown = true
        if !p.isVisible { p.orderFrontRegardless() }
        let reduce = ComputerPrefs.reduceMotion
        NSAnimationContext.runAnimationGroup { c in
            c.duration = reduce ? 0 : 0.25
            c.timingFunction = CAMediaTimingFunction(name: .easeOut)
            p.animator().setFrame(target, display: true)
            p.animator().alphaValue = 1
        }
        fade?.cancel()
        fade = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            guard !Task.isCancelled else { return }
            self?.dimPointer()
        }
    }

    private func dimPointer() {
        guard let p = pointer else { return }
        NSAnimationContext.runAnimationGroup({ c in c.duration = ComputerPrefs.reduceMotion ? 0 : 0.3; p.animator().alphaValue = 0 }, completionHandler: { MainActor.assumeIsolated { p.orderOut(nil) } })
        pointerShown = false
    }

    private func hidePointer() {
        fade?.cancel()
        dimPointer()
        lastPointerEvent = nil
    }

    private func makePanel(size: NSSize, key: Bool) -> ComputerPanel {
        let p = ComputerPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.wantsKey = key
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
        p.level = .statusBar
        p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        return p
    }
}

// MARK: - the bar

enum ComputerBarModel {
    static func events(_ lines: [ActivityLine]) -> [ComputerLogic.Event] {
        lines.filter { $0.kind == "computer" }.map { ComputerLogic.Event(title: $0.title, detail: $0.detail, at: $0.at) }
    }
}

/// The small bar while a window is lent. One line says which window and how long is left; one line says what it just did.
struct ComputerBar: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var work = WorkspaceStore.shared

    private var thread: String? { core.macLeases.sorted().first }
    private var events: [ComputerLogic.Event] { ComputerBarModel.events(core.activity[thread ?? ""] ?? []) }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 15)) { ctx in
            let lease = ComputerLogic.lease(events)
            let held = ComputerLogic.isHeld(events)
            let more = max(0, core.macLeases.count - 1)
            HStack(spacing: 12) {
                Circle().fill(held ? Tok.accent : Tok.warning).frame(width: 8, height: 8)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(lease, held: held, more: more)).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                    Text(subtitle(lease, held: held, now: ctx.date)).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.middle)
                }
                Spacer(minLength: 8)
                pill(held ? "Give back" : "Take control", prominent: false) { if let t = thread { core.computerControl(t, take: !held) } }
                    .accessibilityLabel(held ? "Give the Mac back to the agent" : "Take control of the Mac")
                pill("Stop", prominent: true) { core.takeBackMac(nil) }
                    .accessibilityLabel("Stop. Ends every Mac lease")
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.28), radius: 18, y: 6)
            .padding(14)
        }
        .frame(width: 460)
    }

    private func title(_ l: ComputerLogic.Lease?, held: Bool, more: Int) -> String {
        let who = thread.flatMap { work.workspace($0)?.title }
        let app = l?.app.isEmpty == false ? l!.app : "a window"
        var t = held ? "You have control of \(app)" : "\(who ?? "An agent") is using \(app)"
        if more > 0 { t += " (+\(more) more)" }
        return t
    }

    private func subtitle(_ l: ComputerLogic.Lease?, held: Bool, now: Date) -> String {
        if held { return "It cannot act until you give it back. Esc stops it." }
        let last = ComputerLogic.lastLine(events)
        let left = l.map { ComputerLogic.remaining($0, now: now) }
        return [last ?? "Waiting for its first action", left, "Esc stops"].compactMap { $0 }.joined(separator: "  ·  ")
    }

    private func pill(_ title: String, prominent: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(prominent ? BC.frame : Tok.ink)
                .padding(.horizontal, 12).frame(height: 28)
                .background(Capsule().fill(prominent ? Tok.ink : BC.field)).contentShape(Capsule())
        }.buttonStyle(.plain)
    }
}

/// The ring where the agent last acted, with one word under it. It moves once per action and fades after a few seconds: nothing loops.
struct PointerRing: View {
    @ObservedObject var desk: ComputerDesk
    var body: some View {
        VStack(spacing: 4) {
            ZStack {
                Circle().strokeBorder(Tok.accent, lineWidth: 2).frame(width: 30, height: 30)
                Circle().fill(Tok.accent).frame(width: 6, height: 6)
            }
            Text(desk.pointerLabel).font(BC.text(11, .medium)).foregroundStyle(.white)
                .padding(.horizontal, 8).frame(height: 18).background(Capsule().fill(Color.black.opacity(0.7)))
        }
        .frame(width: 120, height: 64)
        .accessibilityHidden(true)
    }
}

// MARK: - the summon chat

/// One sentence in, one task out. Before anything runs it says plainly what is missing (the switch, a permission) and gives the button
/// that fixes it; the permission buttons open the right System Settings pane, and you press them yourself.
struct ComputerChat: View {
    let close: () -> Void
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var access = MacAccess.shared
    @ObservedObject private var work = WorkspaceStore.shared
    @State private var text = ""
    @State private var note: String?
    @FocusState private var focused: Bool

    private var gate: ComputerLogic.Gate {
        ComputerLogic.gate(engineReady: core.state == .ready, reachOn: core.toolReaches["computer"] == true, screen: access.screen, accessibility: access.accessibility)
    }
    private var canSend: Bool { gate == .ready && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Ask for something on your Mac", text: $text, axis: .vertical)
                .textFieldStyle(.plain).font(BC.text(16)).foregroundStyle(Tok.ink).lineLimit(1...4)
                .focused($focused).onSubmit(send).onExitCommand(perform: close)
                .accessibilityLabel("Ask for something on your Mac")
            if let line = ComputerLogic.gateLine(gate) { gateRow(line) }
            else if let note { Text(note).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: 8) {
                Text("It lends one window for 5 minutes and asks before every click. Esc closes this.").font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(2)
                Spacer(minLength: 0)
                BCSendButton(size: 28, enabled: canSend, label: "Start", action: send)
            }
        }
        .padding(16).frame(width: 520)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .shadow(color: .black.opacity(0.32), radius: 24, y: 8)
        .padding(14)
        .onAppear { focused = true; core.loadToolReaches(); access.refresh() }
    }

    private func gateRow(_ line: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text(line).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            switch gate {
            case .reachOff: button("Turn on") { core.setToolReach("computer", on: true) }
            case .needs(let p): button("Grant") { grant(p) }
            default: EmptyView()
            }
        }
    }

    private func button(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 26)
                .background(Capsule().fill(BC.field)).contentShape(Capsule())
        }.buttonStyle(.plain)
    }

    private func grant(_ p: ComputerLogic.Permission) {
        if p == .screen { access.askScreen() } else { access.askAccessibility() }
        access.openSettings(p.pane)
    }

    private func send() {
        guard canSend else { return }
        switch QuickStart.shared.start(text, local: true) {
        case .started: text = ""; close()
        case .noProject: note = "Add a project first. Every task needs a folder to live in."; BaseCampController.shared.showNew(); close()
        case .noBuddy: note = "There is no Crew buddy to hand it to yet."
        case .empty: break
        }
    }
}

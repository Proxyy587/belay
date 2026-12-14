import AppKit
import SwiftUI

// Settings, Your Mac: let an agent use one window of your Mac while you watch. Three things live here: the switch and the summon
// shortcut, the two macOS permissions with a button that opens the right pane, and the list of apps no agent may ever see or touch.
// belayd keeps the rules (a lease per window, a card before every action, password boxes never typed into); this page only shows them.

/// The blocked-app list is the user's own copy of `computer-blocked.json` in Belay's folder; belayd reads it before every action.
@MainActor
final class BlockedAppsStore: ObservableObject {
    static let shared = BlockedAppsStore()
    @Published private(set) var apps: [String] = []
    @Published private(set) var loaded = false
    @Published var note: String?

    private var url: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Belay/computer-blocked.json")
    }

    func load() {
        apps = (try? Data(contentsOf: url)).map(ComputerLogic.decodeBlocked) ?? []
        loaded = FileManager.default.fileExists(atPath: url.path)
    }

    func add(_ name: String) {
        let next = ComputerLogic.adding(name, to: apps)
        if next != apps { save(next) }
    }

    func remove(_ name: String) { save(ComputerLogic.removing(name, from: apps)) }

    private func save(_ list: [String]) {
        note = nil
        guard let data = ComputerLogic.encodeBlocked(list, keeping: try? Data(contentsOf: url)) else { note = "Could not save the list."; return }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            apps = list; loaded = true
        } catch { note = "Could not save the list: \(error.localizedDescription)" }
    }
}

struct ComputerPage: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var access = MacAccess.shared
    @ObservedObject private var blocked = BlockedAppsStore.shared
    @ObservedObject private var work = WorkspaceStore.shared
    @ObservedObject private var desk = ComputerDesk.shared
    @State private var summon = ComputerPrefs.summonOn
    @State private var newApp = ""
    @State private var removing: String?

    private var reachOn: Bool { core.toolReaches["computer"] == true }

    var body: some View {
        SPage(title: "Your Mac", subtitle: "Let an agent use one window of your Mac at a time. It is off until you turn it on, it asks before every click, and Esc takes your Mac back.") {
            SGroup(title: "Control", footer: "An agent sees only the window you lend it, for five minutes. Every click, key and typed word asks first. Password boxes are never typed into.") {
                SToggle(title: "Let agents use my Mac", detail: "Off, no agent can even list your windows.", isOn: Binding(get: { reachOn }, set: { core.setToolReach("computer", on: $0) }))
                SToggle(title: "Summon a small chat with \(ComputerLogic.summonLabel)", detail: desk.summonTaken ? "Another app already uses \(ComputerLogic.summonLabel), so the shortcut is off." : "Ask for something on your Mac in one sentence, from any app.",
                        isOn: Binding(get: { summon }, set: { summon = $0; ComputerPrefs.summonOn = $0; desk.applySummon() }))
                SButton(title: "Ask something now", detail: nil, label: "Open the chat") { desk.showChat() }
            }
            SGroup(title: "Permissions", footer: "Belay only reads whether these are on. You turn them on in System Settings, then come back here. If the agent still can't see the window, quit and reopen Belay once.") {
                ForEach(ComputerLogic.Permission.allCases, id: \.rawValue) { p in
                    let on = p == .screen ? access.screen : access.accessibility
                    SRow(title: p.title, detail: ComputerLogic.permissionLine(p, on: on)) {
                        if on { Image(systemName: "checkmark.circle.fill").foregroundStyle(Tok.live).accessibilityLabel("On") }
                        else { chip("Grant") { if p == .screen { access.askScreen() } else { access.askAccessibility() }; access.openSettings(p.pane) } }
                    }
                }
            }
            SGroup(title: "Lent right now", footer: "Take control stops the agent from acting until you hand the Mac back. Stop ends the lease.") {
                if core.macLeases.isEmpty {
                    Text("No window is lent. When an agent asks for one, you will see it here and in a bar at the bottom of the screen.")
                        .font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(core.macLeases.sorted(), id: \.self) { t in leaseRow(t) }
            }
            SGroup(title: "Never touched", footer: "An app on this list never appears in a window list and is never opened or clicked, whatever you answer. Names match ignoring case.") {
                if !blocked.loaded {
                    Text("The list is made the first time an agent asks to use your Mac.").font(BC.text(12.5)).foregroundStyle(Tok.ink3)
                        .padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(blocked.apps, id: \.self) { a in
                    SRow(title: a, detail: ComputerLogic.isSensitive(a) ? "Kept blocked by default" : nil) {
                        chip("Remove") { ComputerLogic.isSensitive(a) ? (removing = a) : blocked.remove(a) }.accessibilityLabel("Remove \(a) from the list")
                    }
                }
                SRow(title: "Add an app") {
                    HStack(spacing: 8) {
                        TextField("App name", text: $newApp).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 180, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                            .onSubmit(addApp).accessibilityLabel("App name to block")
                        chip("Add", action: addApp).disabled(ComputerLogic.normalise(newApp) == nil).opacity(ComputerLogic.normalise(newApp) == nil ? 0.5 : 1)
                    }
                }
                if let n = blocked.note { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.horizontal, 16).padding(.bottom, 12) }
            }
        }
        .onAppear { access.refresh(); blocked.load(); core.loadToolReaches() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in access.refresh() }
        .confirmationDialog("Let agents use \(removing ?? "this app")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Remove from the list", role: .destructive) { if let r = removing { blocked.remove(r) }; removing = nil }
            Button("Keep it blocked", role: .cancel) { removing = nil }
        } message: { Text("It holds passwords, money, terminals or Belay itself. An agent could then ask to see it. You would still be asked each time.") }
    }

    private func addApp() { blocked.add(newApp); newApp = "" }

    private func leaseRow(_ t: String) -> some View {
        let events = ComputerBarModel.events(core.activity[t] ?? [])
        let lease = ComputerLogic.lease(events)
        let held = ComputerLogic.isHeld(events)
        return SRow(title: "\(lease?.app.isEmpty == false ? lease!.app : "A window")", detail: "\(work.workspace(t)?.title ?? "An agent")" + (lease.map { " · \(ComputerLogic.remaining($0, now: Date()))" } ?? "") + (held ? " · you have control" : "")) {
            HStack(spacing: 8) {
                chip(held ? "Give back" : "Take control") { core.computerControl(t, take: !held) }
                chip("Stop") { core.takeBackMac(t) }
            }
        }
    }

    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(BCHoverButtonStyle())
    }
}

import SwiftUI
import AppKit

// The three pills under a prompt: which agent, which model, which mode. Everything offered comes from what each agent said when asked
// (Settings → Agents): its own model list and its own modes, passed through. Nothing is invented, and an agent that is not installed
// or not signed in is not offered.

/// What one conversation runs on. `model` and `mode` are the agent's own ids; nil leaves the agent's default.
struct AgentPick: Equatable {
    var engine: String
    var model: String? = nil
    var mode: String? = nil

    /// The agents Belay can hold a conversation with today: Claude Code (its own stream protocol) and OpenCode (ACP).
    static let chatEngines = ["claude", "opencode"]
    var canChat: Bool { Self.chatEngines.contains(engine) }
}

@MainActor
final class AgentPrefs: ObservableObject {
    static let shared = AgentPrefs()
    /// Bumped on every change, so views that read a pick refresh.
    @Published private(set) var revision = 0
    private var threads: [String: AgentPick] = [:]
    private let store = UserDefaults.standard

    /// The agents that can chat now: installed, and not known to be signed out.
    var usable: [EngineRowDTO] {
        CoreLink.shared.engines.filter { $0.status.installed && AgentPick.chatEngines.contains($0.id) && $0.status.auth != "signed-out" }
    }

    /// What this conversation runs on (nil thread: the next new workspace). nil when no agent can chat.
    func resolved(thread: String?) -> AgentPick? {
        let ids = usable.map(\.id)
        var pick = thread.flatMap { threads[$0] }
        if pick == nil {
            let engine = store.string(forKey: "agent.engine") ?? ""
            let fallback: String? = ids.contains("claude") ? "claude" : ids.first
            let chosen: String? = ids.contains(engine) ? engine : fallback
            guard let chosen else { return nil }
            pick = AgentPick(engine: chosen, model: store.string(forKey: "agent.model.\(chosen)"), mode: store.string(forKey: "agent.mode.\(chosen)"))
        }
        guard var p = pick, ids.contains(p.engine) || thread == nil else { return pick }
        if p.mode == "default" { p.mode = "manual" }   // Claude Code reports its ask-first mode as "default"
        return p
    }

    func set(_ pick: AgentPick, thread: String?) {
        if let thread { threads[thread] = pick }
        store.set(pick.engine, forKey: "agent.engine")
        store.set(pick.model, forKey: "agent.model.\(pick.engine)")
        store.set(pick.mode, forKey: "agent.mode.\(pick.engine)")
        revision += 1
    }

    /// A new workspace starts on what the box showed.
    func adopt(_ pick: AgentPick, thread: String) { threads[thread] = pick }
}

struct AgentPickerBar: View {
    /// The conversation's key (the workspace's id); nil in the new-workspace box.
    let thread: String?
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        Group {
            if let pick = prefs.resolved(thread: thread) {
                HStack(spacing: 6) {
                    agentPill(pick)
                    modelPill(pick)
                    modePill(pick)
                }
            } else {
                Text(core.state == .ready ? "No agent installed" : "Engine not running").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 4).accessibilityLabel(core.state == .ready ? "No agent installed" : "Belay's engine isn't running")
            }
        }
        .onAppear { for r in prefs.usable where core.insights[r.id] == nil { core.loadInsight(r.id) } }
    }

    private func agentPill(_ pick: AgentPick) -> some View {
        BCPill(symbol: "terminal", title: core.engines.first { $0.id == pick.engine }?.status.name ?? pick.engine,
               items: prefs.usable.map { BCMenuItem(id: $0.id, title: $0.status.name, symbol: "terminal", detail: $0.status.plan.map(bcSentence), checked: $0.id == pick.engine) }, openUp: true) { id in
            prefs.set(AgentPick(engine: id, model: UserDefaults.standard.string(forKey: "agent.model.\(id)"), mode: UserDefaults.standard.string(forKey: "agent.mode.\(id)")), thread: thread)
            if core.insights[id] == nil { core.loadInsight(id) }
        }
    }

    private func modelPill(_ pick: AgentPick) -> some View {
        let models = core.insights[pick.engine]?.models.items ?? []
        let isDefault = pick.model == nil || pick.model == "default"
        let current = models.first { $0.id == pick.model }?.name ?? (isDefault ? "Default" : (pick.model ?? "Default"))
        var items = [BCMenuItem(id: "__default", title: "Default", detail: "the agent's own choice", checked: isDefault)]
        items += models.filter { $0.id != "default" }.map { BCMenuItem(id: $0.id, title: $0.name, checked: $0.id == pick.model) }
        return BCPill(symbol: "cpu", title: current, items: items, openUp: true) { id in
            var p = pick
            p.model = (id == "__default") ? nil : id
            prefs.set(p, thread: thread)
        }
    }

    private func modePill(_ pick: AgentPick) -> some View {
        let modes = core.insights[pick.engine]?.modes ?? []
        let currentId = pick.mode ?? modes.first?.id
        let current = modes.first { $0.id == currentId }?.name ?? "Mode"
        return BCPill(symbol: Self.symbol(for: currentId), title: current,
                      items: modes.map { BCMenuItem(id: $0.id, title: $0.name, symbol: Self.symbol(for: $0.id), checked: $0.id == currentId) }, openUp: true) { id in
            guard let m = modes.first(where: { $0.id == id }) else { return }
            // Running without asking is the user's decision, made knowingly, every time it is chosen.
            if id == "bypassPermissions" && !Self.confirmFullAccess(agent: core.engines.first { $0.id == pick.engine }?.status.name ?? "The agent") { return }
            var p = pick
            p.mode = m.id
            prefs.set(p, thread: thread)
        }
    }

    private static func symbol(for mode: String?) -> String {
        switch mode {
        case "manual", "untrusted", "default": "hand.raised"
        case "acceptEdits", "on-request": "square.and.pencil"
        case "plan": "map"
        case "auto": "checkmark.shield"
        case "dontAsk": "nosign"
        case "bypassPermissions", "full": "bolt"
        case "build": "hammer"
        default: "slider.horizontal.3"
        }
    }

    private static func confirmFullAccess(agent: String) -> Bool {
        let a = NSAlert()
        a.alertStyle = .warning
        a.messageText = "Let \(agent) run without asking?"
        a.informativeText = "It will run commands and edit files without asking you first. Use this only in a project you can restore."
        a.addButton(withTitle: "Use Full access")
        a.addButton(withTitle: "Cancel")
        return a.runModal() == .alertFirstButtonReturn
    }
}

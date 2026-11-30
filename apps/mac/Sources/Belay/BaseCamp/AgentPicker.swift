import SwiftUI
import AppKit

// What sits under a prompt: a model picker, an effort meter (when the model has levels) and a mode pill. Everything offered comes from what each agent said when asked
// (Settings → Agents), or what you told Belay about an agent of your own. Nothing is invented, and an agent that is not installed or
// not signed in is not offered. Which agent answers is chosen once in Settings → Agents, not in the box: the model list is that agent's, and the box keeps its room.

/// What one conversation runs on. `model`, `mode` and `effort` are the agent's own ids; nil leaves the agent's default.
struct AgentPick: Equatable, Codable {
    var engine: String
    var model: String? = nil
    var mode: String? = nil
    var effort: String? = nil

    /// Agents Belay can hold a conversation with: Claude Code (its own stream protocol), OpenCode (ACP), and any ACP agent you added.
    static let chatEngines = ["claude", "opencode"]
    var canChat: Bool { Self.chatEngines.contains(engine) || engine.hasPrefix("x-") }
}

/// One agent you can chat with, with what it offers.
struct AgentChoice: Identifiable, Equatable {
    let id: String
    let name: String
    let plan: String?
    let models: [ModelOptionDTO]
    let modes: [ModeOptionDTO]
    let custom: Bool
}

@MainActor
final class AgentPrefs: ObservableObject {
    static let shared = AgentPrefs()
    /// Bumped on every change, so views that read a pick refresh.
    @Published private(set) var revision = 0
    private var threads: [String: AgentPick]
    private let store = UserDefaults.standard
    private static let maxThreads = 200

    init() {
        if let data = UserDefaults.standard.data(forKey: "agent.threads"), let t = try? JSONDecoder().decode([String: AgentPick].self, from: data) { threads = t } else { threads = [:] }
    }

    /// The agents that can chat now: installed and not known to be signed out, then the ones you added.
    var usable: [AgentChoice] {
        let core = CoreLink.shared
        let builtin: [AgentChoice] = core.engines.filter { $0.status.installed && AgentPick.chatEngines.contains($0.id) && $0.status.auth != "signed-out" }.map {
            AgentChoice(id: $0.id, name: $0.status.name, plan: $0.status.plan, models: core.insights[$0.id]?.models.items ?? [], modes: core.insights[$0.id]?.modes ?? [], custom: false)
        }
        let mine: [AgentChoice] = core.customAgents.map { a in
            AgentChoice(id: a.id, name: a.name, plan: nil,
                        models: a.models.map { ModelOptionDTO(id: $0.id, name: $0.name, provider: nil, efforts: []) },
                        modes: a.modes.map { ModeOptionDTO(id: $0.id, name: $0.name, detail: "", flag: nil, verified: false) }, custom: true)
        }
        return builtin + mine
    }

    /// The agent new chats use (Settings → Agents). Threads already started keep theirs.
    func setDefaultAgent(_ id: String) {
        store.set(id, forKey: "agent.engine")
        revision += 1
    }
    var defaultAgent: String? { resolved(thread: nil)?.engine }

    func choice(_ id: String) -> AgentChoice? { usable.first { $0.id == id } }

    /// What this conversation runs on (nil thread: the next new workspace). nil when no agent can chat.
    func resolved(thread: String?) -> AgentPick? {
        let ids = usable.map(\.id)
        var pick = thread.flatMap { threads[$0] }
        if pick == nil || (thread != nil && !(ids.contains(pick!.engine)) && !ids.isEmpty) {
            let engine = store.string(forKey: "agent.engine") ?? ""
            let fallback: String? = ids.contains("claude") ? "claude" : ids.first
            let chosen: String? = ids.contains(engine) ? engine : fallback
            guard let chosen else { return pick }
            pick = AgentPick(engine: chosen, model: store.string(forKey: "agent.model.\(chosen)"), mode: store.string(forKey: "agent.mode.\(chosen)"), effort: store.string(forKey: "agent.effort.\(chosen)"))
        }
        guard var p = pick else { return nil }
        if p.mode == "default" { p.mode = "manual" }   // Claude Code reports its ask-first mode as "default"
        return p
    }

    func set(_ pick: AgentPick, thread: String?) {
        if let thread { threads[thread] = pick; trim(); persistThreads() }
        store.set(pick.engine, forKey: "agent.engine")
        store.set(pick.model, forKey: "agent.model.\(pick.engine)")
        store.set(pick.mode, forKey: "agent.mode.\(pick.engine)")
        store.set(pick.effort, forKey: "agent.effort.\(pick.engine)")
        if let m = pick.model { remember(m, engine: pick.engine) }
        revision += 1
    }

    /// A new workspace starts on what the box showed.
    func adopt(_ pick: AgentPick, thread: String) { threads[thread] = pick; trim(); persistThreads() }

    /// The models you used last for this agent, newest first. The picker shows them before its own ranking.
    func recent(_ engine: String) -> [String] { store.stringArray(forKey: "agent.recent.\(engine)") ?? [] }
    private func remember(_ model: String, engine: String) {
        var r = recent(engine).filter { $0 != model }
        r.insert(model, at: 0)
        store.set(Array(r.prefix(5)), forKey: "agent.recent.\(engine)")
    }

    private func trim() { if threads.count > Self.maxThreads { for k in threads.keys.sorted().prefix(threads.count - Self.maxThreads) { threads[k] = nil } } }
    private func persistThreads() { if let d = try? JSONEncoder().encode(threads) { store.set(d, forKey: "agent.threads") } }
}

/// The model's name as the box shows it, and the effort after a dot.
enum AgentPickText {
    /// "opencode/claude-opus-5-5" reads as "claude-opus-5-5": the provider is shown beside it, not in it.
    static func name(_ s: String) -> String {
        guard let slash = s.lastIndex(of: "/") else { return s }
        return String(s[s.index(after: slash)...])
    }

    static func label(model: ModelOptionDTO?, pick: AgentPick) -> String {
        let isDefault = pick.model == nil || pick.model == "default"
        var name = isDefault ? "Default" : name(model?.name ?? pick.model ?? "Default")
        if name.count > 24 { name = String(name.prefix(23)) + "…" }
        if let e = pick.effort, model?.efforts.contains(e) == true { name += " · " + e.prefix(1).uppercased() + e.dropFirst() }
        return name
    }
}

struct AgentPickerBar: View {
    /// The conversation's key (a workspace's id, or a buddy's); nil in the new-workspace box.
    let thread: String?
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        Group {
            if let pick = prefs.resolved(thread: thread), prefs.choice(pick.engine) != nil {
                HStack(spacing: 6) {
                    ModelPill(thread: thread, pick: pick)
                    effortMeter(pick)
                    modePill(pick)
                }
            } else {
                Text(core.state == .ready ? "No agent installed" : "Engine not running").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 4).accessibilityLabel(core.state == .ready ? "No agent installed" : "Belay's engine isn't running")
            }
        }
        .onAppear { for c in prefs.usable where !c.custom && core.insights[c.id] == nil { core.loadInsight(c.id) } }
    }

    @ViewBuilder private func effortMeter(_ pick: AgentPick) -> some View {
        let model = prefs.choice(pick.engine)?.models.first { $0.id == (pick.model ?? "default") }
        if let efforts = model?.efforts, !efforts.isEmpty {
            EffortMeter(levels: efforts, level: pick.effort) { level in
                var p = pick
                p.effort = level
                prefs.set(p, thread: thread)
            }
        }
    }

    private func modePill(_ pick: AgentPick) -> some View {
        let modes = prefs.choice(pick.engine)?.modes ?? []
        let currentId = pick.mode ?? modes.first?.id
        let current = modes.first { $0.id == currentId }?.name ?? "Mode"
        return BCPill(symbol: Self.symbol(for: currentId), title: current,
                      items: modes.map { BCMenuItem(id: $0.id, title: $0.name, symbol: Self.symbol(for: $0.id), checked: $0.id == currentId) }, openUp: true) { id in
            guard let m = modes.first(where: { $0.id == id }) else { return }
            // Running without asking is the user's decision, made knowingly, every time it is chosen.
            if id == "bypassPermissions" && !Self.confirmFullAccess(agent: prefs.choice(pick.engine)?.name ?? "The agent") { return }
            var p = pick
            p.mode = m.id
            prefs.set(p, thread: thread)
        }
        .help("How much it may do without asking")
        .opacity(modes.isEmpty ? 0 : 1).frame(width: modes.isEmpty ? 0 : nil)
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

/// One pill for agent, model and effort. Its menu lists each agent's few best models, then "Show all"; the agent is a heading, not a
/// pill of its own, so the box has room for the words you type.
private struct ModelPill: View {
    let thread: String?
    let pick: AgentPick
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var hover = false
    /// True while this pill's menu is the one open, so the list can fill in when an agent's models arrive.
    @State private var showing = false
    /// Agents whose whole list is showing.
    @State private var expanded: Set<String> = []

    private var choice: AgentChoice? { prefs.choice(pick.engine) }
    private var model: ModelOptionDTO? { choice?.models.first { $0.id == (pick.model ?? "default") } }

    var body: some View {
        Button { expanded = []; open() } label: {
            HStack(spacing: 6) {
                Image(systemName: "cpu").font(.system(size: 12))
                Text(AgentPickText.label(model: model, pick: pick)).font(BC.text(12, .medium)).lineLimit(1).fixedSize()
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : BC.hover))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .bcAnchor($frame)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .onChange(of: host.presented == nil) { _, closed in if closed { showing = false } }
        .onChange(of: core.insights) { _, _ in if showing { open() } }
        .onChange(of: core.insightLoading) { _, _ in if showing { open() } }
        .help("\(choice?.name ?? "Agent"): choose the model" + (choice?.plan.map { " (\(bcSentence($0)) plan)" } ?? ""))
        .accessibilityLabel("Model: \(AgentPickText.label(model: model, pick: pick)), \(choice?.name ?? "")").accessibilityHint("Opens a list of models")
        #if DEBUG
        .onAppear {
            // `--demo-models` and `--demo-models-all`: open this menu by itself, to look at it without clicking.
            let a = CommandLine.arguments
            guard a.contains("--demo-models") || a.contains("--demo-models-all") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 9) {
                if a.contains("--demo-models-all") { expanded = Set(prefs.usable.map(\.id)) }
                open()
            }
        }
        #endif
    }

    private func open() {
        for a in prefs.usable where !a.custom && a.models.isEmpty { CoreLink.shared.loadInsight(a.id) }   // asks once; the core keeps the answer
        let items = menu()
        showing = true
        host.show(anchor: frame, items: items, trailing: true, minWidth: 290) { id in handle(id) }
    }

    /// The active agent's models only: Default, its five best (your recent ones first), then "Show all". Other agents live in Settings.
    private func menu() -> [BCMenuItem] {
        guard let a = choice else { return [] }
        var items: [BCMenuItem] = [BCMenuItem(id: "h|agent", title: a.name + (a.plan.map { " · " + bcSentence($0) } ?? ""), header: true)]
        let isDefault = pick.model == nil || pick.model == "default"
        items.append(BCMenuItem(id: "m|", title: "Default", detail: "the agent's own choice", checked: isDefault))
        let all = a.models.filter { $0.id != "default" }
        let ranked = ModelRanking.featured(all.map { ModelRanking.Item(id: $0.id, name: $0.name, hasProvider: $0.provider != nil || $0.id.contains("/")) }, recent: prefs.recent(a.id), limit: 5)
        let open = expanded.contains(a.id)
        let shown: [ModelOptionDTO] = open ? all : ranked.compactMap { r in all.first { $0.id == r.id } }
        for m in shown {
            items.append(BCMenuItem(id: "m|\(m.id)", title: AgentPickText.name(m.name), detail: m.provider.map(AgentsLogic.providerName), checked: pick.model == m.id))
        }
        if all.count > shown.count {
            items.append(BCMenuItem(id: "more", title: "Show all \(all.count) models", symbol: "chevron.down", keepsOpen: true))
        } else if open, all.count > 5 {
            items.append(BCMenuItem(id: "less", title: "Show fewer", symbol: "chevron.up", keepsOpen: true))
        }
        if all.isEmpty { items.append(BCMenuItem(id: "h|none", title: CoreLink.shared.insightLoading.contains(a.id) ? "Loading its models…" : "This agent listed no models", header: true)) }
        items.append(.line)
        items.append(BCMenuItem(id: "settings", title: "Change agent in Settings…", symbol: "gearshape"))
        return items
    }

    private func handle(_ id: String) {
        let parts = id.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        switch parts.first {
        case "more": expanded.insert(pick.engine); open()
        case "less": expanded.remove(pick.engine); open()
        case "settings":
            let camp = BaseCampController.shared
            camp.nav.settingsSection = .agents
            camp.nav.agentId = nil
            camp.showSettings()
        case "m":
            var p = pick
            p.model = parts.count > 1 && !parts[1].isEmpty ? parts[1] : nil
            // Effort belongs to a model: keep it only if the new one lists it.
            let next = choice?.models.first { $0.id == (p.model ?? "default") }
            if let e = p.effort, next?.efforts.contains(e) != true { p.effort = nil }
            prefs.set(p, thread: thread)
        default: break
        }
    }
}


/// Effort as a short row of rising bars, like a signal meter: the more bars lit, the harder it thinks. Press a bar to set that level,
/// the lit one again to go back to the agent's own default. Shown only for a model that lists levels.
struct EffortMeter: View {
    let levels: [String]
    let level: String?
    let set: (String?) -> Void
    @State private var hover = false

    private var index: Int? { level.flatMap { levels.firstIndex(of: $0) } }
    private func name(_ l: String) -> String { bcSentence(l == "xhigh" ? "extra high" : l) }

    var body: some View {
        HStack(alignment: .bottom, spacing: 3) {
            ForEach(Array(levels.enumerated()), id: \.offset) { i, l in
                let lit = index.map { i <= $0 } ?? false
                Button { set(index == i ? nil : l) } label: {
                    RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                        .fill(lit ? Tok.ink : Tok.ink.opacity(0.22))
                        .frame(width: 4, height: 6 + CGFloat(i) * 3)
                        .frame(width: 8, height: 22, alignment: .bottom).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Effort \(name(l))").accessibilityAddTraits(index == i ? .isSelected : [])
            }
        }
        .padding(.horizontal, 8).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : BC.hover))
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .bcTip("Effort: " + (level.map(name) ?? "the agent's default"), edge: .bottom)
        .accessibilityElement(children: .contain).accessibilityLabel("Effort")
    }
}

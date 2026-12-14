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
    /// Which login of the agent answers (an `accounts` id). nil: the agent's default account.
    var account: String? = nil

    /// Agents Belay can hold a conversation with: Claude Code (its own stream protocol), Codex (its app-server RPC), the agents that speak ACP
    /// (OpenCode, Gemini CLI, Cursor, Copilot, Grok Build, Antigravity), and any ACP agent you added. Amp has no ACP mode, so it is not here.
    static let chatEngines = ["claude", "codex", "opencode", "gemini", "cursor", "copilot", "grok", "antigravity"]
    var canChat: Bool { Self.chatEngines.contains(engine) || engine.hasPrefix("x-") || engine.hasPrefix("p-") }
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
        // A thread that carried on with another agent shows that agent in its box, on that agent's own saved model (B-092).
        CoreLink.shared.onAgentSwitched = { [weak self] thread, engine in
            guard let self else { return }
            let d = UserDefaults.standard
            self.setForChatOnly(AgentPick(engine: engine, model: d.string(forKey: "agent.model.\(engine)"), mode: d.string(forKey: "agent.mode.\(engine)"), effort: d.string(forKey: "agent.effort.\(engine)")), thread: thread)
        }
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
        // Models reached by address: Belay runs the conversation itself, with its own file tools and Belay's tools.
        let byAddress: [AgentChoice] = core.providers.filter { !$0.models.isEmpty }.map { p in
            AgentChoice(id: p.id, name: p.name, plan: nil,
                        models: p.models.map { ModelOptionDTO(id: $0, name: $0, provider: nil, efforts: []) },
                        modes: [ModeOptionDTO(id: "ask", name: "Ask first", detail: "Asks before writing a file.", flag: nil, verified: true),
                                ModeOptionDTO(id: "auto-edit", name: "Auto-accept edits", detail: "Writes files in the workspace without asking. Tools that reach outside still ask.", flag: nil, verified: true),
                                ModeOptionDTO(id: "read", name: "Read only", detail: "Reads and answers; writes nothing.", flag: nil, verified: true)], custom: true)
        }
        return builtin + mine + byAddress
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
            var engine = store.string(forKey: "agent.engine") ?? ""
            #if DEBUG
            // `--demo-engine claude`: look at another agent's box without changing the saved choice.
            let a = CommandLine.arguments
            if let i = a.firstIndex(of: "--demo-engine"), i + 1 < a.count { engine = a[i + 1] }
            #endif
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

    /// Only this chat takes the pick: the saved defaults for new chats stay as they are.
    func setForChatOnly(_ pick: AgentPick, thread: String) {
        threads[thread] = pick; trim(); persistThreads()
        if let m = pick.model { remember(m, engine: pick.engine) }
        revision += 1
    }

    /// This chat, every other buddy chat already on the same agent (their model and effort), and new chats.
    func setForAllBuddies(_ pick: AgentPick, thread: String?, buddyKeys: [String]) {
        set(pick, thread: thread)
        for k in buddyKeys where k != thread {
            if var t = threads[k], t.engine == pick.engine { t.model = pick.model; t.effort = pick.effort; threads[k] = t }
        }
        persistThreads()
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

    /// Starred models, per agent. They sit at the top of its list.
    func favorites(_ engine: String) -> [String] { store.stringArray(forKey: "agent.fav.\(engine)") ?? [] }
    func toggleFavorite(_ model: String, engine: String) {
        var f = favorites(engine)
        if let i = f.firstIndex(of: model) { f.remove(at: i) } else { f.append(model) }
        store.set(f, forKey: "agent.fav.\(engine)")
        revision += 1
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
        return name
    }

    /// "High", "Extra high": the effort in words, when the model has levels and one is chosen.
    static func effortName(_ e: String) -> String { bcSentence(e == "xhigh" ? "extra high" : e) }
    static func effortLabel(model: ModelOptionDTO?, pick: AgentPick) -> String? {
        guard let e = pick.effort, model?.efforts.contains(e) == true else { return nil }
        return effortName(e)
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
                    modePill(pick)
                }
            } else {
                Text(core.state == .ready ? "No agent installed" : "Engine not running").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 4).accessibilityLabel(core.state == .ready ? "No agent installed" : "Belay's engine isn't running")
            }
        }
        .onAppear { for c in prefs.usable where !c.custom && core.insights[c.id] == nil { core.loadInsight(c.id) } }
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
        .fixedSize()   // never squeezed to "B…" beside the model pill: the mode names are short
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

/// The pill under the prompt: the model's name, the effort in grey beside it, a chevron. It opens `ModelPanel`.
struct ModelPill: View {
    let thread: String?
    let pick: AgentPick
    @ObservedObject private var prefs = AgentPrefs.shared
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var hover = false

    private var choice: AgentChoice? { prefs.choice(pick.engine) }
    private var model: ModelOptionDTO? { choice?.models.first { $0.id == (pick.model ?? "default") } }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Text(AgentPickText.label(model: model, pick: pick)).font(BC.text(12, .medium)).lineLimit(1).fixedSize()
                if let e = AgentPickText.effortLabel(model: model, pick: pick) { Text(e).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).fixedSize() }
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : BC.hover))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .bcAnchor($frame)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help("\(choice?.name ?? "Agent"): model and effort" + (choice?.plan.map { " (\(bcSentence($0)) plan)" } ?? ""))
        .accessibilityLabel("Model: \(AgentPickText.label(model: model, pick: pick))" + (AgentPickText.effortLabel(model: model, pick: pick).map { ", effort \($0)" } ?? "")).accessibilityHint("Opens the model list")
        #if DEBUG
        .onAppear {
            // `--demo-models`: open the panel by itself, to look at it without clicking.
            guard CommandLine.arguments.contains("--demo-models") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 9) { open() }
        }
        #endif
    }

    private func open() {
        for a in prefs.usable where !a.custom && a.models.isEmpty { CoreLink.shared.loadInsight(a.id) }
        CoreLink.shared.loadAccounts()
        host.showPanel(anchor: frame, width: 300, trailing: true) { [thread, host] in
            AnyView(ModelPanel(thread: thread, dismiss: { host.dismiss() }))
        }
    }
}

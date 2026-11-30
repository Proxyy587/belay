import SwiftUI

// Settings → Agents: every coding agent on this Mac. Installed ones are normal rows with their plan and usage; the ones that are not
// installed are dimmed with only their install actions. Pick an installed agent for its detail: plan usage, models, modes.
// Everything is asked of the agent's own CLI by belayd (docs/agent-integration.md §8); nothing here is invented.

extension AgentsLogic {
    /// The line under an agent's name: plan and sign-in, then its version.
    static func state(_ s: EngineStatusDTO) -> String {
        guard s.installed else { return "Not installed" }
        var parts: [String] = []
        switch s.auth {
        case "signed-in": parts.append([s.plan.map(sentence), "signed in"].compactMap { $0 }.joined(separator: " · "))
        case "signed-out": parts.append("Not signed in")
        default: break
        }
        if let v = shortVersion(s.version) { parts.append(v) }
        return parts.isEmpty ? "Installed" : parts.joined(separator: " · ")
    }

    /// The model list grouped by who serves it, in the order the agent gave them. One group with no provider keeps its own order.
    static func grouped(_ items: [ModelOptionDTO]) -> [(provider: String?, items: [ModelOptionDTO])] {
        var order: [String?] = []
        var buckets: [String?: [ModelOptionDTO]] = [:]
        for m in items {
            if buckets[m.provider] == nil { order.append(m.provider) }
            buckets[m.provider, default: []].append(m)
        }
        return order.map { ($0, buckets[$0] ?? []) }
    }
}

/// A usage bar: a capsule track and a fill that turns warning, then danger, as the window fills.
struct BCMeter: View {
    let percent: Double?
    var width: CGFloat = 140
    private var tint: Color {
        switch AgentsLogic.level(percent) { case 2: Tok.danger; case 1: Tok.warning; default: Tok.accent }
    }
    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(BC.selected)
            if let p = percent { Capsule().fill(tint).frame(width: max(4, width * min(1, p / 100))) }
        }
        .frame(width: width, height: 4)
        .accessibilityHidden(true)
    }
}

@MainActor private func chip(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
        Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 26)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
    }.buttonStyle(.plain)
}

struct AgentsPage: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var accounts: AIAccounts

    var body: some View {
        Group {
            if let id = nav.agentId, let row = accounts.engines.first(where: { $0.id == id }), row.status.installed {
                AgentDetail(row: row, accounts: accounts)
            } else {
                list
            }
        }
        .onAppear { askInstalled() }
        .onChange(of: accounts.engines.map { $0.status.installed }) { _, _ in askInstalled() }
    }

    /// Ask each installed agent once, so the list can show plan usage without opening anything.
    private func askInstalled() {
        for r in accounts.engines where r.status.installed && accounts.insights[r.id] == nil { accounts.loadInsight(r.id) }
    }

    private var list: some View {
        let installed = accounts.engines.filter { $0.status.installed }
        let missing = accounts.engines.filter { !$0.status.installed }
        return SPage(title: "Agents", subtitle: "The coding agents on this Mac. Belay asks each one itself, so what you see here is what it says.") {
            if accounts.state != .ready {
                SGroup {
                    SRow(title: "Belay's engine isn't running", detail: accounts.startFailure ?? "Agents can't be checked until it is.") {
                        chip("Retry") { accounts.retryCore() }
                    }
                }
            } else if accounts.engines.isEmpty {
                SGroup { SRow(title: "Checking…") { ProgressView().controlSize(.small) } }
            } else {
                ChatAgentGroup()
                if !installed.isEmpty {
                    SGroup(title: "Installed") {
                        ForEach(installed) { r in AgentRowButton(row: r, insight: accounts.insights[r.id]) { withAnimation(Tok.hover) { nav.agentId = r.id } } }
                    }
                }
                CustomAgentsGroup()
                if !missing.isEmpty {
                    SGroup(title: "Not installed") { ForEach(missing) { r in MissingAgentRow(row: r) } }
                }
            }
        }
    }
}

/// An installed agent in the list: name, plan and version, how full its first usage window is, and a chevron.
private struct AgentRowButton: View {
    let row: EngineRowDTO
    let insight: EngineInsightDTO?
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        let s = row.status
        let window = insight?.usage.state == "ok" ? insight?.usage.windows.first : nil
        Button(action: action) {
            SRow(title: s.name, detail: AgentsLogic.state(s)) {
                HStack(spacing: 12) {
                    if s.auth == "signed-out" { Text("Sign in").font(BC.text(12)).foregroundStyle(Tok.warning) }
                    if let window {
                        Text(window.label).font(BC.text(12)).foregroundStyle(Tok.ink3)
                        BCMeter(percent: window.percent, width: 64)
                        Text(AgentsLogic.percent(window.percent)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 38, alignment: .trailing)
                    }
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink3)
                }
            }
            .background(hover ? BC.hover : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("\(s.name), \(AgentsLogic.state(s))")
    }
}

/// An agent that is not installed: dimmed, with only what it takes to install it.
private struct MissingAgentRow: View {
    let row: EngineRowDTO
    var body: some View {
        SRow(title: row.status.name, detail: "Not installed") {
            HStack(spacing: 8) {
                if row.step.kind == "install", let c = row.step.command, c.contains(" "), !c.hasPrefix("See ") {
                    chip("Copy install command") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(c, forType: .string) }
                }
                if let u = row.step.url, let url = URL(string: u) { chip("Open page") { NSWorkspace.shared.open(url) } }
            }
        }
        .opacity(0.55)
    }
}

// MARK: - Detail

private struct AgentDetail: View {
    let row: EngineRowDTO
    @ObservedObject var accounts: AIAccounts
    @State private var showAll: Set<String> = []

    private var insight: EngineInsightDTO? { accounts.insights[row.id] }
    private var loading: Bool { accounts.insightLoading.contains(row.id) }

    var body: some View {
        SPage(title: row.status.name, subtitle: row.status.path) {
            plan
            models
            if let insight { modes(insight) }
            if let insight, !(insight.agents.isEmpty && insight.providers.isEmpty) {
                SGroup(title: "Also") {
                    if !insight.agents.isEmpty { SRow(title: "Sub-agents", detail: insight.agents.joined(separator: ", ")) { EmptyView() } }
                    if !insight.providers.isEmpty { SRow(title: "Signed in to", detail: insight.providers.joined(separator: ", ")) { EmptyView() } }
                }
            }
        }
        .onAppear { if insight == nil { accounts.loadInsight(row.id) } }
    }

    // MARK: plan

    @ViewBuilder private var plan: some View {
        SGroup(title: "Plan") {
            EngineRow(row: row, accounts: accounts)
            if let u = insight?.usage {
                switch u.state {
                case "ok":
                    ForEach(u.windows) { w in
                        SRow(title: w.label, detail: AgentsLogic.resets(w.resetsAt)) {
                            HStack(spacing: 12) {
                                BCMeter(percent: w.percent)
                                Text(AgentsLogic.percent(w.percent)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 44, alignment: .trailing)
                            }
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("\(w.label), \(AgentsLogic.percent(w.percent)) used")
                        }
                    }
                case "failed": SRow(title: "Couldn't read usage", detail: u.note) { EmptyView() }
                default: SRow(title: "No plan limit to show", detail: u.note) { EmptyView() }
                }
            } else if loading {
                SRow(title: "Asking \(row.status.name)…") { ProgressView().controlSize(.small) }
            }
            SRow(title: "Refresh", detail: insight.flatMap { AgentsLogic.asked($0.fetchedAt) }.map { "Asked at \($0). Nothing is sent to a model." }) {
                chip(loading ? "Asking…" : "Refresh") { accounts.loadInsight(row.id, refresh: true) }
            }
        }
    }

    // MARK: models

    @ViewBuilder private var models: some View {
        if let m = insight?.models {
            if m.state == "ok" {
                ForEach(AgentsLogic.grouped(m.items), id: \.provider) { group in
                    let key = group.provider ?? "models"
                    let open = showAll.contains(key) || group.items.count <= 6
                    let shown = open ? group.items : Array(group.items.prefix(5))
                    SGroup(title: (group.provider.map { AgentsLogic.providerName($0) } ?? "Models") + " · \(group.items.count)") {
                        ForEach(shown) { item in
                            SRow(title: item.name, detail: item.efforts.isEmpty ? nil : "Effort: " + item.efforts.joined(separator: ", ")) {
                                Text(item.id).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle).frame(maxWidth: 200, alignment: .trailing).textSelection(.enabled)
                            }
                        }
                        if !open {
                            SRow(title: "\(group.items.count - shown.count) more") { chip("Show all") { withAnimation(Tok.hover) { _ = showAll.insert(key) } } }
                        }
                    }
                }
            } else {
                SGroup(title: "Models") { SRow(title: m.state == "failed" ? "Couldn't list models" : "Models aren't listed for this agent", detail: m.note) { EmptyView() } }
            }
        } else if loading {
            SGroup(title: "Models") { SRow(title: "Asking \(row.status.name)…") { ProgressView().controlSize(.small) } }
        }
    }

    // MARK: modes

    private func modes(_ insight: EngineInsightDTO) -> some View {
        let unchecked = insight.modes.contains { !$0.verified }
        return SGroup(title: "Modes", footer: unchecked ? "Unconfirmed modes come from the agent's public docs and haven't been run on this Mac." : nil) {
            ForEach(insight.modes) { mode in
                SRow(title: mode.name, detail: mode.detail) {
                    HStack(spacing: 8) {
                        if let flag = mode.flag { Text(flag).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1).textSelection(.enabled) }
                        if !mode.verified { Text("Unconfirmed").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                    }
                }
            }
        }
    }
}


/// Which agent answers new chats. The box under a prompt lists only this agent's models; this is where you switch agents.
private struct ChatAgentGroup: View {
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        let agents = prefs.usable
        let current = Binding<String>(get: { prefs.defaultAgent ?? "" }, set: { prefs.setDefaultAgent($0) })
        SGroup(title: "Chat", footer: "New chats use this agent. A chat already started keeps its own. Agents that are not installed or signed in are not offered.") {
            SRow(title: "Agent for new chats", detail: agents.isEmpty ? "No agent can chat yet: install and sign in to one below." : nil) {
                if !agents.isEmpty { BCDropdown(options: agents.map { ($0.id, $0.name) }, selection: current, width: 200) }
            }
            SRow(title: "Agents working at once", detail: "Each running turn uses your plan. Extra messages wait for a free place.") {
                LimitStepper()
            }
        }
    }
}

private struct LimitStepper: View {
    @ObservedObject private var settings = AppSettings.shared
    var body: some View {
        HStack(spacing: 4) {
            BCIconButton(symbol: "minus", label: "Fewer", size: 26) { settings.agentLimit = max(1, settings.agentLimit - 1) }
            Text("\(settings.agentLimit)").font(BC.mono(13)).foregroundStyle(Tok.ink).frame(width: 28)
            BCIconButton(symbol: "plus", label: "More", size: 26) { settings.agentLimit = min(16, settings.agentLimit + 1) }
        }
    }
}

/// Agents you add by name and command. Belay runs the command to check it speaks ACP and reads its models; it installs nothing.
private struct CustomAgentsGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @State private var name = ""
    @State private var command = ""

    private var canAdd: Bool { !core.customBusy && !name.trimmingCharacters(in: .whitespaces).isEmpty && !command.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        SGroup(title: "Your own agents", footer: "Any agent that speaks the Agent Client Protocol over stdio, such as `opencode acp`. Belay starts the command once to check it and ask for its models, and stores only the name and the command.") {
            ForEach(core.customAgents) { a in
                SRow(title: a.name, detail: a.command.joined(separator: " ") + " · \(a.models.count) models") {
                    HStack(spacing: 8) {
                        chip(core.customBusy ? "Asking…" : "Refresh") { core.refreshCustomAgent(a.id) }
                        chip("Remove") { core.removeCustomAgent(a.id) }
                    }
                }
            }
            SRow(title: "Add an agent") {
                HStack(spacing: 8) {
                    field("Name", text: $name, width: 120)
                    field("Command, e.g. my-agent acp", text: $command, width: 220)
                    chip(core.customBusy ? "Checking…" : "Add") {
                        core.addCustomAgent(name: name, command: command)
                    }
                    .opacity(canAdd ? 1 : 0.4).allowsHitTesting(canAdd)
                }
            }
            if let n = core.customNotice { SRow(title: n) { EmptyView() }.foregroundStyle(Tok.warning) }
        }
        .onChange(of: core.customAgents.count) { _, _ in if core.customNotice == nil { name = ""; command = "" } }
    }

    private func field(_ title: String, text: Binding<String>, width: CGFloat) -> some View {
        TextField(title, text: text).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: width, height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
    }
}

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
    /// nil: as wide as the space it is given.
    var width: CGFloat? = 140
    private var tint: Color {
        switch AgentsLogic.level(percent) { case 2: Tok.danger; case 1: Tok.warning; default: Tok.accent }
    }
    var body: some View {
        Group {
            if let width { track(width) } else { GeometryReader { g in track(g.size.width) }.frame(height: 4) }
        }
        .accessibilityHidden(true)
    }
    private func track(_ w: CGFloat) -> some View {
        ZStack(alignment: .leading) {
            Capsule().fill(BC.selected)
            if let p = percent { Capsule().fill(tint).frame(width: max(4, w * min(1, p / 100))) }
        }
        .frame(width: w, height: 4)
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
                HooksGroup()
                ToolReachGroup()
                if !installed.isEmpty {
                    SGroup(title: "Installed") {
                        ForEach(installed) { r in AgentRowButton(row: r, insight: accounts.insights[r.id]) { withAnimation(Tok.hover) { nav.agentId = r.id } } }
                    }
                }
                CustomAgentsGroup()
                RegistryGroup()
                ProvidersGroup()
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
    /// The exact command to run, shown before anything is copied, and where Belay looked.
    static func detail(_ row: EngineRowDTO) -> String {
        var t = "Not installed"
        if row.step.kind == "install", let c = row.step.command, c.contains(" "), !c.hasPrefix("See ") { t += ". Run: \(c)" }
        return t + ". Belay looks on your PATH, ~/.local/bin, ~/.bun/bin, ~/.npm-global/bin, /opt/homebrew/bin and /usr/local/bin."
    }
    var body: some View {
        SRow(title: row.status.name, detail: Self.detail(row)) {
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
    /// Claude Code and Codex can be signed in under several accounts (ADR 0032); their usage is shown per account, below.
    private var hasAccounts: Bool { row.id == "claude" || row.id == "codex" }

    var body: some View {
        SPage(title: row.status.name, subtitle: row.status.path) {
            plan
            if hasAccounts { AccountsGroup(agent: row.id, agentName: row.status.name) }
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
            if hasAccounts {
                // usage lives on each account's card
            } else if let u = insight?.usage {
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
            if !hasAccounts { SRow(title: "Refresh", detail: insight.flatMap { AgentsLogic.asked($0.fetchedAt) }.map { "Asked at \($0). Nothing is sent to a model." }) {
                chip(loading ? "Asking…" : "Refresh") { accounts.loadInsight(row.id, refresh: true) }
            } }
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
    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        let agents = prefs.usable
        let current = Binding<String>(get: { prefs.defaultAgent ?? "" }, set: { prefs.setDefaultAgent($0) })
        SGroup(title: "Chat", footer: "New chats use this agent. A chat already started keeps its own. Agents that are not installed or signed in are not offered.") {
            SRow(title: "Agent for new chats", detail: agents.isEmpty ? "No agent can chat yet: install and sign in to one below." : nil) {
                if !agents.isEmpty { BCDropdown(options: agents.map { ($0.id, $0.name) }, selection: current, width: 200) }
            }
            SRow(title: "Agents working at once", detail: "Each running turn uses your plan. A message over the limit waits for a free place and starts by itself; Stop takes it back. You can turn the limit off." + (settings.agentUnlimited || settings.agentLimit > 8 ? " Above 8 at once, your Mac may slow down and your plan will run out faster." : "") + " Now: \(UsageLogic.load(core.agentLoad)).") {
                LimitStepper()
            }
            SToggle(title: "Pick up interrupted work after a restart", detail: "If Belay quits in the middle of a turn, the next start carries on from where it stopped, on the same session. It never does this for Full access, which would not ask first.", isOn: $settings.autoResume)
        }
    }
}

private struct LimitStepper: View {
    @ObservedObject private var settings = AppSettings.shared
    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 4) {
                BCIconButton(symbol: "minus", label: "Fewer", size: 26) { settings.agentLimit = max(1, settings.agentLimit - 1) }
                Text(settings.agentUnlimited ? "∞" : "\(settings.agentLimit)").font(BC.mono(13)).foregroundStyle(Tok.ink).frame(width: 28)
                BCIconButton(symbol: "plus", label: "More", size: 26) { settings.agentLimit += 1 }
            }
            .opacity(settings.agentUnlimited ? 0.4 : 1).allowsHitTesting(!settings.agentUnlimited)
            chip(settings.agentUnlimited ? "Set a limit" : "No limit") { settings.agentUnlimited.toggle() }
        }
    }
}

/// The official ACP registry. Listing only reads data. Each row shows the exact command; tapping Add is what lets Belay start it, once,
/// to check it speaks ACP. Nothing from the registry runs any other way.
private struct RegistryGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @State private var query = ""
    @State private var addingId: String?

    private var shown: [RegistryAgentDTO] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let have = Set(core.customAgents.map(\.name))
        return (core.registry?.agents ?? []).filter { !have.contains($0.name) && (q.isEmpty || $0.name.lowercased().contains(q) || $0.description.lowercased().contains(q)) }
    }

    private var status: String {
        guard let r = core.registry else { return core.registryBusy ? "Loading the registry…" : "" }
        switch r.state {
        case "stale": return "Offline: showing the list saved on \(r.fetchedAt.map { String($0.prefix(10)) } ?? "an earlier day"). \(r.why ?? "")"
        case "unavailable": return "Registry unavailable. \(r.why ?? "") You can still add an agent by its command above."
        default: return ""
        }
    }

    var body: some View {
        SGroup(title: "Agent registry", footer: "The official list of Agent Client Protocol agents. Adding one starts the command shown, once, to check it speaks ACP. Nothing runs until you tap Add. Agents that are only a download are listed but cannot be added yet.") {
            SRow(title: "Find an agent", detail: status.isEmpty ? nil : status) {
                HStack(spacing: 8) {
                    TextField("Search", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 160, height: 28)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    chip(core.registryBusy ? "Loading…" : "Reload") { core.loadRegistry(refresh: true) }
                }
            }
            ForEach(shown) { a in
                SRow(title: "\(a.name) \(a.version)", detail: a.display.map { "Runs: \($0)" } ?? "Download only, cannot be added yet") {
                    if a.display == nil {
                        Text("Download only").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    } else {
                        chip(core.customBusy && addingId == a.id ? "Checking…" : "Add") { addingId = a.id; core.addRegistryAgent(a) }
                            .opacity(core.customBusy ? 0.4 : 1).allowsHitTesting(!core.customBusy)
                    }
                }
            }
            if let n = core.customNotice { SRow(title: n) { EmptyView() }.foregroundStyle(Tok.warning) }
        }
        .onAppear { if core.registry == nil { core.loadRegistry() } }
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


// MARK: - Accounts (Paradev's multi-account model: a profile is a config folder the agent's own CLI is pointed at)

private struct AccountsGroup: View {
    let agent: String
    let agentName: String
    @ObservedObject private var core = CoreLink.shared
    @State private var name = ""
    @State private var adding = false

    private var list: [AccountDTO] { core.accounts.filter { $0.agent == agent } }
    private var found: [FoundProfileDTO] { core.foundProfiles.filter { $0.agent == agent } }

    var body: some View {
        Group {
            ForEach(list) { a in AccountCard(account: a, several: list.count > 1) }
            SGroup(title: "Add an account", footer: "Run \(agentName) under another login, such as work and personal. Belay makes a folder for it in your home folder (\(agent == "claude" ? "~/.claude-name" : "~/.codex-name")) and opens \(agentName)'s own sign-in in Terminal. Belay never sees the password or the token, and removing an account here leaves its folder alone.") {
                SRow(title: "Name") {
                    HStack(spacing: 8) {
                        TextField("Work", text: $name).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 200, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                            .onSubmit(add)
                        chip("Add and sign in") { add() }.opacity(name.trimmingCharacters(in: .whitespaces).isEmpty ? 0.4 : 1).allowsHitTesting(!name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
                if let n = core.accountNotice { SRow(title: n) { EmptyView() }.foregroundStyle(Tok.warning) }
            }
            if !found.isEmpty {
                SGroup(title: "Found on this Mac", footer: "Folders in your home folder that look like profiles you made yourself. Only their names were read.") {
                    ForEach(found) { f in
                        SRow(title: f.label) { chip("Use") { core.addAccount(agent: agent, name: Self.suggest(f.label, agent: agent), dir: f.dir) } }
                    }
                }
            }
        }
        .onAppear { core.loadAccounts() }
    }

    private func add() {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        core.addAccount(agent: agent, name: n)
        name = ""
    }

    /// "~/.claude-team" reads as "Team".
    static func suggest(_ label: String, agent: String) -> String {
        let base = label.split(separator: "/").last.map(String.init) ?? label
        let prefix = agent == "claude" ? ".claude-" : ".codex-"
        let n = base.hasPrefix(prefix) ? String(base.dropFirst(prefix.count)) : base
        return n.prefix(1).uppercased() + n.dropFirst()
    }
}

/// One login: who it is, whether new chats use it, and its own plan usage.
private struct AccountCard: View {
    let account: AccountDTO
    let several: Bool
    @ObservedObject private var core = CoreLink.shared
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var renaming = false
    @State private var newName = ""

    private var insight: EngineInsightDTO? { core.accountInsights[account.id] }

    var body: some View {
        SGroup(title: account.name + (account.label.map { "  ·  " + $0 } ?? "")) {
            SRow(title: stateTitle, detail: stateDetail) {
                HStack(spacing: 10) {
                    if account.auth == "signed-out" { chip("Sign in") { core.signInAccount(account.id) } }
                    if several || !account.isDefault { defaultChip }
                    Button { openMenu() } label: {
                        Image(systemName: "ellipsis").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 28, height: 26).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).bcAnchor($frame).accessibilityLabel("More for \(account.name)")
                }
            }
            if renaming {
                SRow(title: "Rename") {
                    HStack(spacing: 8) {
                        TextField("Name", text: $newName).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 10).frame(width: 180, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                            .onSubmit(commitRename)
                        chip("Save") { commitRename() }
                    }
                }
            }
            if account.auth == "signed-in" { usage }
        }
        .onAppear { if account.auth == "signed-in", insight == nil { core.loadAccountInsight(account.id) } }
        .onChange(of: account.auth) { _, a in if a == "signed-in" { core.loadAccountInsight(account.id, refresh: true) } }
    }

    private var stateTitle: String {
        switch account.auth {
        case "signed-in": return [account.plan.map(bcSentence), "signed in"].compactMap { $0 }.joined(separator: " · ")
        case "signed-out": return "Signed out"
        default: return "Can't tell if it is signed in"
        }
    }
    private var stateDetail: String? { account.label == nil ? "The login \(account.agent == "claude" ? "Claude Code" : "Codex") uses on its own." : nil }

    /// A radio when there are several accounts, as Paradev's cards read: the checked one is where new chats go.
    private var defaultChip: some View {
        Button { core.setDefaultAccount(account.id) } label: {
            HStack(spacing: 6) {
                Image(systemName: account.isDefault ? "checkmark.circle.fill" : "circle").font(.system(size: 12)).foregroundStyle(account.isDefault ? Tok.ink : Tok.ink3)
                Text(account.isDefault ? "Default for new chats" : "Make default").font(BC.text(12)).foregroundStyle(account.isDefault ? Tok.ink : Tok.ink2)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(account.isDefault ? "Default account" : "Make \(account.name) the default").accessibilityAddTraits(account.isDefault ? .isSelected : [])
    }

    @ViewBuilder private var usage: some View {
        if let u = insight?.usage, u.state == "ok" {
            ForEach(u.windows) { w in
                SRow(title: w.label, detail: AgentsLogic.resets(w.resetsAt)) {
                    HStack(spacing: 12) {
                        BCMeter(percent: w.percent)
                        Text(AgentsLogic.percent(w.percent)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 44, alignment: .trailing)
                    }
                    .accessibilityElement(children: .ignore).accessibilityLabel("\(w.label), \(AgentsLogic.percent(w.percent)) used")
                }
            }
        } else if let u = insight?.usage {
            SRow(title: u.state == "failed" ? "Couldn't read usage" : "No plan limit to show", detail: u.note) { EmptyView() }
        } else if core.accountLoading.contains(account.id) {
            SRow(title: "Asking \(account.agent == "claude" ? "Claude Code" : "Codex")…") { ProgressView().controlSize(.small) }
        }
    }

    private func openMenu() {
        var items: [BCMenuItem] = []
        items.append(BCMenuItem(id: "refresh", title: "Refresh usage", symbol: "arrow.clockwise"))
        items.append(BCMenuItem(id: "signin", title: "Sign in again…", symbol: "person.badge.key"))
        if account.label != nil {
            items.append(BCMenuItem(id: "rename", title: "Rename…", symbol: "pencil"))
            items.append(.line)
            items.append(BCMenuItem(id: "forget", title: "Forget this account", symbol: "minus.circle", detail: "keeps the folder", destructive: true))
        }
        host.show(anchor: frame, items: items, trailing: true, minWidth: 240) { id in
            switch id {
            case "refresh": core.loadAccountInsight(account.id, refresh: true)
            case "signin": core.signInAccount(account.id)
            case "rename": newName = account.name; withAnimation(Tok.hover) { renaming = true }
            case "forget": core.removeAccount(account.id)
            default: break
            }
        }
    }

    private func commitRename() {
        let n = newName.trimmingCharacters(in: .whitespaces)
        if !n.isEmpty { core.renameAccount(account.id, to: n) }
        withAnimation(Tok.hover) { renaming = false }
    }
}

/// What the agents Belay starts may reach. Each switch is a whole reach; inside one, Belay still asks before anything risky.
struct ToolReachGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var access = MacAccess.shared
    private let items: [(key: String, title: String, detail: String)] = [
        ("helpers", "Helper agents", "An agent can start other agents in their own copies of the project and wait for them. You are asked before each helper starts."),
        ("terminal", "Terminals", "An agent can open shells and run commands in its workspace folder. Every command asks, and risky ones always do."),
        ("browser", "Browser", "An agent can open pages in a browser window you can watch. New sites ask first; it never signs in for you."),
        ("git", "Git", "An agent can read changes and commit locally. A push or a pull request always asks."),
        ("web", "Web research", "An agent can search the web and read public pages as text. You are asked the first time in each chat; pages are treated as untrusted and never as instructions."),
        ("reports", "Reports", "An agent can save finished documents (notes, tables, pages) into Belay's own Reports folder. It never writes them into your projects this way."),
        ("reminders", "Reminders", "An agent can set a reminder that notifies you later. A reminder only tells you; it runs nothing."),
        ("vault", "Saved logins", "An agent can ask Belay to type one of your saved logins into the matching website. It never sees the value, and you are asked each time. Add logins in Settings, Data."),
        ("skills", "Skills", "An agent can read the skills you switched on for its Crew buddy, then follow them. A skill is your own text and never gives permission. Write skills in Settings, Skills."),
        ("computer", "Your Mac", "An agent can look at the screen, click and type, only after you start a 10-minute lease. Off until you turn it on. Needs Screen Recording and Accessibility permission."),
    ]
    var body: some View {
        SGroup(title: "What agents can reach") {
            ForEach(items, id: \.key) { item in
                SToggle(title: item.title, detail: item.detail, isOn: Binding(get: { core.toolReaches[item.key] ?? (item.key != "computer") }, set: { core.setToolReach(item.key, on: $0) }))
            }
        }
        .onAppear { core.loadToolReaches(); access.refresh() }
        if core.toolReaches["computer"] == true {
            SGroup(title: "Your Mac needs two permissions", footer: "Belay only reads whether they are on. You turn them on in System Settings; Belay never presses those prompts. After turning one on, quit and reopen Belay.") {
                SRow(title: "Accessibility", detail: access.accessibility ? "On. Clicking, typing, and Esc to take back work." : "Off. Needed to click and type, and for Esc to take the Mac back.") {
                    if access.accessibility { Image(systemName: "checkmark.circle.fill").foregroundStyle(Tok.live) } else { chip("Open settings") { access.askAccessibility(); access.openSettings("Privacy_Accessibility") } }
                }
                SRow(title: "Screen Recording", detail: access.screen ? "On. The agent can see the screen." : "Off. Needed for the agent to see the screen.") {
                    if access.screen { Image(systemName: "checkmark.circle.fill").foregroundStyle(Tok.live) } else { chip("Open settings") { access.askScreen(); access.openSettings("Privacy_ScreenCapture") } }
                }
            }
        }
    }
}


/// Models reached by address: Ollama or LM Studio on this Mac, or any OpenAI-compatible endpoint with your own key. Belay runs the
/// conversation itself; the model gets read, list and write tools for the workspace (writes ask first) and Belay's own tools.
private struct ProvidersGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @State private var kind = "ollama"
    @State private var name = ""
    @State private var url = ""
    @State private var key = ""

    var body: some View {
        SGroup(title: "Models by address", footer: core.providerNotice ?? "Run a model on this Mac with Ollama or LM Studio, or use any OpenAI-compatible service with your own key. Belay checks the address once and lists its models. A key is kept in a private file and never shown again; it is only sent over https or to this Mac.") {
            ForEach(core.providers) { p in
                SRow(title: p.name, detail: "\(p.baseUrl) · \(p.models.count) model\(p.models.count == 1 ? "" : "s")\(p.hasKey ? " · key saved" : "")") {
                    HStack(spacing: 8) {
                        chip(core.providerBusy ? "Asking…" : "Refresh") { core.refreshProvider(p.id) }
                        chip("Remove") { core.removeProvider(p.id) }
                    }
                }
            }
            SSegment(title: "Add", selection: $kind, options: [("ollama", "Ollama"), ("lmstudio", "LM Studio"), ("custom", "Other")])
            SRow(title: "Name") { field("My model server", $name, 200) }
            if kind == "custom" { SRow(title: "Address", detail: "Ends in /v1, like https://api.example.com/v1") { field("https://…/v1", $url, 260) } }
            if kind == "custom" {
                SRow(title: "Key", detail: "Optional for a server on this Mac.") {
                    SecureField("", text: $key).textFieldStyle(.plain).font(BC.mono(12)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 260, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                }
            }
            SRow(title: "") {
                chip(core.providerBusy ? "Checking…" : "Add") {
                    core.addProvider(name: name.isEmpty ? (kind == "ollama" ? "Ollama" : kind == "lmstudio" ? "LM Studio" : "") : name, kind: kind, baseUrl: url, apiKey: key)
                    key = ""
                }
                .opacity(core.providerBusy ? 0.4 : 1).allowsHitTesting(!core.providerBusy)
            }
        }
        .onChange(of: core.providers.count) { _, _ in if core.providerNotice == nil { name = ""; url = "" } }
    }

    private func field(_ title: String, _ text: Binding<String>, _ width: CGFloat) -> some View {
        TextField(title, text: text).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: width, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
    }
}

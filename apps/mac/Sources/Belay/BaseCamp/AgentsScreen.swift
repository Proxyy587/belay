import SwiftUI

// Agents: every coding agent found on this Mac, what it is signed in as, how much of its plan is used, which models it offers and
// which modes it can run in (docs/agent-integration.md). Built from Settings' own parts (SPage, SGroup, SRow), so it reads like the
// rest of Base camp. Everything here is asked of the agent's own CLI by belayd; nothing is invented and nothing is demo data.

extension AgentsLogic {
    /// How a state line reads in the list and at the top of the page.
    static func state(_ s: EngineStatusDTO) -> String {
        guard s.installed else { return "Not installed" }
        switch s.auth {
        case "signed-in": return [s.plan.map(sentence), "signed in"].compactMap { $0 }.joined(separator: " · ")
        case "signed-out": return "Not signed in"
        default: return "Installed"
        }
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

struct AgentsScreen: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var accounts: AIAccounts
    @State private var showAll: Set<String> = []

    private var chosenId: String? {
        if let id = nav.agentId, accounts.engines.contains(where: { $0.id == id }) { return id }
        return (accounts.engines.first(where: { $0.status.installed }) ?? accounts.engines.first)?.id
    }
    private var row: EngineRowDTO? { accounts.engines.first { $0.id == chosenId } }

    var body: some View {
        Group {
            if accounts.state != .ready {
                SPage(title: "Agents", subtitle: "The coding agents on this Mac, what they can do, and how much of each plan you've used.") {
                    SGroup { SRow(title: "Belay's core isn't running", detail: "Agents can't be checked until it is.") { EmptyView() } }
                }
            } else if let row {
                page(row)
            } else {
                SPage(title: "Agents") { SGroup { SRow(title: "Checking…") { ProgressView().controlSize(.small) } } }
            }
        }
        .onAppear { load() }
        .onChange(of: chosenId) { _, _ in load() }
        .onChange(of: accounts.engines.map { $0.status.installed }) { _, _ in load() }
    }

    private func load(refresh: Bool = false) {
        // Not installed is asked too: the core answers at once, without starting anything, and the modes still show.
        guard let row else { return }
        if refresh || accounts.insights[row.id] == nil { accounts.loadInsight(row.id, refresh: refresh) }
    }

    // MARK: the page

    private func page(_ row: EngineRowDTO) -> some View {
        let s = row.status
        let insight = accounts.insights[row.id]
        let loading = accounts.insightLoading.contains(row.id)
        return SPage(title: s.name, subtitle: subtitle(s)) {
            SGroup(title: "Account") { EngineRow(row: row, accounts: accounts) }
            if s.installed {
                usage(row, insight, loading)
                models(row, insight, loading)
            }
            if let insight { modes(insight, installed: s.installed) }
            if let insight, !insight.agents.isEmpty {
                SGroup(title: "Sub-agents", footer: "Names the agent offers to hand work to. Belay can start these from a buddy.") {
                    SRow(title: insight.agents.joined(separator: ", ")) { EmptyView() }
                }
            }
            if let insight, !insight.providers.isEmpty {
                SGroup(title: "Signed in to", footer: "Provider names only. Belay never sees the keys.") {
                    SRow(title: insight.providers.joined(separator: ", ")) { EmptyView() }
                }
            }
            if s.installed {
                SGroup(footer: "Asks \(s.name) itself. Nothing is sent to a model.") {
                    SButton(title: "Refresh", detail: insight.flatMap { AgentsLogic.asked($0.fetchedAt) }.map { "Last asked at \($0)" }, label: loading ? "Asking…" : "Refresh") {
                        load(refresh: true)
                    }
                }
            }
        }
    }

    private func subtitle(_ s: EngineStatusDTO) -> String {
        guard s.installed else { return "Not installed on this Mac." }
        return [s.version, s.path].compactMap { $0 }.joined(separator: " · ")
    }

    // MARK: usage

    @ViewBuilder private func usage(_ row: EngineRowDTO, _ insight: EngineInsightDTO?, _ loading: Bool) -> some View {
        SGroup(title: "Plan usage", footer: usageFooter(insight)) {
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
                case "failed":
                    SRow(title: "Couldn't read usage", detail: u.note) { EmptyView() }
                default:
                    SRow(title: "No plan limit to show", detail: u.note) { EmptyView() }
                }
            } else {
                SRow(title: loading ? "Asking \(row.status.name)…" : "Not asked yet") { if loading { ProgressView().controlSize(.small) } }
            }
        }
    }

    private func usageFooter(_ insight: EngineInsightDTO?) -> String? {
        guard let insight, insight.usage.state == "ok" else { return nil }
        return "As \(accounts.engines.first { $0.id == insight.id }?.status.name ?? "the agent") reported at \(AgentsLogic.asked(insight.fetchedAt) ?? "just now")."
    }

    // MARK: models

    @ViewBuilder private func models(_ row: EngineRowDTO, _ insight: EngineInsightDTO?, _ loading: Bool) -> some View {
        if let m = insight?.models {
            if m.state == "ok" {
                ForEach(AgentsLogic.grouped(m.items), id: \.provider) { group in
                    let key = group.provider ?? "models"
                    let open = showAll.contains(key) || group.items.count <= 8
                    let shown = open ? group.items : Array(group.items.prefix(6))
                    SGroup(title: (group.provider.map { AgentsLogic.providerName($0) } ?? "Models") + " · \(group.items.count)") {
                        ForEach(shown) { item in
                            SRow(title: item.name, detail: item.efforts.isEmpty ? nil : "Effort: " + item.efforts.joined(separator: ", ")) {
                                Text(item.id).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle).frame(maxWidth: 220, alignment: .trailing).textSelection(.enabled)
                            }
                        }
                        if !open {
                            SButton(title: "\(group.items.count - shown.count) more", label: "Show all") { withAnimation(Tok.hover) { _ = showAll.insert(key) } }
                        }
                    }
                }
            } else {
                SGroup(title: "Models") { SRow(title: m.state == "failed" ? "Couldn't list models" : "Models aren't listed for this agent", detail: m.note) { EmptyView() } }
            }
        } else {
            SGroup(title: "Models") { SRow(title: loading ? "Asking \(row.status.name)…" : "Not asked yet") { if loading { ProgressView().controlSize(.small) } } }
        }
    }

    // MARK: modes

    private func modes(_ insight: EngineInsightDTO, installed: Bool) -> some View {
        let unchecked = insight.modes.contains { !$0.verified }
        return SGroup(title: "Modes",
                      footer: unchecked ? "Unconfirmed modes come from the agent's public docs and haven't been run on this Mac. Belay asks you before it uses one." : "Each mode is the agent's own. Belay passes it through and never fakes one.") {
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

// MARK: - Sidebar list

/// One agent in the list: its name, then plan and how full the 5-hour window is when it has said.
struct AgentListRow: View {
    let row: EngineRowDTO
    let insight: EngineInsightDTO?
    let selected: Bool
    let action: () -> Void
    @State private var hover = false

    private var detail: String {
        let s = row.status
        var line = AgentsLogic.state(s)
        if let w = insight?.usage.windows.first, insight?.usage.state == "ok" { line += " · \(AgentsLogic.percent(w.percent)) of \(w.label.lowercased())" }
        return line
    }

    var body: some View {
        let s = row.status
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: "terminal").font(.system(size: 13)).foregroundStyle(s.installed ? Tok.ink2 : Tok.ink3).frame(width: 20, height: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(s.name).font(BC.text(13, .medium)).foregroundStyle(s.installed ? Tok.ink : Tok.ink2).lineLimit(1)
                    Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 0)
                if s.installed && s.auth == "signed-in" { Circle().fill(Tok.live).frame(width: 7, height: 7) }
                else if s.installed && s.auth == "signed-out" { Circle().fill(Tok.warning).frame(width: 7, height: 7) }
            }
            .padding(.horizontal, 8).padding(.vertical, AppSettings.shared.campComfortable ? 8 : 5)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("\(s.name), \(detail)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

import SwiftUI

// Settings, Models (N-11): every model every usable agent and provider offers, in one searchable list. What you pick becomes the model
// for the next new workspace; a conversation keeps its own choice under the box. Lists come from each agent's own CLI and from your
// providers (Settings, Agents), so nothing here is invented: an agent that is not usable shows no models.

enum ModelSearch {
    /// Models of one agent that match every word of the query (name or id, case-insensitive). An empty query keeps all.
    static func filter(_ models: [ModelOptionDTO], query: String) -> [ModelOptionDTO] {
        let words = query.lowercased().split(separator: " ").map(String.init)
        guard !words.isEmpty else { return models }
        return models.filter { m in words.allSatisfy { m.name.lowercased().contains($0) || m.id.lowercased().contains($0) || (m.provider ?? "").lowercased().contains($0) } }
    }
}

struct ModelsPage: View {
    @ObservedObject private var prefs = AgentPrefs.shared
    @State private var query = ""

    var body: some View {
        SPage(title: "Models", subtitle: "Every model your agents and providers offer. Pick one to use it for the next new workspace.") {
            RoutingGroup()
            SGroup {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                    TextField("Search all models", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                }
                .padding(.horizontal, 12).frame(height: 36)
            }
            let agents = prefs.usable
            if agents.isEmpty {
                SGroup { SRow(title: "No agent is ready", detail: "Install and sign in to an agent, or add a provider, in Settings, Agents.") { EmptyView() } }
            }
            ForEach(agents) { a in
                let shown = ModelSearch.filter(a.models, query: query)
                if !shown.isEmpty || query.isEmpty {
                    SGroup(title: a.name + (a.plan.map { " · \($0)" } ?? "")) {
                        if shown.isEmpty { SRow(title: "This agent did not list its models") { EmptyView() } }
                        ForEach(shown) { m in
                            let current = prefs.resolved(thread: nil).map { $0.engine == a.id && $0.model == m.id } ?? false
                            SRow(title: m.name, detail: badges(m)) {
                                if current { Text("In use").font(BC.text(12)).foregroundStyle(Tok.ink3) }
                                else {
                                    Button { prefs.set(AgentPick(engine: a.id, model: m.id), thread: nil) } label: {
                                        Text("Use").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                                    }.buttonStyle(.plain).bcPointer()
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func badges(_ m: ModelOptionDTO) -> String? {
        var parts: [String] = []
        if let p = m.provider, !p.isEmpty { parts.append(p) }
        if !m.efforts.isEmpty { parts.append("effort: " + m.efforts.joined(separator: ", ")) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}


/// Model routing (N-26): choose the model by the kind of task. The core decides the kind (plain rules, no model call) and applies this;
/// it never overrides a model you picked under the box, and a chat that has begun keeps its agent so the conversation continues.
struct RoutingGroup: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var prefs = AgentPrefs.shared
    @State private var tryText = ""

    private var policy: RoutePolicyDTO? { core.routePolicy }
    private var options: [(value: String, title: String)] {
        RouterLogic.options(prefs.usable.map { a in (id: a.id, name: a.name, models: a.models.map { (id: $0.id, name: $0.name) }) })
    }

    var body: some View {
        SGroup(title: "Model routing") {
            SToggle(title: "Pick the model by task", detail: "For a message sent without a model chosen under the box. A chat that has begun keeps its agent, so the conversation carries on.", symbol: "arrow.triangle.branch",
                    isOn: Binding(get: { policy?.enabled ?? false }, set: { save(enabled: $0, rules: nil) }))
            if policy?.enabled == true {
                ForEach(RouterLogic.kinds, id: \.id) { k in
                    let current = RouterLogic.value(policy?.rules[k.id] ?? nil)
                    SChoice(title: k.title, detail: k.detail, symbol: k.symbol,
                            selection: Binding(get: { current }, set: { v in var r = policy?.rules ?? [:]; r[k.id] = .some(RouterLogic.choice(v)); save(enabled: true, rules: r) }),
                            options: RouterLogic.withCurrent(options, current: current), width: 260)
                }
                SRow(title: "Try a message", detail: core.routePreview.map(RouterLogic.previewLine) ?? "Type something to see which kind it is and where it would go. Nothing is sent.", symbol: "text.magnifyingglass") {
                    TextField("e.g. fix the bug in auth.ts", text: $tryText).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 260, height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        .onSubmit { core.routerPreview(tryText) }.accessibilityLabel("Message to try")
                }
            }
        }
        .onAppear { core.routerLoad() }
    }

    private func save(enabled: Bool, rules: [String: RouteChoiceDTO?]?) {
        core.routerSet(enabled: enabled, rules: rules ?? policy?.rules ?? [:])
    }
}

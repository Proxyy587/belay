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
            SGroup {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                    TextField("Search all models", text: $query).textFieldStyle(.plain).font(BC.text(13)).foregroundStyle(Tok.ink)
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
                                    }.buttonStyle(.plain)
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

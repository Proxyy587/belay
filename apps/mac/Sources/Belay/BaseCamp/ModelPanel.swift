import SwiftUI

// The model panel, after Paradev's composer (MIT, read for its structure, written here in our own code): a search field, the active
// agent's models with stars, "Show all", then under a line the effort slider card and, when the agent has several logins, which one
// answers. Which agent answers is chosen in Settings → Agents, so the panel stays one short column.

struct ModelPanel: View {
    let thread: String?
    let dismiss: () -> Void
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared
    @Environment(\.bcPanelRoom) private var room
    @State private var query = ""
    @State private var showAll = false
    /// For a buddy chat: does a pick apply to this buddy only, or to every buddy?
    @AppStorage("modelScopeAll") private var scopeAll = false
    @FocusState private var searching: Bool

    private var pick: AgentPick? { prefs.resolved(thread: thread) }
    private var choice: AgentChoice? { pick.flatMap { prefs.choice($0.engine) } }
    private var model: ModelOptionDTO? { choice?.models.first { $0.id == (pick?.model ?? "default") } }
    private var accounts: [AccountDTO] { core.accounts.filter { $0.agent == pick?.engine } }
    private var q: String { query.trimmingCharacters(in: .whitespaces).lowercased() }
    private var isBuddyChat: Bool { thread.map { BuddyStore.shared.buddy($0) != nil } ?? false }

    /// Saves a pick under the chosen scope. A workspace chat keeps its old behaviour (it also sets the default for new chats).
    private func save(_ p: AgentPick) {
        guard isBuddyChat, let thread else { prefs.set(p, thread: thread); return }
        if scopeAll { prefs.setForAllBuddies(p, thread: thread, buddyKeys: BuddyStore.shared.buddies.map(\.id)) }
        else { prefs.setForChatOnly(p, thread: thread) }
    }

    var body: some View {
        if let pick, let choice {
            VStack(spacing: 0) {
                search
                list(pick, choice)
                if let m = model, !m.efforts.isEmpty { Rectangle().fill(BC.line).frame(height: 1); EffortCard(levels: m.efforts, level: pick.effort) { set(effort: $0) } }
                if accounts.count > 1 { Rectangle().fill(BC.line).frame(height: 1); accountRows(pick) }
                if isBuddyChat { Rectangle().fill(BC.line).frame(height: 1); scopeRow }
                if let thread, !isBuddyChat { Rectangle().fill(BC.line).frame(height: 1); SwitchAgentRows(thread: thread, current: pick.engine, dismiss: dismiss) }
                Rectangle().fill(BC.line).frame(height: 1)
                footer(choice)
            }
            .onAppear { searching = true }
        }
    }

    // MARK: search and list

    private var search: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
            TextField("Search models", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).focused($searching)
                .onExitCommand { dismiss() }
                .onSubmit { if let first = visible(choice?.models ?? []).first { choose(first.id) } }
                .accessibilityLabel("Search models")
        }
        .padding(.horizontal, 12).frame(height: 38)
        .overlay(alignment: .bottom) { Rectangle().fill(BC.line).frame(height: 1) }
    }

    /// What the list shows: with a search, every match; without, your stars, then the agent's five best (your recent ones first), or all.
    private func visible(_ all: [ModelOptionDTO]) -> [ModelOptionDTO] {
        let models = all.filter { $0.id != "default" }
        if !q.isEmpty { return models.filter { $0.name.lowercased().contains(q) || $0.id.lowercased().contains(q) } }
        if showAll { return models }
        let ranked = ModelRanking.featured(models.map { ModelRanking.Item(id: $0.id, name: $0.name, hasProvider: $0.provider != nil || $0.id.contains("/")) },
                                           recent: prefs.recent(pick?.engine ?? ""), limit: 5)
        return ranked.compactMap { r in models.first { $0.id == r.id } }
    }

    private func list(_ pick: AgentPick, _ choice: AgentChoice) -> some View {
        let all = choice.models.filter { $0.id != "default" }
        let favs = Set(prefs.favorites(pick.engine))
        let shown = visible(choice.models)
        let starred = shown.filter { favs.contains($0.id) } + (q.isEmpty && !showAll ? all.filter { favs.contains($0.id) && !shown.contains($0) } : [])
        let starredIds = Set(starred.map(\.id))
        let rest = shown.filter { !starredIds.contains($0.id) }
        let hidden = q.isEmpty && !showAll ? all.count - shown.filter { !starredIds.contains($0.id) }.count - starred.count : 0
        let loading = core.insightLoading.contains(pick.engine)
        // The list is as tall as its rows (28 pt each, 24 for a label) up to a cap, so there is no empty space under it.
        let rows = (q.isEmpty ? 1 : 0) + starred.count + rest.count + (hidden > 0 || (showAll && q.isEmpty && all.count > 5) ? 1 : 0) + (all.isEmpty || (!q.isEmpty && shown.isEmpty) ? 1 : 0)
        let labels = (starred.isEmpty ? 0 : 1) + (!starred.isEmpty && !rest.isEmpty ? 1 : 0)
        let natural = CGFloat(rows) * 29 + CGFloat(labels) * 26 + 12
        return ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 1) {
                if q.isEmpty {
                    row(id: "", title: "Default", hint: "the agent's own choice", selected: pick.model == nil || pick.model == "default", star: nil, pick: pick)
                }
                if !starred.isEmpty { label("Favorites"); ForEach(starred) { modelRow($0, pick, favs) } }
                if !rest.isEmpty {
                    let groups = Dictionary(grouping: rest) { $0.provider.map(AgentsLogic.providerName) ?? "" }
                    if groups.count > 1 {
                        // Several providers (OpenCode and friends): one small heading per provider, as dusk bot groups its models.
                        ForEach(groups.keys.sorted(), id: \.self) { g in
                            if !g.isEmpty { label(g) }
                            ForEach(groups[g] ?? []) { modelRow($0, pick, favs) }
                        }
                    } else {
                        if !starred.isEmpty { label("All models") }
                        ForEach(rest) { modelRow($0, pick, favs) }
                    }
                }
                if hidden > 0 {
                    Button { withAnimation(Tok.hover) { showAll = true } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3).frame(width: 14)
                            Text("Show all \(all.count) models").font(BC.text(13)).foregroundStyle(Tok.ink2)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
                    }.buttonStyle(.plain).bcPointer()
                } else if showAll, q.isEmpty, all.count > 5 {
                    Button { withAnimation(Tok.hover) { showAll = false } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "chevron.up").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3).frame(width: 14)
                            Text("Show fewer").font(BC.text(13)).foregroundStyle(Tok.ink2)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
                    }.buttonStyle(.plain).bcPointer()
                }
                if all.isEmpty { Text(loading ? "Loading its models…" : "This agent listed no models").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 8).frame(height: 28, alignment: .leading) }
                if !q.isEmpty && shown.isEmpty && !all.isEmpty { Text("No model matches").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 8).frame(height: 28, alignment: .leading) }
            }
            .padding(6)
        }
        .frame(height: min(natural, min(300, max(120, room - 260))))
    }

    private func label(_ s: String) -> some View {
        Text(s).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 8).padding(.top, 6).padding(.bottom, 2)
    }

    private func modelRow(_ m: ModelOptionDTO, _ pick: AgentPick, _ favs: Set<String>) -> some View {
        row(id: m.id, title: AgentPickText.name(m.name), hint: m.provider.map(AgentsLogic.providerName), selected: pick.model == m.id, star: favs.contains(m.id), pick: pick)
    }

    private func row(id: String, title: String, hint: String?, selected: Bool, star: Bool?, pick: AgentPick) -> some View {
        PanelRow(title: title, hint: hint, selected: selected, star: star,
                 choose: { choose(id.isEmpty ? nil : id) }, toggleStar: { prefs.toggleFavorite(id, engine: pick.engine) })
    }

    // MARK: accounts, footer

    private func accountRows(_ pick: AgentPick) -> some View {
        let current = pick.account ?? accounts.first { $0.isDefault }?.id
        return VStack(alignment: .leading, spacing: 1) {
            label("Account")
            ForEach(accounts) { a in
                Button { var p = pick; p.account = a.isDefault ? nil : a.id; prefs.set(p, thread: thread) } label: {
                    HStack(spacing: 8) {
                        Text(a.name).font(BC.text(13)).foregroundStyle(a.auth == "signed-out" ? Tok.ink3 : Tok.ink).lineLimit(1)
                        if let plan = a.plan { Text(bcSentence(plan)).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                        if a.auth == "signed-out" { Text("Signed out").font(BC.text(11)).foregroundStyle(Tok.warning) }
                        Spacer(minLength: 0)
                        if a.id == current { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink) }
                    }
                    .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().accessibilityLabel("Account \(a.name)").accessibilityAddTraits(a.id == current ? .isSelected : [])
            }
        }
        .padding(6)
    }

    private var scopeRow: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Use this model for").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
            BCSegmented(items: [(false, "This Crew buddy"), (true, "All Crew buddies")], selection: $scopeAll, pad: 14)
        }
        .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
    }

    private func footer(_ choice: AgentChoice) -> some View {
        VStack(spacing: 0) {
            Button {
                dismiss()
                let camp = BaseCampController.shared
                camp.nav.settingsSection = .models
                camp.nav.agentId = nil
                camp.showSettings()
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "plus").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                    Text("More providers or use an API key").font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
                }
                .padding(.horizontal, 14).frame(height: 32).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            agentFooter(choice)
        }
    }

    private func agentFooter(_ choice: AgentChoice) -> some View {
        Button {
            dismiss()
            let camp = BaseCampController.shared
            camp.nav.settingsSection = .agents
            camp.nav.agentId = nil
            camp.showSettings()
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "gearshape").font(.system(size: 11)).foregroundStyle(Tok.ink3).frame(width: 14)
                Text("\(choice.name) · change agent or accounts in Settings").font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).frame(height: 32).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
    }

    // MARK: changes

    private func choose(_ model: String?) {
        guard var p = pick else { return }
        p.model = model
        // Effort belongs to a model: keep it only if the new one lists it.
        let next = choice?.models.first { $0.id == (model ?? "default") }
        if let e = p.effort, next?.efforts.contains(e) != true { p.effort = nil }
        save(p)
        dismiss()
    }

    private func set(effort: String?) {
        guard var p = pick else { return }
        p.effort = effort
        save(p)
    }
}

private struct PanelRow: View {
    let title: String
    let hint: String?
    let selected: Bool
    /// nil: no star (the Default row).
    let star: Bool?
    let choose: () -> Void
    let toggleStar: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(spacing: 4) {
            Button(action: choose) {
                HStack(spacing: 8) {
                    Text(title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                    Spacer(minLength: 6)
                    if let hint { Text(hint).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1) }
                    Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink).opacity(selected ? 1 : 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .accessibilityLabel(title).accessibilityAddTraits(selected ? .isSelected : [])
            if let star {
                Button(action: toggleStar) {
                    Image(systemName: star ? "star.fill" : "star").font(.system(size: 11)).foregroundStyle(star ? Tok.ink : Tok.ink3)
                        .frame(width: 20, height: 20).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().opacity(star || hover ? 1 : 0).accessibilityLabel(star ? "Remove \(title) from favorites" : "Add \(title) to favorites")
            }
        }
        .padding(.horizontal, 8).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : .clear))
        .onHover { h in hover = h }
    }
}

// MARK: - Effort, as Paradev draws it

/// The card under the list: the level in words, centred, over a stepped slider with a dot for each level. Drag the thumb (or press a
/// dot); the agent hears about it once, when you let go. Until you pick a level the agent uses its own, and the card says so.
struct EffortCard: View {
    let levels: [String]
    let level: String?
    let set: (String?) -> Void
    @State private var drag: Int?

    private var settled: Int? { level.flatMap { levels.firstIndex(of: $0) } }
    private var shown: Int? { drag ?? settled }

    var body: some View {
        VStack(spacing: 6) {
            HStack {
                Text("Effort").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
                if settled != nil { Button { set(nil) } label: { Text("Reset").font(BC.text(11)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain).bcPointer().accessibilityLabel("Use the agent's own effort") }
            }
            Text(shown.map { AgentPickText.effortName(levels[$0]) } ?? "Default").font(BC.text(13, .semibold)).foregroundStyle(shown == nil ? Tok.ink2 : Tok.accent)
            EffortSlider(count: levels.count, index: settled, drag: $drag) { i in set(levels[i]) }
                .accessibilityElement(children: .ignore).accessibilityLabel("Effort")
                .accessibilityValue(shown.map { AgentPickText.effortName(levels[$0]) } ?? "Default")
                .accessibilityAdjustableAction { dir in
                    let cur = settled ?? -1
                    let next = dir == .increment ? min(levels.count - 1, cur + 1) : max(0, cur - 1)
                    if next != cur { set(levels[next]) }
                }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}

/// A 24 pt track, a 28 pt white thumb that snaps between levels, a dot at each level, and a coloured fill up to the thumb.
struct EffortSlider: View {
    let count: Int
    let index: Int?
    @Binding var drag: Int?
    let commit: (Int) -> Void
    private let thumb: CGFloat = 28

    var body: some View {
        GeometryReader { geo in
            let usable = max(1, geo.size.width - thumb)
            let last = max(1, count - 1)
            let x: (Int) -> CGFloat = { thumb / 2 + usable * CGFloat($0) / CGFloat(last) }
            let at = drag ?? index
            ZStack(alignment: .leading) {
                Capsule().fill(Tok.ink.opacity(0.14)).frame(height: 24)
                if let at, at > 0 { Capsule().fill(Tok.accent).frame(width: x(at) + thumb / 2 - 0, height: 24).animation(Tok.reduceMotion ? nil : .easeOut(duration: 0.15), value: at) }
                ForEach(0..<count, id: \.self) { i in
                    Circle().fill(at.map { i <= $0 } == true ? Color.white.opacity(0.55) : Tok.ink.opacity(0.28)).frame(width: 4, height: 4).position(x: x(i), y: thumb / 2)
                }
                if let at {
                    Circle().fill(Color.white).frame(width: thumb, height: thumb)
                        .shadow(color: .black.opacity(0.25), radius: 1.5, y: 1)
                        .position(x: x(at), y: thumb / 2).animation(Tok.reduceMotion || drag != nil ? nil : .easeOut(duration: 0.15), value: at)
                }
            }
            .frame(height: thumb)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { v in drag = min(count - 1, max(0, Int((((v.location.x - thumb / 2) / usable) * CGFloat(last)).rounded()))) }
                .onEnded { _ in if let d = drag { commit(d) }; drag = nil })
        }
        .frame(height: thumb)
    }
}

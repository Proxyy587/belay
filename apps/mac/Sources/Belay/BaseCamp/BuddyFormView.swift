import SwiftUI

// The part of a buddy that is the same on the New buddy sheet and the profile (T-05F): which agent answers (only Ready ones can be picked, the
// others are greyed with the reason), which model, which folder, and how much it may do without asking. The rules are in BuddyFormLogic.swift.

struct BuddyFormFields: View {
    @Binding var draft: BuddyDraft
    /// The saved buddy, on the profile: an agent it is already on stays shown even if it has gone not-Ready.
    var original: BuddyDraft? = nil
    @ObservedObject private var core = CoreLink.shared

    private var setup: [ProviderSetupDTO] { core.providerSetup }

    /// The models this agent listed: its own CLI's (asked once), or an API-key provider's list.
    private var known: [(id: String, name: String)] {
        let p = draft.provider
        if p.isEmpty { return [] }
        if p.hasPrefix("p-") { return core.providers.first { $0.id == p }?.models.map { ($0, $0) } ?? [] }
        return core.insights[p]?.models.items.map { ($0.id, $0.name) } ?? []
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            field("Agent") {
                BCDropdown(options: [(value: "", title: "App's choice")] + setup.map { (value: $0.id, title: $0.name) },
                           selection: Binding(get: { draft.provider }, set: { pick($0) }), width: 220, placeholder: "App's choice",
                           unavailable: unavailable)
            }
            if let p = setup.first(where: { $0.id == draft.provider }), let why = BuddyForm.reason(p) {
                note("\(p.name): \(why.lowercased()). Open Settings, Agents to fix it.", warn: true)
            }
            field("Model") {
                if draft.provider.isEmpty {
                    Text("Agent's default").font(BC.text(14)).foregroundStyle(Tok.ink3)
                } else if BuddyForm.needsTypedModel(known: known) {
                    TextField("Agent's default", text: $draft.model).textFieldStyle(.plain).font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
                } else {
                    BCDropdown(options: BuddyForm.modelOptions(known, keeping: draft.model), selection: $draft.model, width: 220, placeholder: "Agent's default")
                }
            }
            field("Folder") {
                TextField("Its own folder", text: $draft.folder).textFieldStyle(.plain).font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
                Button("Choose…") { chooseFolder() }.buttonStyle(.plain).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
            }
            field("Approval") {
                BCDropdown(options: BuddyForm.Level.allCases.map { (value: $0.rawValue, title: $0.title) },
                           selection: Binding(get: { BuddyForm.level(draft.level).rawValue }, set: { draft.level = $0 }), width: 220, placeholder: "Ask me every time")
            }
            note(BuddyForm.level(draft.level).detail + " " + BuddyForm.floorNote)
        }
        .onAppear { askModels() }
        .onChange(of: draft.provider) { _, _ in askModels() }
    }

    /// Everything that is not Ready, except the agent this buddy is already on (it stays selected so the form does not hide the truth).
    private var unavailable: [String: String] {
        var m: [String: String] = [:]
        for c in BuddyForm.providerChoices(setup) where !c.ready && c.id != original?.provider { m[c.id] = c.reason }
        return m
    }

    /// Picking another agent forgets the model: another agent does not know that agent's model ids.
    private func pick(_ id: String) {
        guard id != draft.provider else { return }
        draft.provider = id
        draft.model = ""
    }
    private func askModels() { if !draft.provider.isEmpty, !draft.provider.hasPrefix("p-"), !draft.provider.hasPrefix("x-"), core.insights[draft.provider] == nil { core.loadInsight(draft.provider) } }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        if panel.runModal() == .OK, let u = panel.url { draft.folder = u.path }
    }

    private func field<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        HStack(spacing: Tok.s3) {
            Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
            Spacer(minLength: Tok.s3)
            content()
        }
    }
    private func note(_ s: String, warn: Bool = false) -> some View {
        Text(s).font(BC.text(12)).foregroundStyle(warn ? Tok.warning : Tok.ink3).fixedSize(horizontal: false, vertical: true)
    }
}

extension BuddyEntry {
    /// The buddy as the form shows it, for comparing with what the person changed.
    var draft: BuddyDraft { BuddyDraft(name: name, role: job, description: description, provider: provider, model: model, folder: folder, level: autonomy) }
}

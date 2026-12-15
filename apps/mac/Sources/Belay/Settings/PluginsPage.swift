import SwiftUI

// Settings, Plugins (B-057, ADR 0040): skills packaged as a folder or a git repository. Belay fetches into its own cache, shows exactly which
// files it would write into an agent's skills folder as a diff, and writes only when you confirm that plan. Nothing in a plugin is run by Belay.

struct PluginsPage: View {
    @ObservedObject private var extras = CampExtras.shared
    @State private var source = ""
    @State private var claude = true
    @State private var codex = false

    var body: some View {
        SPage(title: "Plugins", subtitle: "Skills from a folder or a git repository, added to your agents. You see every file before anything is written, and removing a plugin takes its files away.") {
            SGroup(title: "Add a plugin", footer: extras.pluginNotice ?? "A folder with belay-plugin.json, a SKILL.md, or skills/<name>/SKILL.md; or an https:// or ssh:// git URL. Nothing is written until you confirm the files below.") {
                SRow(title: "Source") {
                    TextField("Folder or git URL", text: $source).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 300, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                }
                SToggle(title: "Claude Code", detail: "~/.claude/skills", isOn: $claude)
                SToggle(title: "Codex", detail: "~/.codex/skills", isOn: $codex)
                SButton(title: extras.pluginBusy ? "Fetching…" : "Preview files", label: "Preview") {
                    let agents = (claude ? ["claude"] : []) + (codex ? ["codex"] : [])
                    guard !source.trimmingCharacters(in: .whitespaces).isEmpty else { extras.pluginNotice = "Type a folder path or a git address first."; return }
                    guard !agents.isEmpty else { extras.pluginNotice = "Switch on Claude Code or Codex: that is where the skills are written."; return }
                    extras.pluginPreview(source: source.trimmingCharacters(in: .whitespaces), agents: agents)
                }
            }
            if let plan = extras.plan { planView(plan) }
            SGroup(title: "Installed") {
                if extras.plugins.isEmpty { SRow(title: "No plugins installed") { EmptyView() } }
                ForEach(extras.plugins) { p in
                    SRow(title: p.name + (p.version.map { " \($0)" } ?? ""), detail: ([p.description.isEmpty ? nil : p.description, p.skills.joined(separator: ", "), p.source].compactMap { $0 }).joined(separator: "\n")) { EmptyView() }
                    SToggle(title: "Claude Code", isOn: toggle(p, "claude", p.agents.claude))
                    SToggle(title: "Codex", isOn: toggle(p, "codex", p.agents.codex))
                    SButton(title: "Remove \(p.name)", detail: "Deletes the files Belay added to every agent, then forgets the plugin.", label: "Remove", destructive: true) { extras.pluginRemove(p.id) }
                }
            }
        }
        .onAppear { extras.reload() }
    }

    private func toggle(_ p: InstalledPluginDTO, _ agent: String, _ on: Bool) -> Binding<Bool> {
        Binding(get: { on }, set: { want in if want { extras.pluginPreviewEnable(p.id, agent: agent) } else { extras.pluginDisable(p.id, agent: agent) } })
    }

    private func planView(_ plan: PluginPlanDTO) -> some View {
        let blocked = plan.targets.contains { !$0.conflicts.isEmpty }
        return SGroup(title: "Review before anything is written", footer: "Belay never runs these files. They only sit in the skills folder, where the agent may read them.") {
            SRow(title: plan.name + (plan.version.map { " \($0)" } ?? ""), detail: plan.description.isEmpty ? nil : plan.description) { EmptyView() }
            ForEach(plan.targets, id: \.agent) { t in
                SRow(title: t.agent == "claude" ? "Claude Code" : "Codex", detail: "\(t.writes.count) files into \(t.dir)") { EmptyView() }
            }
            ForEach(plan.skills, id: \.name) { s in
                SRow(title: s.name, detail: "\(s.files.count) files: " + s.files.prefix(6).map(\.path).joined(separator: ", ") + (s.files.count > 6 ? ", …" : "")) { EmptyView() }
            }
            ForEach(plan.warnings, id: \.self) { w in SRow(title: w) { EmptyView() } }
            ScrollView {
                Text(plan.diff).font(BC.mono(11)).foregroundStyle(Tok.ink2).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(12)
            }.frame(height: 220).background(BC.hover)
            HStack(spacing: 8) {
                Spacer()
                Button { extras.pluginCancel() } label: { chip("Cancel", Tok.ink) }.buttonStyle(.plain).bcPointer()
                Button { extras.pluginConfirm() } label: { chip(extras.pluginBusy ? "Writing…" : "Write these files", Tok.ink) }.buttonStyle(.plain).bcPointer().disabled(blocked || extras.pluginBusy).opacity(blocked ? 0.4 : 1)
            }.padding(12)
        }
    }

    private func chip(_ t: String, _ c: Color) -> some View {
        Text(t).font(BC.text(12, .medium)).foregroundStyle(c).padding(.horizontal, 12).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
    }
}

import SwiftUI

// Settings, Project safety: the project's policy file (`.belay/policy.json`) and its worktrees. The policy is the owner's list of
// things no agent may do in this project, at any approval level: read these files, run these commands, touch these branches, write
// outside the workspace. A refused action gets no card, so a tired tap can never allow it. It only ever adds refusals.

struct ProjectSafetyPage: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var safety = ProjectSafetyStore.shared
    @State private var projectId: String?
    @State private var draft = ProjectPolicyDTO()
    @State private var loadedFor: String?

    private var projects: [ProjectEntry] { core.workspaceState?.projects ?? [] }
    private var project: ProjectEntry? { projectId.flatMap { id in projects.first { $0.id == id } } ?? projects.first }
    private var state: ProjectSafetyStore.PolicyState? { project.flatMap { safety.policies[$0.id] } }

    var body: some View {
        SPage(title: "Project safety", subtitle: "Rules for one project that every agent follows, at every approval level, Full access included. Refused actions never reach you as a card.") {
            if projects.isEmpty {
                SGroup { SRow(title: "No projects yet", detail: "Add a project from New workspace first.") { EmptyView() } }
            } else {
                SGroup {
                    SChoice(title: "Project", selection: Binding(get: { project?.id ?? "" }, set: { projectId = $0; load() }), options: projects.map { ($0.id, $0.name) }, width: 220)
                }
                policyGroup
                worktreesGroup
            }
            if let n = safety.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 4) }
        }
        .onAppear { load() }
        .onChange(of: state) { _, s in if let p = s?.policy, loadedFor != project?.id { draft = p; loadedFor = project?.id } }
        .onChange(of: safety.suggestion?.projectId) { _, _ in if let s = safety.suggestion, s.projectId == project?.id { draft = s.policy } }
    }

    private func load() {
        guard let p = project else { return }
        loadedFor = nil
        safety.loadPolicy(p.id); safety.loadRows(p.id)
        if let s = safety.policies[p.id]?.policy { draft = s; loadedFor = p.id } else { draft = ProjectPolicyDTO() }
    }

    @ViewBuilder private var policyGroup: some View {
        let found = state?.found ?? false
        SGroup(title: "Policy", footer: state?.error ?? (found ? "Saved in this project at \(state?.file ?? ".belay/policy.json"). Commit it to share it. An agent can't change it: any write under .belay/ asks you." : "No policy file yet. Nothing here is enforced until you save one.")) {
            listRow("Files nobody may read", "One pattern per line. A name with no slash covers that name anywhere: .env* also covers a/.env.local.", binding(\.denyRead))
            listRow("Except these files", "Safe to read even if they match above, like .env.example.", binding(\.allowRead))
            listRow("Commands that are refused", "Words in order, * allowed. git push, db:push, drizzle-kit. Found inside npm and bun scripts and sh -c too.", binding(\.denyCommands))
            listRow("Protected branches", "No commit, merge, rebase, reset or push on these.", binding(\.protectedBranches))
            SToggle(title: "Allow writing outside the workspace folder", detail: "Off: any write outside is refused, not asked.", isOn: Binding(get: { draft.allowOutsideWorktree }, set: { draft.allowOutsideWorktree = $0 }))
            SRow(title: "Suggest a policy for this project", detail: suggestionNote) {
                HStack(spacing: 8) {
                    pill("Suggest") { if let p = project { safety.suggestPolicy(p.id) } }
                    pill("Save") { if let p = project { safety.savePolicy(p.id, draft); loadedFor = p.id } }
                }
            }
        }
    }

    private var suggestionNote: String {
        if let s = safety.suggestion, s.projectId == project?.id { return s.notes.joined(separator: " ") + " Review it, then Save." }
        return "Looks at file names and package.json. It never opens a .env file."
    }

    private func binding(_ k: WritableKeyPath<ProjectPolicyDTO, [String]>) -> Binding<String> {
        Binding(get: { PolicyText.text(draft[keyPath: k]) }, set: { draft[keyPath: k] = PolicyText.lines($0) })
    }

    private func listRow(_ title: String, _ detail: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
            Text(detail).font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            TextEditor(text: text).font(BC.mono(12)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden)
                .frame(height: 74).padding(6).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                .accessibilityLabel(title)
        }
        .padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }

    // MARK: worktrees

    @ViewBuilder private var worktreesGroup: some View {
        let rows = project.flatMap { safety.rows[$0.id] } ?? []
        SGroup(title: "Worktrees", footer: "Each is its own folder and branch under ~/.belay/worktrees. Removing one deletes the folder and keeps the branch.") {
            if rows.isEmpty { SRow(title: "No worktrees for this project", detail: "Pick Worktree setup when you start a workspace.") { EmptyView() } }
            ForEach(rows) { r in
                SRow(title: r.title, detail: WorktreeLogic.detail(r)) {
                    pill("Remove") { safety.remove(r.workspaceId, force: false) }.disabled(r.running).opacity(r.running ? 0.4 : 1)
                }
            }
            if let w = safety.warning {
                SRow(title: "Remove anyway?", detail: w.message) {
                    HStack(spacing: 8) {
                        pill("Keep it") { safety.warning = nil }
                        pill("Remove anyway") { safety.remove(w.workspaceId, force: true) }
                    }
                }
            }
        }
    }

    private func pill(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(BCHoverButtonStyle())
    }
}

/// Words for a worktree row.
enum WorktreeLogic {
    static func detail(_ r: WorktreeRowDTO) -> String {
        var bits = [r.branch]
        bits.append(r.dirty == 0 ? "clean" : "\(r.dirty) uncommitted file\(r.dirty == 1 ? "" : "s")")
        if r.ahead > 0 { bits.append("\(r.ahead) commit\(r.ahead == 1 ? "" : "s") ahead") }
        if !r.agent.isEmpty { bits.append(r.running ? "\(r.agent) is working in it" : "used by \(r.agent)") }
        return bits.joined(separator: " · ")
    }
}

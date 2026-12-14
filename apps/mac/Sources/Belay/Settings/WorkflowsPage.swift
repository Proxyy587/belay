import AppKit
import SwiftUI

// Settings, Workflows: durable multi-step runs (a buddy does a job, you approve a step, a check decides what comes next) and whole teams
// as one Markdown file. belayd owns both. Starting a workflow asks you first, an approval step is a question that waits for you
// (no answer is a no), and a team file is shown as a preview before anything is added: only what the preview showed can be installed.

struct WorkflowsPage: View {
    @ObservedObject private var tools = AutomationToolsStore.shared
    @ObservedObject private var core = CoreLink.shared
    @State private var openRun: String?
    @State private var teamName = ""

    var body: some View {
        SPage(title: "Workflows", subtitle: "Run a short list of steps, or bring in a whole team from one file. Everything asks first.") {
            if core.state != .ready {
                Text("Belay's engine isn't running, so nothing here can start yet.").font(BC.text(12)).foregroundStyle(Tok.warning)
            }
            workflows
            team
        }
        .onAppear { tools.reloadWorkflows() }
    }

    // MARK: workflows

    private var workflows: some View {
        let runs = WorkflowLogic.ordered(tools.runs)
        return SGroup(title: "Runs", footer: tools.workflowNotice ?? "A workflow file is JSON, or a small Markdown file. belayd asks before it starts and at every approval step. If you don't answer, it counts as no and the run stops.") {
            if runs.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(WorkflowLogic.emptyTitle).font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                    Text(WorkflowLogic.emptyDetail).font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(runs) { r in runRow(r) }
            SButton(title: "Run a workflow file", detail: nil, label: tools.busy ? "Working…" : "Choose a file…") { chooseWorkflow() }
        }
    }

    private func runRow(_ r: WorkflowRunDTO) -> some View {
        VStack(spacing: 0) {
            SRow(title: r.name, detail: WorkflowLogic.line(r)) {
                HStack(spacing: 8) {
                    chip(openRun == r.id ? "Hide steps" : "Steps") { withAnimation(Tok.hover) { openRun = openRun == r.id ? nil : r.id } }
                    if WorkflowLogic.isLive(r) { chip("Stop") { tools.cancelWorkflow(r.id) } }
                }
            }
            if openRun == r.id {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(WorkflowLogic.stepRows(r)) { s in
                        HStack(spacing: 8) {
                            Image(systemName: s.symbol).font(.system(size: 12)).foregroundStyle(s.status == "waiting" ? Tok.warning : s.status == "failed" ? Tok.danger : Tok.ink3).frame(width: 18)
                            Text(s.title).font(BC.text(12.5)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(WorkflowLogic.statusWord(s.status)).font(BC.text(12)).foregroundStyle(Tok.ink3)
                        }
                    }
                    if r.status == "waiting" {
                        Text("A question is waiting for your answer in its own window.").font(BC.text(12)).foregroundStyle(Tok.warning)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 12).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func chooseWorkflow() {
        let p = NSOpenPanel()
        p.canChooseFiles = true; p.canChooseDirectories = false; p.allowsMultipleSelection = false
        p.prompt = "Choose"; p.message = "Choose a workflow file (.json or .md)"
        if p.runModal() == .OK, let url = p.url { tools.startWorkflow(file: url) }
    }

    // MARK: team packs

    private var team: some View {
        SGroup(title: "Team files", footer: tools.packNotice ?? "A team file holds buddies, their jobs and routines as plain Markdown. Keys, logins and folder paths are never written into one, and imported routines start paused.") {
            if let p = tools.preview { previewRows(p.team) }
            SButton(title: "Import a team", detail: "Shows what it would add. Nothing changes until you press Add.", label: "Choose a file…") { chooseTeam() }
            SRow(title: "Export your team", detail: "Every Crew buddy and its routines, without secrets.") {
                HStack(spacing: 8) {
                    TextField("Team name", text: $teamName).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 10).frame(width: 140, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                        .accessibilityLabel("Team name")
                    chip("Export…") { exportTeam() }
                }
            }
        }
    }

    @ViewBuilder private func previewRows(_ t: TeamPreviewDTO) -> some View {
        SRow(title: t.name, detail: ([PackLogic.summary(t)] + (t.description.isEmpty ? [] : [t.description])).joined(separator: " ")) {
            HStack(spacing: 8) {
                chip("Cancel") { tools.dismissPreview() }
                chip("Add") { tools.installPreviewed() }
            }
        }
        ForEach(t.buddies) { b in
            SRow(title: b.willBeNamed == b.name ? b.name : "\(b.name) (as \(b.willBeNamed))", detail: b.job + (b.routines.isEmpty ? "" : " · " + b.routines.joined(separator: ", "))) { EmptyView() }
        }
        ForEach(t.warnings, id: \.self) { w in
            Text(w).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func chooseTeam() {
        let p = NSOpenPanel()
        p.canChooseFiles = true; p.canChooseDirectories = false; p.allowsMultipleSelection = false
        p.prompt = "Preview"; p.message = "Choose a team file (.md)"
        if p.runModal() == .OK, let url = p.url { tools.previewPack(file: url) }
    }

    private func exportTeam() {
        let p = NSSavePanel()
        p.nameFieldStringValue = PackLogic.fileName(team: teamName.isEmpty ? "team" : teamName)
        p.prompt = "Export"; p.message = "Save your team as a Markdown file"
        if p.runModal() == .OK, let url = p.url { tools.exportPack(to: url, name: teamName.trimmingCharacters(in: .whitespaces)) }
    }

    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(BCHoverButtonStyle())
    }
}

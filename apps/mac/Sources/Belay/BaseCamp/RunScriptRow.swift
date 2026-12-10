import SwiftUI

// A Run button for a project's run script, in a workspace's panel. belayd starts it in a terminal you can watch, only on this press.
// A script that came from the repository or an import is someone else's text: until you allow exactly that text, the row shows it
// with the same "Allow these scripts" answer as the project page, and Run stays off.

enum RunScriptState {
    static func availability(_ p: ProjectEntry) -> ScriptRunLogic.Availability {
        ScriptRunLogic.run(own: p.settings.run, repoRun: p.repo.run, repoApproved: p.repo.approved, imported: p.repo.imported)
    }
}

struct RunScriptRow: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject private var core = CoreLink.shared
    let workspace: WorkspaceEntry
    var showTerminal: (String) -> Void

    var body: some View {
        if let p = work.project(workspace.projectId), !workspace.archived {
            let a = RunScriptState.availability(p)
            if a != .none { content(p, a) }
        }
    }

    private func content(_ p: ProjectEntry, _ a: ScriptRunLogic.Availability) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: "play").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Run").font(BC.text(13)).foregroundStyle(Tok.ink)
                    Text(core.scriptProblem[workspace.id] ?? ScriptRunLogic.hint(a)).font(BC.text(11))
                        .foregroundStyle(core.scriptProblem[workspace.id] == nil ? Tok.ink3 : Tok.warning).lineLimit(1)
                }
                Spacer(minLength: 4)
                Button { core.runScript(workspace.id) { showTerminal($0) } } label: {
                    Text(core.runningScript == workspace.id ? "Starting…" : "Run").font(BC.text(12, .medium)).foregroundStyle(a == .ready ? BC.frame : Tok.ink3)
                        .padding(.horizontal, 14).frame(height: 26)
                        .background(Capsule().fill(a == .ready ? Tok.ink : BC.field)).contentShape(Capsule())
                }
                .buttonStyle(.plain).disabled(a != .ready || core.runningScript == workspace.id)
                .accessibilityLabel("Run the project's run script")
            }
            if case .needsApproval(let imported) = a {
                VStack(alignment: .leading, spacing: 8) {
                    Text(imported ? "Imported scripts want to run" : "This repository wants to run scripts").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                    Text("They are not yours. Read them first. Nothing runs until you allow exactly this text.").font(BC.text(11)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    Text(p.repo.run).font(BC.mono(11)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        .padding(8).frame(maxWidth: .infinity, alignment: .leading).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    Button { work.trustRepoScripts(p.id, hash: p.repo.hash) } label: {
                        Text("Allow these scripts").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 26)
                            .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                    }.buttonStyle(.plain)
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.hover))
                .overlay(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).strokeBorder(Tok.warning.opacity(0.5), lineWidth: 1))
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }
}

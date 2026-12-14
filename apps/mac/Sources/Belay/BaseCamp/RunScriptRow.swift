import SwiftUI

// A Run button for what a workspace can run (T-44): the project's run script, and the scripts the folder itself has (package.json
// scripts, Makefile targets). With several, the name is a small menu. belayd starts the one you chose in a terminal you can watch, only on
// this press, and Stop closes that terminal. A script that came from the repository or an import is someone else's text: until you
// allow exactly that text, the row shows it with the same "Allow these scripts" answer as the project page, and its Run stays off.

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
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var pickedId: String?

    private var storeKey: String { "runChoice.\(workspace.id)" }

    var body: some View {
        if let p = work.project(workspace.projectId), !workspace.archived {
            let a = RunScriptState.availability(p)
            let choices = RunLogic.choices(projectRun: a == .ready ? (p.settings.run.isEmpty ? p.repo.run : p.settings.run) : nil, scripts: core.workspaceScripts[workspace.id] ?? [])
            Group {
                if a != .none || !choices.isEmpty { content(p, a, choices) }
            }
            .onAppear { pickedId = pickedId ?? UserDefaults.standard.string(forKey: storeKey) }
        }
    }

    /// The terminal of this choice that has not exited, if any.
    private func live(_ c: RunChoice) -> TerminalDTO? {
        core.terminals.first { $0.workspaceId == workspace.id && $0.name == c.terminalName && $0.exit == nil }
    }

    private func content(_ p: ProjectEntry, _ a: ScriptRunLogic.Availability, _ choices: [RunChoice]) -> some View {
        let picked = RunLogic.selected(stored: pickedId, choices: choices)
        let running = picked.flatMap { live($0) }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: "play").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    if choices.count > 1, let picked {
                        Button { showMenu(choices, picked) } label: {
                            HStack(spacing: 5) {
                                Text(picked.title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).bcPointer().bcAnchor($frame)
                        .accessibilityLabel("Script to run, \(picked.title)").accessibilityHint("Opens a list of scripts")
                    } else {
                        Text(picked?.title ?? "Run").font(BC.text(13)).foregroundStyle(Tok.ink)
                    }
                    Text(core.scriptProblem[workspace.id] ?? (picked?.detail ?? ScriptRunLogic.hint(a))).font(picked != nil && core.scriptProblem[workspace.id] == nil ? BC.mono(11) : BC.text(11))
                        .foregroundStyle(core.scriptProblem[workspace.id] == nil ? Tok.ink3 : Tok.warning).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 4)
                if let running {
                    Button { showTerminal(running.id) } label: {
                        Text("Output").font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 6).frame(height: 26).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).bcPointer().help("See what it prints, in the Terminal tab").accessibilityLabel("Show the output in the terminal")
                    Button { core.closeTerminal(running.id) } label: {
                        Text("Stop").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                            .padding(.horizontal, 14).frame(height: 26).background(Capsule().fill(BC.field)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("Stop \(picked?.title ?? "the script")")
                } else {
                    let ready = picked != nil
                    Button { start(picked) } label: {
                        Text(core.runningScript == workspace.id ? "Starting…" : "Run").font(BC.text(12, .medium)).foregroundStyle(ready ? BC.frame : Tok.ink3)
                            .padding(.horizontal, 14).frame(height: 26)
                            .background(Capsule().fill(ready ? Tok.ink : BC.field)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer().disabled(!ready || core.runningScript == workspace.id)
                    .accessibilityLabel(picked.map { "Run \($0.title)" } ?? "Run")
                }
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
                    }.buttonStyle(.plain).bcPointer()
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.hover))
                .overlay(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).strokeBorder(Tok.warning.opacity(0.5), lineWidth: 1))
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        // A run's terminal is only known to the app by asking, so while one is live (and only then) look again every two seconds.
        .task(id: running?.id) {
            guard running != nil else { return }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                core.loadTerminals()
            }
        }
    }

    private func showMenu(_ choices: [RunChoice], _ picked: RunChoice) {
        let items = choices.map { BCMenuItem(id: $0.id, title: $0.title, detail: $0.detail, checked: $0.id == picked.id) }
        host.show(anchor: frame, items: items, minWidth: 240) { id in
            pickedId = id
            UserDefaults.standard.set(id, forKey: storeKey)
        }
    }

    private func start(_ c: RunChoice?) {
        guard let c else { return }
        core.runScript(workspace.id, script: c.id) { id in
            core.loadTerminals()
            showTerminal(id)
        }
    }
}

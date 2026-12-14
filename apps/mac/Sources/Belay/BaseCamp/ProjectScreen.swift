import SwiftUI

// A project's page (B-050): the mark, where new workspaces start, who works in them, and the scripts that set one up and tear it down.
// The scripts you type here are yours and run as written. A repository can also ship `.belay/config.toml`; that is someone else's
// text, so it is shown here and nothing in it runs until you press Allow, and a changed file asks again.

struct ProjectScreen: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @ObservedObject private var prefs = AgentPrefs.shared
    @ObservedObject private var core = CoreLink.shared
    let id: String
    @State private var draft = ProjectSettingsEntry()
    @State private var loaded: String?
    @State private var saving = false

    private var project: ProjectEntry? { work.project(id) }

    var body: some View {
        Group {
            if let p = project { page(p) } else {
                Text("This project is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .onAppear { load() }
        .onChange(of: project?.settings) { old, new in
            // What belayd keeps (the prefix is tidied) replaces the draft after a save, or when nothing was being edited.
            if let new, saving || draft == old { draft = new; saving = false }
        }
    }

    private func load() {
        guard loaded != id, let p = project else { return }
        draft = p.settings; loaded = id
    }

    private func page(_ p: ProjectEntry) -> some View {
        let changed = draft != p.settings
        return SPage(title: p.name, subtitle: (p.path as NSString).abbreviatingWithTildeInPath) {
            VStack(alignment: .leading, spacing: 22) {
                if p.repo.found { repoCard(p) }
                importCard(p)
                SGroup(title: "Open a PR or branch", footer: "Starts a workspace from work that already exists. A bare number needs this project; a pull request link finds its own.") {
                    OpenRefField(projectId: p.id) { id in withAnimation(Tok.open) { nav.open(.workspace(id)) } }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                }
                SGroup(title: "New workspaces", footer: "Each one starts from the base branch, on a branch named with the prefix.") {
                    SRow(title: "Icon", detail: "An emoji or a letter") {
                        field($draft.icon, "\(p.mark)", width: 56, mono: false)
                    }
                    SRow(title: "Base branch") {
                        BCPill(symbol: "point.topleft.down.to.point.bottomright.curvepath", title: draft.baseBranch.isEmpty ? "\(p.defaultBranch) (default)" : draft.baseBranch,
                               items: [BCMenuItem(id: "", title: "\(p.defaultBranch) (default)", checked: draft.baseBranch.isEmpty)] +
                                   p.branches.filter { $0 != p.defaultBranch }.map { BCMenuItem(id: $0, title: $0, checked: $0 == draft.baseBranch) }) { draft.baseBranch = $0 }
                    }
                    SRow(title: "Default agent", detail: "Used when you start a workspace here") {
                        BCPill(symbol: "sparkles", title: agentName(draft.agent),
                               items: [BCMenuItem(id: "", title: "The one I used last", checked: draft.agent.isEmpty)] +
                                   prefs.usable.map { BCMenuItem(id: $0.id, title: $0.name, checked: $0.id == draft.agent) }) { draft.agent = $0 }
                    }
                    SRow(title: "Branch prefix", detail: "For example belay/ or feat/") {
                        field($draft.branchPrefix, "none", width: 160, mono: true)
                    }
                }
                SGroup(title: "Scripts", footer: "Yours run as written, in the new workspace's folder, in a terminal you can watch. Local workspaces never run them.") {
                    script("Install", "Runs first in a new workspace", $draft.install)
                    script("Setup", "Runs after install", $draft.setup)
                    script("Run", "Starts when you press Run in a workspace", $draft.run)
                    script("Teardown", "Runs when a workspace is archived, before its folder goes", $draft.teardown)
                    runRow(p)
                }
                workspaces(p)
            }
            .overlay(alignment: .topTrailing) { saveBar(p, changed: changed) }
        }
        .onAppear { load() }
    }

    // MARK: pieces

    private func agentName(_ id: String) -> String {
        id.isEmpty ? "The one I used last" : prefs.choice(id)?.name ?? id
    }

    private func field(_ text: Binding<String>, _ prompt: String, width: CGFloat, mono: Bool) -> some View {
        TextField("", text: text, prompt: Text(prompt).foregroundStyle(Tok.ink3))
            .textFieldStyle(.plain).bcTextCursor().font(mono ? BC.mono(12) : BC.text(13)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: width, height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
    }

    private func script(_ title: String, _ detail: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(BC.text(13)).foregroundStyle(Tok.ink)
                Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            TextField("", text: text, prompt: Text("Nothing").foregroundStyle(Tok.ink3), axis: .vertical)
                .textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink).lineLimit(1...6)
                .padding(.horizontal, 10).padding(.vertical, 7)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                .accessibilityLabel("\(title) script")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }

    /// Press Run for the saved run script, in one of this project's workspaces. A repository's or an import's script stays off until the
    /// card above is answered (belayd refuses it too).
    @ViewBuilder private func runRow(_ p: ProjectEntry) -> some View {
        let a = RunScriptState.availability(p)
        let live = work.workspaces.filter { $0.projectId == p.id && !$0.archived }.sorted { $0.createdAt > $1.createdAt }
        if a != .none {
            let ready = a == .ready && !live.isEmpty
            let problem = live.compactMap { core.scriptProblem[$0.id] }.first
            let hint = problem ?? (a == .ready && live.isEmpty ? "Make a workspace first. Run starts in one." : ScriptRunLogic.hint(a))
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Run now").font(BC.text(13)).foregroundStyle(Tok.ink)
                    Text(hint).font(BC.text(12)).foregroundStyle(problem == nil ? Tok.ink3 : Tok.warning).lineLimit(2)
                }
                Spacer(minLength: 8)
                BCPill(symbol: "play", title: "Run in…",
                       items: live.map { BCMenuItem(id: $0.id, title: $0.title, symbol: "arrow.triangle.branch") }) { id in
                    core.runScript(id) { _ in withAnimation(Tok.open) { nav.open(.workspace(id)) } }
                }
                .disabled(!ready).opacity(ready ? 1 : 0.5)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
        }
    }

    /// Save and Revert show up only when something changed, so a page you only read stays quiet.
    @ViewBuilder private func saveBar(_ p: ProjectEntry, changed: Bool) -> some View {
        if changed {
            HStack(spacing: 8) {
                Button("Revert") { withAnimation(Tok.hover) { draft = p.settings } }
                    .buttonStyle(.plain).bcPointer().font(BC.text(12)).foregroundStyle(Tok.ink2)
                Button { saving = true; work.saveSettings(p.id, draft) } label: {
                    Text("Save").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28)
                        .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().keyboardShortcut("s", modifiers: .command)
            }
            .transition(.opacity)
            .offset(y: -34)
        }
    }

    /// The repository's own scripts: shown in full, never run until allowed, and a change to the file asks again.
    @ViewBuilder private func repoCard(_ p: ProjectEntry) -> some View {
        let r = p.repo
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: r.approved ? "checkmark.seal" : "exclamationmark.shield").font(.system(size: 13)).foregroundStyle(r.approved ? BC.add : Tok.warning)
                Text(r.approved ? (r.imported ? "Imported scripts are allowed" : "Repository scripts are allowed")
                     : r.imported ? "Imported scripts want to run"
                     : r.error != nil || r.scripts.isEmpty ? "This repository has a .belay/config.toml" : "This repository wants to run scripts")
                    .font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
            }
            if let e = r.error {
                Text(e).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
            } else if r.scripts.isEmpty {
                Text("It sets no scripts.").font(BC.text(12)).foregroundStyle(Tok.ink3)
            } else {
                if !r.approved {
                    Text("They come from the repository, not from you, and run on your Mac. Read them first. Nothing runs until you allow it, and a changed file asks again.")
                        .font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(r.scripts, id: \.name) { s in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(s.name).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).frame(width: 62, alignment: .leading)
                            Text(s.text).font(BC.mono(12)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if !r.ports.isEmpty {
                        HStack(spacing: 10) {
                            Text("ports").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).frame(width: 62, alignment: .leading)
                            Text(r.ports.map(String.init).joined(separator: ", ")).font(BC.mono(12)).foregroundStyle(Tok.ink)
                        }
                    }
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                if p.settings.hasAnyScript {
                    Text("A script you wrote below replaces the repository's for that step.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                }
                HStack(spacing: 8) {
                    if r.approved {
                        Button { work.trustRepoScripts(p.id, hash: "") } label: {
                            Text("Stop allowing").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 14).frame(height: 28)
                                .background(Capsule().fill(BC.selected)).contentShape(Capsule())
                        }.buttonStyle(.plain).bcPointer()
                    } else {
                        Button { work.trustRepoScripts(p.id, hash: r.hash) } label: {
                            Text("Allow these scripts").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28)
                                .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                        }.buttonStyle(.plain).bcPointer()
                    }
                    if let n = work.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2) }
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(r.approved || r.error != nil || r.scripts.isEmpty ? BC.line : Tok.warning.opacity(0.5), lineWidth: 1))
    }

    /// Bring this repository's Paradev (or Superset) setup over. Looking reads files only. Importing keeps what you saw, and it still asks
    /// (the card above) before anything runs. belayd reads and decides; this only shows it.
    @ViewBuilder private func importCard(_ p: ProjectEntry) -> some View {
        let preview = core.importPreviews[p.id]
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("Import from Paradev").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                if preview == nil {
                    Button { core.previewImport(p.id) } label: {
                        Text(p.repo.imported ? "Look again" : "Look for a setup").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 14).frame(height: 28)
                            .background(Capsule().fill(BC.selected)).contentShape(Capsule())
                    }.buttonStyle(.plain).bcPointer()
                    if p.repo.imported {
                        Button { core.applyImport(p.id, hash: "") } label: {
                            Text("Forget the import").font(BC.text(12)).foregroundStyle(Tok.ink2)
                        }.buttonStyle(.plain).bcPointer()
                    }
                }
            }
            if let i = preview {
                if !i.found {
                    Text("Nothing to import. This repository has no .paradev or .superset setup. Your own scripts below work the same way.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Read from \(i.sources.joined(separator: ", ")). Nothing has run. Importing keeps these scripts, and you still allow them before they run.")
                        .font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(i.scriptRows, id: \.name) { s in
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text(s.name).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).frame(width: 62, alignment: .leading)
                                Text(s.text).font(BC.mono(12)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        if !i.ports.isEmpty {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text("ports").font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).frame(width: 62, alignment: .leading)
                                Text(i.ports.map { $0.label.isEmpty ? "\($0.port)" : "\($0.port) \($0.label)" }.joined(separator: ", ")).font(BC.mono(12)).foregroundStyle(Tok.ink)
                            }
                        }
                    }
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    let aliases = i.envVars.filter { !$0.becomes.isEmpty }
                    if !aliases.isEmpty {
                        Text("Variables map across: " + aliases.map { "\($0.name) is \($0.becomes)" }.joined(separator: ", ") + ".").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                    }
                    ForEach(i.notes, id: \.self) { Text($0).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
                }
                HStack(spacing: 8) {
                    if i.found && i.scriptRows.isEmpty && i.ports.isEmpty {
                        Text("A setup was found, but it holds no scripts or ports Belay can use.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    }
                    if i.found && !i.hash.isEmpty && !(i.scriptRows.isEmpty && i.ports.isEmpty) {
                        Button { core.applyImport(p.id, hash: i.hash) } label: {
                            Text("Import \(MigrateLogic.summary(i))").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28)
                                .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                        }.buttonStyle(.plain).bcPointer()
                    }
                    Button { core.dropImportPreview(p.id) } label: {
                        Text(i.found ? "Not now" : "Close").font(BC.text(12)).foregroundStyle(Tok.ink2)
                    }.buttonStyle(.plain).bcPointer()
                    if let n = core.workspaceNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2) }
                }
            } else {
                if let why = core.importProblem[p.id] {
                    Text(why).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                }
                Text(p.repo.imported ? "Imported from \(p.repo.sources.joined(separator: ", ")). Use Look again to read the files afresh." : "Reads .paradev or .superset in this repository: setup, run and teardown scripts and port labels. Reading never runs anything.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }

    private func workspaces(_ p: ProjectEntry) -> some View {
        let mine = work.workspaces.filter { $0.projectId == p.id }.sorted { $0.createdAt > $1.createdAt }
        return SGroup(title: "Workspaces") {
            if mine.isEmpty {
                Text("None yet. Press the pencil to give a Crew buddy a task here.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    .padding(.horizontal, 14).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(mine) { w in
                Button { withAnimation(Tok.hover) { nav.open(.workspace(w.id)) } } label: {
                    HStack(spacing: 10) {
                        Text(w.title).font(BC.text(13)).foregroundStyle(w.archived ? Tok.ink3 : Tok.ink).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(w.local ? "local" : w.branch).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.middle).frame(maxWidth: 200, alignment: .trailing)
                        TimelineView(.everyMinute) { ctx in Text(DiffLogic.ago(w.createdAt, now: ctx.date)).font(BC.text(11)).foregroundStyle(Tok.ink3).frame(width: 52, alignment: .trailing) }
                    }
                    .padding(.horizontal, 14).frame(height: 40).contentShape(Rectangle())
                    .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
                }
                .buttonStyle(.plain).bcPointer().accessibilityLabel("\(w.title)\(w.archived ? ", settled" : "")")
            }
        }
    }
}

extension ProjectSettingsEntry {
    var hasAnyScript: Bool { ![install, setup, run, teardown].allSatisfy(\.isEmpty) }
}

/// The mark in front of a project's name: its emoji or letters on a quiet tile. Never an image.
struct ProjectMark: View {
    let project: ProjectEntry
    var size: CGFloat = 18
    var body: some View {
        Text(project.mark).font(.system(size: size * 0.62, weight: .medium)).foregroundStyle(Tok.ink2)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).fill(BC.hover))
            .accessibilityHidden(true)
    }
}

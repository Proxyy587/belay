import SwiftUI

// Fan out and merge back (T-47), one sheet with three parts. Audit: saved searches whose findings you accept or dismiss, then "Fix N in
// parallel" gives each accepted finding its own agent, worktree and branch. Agents: one list of them all, with who is waiting on you.
// Merge: this branch's commits, merged into its base with the checks run on the result first. Nothing here pushes.

struct ParallelSheet: View {
    let workspace: WorkspaceEntry
    let close: () -> Void
    var openWorkspace: (String) -> Void
    private enum Part: Hashable { case audit, agents, merge }
    @ObservedObject private var par = ParallelStore.shared
    @ObservedObject private var checks = ChecksStore.shared
    @State private var part = Part.audit
    @State private var recipeId: String?
    @State private var pasted = ""
    @State private var instruction = ""
    @State private var making = false
    @State private var newName = ""
    @State private var newPattern = ""
    @State private var newGlobs = ""
    @State private var runChecks = true
    @State private var mergeTarget: String?

    private var project: String { workspace.projectId }
    private var recipes: [RecipeDTO] { par.recipes[project] ?? [] }
    private var recipe: RecipeDTO? { recipes.first { $0.id == recipeId } ?? recipes.first }
    private var found: [RecipeFindingDTO] { recipe.flatMap { par.findings[ParallelStore.key(project, $0.id)] } ?? [] }
    private var accepted: [RecipeFindingDTO] { found.filter { $0.decision == "accept" } }
    private var typed: [FanoutLogic.Finding] { FanoutLogic.parseList(pasted) }
    private var toStart: [FanoutLogic.Finding] { accepted.map { FanoutLogic.Finding(title: ($0.text.isEmpty ? "Fix" : $0.text), file: $0.file, line: $0.line) } + typed }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                BCSegmented(items: [(Part.audit, "Audit"), (.agents, "Agents"), (.merge, "Merge back")], selection: $part)
                Spacer()
                GitPill(title: "Close") { close() }
            }
            .padding(16)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 12) {
                    switch part {
                    case .audit: audit
                    case .agents: agents
                    case .merge: merge
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 16).frame(maxWidth: .infinity, alignment: .leading)
            }
            if let n = par.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.horizontal, 16).padding(.bottom, 12).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .frame(minWidth: 560, idealWidth: 640, minHeight: 440, idealHeight: 560)
        .background(BC.frame)
        .onAppear {
            par.loadRecipes(project); par.loadGroups(project); par.plan(workspace.id)
            #if DEBUG
            let a = CommandLine.arguments
            if a.contains("--parallel-agents") { part = .agents } else if a.contains("--parallel-merge") { part = .merge }
            #endif
        }
    }

    // MARK: audit

    @ViewBuilder private var audit: some View {
        sectionTitle("Saved searches")
        if recipes.isEmpty && !making { Text("A saved search finds the same kind of thing again, such as every console.log or TODO. Review what it finds, then send the ones you accept to agents.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
        HStack(spacing: 6) {
            ForEach(recipes) { r in
                Button { recipeId = r.id; par.runRecipe(project, r.id, workspace: workspace.id) } label: {
                    Text(r.name).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1).padding(.horizontal, 12).frame(height: 28)
                        .background(Capsule().fill(r.id == recipe?.id ? BC.selected : BC.hover)).contentShape(Capsule())
                }.buttonStyle(.plain).bcPointer().accessibilityLabel("Run \(r.name)")
            }
            GitPill(title: making ? "Cancel" : "New search") { making.toggle() }
            Spacer(minLength: 0)
        }
        if making { newRecipe }
        if let r = recipe, !making {
            HStack {
                Text("\(r.pattern)  in  \(r.globs.isEmpty ? "all files" : r.globs.joined(separator: ", "))").font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                Spacer()
                Button { par.deleteRecipe(project, r.id); recipeId = nil } label: { Text("Delete").font(BC.text(11)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain).bcPointer()
            }
            if par.busy.contains(ParallelStore.key(project, r.id)) { Text("Searching…").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            else if found.isEmpty { Text("Press the search above to run it. Nothing found yet.").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            ForEach(found) { f in findingRow(f, r) }
            if par.truncated.contains(ParallelStore.key(project, r.id)) { Text("Showing the first matches. Narrow the search to see the rest.").font(BC.text(11)).foregroundStyle(Tok.ink3) }
        }
        sectionTitle("Or paste a list")
        TextEditor(text: $pasted).font(BC.mono(12)).scrollContentBackground(.hidden).frame(height: 70).padding(6)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
            .accessibilityLabel("Findings, one per line")
        Text("One finding per line. Start a line with path/file.ts:12 to point at a place.").font(BC.text(11)).foregroundStyle(Tok.ink3)
        TextField("What each agent should do (optional)", text: $instruction).textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).padding(.horizontal, 10).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
        HStack(spacing: 10) {
            Text(FanoutLogic.overCap(toStart.count) ?? "\(accepted.count) accepted, \(typed.count) listed").font(BC.text(12)).foregroundStyle(Tok.ink3)
            Spacer()
            let pick = AgentPrefs.shared.resolved(thread: workspace.id)
            GitPill(title: par.busy.contains("fanout") ? "Starting…" : FanoutLogic.startLabel(toStart.count), primary: true, enabled: !toStart.isEmpty && pick?.canChat == true && !par.busy.contains("fanout")) {
                guard let pick else { return }
                par.start(project, findings: Array(toStart.prefix(FanoutLogic.cap)), engine: pick.engine, mode: pick.mode, instruction: instruction)
                part = .agents
            }
        }
        if AgentPrefs.shared.resolved(thread: workspace.id)?.canChat != true { Text("Pick an agent under the chat box first.").font(BC.text(11)).foregroundStyle(Tok.warning) }
    }

    private var newRecipe: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("Name", $newName, "Console logs")
            field("Pattern (regular expression)", $newPattern, "console\\.log")
            field("Only in (comma separated, optional)", $newGlobs, "src/**/*.ts")
            HStack { Spacer()
                GitPill(title: "Save", primary: true, enabled: !newName.trimmingCharacters(in: .whitespaces).isEmpty && !newPattern.isEmpty) {
                    let id = String(newName.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "-" }.prefix(40)).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
                    par.saveRecipe(project, id: id.isEmpty ? "search" : id, name: newName, pattern: newPattern, globs: PolicyText.lines(newGlobs.replacingOccurrences(of: ",", with: "\n")), fix: "")
                    recipeId = id; making = false; newName = ""; newPattern = ""; newGlobs = ""
                }
            }
        }
    }

    private func field(_ label: String, _ text: Binding<String>, _ hint: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(BC.text(11)).foregroundStyle(Tok.ink3)
            TextField(hint, text: text).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).padding(.horizontal, 10).frame(height: 30)
                .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
        }
    }

    private func findingRow(_ f: RecipeFindingDTO, _ r: RecipeDTO) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(f.text).font(BC.mono(11)).foregroundStyle(f.decision == "dismiss" ? Tok.ink3 : Tok.ink).lineLimit(1).strikethrough(f.decision == "dismiss")
                Text("\(f.file):\(f.line)").font(BC.mono(10)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.head)
            }
            Spacer(minLength: 4)
            choice("Accept", on: f.decision == "accept") { par.review(project, r.id, f.key, f.decision == "accept" ? "pending" : "accept") }
            choice("Dismiss", on: f.decision == "dismiss") { par.review(project, r.id, f.key, f.decision == "dismiss" ? "pending" : "dismiss") }
        }
        .padding(.horizontal, 10).padding(.vertical, 6).background(RoundedRectangle(cornerRadius: Tok.rThumb, style: .continuous).fill(Tok.raised))
    }

    private func choice(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(BC.text(11, .medium)).foregroundStyle(on ? BC.frame : Tok.ink2).padding(.horizontal, 10).frame(height: 24)
                .background(Capsule().fill(on ? Tok.ink : BC.hover)).contentShape(Capsule())
        }.buttonStyle(.plain).bcPointer().accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: agents

    @ViewBuilder private var agents: some View {
        let list = par.groups[project] ?? []
        if list.isEmpty { PanelEmpty(title: "No parallel agents yet", detail: "Accept findings in Audit, or paste a list, and Belay starts one agent for each in its own worktree.").frame(maxWidth: .infinity, minHeight: 160) }
        ForEach(list) { g in
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(FanoutLogic.queueLine(g)).font(BC.text(13, .medium)).foregroundStyle(g.waiting > 0 ? Tok.warning : Tok.ink)
                    Spacer()
                    Button { par.loadGroups(project) } label: { Text("Refresh").font(BC.text(11)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain).bcPointer()
                }
                ForEach(g.items) { i in agentRow(i) }
            }
        }
    }

    private func agentRow(_ i: FanoutItemDTO) -> some View {
        HStack(spacing: 8) {
            Circle().fill(i.state == "blocked" ? Tok.warning : i.state == "working" ? Tok.live : Tok.ink3.opacity(0.4)).frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 2) {
                Text(i.title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                Text(i.waiting.map { "Waiting: \($0)" } ?? "\(FanoutLogic.stateWord(i)), \(i.dirty) changed, \(i.ahead) committed").font(BC.text(11)).foregroundStyle(i.waiting == nil ? Tok.ink3 : Tok.warning).lineLimit(1)
                if i.alarms > 0 { Text("Reached outside its worktree \(i.alarms) \(i.alarms == 1 ? "time" : "times")").font(BC.text(11)).foregroundStyle(Tok.danger) }
            }
            Spacer(minLength: 4)
            if !i.archived {
                GitPill(title: i.state == "blocked" ? "Answer" : "Open") { openWorkspace(i.workspaceId) }
                GitPill(title: "Merge…", enabled: i.ahead > 0) { mergeTarget = i.workspaceId; par.plan(i.workspaceId); part = .merge }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 6).background(RoundedRectangle(cornerRadius: Tok.rThumb, style: .continuous).fill(Tok.raised))
    }

    // MARK: merge

    @ViewBuilder private var merge: some View {
        let id = mergeTarget ?? workspace.id
        if let plan = par.plans[id] {
            Text(FanoutLogic.mergeHeadline(plan)).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
            ForEach(plan.commits, id: \.sha) { c in
                HStack(spacing: 8) { Text(c.sha).font(BC.mono(11)).foregroundStyle(Tok.ink3); Text(c.subject).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1) }
            }
            if plan.dirty > 0 { Text("\(plan.dirty) uncommitted \(plan.dirty == 1 ? "change" : "changes") in the worktree will not be merged.").font(BC.text(12)).foregroundStyle(Tok.warning) }
            if let b = plan.blocked { Text(b).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
            Button { runChecks.toggle() } label: {
                HStack(spacing: 6) { Image(systemName: runChecks ? "checkmark.circle.fill" : "circle").font(.system(size: 12)); Text("Run the checks on the merge result first").font(BC.text(12)) }.foregroundStyle(Tok.ink)
            }.buttonStyle(.plain).bcPointer().accessibilityAddTraits(runChecks ? .isSelected : [])
            Text("The merge is only kept if the checks pass. If not, nothing changes. Belay never pushes.").font(BC.text(11)).foregroundStyle(Tok.ink3)
            HStack { Spacer()
                GitPill(title: par.busy.contains("merge.\(id)") ? "Merging…" : "Merge into \(plan.base)", primary: true, enabled: plan.blocked == nil && !par.busy.contains("merge.\(id)")) { par.merge(id, checks: runChecks) }
            }
        } else {
            Text("Looking at the branch…").font(BC.text(12)).foregroundStyle(Tok.ink3)
        }
        if let r = par.results[id] {
            Text(r.message).font(BC.text(12, .medium)).foregroundStyle(r.outcome == "merged" ? Tok.live : Tok.warning).fixedSize(horizontal: false, vertical: true)
            ForEach(r.conflicts, id: \.self) { Text($0).font(BC.mono(11)).foregroundStyle(Tok.ink2) }
            ForEach(r.checks) { c in
                HStack(spacing: 6) { Image(systemName: c.state == "pass" ? "checkmark" : c.state == "fail" ? "xmark" : "minus").font(.system(size: 10)).foregroundStyle(c.state == "fail" ? Tok.danger : Tok.ink3); Text("\(c.name)  \(ChecksLogic.stateWord(c))").font(BC.text(12)).foregroundStyle(Tok.ink2) }
            }
        }
    }

    private func sectionTitle(_ s: String) -> some View { Text(s).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).padding(.top, 4) }
}

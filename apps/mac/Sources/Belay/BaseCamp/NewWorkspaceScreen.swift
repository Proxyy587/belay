import SwiftUI

// The new-workspace prompt (Paradev's): describe the task, pick who does it and where, press send. Belay's twist: the "who" is a
// buddy, and the "where" is always its own worktree, so two buddies never touch each other's files.

struct NewWorkspaceScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared
    @State private var local = false
    /// Race: one prompt, several contenders, each in its own worktree.
    @State private var racing = false
    @State private var drafts: [ContenderDraft] = []
    @State private var verify = ""
    @ObservedObject private var prefs = AgentPrefs.shared
    @State private var prompt = ""
    @State private var projectId: String?
    @State private var buddyId: String?
    @State private var base: String?
    @State private var pending: (title: String, buddy: String, text: String, known: Set<String>)?
    @FocusState private var focused: Bool
    @State private var openingRef = false
    @State private var setup = WorktreeSetup()
    @ObservedObject private var safety = ProjectSafetyStore.shared

    /// The project you chose, else the one you used last, else the first: starting a task asks for nothing it can guess.
    private var project: ProjectEntry? {
        projectId.flatMap { work.project($0) } ?? NewTaskLogic.project(last: NewTaskLogic.recall(), among: work.projects.map(\.id)).flatMap { work.project($0) }
    }
    private var buddy: BuddyEntry? { buddyId.flatMap { store.buddy($0) } ?? store.buddies.first { $0.id != "beepo" } ?? store.buddies.first }
    /// A project's default agent (its page) becomes the box's agent while that project is chosen, if that agent can chat now.
    private func useProjectAgent() {
        guard let a = project?.settings.agent, !a.isEmpty, prefs.choice(a) != nil, prefs.defaultAgent != a else { return }
        prefs.setDefaultAgent(a)
    }
    private var pick: AgentPick? { AgentPrefs.shared.resolved(thread: nil) }
    /// "Describe a task for Claude Code": the line names who will do it.
    private var placeholder: String {
        NewTaskLogic.placeholder(agentName: pick.flatMap { p in core.engines.first(where: { $0.id == p.engine })?.status.name })
    }
    private var canSend: Bool {
        let text = !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && project != nil && pending == nil
        return racing ? text && drafts.count >= RaceLogic.minContenders : text && buddy != nil
    }

    var body: some View {
        ZStack(alignment: .top) {
            DotField()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "plus.square.on.square").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                    Text("New workspace").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16).frame(height: 44)
                Spacer(minLength: 0)
                column
                Spacer(minLength: 0)
                DayBriefCard().padding(.bottom, 18)
                Spacer(minLength: 0)
            }
        }
        .onAppear { focused = true; useProjectAgent(); if PaletteHandoff.shared.takeRace() { racing = true } }
        .onReceive(PaletteHandoff.shared.$race) { r in if r, PaletteHandoff.shared.takeRace() { racing = true } }
        .onChange(of: work.workspaces) { _, list in
            guard let p = pending, let w = list.first(where: { !p.known.contains($0.id) && $0.title == p.title && $0.buddy == p.buddy }) else { return }
            finish(w.id, p.buddy, p.text)
        }
        .onChange(of: work.notice) { _, n in if n != nil { pending = nil } }
    }

    private var column: some View {
        VStack(spacing: 10) {
            if core.state != .ready { engineOffCard } else if work.projects.isEmpty { addProjectCard } else { composer; chips; setupRow; suggestions; openExisting }
            if racing, let n = core.raceNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
            if let n = work.notice ?? store.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
        }
        .frame(maxWidth: 592)
        .padding(.horizontal, 24)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField(placeholder, text: $prompt, axis: .vertical)
                .textFieldStyle(.plain).bcTextCursor().font(BC.text(15)).foregroundStyle(Tok.ink)
                .lineLimit(3...9).focused($focused)
                .onSubmit { if canSend { submit() } }
                .accessibilityLabel("Describe a task")
            if racing { raceBuilder }
            HStack(spacing: 8) {
                if !racing {
                    BCPill(title: buddy?.name ?? "Crew buddy", face: buddy?.sprite,
                           items: store.buddies.map { BCMenuItem(id: $0.id, title: $0.name, face: $0.sprite, detail: $0.job, checked: $0.id == buddy?.id) }) { buddyId = $0 }
                    .help("Which Crew buddy does it")
                }
                BCPill(symbol: racing ? "flag.2.crossed" : "person", title: racing ? "Race" : "One agent",
                       items: [BCMenuItem(id: "one", title: "One agent", symbol: "person", detail: "one Crew buddy, one workspace", checked: !racing),
                               BCMenuItem(id: "race", title: "Race", symbol: "flag.2.crossed", detail: "2 to 5 agents, one prompt, pick the best", checked: racing)], openUp: true) { id in
                    racing = (id == "race")
                    if racing, drafts.isEmpty { seedDrafts() }
                }
                .help("Give the same prompt to several agents, each in its own worktree, and compare")
                Spacer(minLength: 0)
                if !racing { AgentPickerBar(thread: nil) }
                BCSendButton(size: 30, enabled: canSend, label: racing ? "Start race" : "Create workspace", action: submit)
            }
        }
        .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }

    /// Project, worktree and base branch, as Paradev lays them under its prompt.
    private var chips: some View {
        HStack(spacing: 8) {
            BCPill(symbol: "folder", title: project?.name ?? "Project",
                   items: work.projects.map { BCMenuItem(id: $0.id, title: $0.name, symbol: "folder", checked: $0.id == project?.id) } + [.line, BCMenuItem(id: "__add", title: "Add a project…", symbol: "plus")]) { id in
                if id == "__add" { chooseFolder() } else { projectId = id; base = nil; useProjectAgent() }
            }
            if !racing {
            BCPill(symbol: local ? "folder" : "arrow.triangle.branch", title: local ? "Local" : PlainWords.t("Worktree"),
                   items: [BCMenuItem(id: "worktree", title: PlainWords.t("Worktree"), symbol: "arrow.triangle.branch", detail: PlainWords.git ? "own copy and branch" : "own copy", checked: !local),
                           BCMenuItem(id: "local", title: "Local", symbol: "folder", detail: "this folder, as it is", checked: local)]) { local = ($0 == "local") }
            .help(PlainWords.t(local ? "The agent works in your project folder itself, on its current branch" : "Each workspace gets its own git worktree and branch, so Crew buddies never touch each other's files"))
            }
            if !local || racing {
                BCPill(symbol: "point.topleft.down.to.point.bottomright.curvepath", title: base ?? project?.startBranch ?? "main",
                       items: (project?.branches ?? ["main"]).map { BCMenuItem(id: $0, title: $0, checked: $0 == (base ?? project?.startBranch)) }) { base = $0 }
                .help(PlainWords.t("The branch it starts from"))
            }
            BCPill(symbol: "desktopcomputer", title: NewTaskLogic.device,
                   items: [BCMenuItem(id: "mac", title: NewTaskLogic.device, symbol: "desktopcomputer", detail: NewTaskLogic.deviceDetail, checked: true)]) { _ in }
            .help("Where the agent runs. Today that is this Mac.")
            Spacer(minLength: 0)
            Text(NewTaskLogic.hint(canSend: canSend, racing: racing, hasProject: project != nil)).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1)
        }
    }

    /// Install and env choices for a new worktree (T-41). Not shown for Local or a race.
    @ViewBuilder private var setupRow: some View {
        if !local && !racing {
            WorktreeSetupRow(projectId: project?.id, setup: $setup)
                .onAppear { if let id = project?.id { safety.loadPlan(id) } }
                .onChange(of: project?.id) { _, id in setup = WorktreeSetup(); if let id { safety.loadPlan(id) } }
        }
    }

    /// Three starting points for an empty box. Pressing one fills it; nothing is sent until you press Return.
    @ViewBuilder private var suggestions: some View {
        if NewTaskLogic.showsSuggestions(prompt: prompt, racing: racing) {
            HStack(spacing: 8) {
                ForEach(NewTaskLogic.suggestions) { s in
                    Button { prompt = s.text; focused = true } label: {
                        HStack(spacing: 6) {
                            Image(systemName: s.symbol).font(.system(size: 11, weight: .medium)).foregroundStyle(Tok.ink3)
                            Text(s.text).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).lineLimit(1)
                        }
                        .padding(.horizontal, 12).frame(height: 28)
                        .background(Capsule().fill(BC.hover)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("Use the suggestion: \(s.text)")
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .transition(.opacity)
        }
    }

    /// Start from work that already exists: a pull request or a branch becomes a workspace, no prompt needed.
    @ViewBuilder private var openExisting: some View {
        if !racing {
            VStack(alignment: .leading, spacing: 8) {
                Button { withAnimation(Tok.hover) { openingRef.toggle() } } label: {
                    HStack(spacing: 6) {
                        Text("Open a PR or branch as a workspace").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                        Image(systemName: openingRef ? "chevron.up" : "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3)
                    }
                    .padding(.horizontal, 4).frame(height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
                if openingRef {
                    OpenRefField(projectId: project?.id) { id in withAnimation(Tok.open) { nav.open(.workspace(id)) } }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: race

    struct ContenderDraft: Identifiable, Equatable { let id = UUID(); var engine: String; var model: String? }

    private func seedDrafts() {
        let engine = prefs.resolved(thread: nil)?.engine ?? prefs.usable.first?.id ?? "claude"
        drafts = [ContenderDraft(engine: engine, model: nil), ContenderDraft(engine: engine, model: nil)]
    }

    /// One row per contender: agent, model, remove. The same agent twice with different models is fine.
    private var raceBuilder: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(drafts.enumerated()), id: \.element.id) { i, d in
                HStack(spacing: 8) {
                    Text("\(i + 1)").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).frame(width: 14)
                    BCPill(symbol: "terminal", title: prefs.choice(d.engine)?.name ?? d.engine,
                           items: prefs.usable.map { BCMenuItem(id: $0.id, title: $0.name, checked: $0.id == d.engine) }) { id in
                        if let k = drafts.firstIndex(where: { $0.id == d.id }) { drafts[k].engine = id; drafts[k].model = nil }
                    }
                    BCPill(title: modelTitle(d), items: modelItems(d)) { id in
                        if let k = drafts.firstIndex(where: { $0.id == d.id }) { drafts[k].model = id == "default" ? nil : id }
                    }
                    Spacer(minLength: 0)
                    if drafts.count > RaceLogic.minContenders {
                        BCIconButton(symbol: "xmark", label: "Remove contender \(i + 1)", size: 24) { drafts.removeAll { $0.id == d.id } }
                    }
                }
            }
            HStack(spacing: 8) {
                if drafts.count < RaceLogic.maxContenders {
                    Button { if let last = drafts.last { drafts.append(ContenderDraft(engine: last.engine, model: nil)) } } label: {
                        Text("Add contender").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 26).background(Capsule().fill(BC.hover)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer()
                }
                TextField("Optional: runs this command on your Mac after each contender finishes, e.g. bun test", text: $verify)
                    .textFieldStyle(.plain).bcTextCursor().font(BC.mono(11)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(height: 26).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                    .accessibilityLabel("Command to run on your Mac after each contender finishes")
                    .help("Runs this command on your Mac, in each contender's own folder, after it finishes. It does not ask first; it is only ever run from this form.")
            }
        }
        .padding(.top, 2)
    }

    private func modelItems(_ d: ContenderDraft) -> [BCMenuItem] {
        let models = (prefs.choice(d.engine)?.models ?? []).filter { $0.id != "default" }.prefix(60)
        return [BCMenuItem(id: "default", title: "Default", checked: d.model == nil)] + models.map { BCMenuItem(id: $0.id, title: AgentPickText.name($0.name), checked: $0.id == d.model) }
    }

    private func modelTitle(_ d: ContenderDraft) -> String {
        guard let m = d.model else { return "Default" }
        let n = prefs.choice(d.engine)?.models.first { $0.id == m }?.name ?? m
        let s = AgentPickText.name(n)
        return s.count > 22 ? String(s.prefix(21)) + "…" : s
    }

    private func startRace() {
        guard canSend, let proj = project else { return }
        let contenders: [[String: Any]] = drafts.map { d in
            var c: [String: Any] = ["engine": d.engine]
            if let m = d.model { c["model"] = m }
            return c
        }
        core.createRace(project: proj.id, title: DiffLogic.title(from: prompt), prompt: prompt, base: base, contenders: contenders, verify: verify.isEmpty ? nil : verify)
        prompt = ""
    }

    private var addProjectCard: some View {
        VStack(spacing: 12) {
            BuddyView(id: .beepo, size: 56)
            Text("Add a project").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text(PlainWords.t("Pick a git repository. Each task you give a Crew buddy gets its own worktree and branch in it, and nothing touches your checkout."))
                .font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Button(action: chooseFolder) {
                Text("Choose a folder…").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32)
                    .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
            }
            .buttonStyle(.plain).bcPointer()
        }
        .padding(28).frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }

    /// Without the engine nothing can be added or started: say so, with the reason and a way to try again.
    private var engineOffCard: some View {
        VStack(spacing: 12) {
            BuddyView(id: .beepo, mood: .sleep, size: 56)
            Text("Belay's engine isn't running").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text(CalmStates.engineDown(failure: core.startFailure).line).font(BC.text(13)).foregroundStyle(Tok.ink2)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Button { core.retry() } label: {
                Text(CalmStates.engineDown(failure: nil).button ?? "Retry").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32).background(Capsule().fill(Tok.ink)).contentShape(Capsule())
            }
            .buttonStyle(.plain).bcPointer()
        }
        .padding(28).frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }

    private func chooseFolder() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true; p.canChooseFiles = false; p.allowsMultipleSelection = false
        p.prompt = "Add project"; p.message = "Choose a git repository"
        if p.runModal() == .OK, let url = p.url { work.addProject(path: url.path) }
    }

    private func submit() {
        if racing { startRace(); return }
        guard canSend, let proj = project, let b = buddy else { return }
        let text = prompt
        NewTaskLogic.remember(proj.id)
        let title = DiffLogic.title(from: text)
        let known = Set(work.workspaces.map(\.id))
        if !local && !setup.isDefault {
            // One click, with setup: belayd makes the worktree, then (only if you ticked it) runs the detected install and copies the env file.
            safety.createWorktree(project: proj.id, title: title, buddy: b.id, base: base, runInstall: setup.install, env: setup.env, confirmCopyEnv: setup.confirmCopy)
            pending = (title, b.id, text, known)
        } else if let id = work.create(project: proj.id, title: title, buddy: b.id, base: local ? nil : base, local: local) { finish(id, b.id, text) }
        else { pending = (title, b.id, text, known) }
    }

    private func finish(_ id: String, _ buddy: String, _ text: String) {
        pending = nil
        prompt = ""
        let pick = AgentPrefs.shared.resolved(thread: nil)
        if let pick { AgentPrefs.shared.adopt(pick, thread: id) }
        store.send(thread: id, from: buddy, text: text, pick: pick)
        withAnimation(Tok.open) { nav.open(.workspace(id)) }
    }
}

/// Paradev's dotted backdrop, in our own way: a still grid of dots that fades towards the middle, and a few of the buddies
/// resting in it. Drawn once; nothing moves.
private struct DotField: View {
    var body: some View {
        GeometryReader { geo in
            ZStack {
                Canvas { ctx, size in
                    let step: CGFloat = 16
                    var x = step / 2
                    while x < size.width {
                        var y = step / 2
                        while y < size.height {
                            ctx.fill(Path(ellipseIn: CGRect(x: x - 0.9, y: y - 0.9, width: 1.8, height: 1.8)), with: .color(Tok.ink.opacity(0.12)))
                            y += step
                        }
                        x += step
                    }
                }
                .mask(RadialGradient(colors: [.clear, .black.opacity(0.55), .black], center: .center, startRadius: 90, endRadius: max(geo.size.width, geo.size.height) * 0.55))
                ForEach(Array(resting.enumerated()), id: \.offset) { _, r in
                    BuddyView(id: r.face, mood: .sleep, size: 30).opacity(0.22)
                        .position(x: geo.size.width * r.x, y: geo.size.height * r.y)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var resting: [(face: BuddyID, x: CGFloat, y: CGFloat)] {
        [(.sprout, 0.12, 0.22), (.willo, 0.86, 0.18), (.pip, 0.2, 0.78), (.otto, 0.82, 0.74), (.fizz, 0.5, 0.9), (.fig, 0.92, 0.46), (.toby, 0.07, 0.5)]
    }
}

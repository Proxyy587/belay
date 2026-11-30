import SwiftUI

// The new-workspace prompt (Paradev's): describe the task, pick who does it and where, press send. Belay's twist: the "who" is a
// buddy, and the "where" is always its own worktree, so two buddies never touch each other's files.

struct NewWorkspaceScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @State private var prompt = ""
    @State private var projectId: String?
    @State private var buddyId: String?
    @State private var base: String?
    @State private var pending: (title: String, buddy: String, text: String, known: Set<String>)?
    @FocusState private var focused: Bool

    private var project: ProjectEntry? { projectId.flatMap { work.project($0) } ?? work.projects.first }
    private var buddy: BuddyEntry? { buddyId.flatMap { store.buddy($0) } ?? store.buddies.first { $0.id != "beepo" } ?? store.buddies.first }
    private var canSend: Bool { !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && project != nil && buddy != nil && pending == nil }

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
                Spacer(minLength: 0)
            }
        }
        .onAppear { focused = true }
        .onChange(of: work.workspaces) { _, list in
            guard let p = pending, let w = list.first(where: { !p.known.contains($0.id) && $0.title == p.title && $0.buddy == p.buddy }) else { return }
            finish(w.id, p.buddy, p.text)
        }
        .onChange(of: work.notice) { _, n in if n != nil { pending = nil } }
    }

    private var column: some View {
        VStack(spacing: 10) {
            if work.projects.isEmpty { addProjectCard } else { composer; chips }
            if let n = work.notice ?? store.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
        }
        .frame(maxWidth: 592)
        .padding(.horizontal, 24)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Describe a task for a buddy", text: $prompt, axis: .vertical)
                .textFieldStyle(.plain).font(BC.text(15)).foregroundStyle(Tok.ink)
                .lineLimit(3...9).focused($focused)
                .onSubmit { if canSend { submit() } }
                .accessibilityLabel("Describe a task")
            HStack(spacing: 8) {
                BCPill(title: buddy?.name ?? "Buddy", face: buddy?.sprite,
                       items: store.buddies.map { BCMenuItem(id: $0.id, title: $0.name, face: $0.sprite, detail: $0.job, checked: $0.id == buddy?.id) }) { buddyId = $0 }
                .help("Which buddy does it")
                Spacer(minLength: 0)
                Button(action: submit) {
                    Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(BC.frame)
                        .frame(width: 30, height: 30).background(Circle().fill(Tok.ink)).contentShape(Circle())
                }
                .buttonStyle(.plain).disabled(!canSend).opacity(canSend ? 1 : 0.25)
                .accessibilityLabel("Create workspace")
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
                if id == "__add" { chooseFolder() } else { projectId = id; base = nil }
            }
            HStack(spacing: 6) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 12))
                Text("Own worktree").font(BC.text(12, .medium))
            }
            .foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            .help("Each workspace gets its own git worktree and branch, so buddies never touch each other's files")
            BCPill(symbol: "point.topleft.down.to.point.bottomright.curvepath", title: base ?? project?.defaultBranch ?? "main",
                   items: (project?.branches ?? ["main"]).map { BCMenuItem(id: $0, title: $0, checked: $0 == (base ?? project?.defaultBranch)) }) { base = $0 }
            .help("The branch it starts from")
            Spacer(minLength: 0)
        }
    }

    private var addProjectCard: some View {
        VStack(spacing: 12) {
            BuddyView(id: .beepo, size: 56)
            Text("Add a project").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text("Pick a git repository. Each task you give a buddy gets its own worktree and branch in it, and nothing touches your checkout.")
                .font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Button(action: chooseFolder) {
                Text("Choose a folder…").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32)
                    .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
            }
            .buttonStyle(.plain)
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
        guard canSend, let proj = project, let b = buddy else { return }
        let text = prompt
        let title = DiffLogic.title(from: text)
        let known = Set(work.workspaces.map(\.id))
        if let id = work.create(project: proj.id, title: title, buddy: b.id, base: base) { finish(id, b.id, text) }
        else { pending = (title, b.id, text, known) }
    }

    private func finish(_ id: String, _ buddy: String, _ text: String) {
        pending = nil
        prompt = ""
        store.send(thread: id, from: buddy, text: text)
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

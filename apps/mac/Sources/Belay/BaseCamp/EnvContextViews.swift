import SwiftUI

// The Overview tab's two sections, after the Claude desktop Code tab: "Environment" (where this work lives and what the agent is told) and
// "Context" (what fills the agent's context window). Context numbers are the agent's own, asked of belayd (`context.breakdown`); anything
// the agent did not report is simply not drawn. Tonal, borderless, quiet.

/// A small section title, the way the panel names its groups.
struct PanelSectionTitle: View {
    let title: String
    var trailing: String? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            Spacer(minLength: 4)
            if let trailing { Text(trailing).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail) }
        }
        .padding(.horizontal, 4)
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Environment

/// One row of the Environment card: icon, title, a quiet detail that truncates, and whatever sits at the right.
struct EnvRow<Trailing: View>: View {
    let symbol: String
    let title: String
    var detail: String? = nil
    var action: (() -> Void)? = nil
    @ViewBuilder var trailing: Trailing
    @State private var hover = false

    var body: some View {
        let row = HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
            Text(title).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).layoutPriority(1)
            if let detail, !detail.isEmpty {
                Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail).help(detail)
            }
            Spacer(minLength: 4)
            trailing
        }
        .padding(.horizontal, 12).frame(minHeight: 36)
        .background(hover && action != nil ? BC.hover : .clear)
        .contentShape(Rectangle())
        if let action {
            Button(action: action) { row }.buttonStyle(.plain).bcPointer().onHover { hover = $0 }
        } else { row }
    }
}

/// The Environment card. Where the work lives (This computer, or its own worktree with Save), the folder, the branch, what the agent is told
/// (Instructions), what it remembers (Memory) and Remote control. Rows that have nothing to say are still there, because each is a switch or a door.
struct EnvironmentCard: View {
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var store: BuddyStore
    @ObservedObject private var extras = CampExtras.shared
    let workspace: WorkspaceEntry
    let buddy: BuddyEntry
    var openBuddy: (String) -> Void
    @Binding var committing: Bool
    var status: WorkspaceStatusEntry?

    private var changeCount: Int { status?.files.count ?? 0 }
    private var project: String { work.project(workspace.projectId)?.name ?? "Project" }
    private var folderDetail: String { (workspace.path as NSString).abbreviatingWithTildeInPath }
    private var notes: Int { extras.notes[buddy.id]?.count ?? 0 }
    private var remoteOn: Bool { extras.remote?.enabled ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PanelSectionTitle(title: "Environment")
            VStack(spacing: 0) {
                EnvRow(symbol: workspace.local ? "laptopcomputer" : "square.stack.3d.up", title: workspace.local ? "This computer" : "Worktree",
                       detail: workspace.local ? "the project folder" : "its own copy") {
                    if !workspace.local && changeCount > 0 {
                        GitPill(title: committing ? "Close" : "Save") { withAnimation(Tok.hover) { committing.toggle() } }
                            .help("Save the changes in this worktree as a commit").accessibilityLabel("Save changes")
                    }
                }
                if committing && !workspace.local { CommitBox(work: work, workspace: workspace, files: changeCount).padding(.horizontal, 12).padding(.bottom, 12) }
                EnvRow(symbol: "folder", title: project, detail: folderDetail) {
                    BCIconButton(symbol: "folder", label: "Show in Finder", size: 28) { OpenIn.finder(workspace.path) }
                }
                BranchRow(work: work, workspace: workspace)
                EnvRow(symbol: "text.alignleft", title: "Instructions", detail: buddy.description.isEmpty ? "none set" : buddy.description.replacingOccurrences(of: "\n", with: " "),
                       action: { openBuddy(buddy.id) }) {
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
                }
                .help("What \(buddy.name) is told about its job. Opens its profile.")
                EnvRow(symbol: "brain", title: "Memory", detail: notes == 0 ? "no notes yet" : "\(notes) \(notes == 1 ? "note" : "notes")",
                       action: { openBuddy(buddy.id) }) {
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
                }
                .help("What \(buddy.name) remembers. Opens its profile.")
                EnvRow(symbol: "antenna.radiowaves.left.and.right", title: "Remote control", detail: remoteOn ? "paired phones can answer cards" : nil) {
                    Toggle("", isOn: Binding(get: { remoteOn }, set: { on in
                        let r = extras.remote
                        extras.remoteConfigure(enabled: on, host: r?.host ?? "127.0.0.1", port: r?.port ?? 0)
                    }))
                    .labelsHidden().toggleStyle(.switch).controlSize(.mini).bcPointer()
                    .accessibilityLabel("Remote control")
                }
            }
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        }
        .onAppear { CoreLink.shared.request("remote.state.get"); extras.loadNotes(buddy.id) }
    }
}

// MARK: - Context

@MainActor enum ContextPalette {
    /// One calm hue per category, the same in the bar and the list. Muted so no segment shouts.
    static func color(_ id: String) -> Color {
        switch id {
        case "messages": return Tok.accent
        case "systemPrompt": return Color(hue: 0.78, saturation: 0.38, brightness: 0.82)
        case "systemTools": return Color(hue: 0.55, saturation: 0.40, brightness: 0.78)
        case "mcpTools": return Color(hue: 0.45, saturation: 0.42, brightness: 0.74)
        case "skills": return Color(hue: 0.12, saturation: 0.50, brightness: 0.86)
        case "memoryFiles": return Color(hue: 0.95, saturation: 0.38, brightness: 0.84)
        case "customAgents": return Color(hue: 0.30, saturation: 0.36, brightness: 0.76)
        case "buffer": return Tok.ink.opacity(0.22)
        default: return Tok.ink3
        }
    }
}

/// The Context card: a bar of the window, then each category with its tokens, then the long lists folded.
struct ContextCard: View {
    let workspace: String
    @ObservedObject private var core = CoreLink.shared
    @State private var open: Set<String> = []

    private var b: ContextBreakdownDTO? { core.contextBreakdowns[workspace] }
    /// The meter event after each turn means the numbers moved: ask again then (and only while this card is on screen).
    private var meterKey: Int { core.contexts[workspace]?.used ?? -1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PanelSectionTitle(title: "Context", trailing: b.flatMap { ContextLogic.autoCompactWord($0) })
            VStack(alignment: .leading, spacing: 0) {
                if let b, ContextLogic.hasAnything(b) { content(b) }
                else { Text(ContextLogic.emptyWord(b)).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12).fixedSize(horizontal: false, vertical: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        }
        .accessibilityElement(children: .contain).accessibilityLabel("Context")
        .onAppear { core.loadContextBreakdown(workspace) }
        .onChange(of: meterKey) { _, _ in core.loadContextBreakdown(workspace) }
    }

    @ViewBuilder private func content(_ b: ContextBreakdownDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                if let u = ContextLogic.usedWord(b) { Text(u).font(BC.text(13, .medium)).foregroundStyle(Tok.ink) }
                Spacer(minLength: 4)
                if let h = ContextLogic.headline(b) { Text(h).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail) }
            }
            bar(b)
        }
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 10)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Context: \(ContextLogic.usedWord(b) ?? "") \(ContextLogic.headline(b) ?? "")")

        let cats = ContextLogic.known(b)
        if !cats.isEmpty {
            VStack(spacing: 0) {
                ForEach(cats) { c in
                    HStack(spacing: 8) {
                        Circle().fill(c.id == "free" ? Color.clear : ContextPalette.color(c.id)).overlay(Circle().strokeBorder(Tok.ink3.opacity(c.id == "free" ? 0.7 : 0), lineWidth: 1)).frame(width: 8, height: 8)
                        Text(ContextLogic.name(c)).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(ContextLogic.tokens(c.tokens ?? 0)).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1).fixedSize()
                        Text(ContextLogic.percent(c.tokens ?? 0, of: b.windowTokens ?? 0)).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).frame(width: 36, alignment: .trailing)
                    }
                    .padding(.horizontal, 12).frame(height: 26)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("\(ContextLogic.name(c)), \(ContextLogic.tokens(c.tokens ?? 0)) tokens, \(ContextLogic.percent(c.tokens ?? 0, of: b.windowTokens ?? 0))")
                }
            }
            .padding(.bottom, 6)
        }
        if let note = ContextLogic.partialNote(b) {
            Text(note).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 12).padding(.bottom, 10)
        }
        lists(b)
    }

    private func bar(_ b: ContextBreakdownDTO) -> some View {
        let segs = ContextLogic.segments(b)
        let used = b.percent.map { $0 / 100 }
        return GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Tok.ink.opacity(0.10))
                if segs.isEmpty, let used, used > 0 {
                    // Only used and window were reported: one plain fill, no categories invented.
                    Capsule().fill(Tok.ink2).frame(width: max(4, g.size.width * used))
                } else {
                    HStack(spacing: 1) {
                        ForEach(segs) { s in Rectangle().fill(ContextPalette.color(s.id)).frame(width: max(2, g.size.width * s.fraction)) }
                    }
                    .clipShape(Capsule())
                }
            }
        }
        .frame(height: 6)
        .animation(Tok.hover, value: segs)
    }

    // The long lists, each folded. A list the agent did not give is not drawn.
    @ViewBuilder private func lists(_ b: ContextBreakdownDTO) -> some View {
        let groups: [(String, String, [ContextItemDTO])] = [
            ("mcp", "MCP tools", b.mcpTools), ("memory", "Memory files", b.memoryFiles), ("agents", "Custom agents", b.customAgents), ("skills", "Skills", b.skills),
        ].filter { !$0.2.isEmpty }
        ForEach(groups, id: \.0) { g in
            let isOpen = open.contains(g.0)
            Button { withAnimation(Tok.hover) { if isOpen { open.remove(g.0) } else { open.insert(g.0) } } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 10)
                    Text(g.1).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                    Spacer(minLength: 4)
                    Text("\(g.2.count)").font(BC.text(12)).foregroundStyle(Tok.ink3)
                }
                .padding(.horizontal, 12).frame(height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .accessibilityLabel("\(g.1), \(g.2.count)").accessibilityValue(isOpen ? "expanded" : "collapsed")
            if isOpen {
                VStack(spacing: 0) {
                    ForEach(Array(ContextLogic.sorted(g.2).prefix(60))) { item in
                        HStack(spacing: 8) {
                            Text(g.0 == "memory" ? ContextLogic.shortPath(item.name) : item.name).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.middle).help(item.name)
                            if let d = item.detail, g.0 != "memory" || !d.isEmpty { Text(d).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.tail).layoutPriority(-1) }
                            Spacer(minLength: 4)
                            if let t = item.tokens { Text(ContextLogic.tokens(t)).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize() }
                        }
                        .padding(.leading, 30).padding(.trailing, 12).frame(minHeight: 24)
                    }
                    if g.2.count > 60 { Text("and \(g.2.count - 60) more").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.leading, 30).frame(height: 24) }
                }
                .padding(.bottom, 4)
                .transition(.opacity)
            }
        }
    }
}

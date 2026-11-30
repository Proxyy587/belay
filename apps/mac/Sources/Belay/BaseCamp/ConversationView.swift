import SwiftUI

// A conversation: Paradev's chat (your words in a bubble, the buddy's as text, tool calls as rows, a big composer) with the buddy
// cast in it: the lineage of buddies this one made, and the lettered rope card when it waits on you.

struct WorkspaceScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    let id: String
    let standalone: Bool
    var openWindow: (CampTarget) -> Void
    @ObservedObject private var settings = AppSettings.shared
    @State private var panel = true
    #if DEBUG
    @State private var tab = CommandLine.arguments.contains("--changes") ? EnvTab.changes : EnvTab.overview   // screenshots
    #else
    @State private var tab = EnvTab.overview
    #endif

    var body: some View {
        if let w = work.workspace(id) {
            let b = store.buddy(w.buddy).map { store.shown($0) } ?? BuddyStore.beepo
            let st = work.status(id)
            GeometryReader { geo in
            // A narrow window keeps the conversation and tucks the side panel away; the button in the header brings it back.
            let room = geo.size.width >= 860
            let lo: Double = tab == .changes ? 380 : 280
            let hi = max(lo, min(620, Double(geo.size.width) - 420))
            HStack(spacing: 0) {
                ConversationPanel(store: store, buddy: b, threadKey: w.id,
                                  crumb: (work.project(w.projectId)?.name, w.title),
                                  changes: st.map { ($0.additions, $0.deletions) },
                                  showChanges: { withAnimation(Tok.open) { tab = .changes; panel = true } },
                                  panel: $panel, standalone: standalone, openWindow: { openWindow(.workspace(w.id)) })
                if panel && room {
                    BCResizeHandle(width: $settings.campPanelWidth, range: lo...hi, panelOnRight: true, reset: 332)
                    EnvironmentPanel(store: store, work: work, workspace: w, buddy: b, tab: $tab, openBuddy: { openWindow(.buddy($0)) })
                        .frame(width: CGFloat(min(hi, max(lo, settings.campPanelWidth))))
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            }
            .animation(Tok.open, value: panel)
            .animation(Tok.open, value: tab)
            .onAppear { work.refreshStatus(id); work.loadDiff(id) }
            .onChange(of: tab) { _, t in if t == .changes, settings.campPanelWidth < 420 { settings.campPanelWidth = 420 } }
        } else {
            Text("This workspace is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

struct BuddyScreen: View {
    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject var store: BuddyStore
    let id: String
    let standalone: Bool
    var openWindow: (CampTarget) -> Void
    @State private var panel = true

    var body: some View {
        if let raw = store.buddy(id) {
            let b = store.shown(raw)
            GeometryReader { geo in
            HStack(spacing: 0) {
                ConversationPanel(store: store, buddy: b, threadKey: b.id, crumb: (nil, b.name), changes: nil, showChanges: {},
                                  panel: $panel, standalone: standalone, openWindow: { openWindow(.buddy(b.id)) })
                if panel && geo.size.width >= 760 {
                    BCResizeHandle(width: $settings.campPanelWidth, range: 260...max(260, min(560, Double(geo.size.width) - 420)), panelOnRight: true, reset: 332)
                    BCProfile(store: store, buddy: b) { withAnimation(Tok.open) { panel = false } }
                        .frame(width: CGFloat(min(max(260, min(560, Double(geo.size.width) - 420)), max(260, settings.campPanelWidth))))
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            }
            .animation(Tok.open, value: panel)
        } else {
            Text("This buddy is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

// MARK: - Conversation

/// Consecutive lines from the same speaker, so a name appears once per run, not once per line.
private struct Run: Identifiable {
    let id: UUID
    let from: String?
    var lines: [ChatLine]
}

private func runs(_ lines: [ChatLine]) -> [Run] {
    var out: [Run] = []
    for l in lines {
        if let last = out.last, last.from == l.from { out[out.count - 1].lines.append(l) }
        else { out.append(Run(id: l.id, from: l.from, lines: [l])) }
    }
    return out
}

/// Inline code and emphasis in a message, as Markdown, falling back to the plain text.
private func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
}

struct ConversationPanel: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    /// The workspace's id for a workspace conversation, the buddy's own for its chat.
    let threadKey: String
    let crumb: (project: String?, title: String)
    let changes: (Int, Int)?
    var showChanges: () -> Void
    @Binding var panel: Bool
    let standalone: Bool
    var openWindow: () -> Void

    private var waiting: TaskEntry? {
        store.tasks.filter { $0.buddy == buddy.id && $0.state.needsYou }.min { $0.state.urgency < $1.state.urgency }
    }
    private var children: [BuddyEntry] { store.buddies.filter { $0.madeBy == buddy.id }.map { store.shown($0) } }

    @ObservedObject private var settings = AppSettings.shared

    var body: some View {
        VStack(spacing: 0) {
            header
            thread
            Composer(store: store, buddy: buddy, threadKey: threadKey).padding(.horizontal, 20).padding(.bottom, 14).padding(.top, 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(Tok.open, value: store.tasks.map(\.state))
        .animation(Tok.open, value: store.approvals[threadKey]?.id)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Conversation: \(crumb.title)")
    }

    private var header: some View {
        HStack(spacing: 8) {
            BuddyView(id: buddy.sprite, size: 18)
            if let p = crumb.project {
                Text(p).font(BC.text(13)).foregroundStyle(Tok.ink3).lineLimit(1)
                Text("/").font(BC.text(13)).foregroundStyle(Tok.ink3)
            }
            Text(crumb.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
            Text(buddy.name).font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.leading, 4)
            Spacer(minLength: 8)
            if let c = changes, c.0 + c.1 > 0 {
                Button(action: showChanges) {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.triangle.branch").font(.system(size: 11)).foregroundStyle(Tok.ink2)
                        Text("+\(c.0)").foregroundStyle(BC.add)
                        Text("−\(c.1)").foregroundStyle(BC.remove)
                    }
                    .font(BC.text(12, .medium)).padding(.horizontal, 10).frame(height: 26)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover)).contentShape(Rectangle())
                }
                .buttonStyle(.plain).help("Show changes").accessibilityLabel("Changes, \(c.0) added, \(c.1) removed")
            }
            if !standalone { BCIconButton(symbol: "arrow.up.forward.app", label: "Open in its own window", action: openWindow) }
            BCIconButton(symbol: "sidebar.right", label: panel ? "Hide the side panel" : "Show the side panel", active: panel) { withAnimation(Tok.open) { panel.toggle() } }
        }
        .padding(.leading, 16).padding(.trailing, 10).frame(height: 44)
    }

    private var thread: some View {
        let lines = store.thread(threadKey)
        return ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 24) {
                if lines.isEmpty && waiting == nil { emptyState }
                ForEach(runs(lines)) { run in
                    Group { if run.from == nil { youRun(run) } else { buddyRun(run) } }
                        .transition(Tok.reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 8)))
                }
                if !children.isEmpty { LineageRow(children: children) }
                if let t = waiting { RopeCard(store: store, task: t).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace)) }
                if let a = store.approvals[threadKey] { AgentApprovalCard(store: store, threadKey: threadKey, approval: a).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace)) }
                if buddy.state == .working { ThinkingRow(label: "Working" + (buddy.detail.map { " · \($0)" } ?? "")) }
            }
            .animation(Tok.reveal, value: lines.count)
            .frame(maxWidth: 720, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .defaultScrollAnchor(.bottom)
        .frame(maxHeight: .infinity)
    }

    private func youRun(_ run: Run) -> some View {
        VStack(alignment: .trailing, spacing: 6) {
            ForEach(run.lines) { line in
                Text(inline(line.text)).font(BC.text(15)).foregroundStyle(Tok.ink).textSelection(.enabled)
                    .lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BC.field))
                    .frame(maxWidth: 540, alignment: .trailing)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private func buddyRun(_ run: Run) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                BuddyView(id: store.sprite(of: run.from ?? buddy.id), size: 20)
                Text(store.buddy(run.from ?? "")?.name ?? run.from ?? "").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
            }
            ForEach(run.lines) { line in
                VStack(alignment: .leading, spacing: 8) {
                    MessageText(text: line.text)
                    ForEach(line.steps) { StepRow(label: $0.label, status: $0.status) }
                    MessageActions(text: line.text)
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            BuddyView(id: buddy.sprite, mood: .sleep, size: 72)
            Text("Nothing yet").font(BC.text(14, .medium)).foregroundStyle(Tok.ink2)
            Text("Ask \(buddy.name) something, or switch the box to Task to give it a goal.")
                .font(BC.text(13)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center)
            SuggestionChips(items: ["Plan the change before editing", "Run the tests and fix what fails", "Explain what this branch changes", "Review my uncommitted changes"]) { store.drafts[threadKey] = $0 }
                .padding(.top, 6).frame(maxWidth: 520)
        }
        .frame(maxWidth: .infinity).padding(.top, 48)
    }
}

/// Copy, under a message, shown on hover (chatcn's Message actions): the toolbar never takes room until you point at the message.
private struct MessageActions: View {
    let text: String
    @State private var hover = false
    var body: some View {
        HStack(spacing: 2) { CopyButton(text: text, label: "Copy message") }
            .opacity(hover ? 1 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onHover { h in withAnimation(Tok.hover) { hover = h } }
    }
}

/// A tool call as a row, the way Paradev lists them: a small glyph and what was done. A call still running shows a live dot;
/// one that failed reads in the danger colour. No animation: nothing here loops.
private struct StepRow: View {
    let label: String
    var status = "done"
    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: bcStepSymbol(label)).font(.system(size: 12)).foregroundStyle(status == "failed" ? Tok.danger : Tok.ink3).frame(width: 16)
            Text(bcSentence(label)).font(BC.text(13)).foregroundStyle(status == "failed" ? Tok.danger : Tok.ink2).lineLimit(1).truncationMode(.middle)
            if status == "running" { Circle().fill(Tok.live).frame(width: 5, height: 5) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label + (status == "running" ? ", running" : status == "failed" ? ", failed" : ""))
    }
}

/// The buddies this one made, with a count and how many are working: T3's "4 subagents" line, in buddies.
private struct LineageRow: View {
    let children: [BuddyEntry]
    var body: some View {
        let working = children.filter { $0.state == .working }.count
        HStack(spacing: 10) {
            HStack(spacing: -6) {
                ForEach(children.prefix(4)) { c in
                    BuddyView(id: c.sprite, size: 22).padding(2).background(Circle().fill(BC.content))
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text("\(children.count) \(children.count == 1 ? "buddy" : "buddies") made by this one").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                if working > 0 { Text("\(working) working").font(BC.text(12)).foregroundStyle(Tok.live) }
                else { Text(children.map(\.name).joined(separator: ", ")).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

/// What the buddy waits on you for, in the thread, as a question with lettered answers (dusk's A / B card). The rope.
private struct RopeCard: View {
    @ObservedObject var store: BuddyStore
    let task: TaskEntry

    private var options: [(String, String)] {
        switch task.state {
        case .planOK: [("approve", "Approve the plan"), ("deny", "Cancel the task")]
        default: task.current?.kind == "payment" ? [("approve", "I paid"), ("stop", "Stop the task")] : [("approve", "Allow"), ("deny", "Skip this step")]
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("Needs your approval").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }
            .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 3) {
                Text(task.goal).font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                if let step = task.current { Text(step.label).font(BC.text(13)).foregroundStyle(Tok.ink2) }
                if let note = task.note { Text(note).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.horizontal, 4)
            VStack(spacing: 4) {
                ForEach(Array(options.enumerated()), id: \.offset) { i, o in
                    Option(letter: String(UnicodeScalar(65 + i)!), title: o.1, first: i == 0) { store.act(task.id, o.0) }
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private struct Option: View {
        let letter: String
        let title: String
        let first: Bool
        let action: () -> Void
        @State private var hover = false
        var body: some View {
            Button(action: action) {
                HStack(spacing: 10) {
                    Text(letter).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).frame(width: 24, height: 24)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                    Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).frame(height: 38)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(first || hover ? BC.field : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(title)
        }
    }
}

/// What a working agent waits on you for: the tool it wants to use, and lettered answers. Nothing runs until you choose.
private struct AgentApprovalCard: View {
    @ObservedObject var store: BuddyStore
    let threadKey: String
    let approval: AgentApproval

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("Needs your approval").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }
            .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 3) {
                Text(bcSentence(approval.title)).font(BC.text(14, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                if let d = approval.detail { Text(d).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true).lineLimit(4) }
            }
            .padding(.horizontal, 4)
            VStack(spacing: 4) {
                ForEach(Array(approval.options.enumerated()), id: \.element.id) { i, o in
                    AnswerRow(letter: String(UnicodeScalar(65 + i)!), title: o.label, first: i == 0) { store.answer(threadKey, option: o.id) }
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private struct AnswerRow: View {
        let letter: String
        let title: String
        let first: Bool
        let action: () -> Void
        @State private var hover = false
        var body: some View {
            Button(action: action) {
                HStack(spacing: 10) {
                    Text(letter).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).frame(width: 24, height: 24)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                    Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8).frame(height: 38)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(first || hover ? BC.field : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(title)
        }
    }
}

// MARK: - Composer

/// A big rounded box: the words on top, Ask or Task and send underneath.
struct Composer: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    let threadKey: String
    @State private var task = false
    @State private var limit = ""
    @FocusState private var focused: Bool

    var body: some View {
        let draft = store.draft(for: threadKey)
        let empty = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let running = store.agentRunning.contains(threadKey)
        VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 8) {
                TextField(task ? "Tell \(buddy.name) what to do" : "Reply to \(buddy.name)…", text: draft, axis: .vertical)
                    .textFieldStyle(.plain).font(BC.text(14)).foregroundStyle(Tok.ink)
                    .lineLimit(1...8).focused($focused)
                    .onSubmit { if !empty && !running { send(draft) } }
                    .accessibilityLabel(task ? "Task for \(buddy.name)" : "Reply to \(buddy.name)")
                HStack(spacing: 8) {
                    BCPill(symbol: task ? "checklist" : "bubble.left", title: task ? "Task" : "Ask", items: [
                        BCMenuItem(id: "ask", title: "Ask", symbol: "bubble.left", detail: "a message", checked: !task),
                        BCMenuItem(id: "task", title: "Task", symbol: "checklist", detail: "plans, then asks you", checked: task),
                    ]) { task = ($0 == "task") }
                    if task {
                        HStack(spacing: 4) {
                            Text("Limit").font(BC.text(12)).foregroundStyle(Tok.ink3)
                            TextField("0", text: $limit).textFieldStyle(.plain).font(Tok.digits).foregroundStyle(Tok.ink).frame(width: 48)
                        }
                        .padding(.horizontal, 10).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                        .help("The most this task may spend. Leave empty if it spends nothing.")
                    }
                    Spacer(minLength: 0)
                    if !task && threadKey.hasPrefix("ws-") { AgentPickerBar(thread: threadKey) }
                    if running {
                        Button { store.stopAgent(threadKey) } label: {
                            RoundedRectangle(cornerRadius: 3, style: .continuous).fill(BC.frame).frame(width: 11, height: 11)
                                .frame(width: 32, height: 32).background(Circle().fill(Tok.ink)).contentShape(Circle())
                        }
                        .buttonStyle(.plain).bcTip("Stop", edge: .bottom).accessibilityLabel("Stop")
                    } else {
                        Button { send(draft) } label: {
                            Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(BC.frame)
                                .frame(width: 32, height: 32).background(Circle().fill(Tok.ink)).contentShape(Circle())
                        }
                        .buttonStyle(.plain).disabled(empty).opacity(empty ? 0.25 : 1).animation(Tok.hover, value: empty)
                        .accessibilityLabel(task ? "Send task" : "Send")
                    }
                }
            }
            .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 8)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            if let n = store.notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2).padding(.horizontal, 8) }
        }
        .frame(maxWidth: 740).frame(maxWidth: .infinity)
    }

    private func send(_ draft: Binding<String>) {
        if task { store.startTask(for: buddy.id, goal: draft.wrappedValue, limit: BuddyLogic.parseLimit(limit)); limit = ""; task = false }
        else { store.send(thread: threadKey, from: buddy.id, text: draft.wrappedValue, pick: AgentPrefs.shared.resolved(thread: threadKey)) }
        draft.wrappedValue = ""
    }
}

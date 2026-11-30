import SwiftUI

// One buddy's workspace: the conversation, and beside it the buddy's profile. Shared by Base camp and the per-buddy window.

struct BuddyWorkspace: View {
    @ObservedObject var store: BuddyStore
    let id: String
    @Binding var inspector: Bool
    var openWindow: (String) -> Void
    /// In a window of its own: "open in a window" makes no sense there.
    let standalone: Bool

    var body: some View {
        HStack(spacing: Tok.s2) {
            if let raw = store.buddy(id) {
                let b = store.shown(raw)
                ConversationPanel(store: store, buddy: b, inspector: $inspector, openWindow: openWindow, standalone: standalone)
                if inspector {
                    BCProfile(store: store, buddy: b) { withAnimation(Tok.open) { inspector = false } }
                        .frame(width: 320)
                        .transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
                }
            } else {
                Text("This buddy is gone").font(BC.text(14)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .animation(Tok.open, value: inspector)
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
    @Binding var inspector: Bool
    var openWindow: (String) -> Void
    let standalone: Bool

    private var waiting: TaskEntry? {
        store.tasks.filter { $0.buddy == buddy.id && $0.state.needsYou }.min { $0.state.urgency < $1.state.urgency }
    }

    var body: some View {
        VStack(spacing: 0) {
            thread
            Composer(store: store, buddy: buddy).padding(.horizontal, Tok.s5).padding(.bottom, Tok.s4).padding(.top, Tok.s2)
        }
        .overlay(alignment: .top) { topBar }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.panel))
        .animation(Tok.open, value: store.tasks.map(\.state))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Conversation with \(buddy.name)")
    }

    /// The name floats over the thread in a frosted pill (dusk), with the two window actions at the edge.
    private var topBar: some View {
        ZStack {
            // In Base camp the tab already names the buddy; in a window of its own the pill does.
            if standalone {
                HStack(spacing: 8) {
                    BuddyView(id: buddy.sprite, size: 22)
                    Text(buddy.name).font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
                }
                .padding(.horizontal, 14).frame(height: 38)
                .background(Capsule().fill(.ultraThinMaterial))
                .background(Capsule().fill(BC.panel))
            }
            HStack(spacing: Tok.s2) {
                Spacer(minLength: 0)
                if !standalone { BCRoundButton(symbol: "arrow.up.forward.app", label: "Open \(buddy.name) in its own window") { openWindow(buddy.id) } }
                if !inspector { BCRoundButton(symbol: "sidebar.right", label: "Show profile  ⌘⌥I") { withAnimation(Tok.open) { inspector = true } } }
            }
        }
        .padding(.horizontal, Tok.s4).padding(.top, Tok.s3)
    }

    private var thread: some View {
        let lines = store.thread(buddy.id)
        return ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: Tok.s5) {
                if lines.isEmpty && waiting == nil { emptyState }
                ForEach(runs(lines)) { run in
                    if run.from == nil { youRun(run) } else { buddyRun(run) }
                }
                if let t = waiting { RopeCard(store: store, task: t).transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace)) }
            }
            .frame(maxWidth: 760, alignment: .leading)
            .padding(.horizontal, Tok.s5).padding(.vertical, Tok.s4)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .contentMargins(.top, standalone ? 52 : 12, for: .scrollContent)
        .defaultScrollAnchor(.bottom)
        .frame(maxHeight: .infinity)
    }

    private func youRun(_ run: Run) -> some View {
        VStack(alignment: .trailing, spacing: 6) {
            Text("You").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            ForEach(run.lines) { line in
                Text(inline(line.text)).font(BC.text(15)).foregroundStyle(Tok.ink).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 16).padding(.vertical, 11)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.field))
                    .frame(maxWidth: 560, alignment: .trailing)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private func buddyRun(_ run: Run) -> some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            HStack(spacing: 8) {
                BuddyView(id: store.sprite(of: run.from ?? buddy.id), size: 22)
                Text(store.buddy(run.from ?? "")?.name ?? run.from ?? "").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            }
            ForEach(run.lines) { line in
                VStack(alignment: .leading, spacing: Tok.s3) {
                    Text(inline(line.text)).font(BC.text(15)).foregroundStyle(Tok.ink).textSelection(.enabled)
                        .lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                    ForEach(line.steps) { StepRow(label: $0.label) }
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: Tok.s3) {
            BuddyView(id: buddy.sprite, mood: .sleep, size: 84)
            Text("Nothing yet").font(BC.text(16, .medium)).foregroundStyle(Tok.ink2)
            Text("Ask \(buddy.name) something, or switch the box to Task to give it a goal.")
                .font(BC.text(14)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity).padding(.top, 64)
    }
}

/// A tool call as a row, the way Paradev lists them: a small glyph and what was done.
private struct StepRow: View {
    let label: String
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: bcStepSymbol(label)).font(.system(size: 13, weight: .regular)).foregroundStyle(Tok.ink3).frame(width: 18)
            Text(bcSentence(label)).font(BC.text(14)).foregroundStyle(Tok.ink2).lineLimit(1)
        }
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
        VStack(alignment: .leading, spacing: Tok.s3) {
            VStack(alignment: .leading, spacing: 4) {
                Text(task.goal).font(BC.text(16, .semibold)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                if let step = task.current { Text(step.label).font(BC.text(14)).foregroundStyle(Tok.ink2) }
                if let note = task.note { Text(note).font(BC.text(13)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.horizontal, 6)
            VStack(spacing: 6) {
                ForEach(Array(options.enumerated()), id: \.offset) { i, o in
                    Option(letter: String(UnicodeScalar(65 + i)!), title: o.1, first: i == 0) { store.act(task.id, o.0) }
                }
            }
        }
        .padding(Tok.s3)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(BC.panel))
        .frame(maxWidth: 640, alignment: .leading)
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
                HStack(spacing: Tok.s3) {
                    Text(letter).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2).frame(width: 28, height: 28)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    Text(title).font(BC.text(15)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 10).frame(height: 44)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(first || hover ? BC.field : .clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(title)
        }
    }
}

// MARK: - Composer

/// A big rounded box: the words on top, Ask or Task and send underneath (Paradev), with a round send button (dusk).
private struct Composer: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    @State private var task = false
    @State private var limit = ""
    @FocusState private var focused: Bool

    var body: some View {
        let draft = store.draft(for: buddy.id)
        let empty = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        VStack(alignment: .leading, spacing: Tok.s2) {
            VStack(alignment: .leading, spacing: 10) {
                TextField(task ? "Tell \(buddy.name) what to do" : "Reply to \(buddy.name)…", text: draft, axis: .vertical)
                    .textFieldStyle(.plain).font(BC.text(15)).foregroundStyle(Tok.ink)
                    .lineLimit(1...8).focused($focused)
                    .onSubmit { if !empty { send(draft) } }
                    .accessibilityLabel(task ? "Task for \(buddy.name)" : "Reply to \(buddy.name)")
                HStack(spacing: Tok.s2) {
                    Menu {
                        Button("Ask") { withAnimation(Tok.hover) { task = false } }
                        Button("Task: it plans, then waits for your ok") { withAnimation(Tok.hover) { task = true } }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: task ? "checklist" : "bubble.left").font(.system(size: 12, weight: .medium))
                            Text(task ? "Task" : "Ask").font(BC.text(13, .medium))
                            Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3)
                        }
                        .foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28)
                        .background(Capsule().fill(BC.hover))
                    }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                    .help("Send as a message or as a task")
                    if task {
                        HStack(spacing: 4) {
                            Text("Limit").font(BC.text(13)).foregroundStyle(Tok.ink3)
                            TextField("0", text: $limit).textFieldStyle(.plain).font(Tok.digits).foregroundStyle(Tok.ink).frame(width: 52)
                        }
                        .padding(.horizontal, 10).frame(height: 28).background(Capsule().fill(BC.hover))
                        .help("The most this task may spend. Leave empty if it spends nothing.")
                    }
                    Spacer(minLength: 0)
                    Button { send(draft) } label: {
                        Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(Tok.notch)
                            .frame(width: 32, height: 32).background(Circle().fill(Tok.ink)).contentShape(Circle())
                    }
                    .buttonStyle(.plain).disabled(empty).opacity(empty ? 0.25 : 1)
                    .accessibilityLabel(task ? "Send task" : "Send")
                }
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
            .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(BC.field))
            if let n = store.notice { Text(n).font(BC.text(13)).foregroundStyle(Tok.warning).lineLimit(2).padding(.horizontal, Tok.s3) }
        }
        .frame(maxWidth: 760).frame(maxWidth: .infinity)
    }

    private func send(_ draft: Binding<String>) {
        if task {
            store.startTask(for: buddy.id, goal: draft.wrappedValue, limit: BuddyLogic.parseLimit(limit))
            limit = ""; task = false
        } else {
            store.send(to: buddy.id, text: draft.wrappedValue)
        }
        draft.wrappedValue = ""
    }
}

// MARK: - Profile

private enum ProfileTab: Hashable { case details, tasks, routines }

/// The buddy's profile, as dusk bot lays it out: a big face, a name, three tabs, and cards.
struct BCProfile: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    var close: () -> Void
    @State private var tab = ProfileTab.details
    @State private var scheduling = false
    @State private var confirmRemove = false

    private var tasks: [TaskEntry] { store.tasks.filter { $0.buddy == buddy.id }.sorted { $0.state.urgency < $1.state.urgency } }
    private var routines: [RoutineEntry] { store.routines.filter { $0.buddy == buddy.id } }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: Tok.s4) {
                BuddyView(id: buddy.sprite, mood: buddy.state == .paused ? .sleep : buddy.state == .done ? .happy : .idle, size: 112,
                          eyeColor: buddy.state == .working ? Tok.live : nil)
                    .padding(.top, Tok.s6)
                VStack(spacing: 4) {
                    Text(buddy.name).font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
                    Text(buddy.job).font(BC.text(14)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                }
                BCSegmented(items: [(.details, "Details"), (.tasks, tasks.isEmpty ? "Tasks" : "Tasks \(tasks.count)"), (.routines, "Routines")], selection: $tab)
                VStack(alignment: .leading, spacing: Tok.s3) {
                    switch tab {
                    case .details: details
                    case .tasks: tasksTab
                    case .routines: routinesTab
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Tok.s4).padding(.bottom, Tok.s5)
        }
        .overlay(alignment: .topTrailing) { BCRoundButton(symbol: "xmark", label: "Hide profile  ⌘⌥I", action: close).padding(Tok.s3) }
        .frame(maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.panel))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Profile of \(buddy.name)")
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Tok.s3) { content() }
            .padding(Tok.s4).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.hover))
    }

    private func row(_ key: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(key).font(BC.text(14)).foregroundStyle(Tok.ink2)
            Spacer(minLength: Tok.s3)
            Text(value).font(BC.text(14)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
        }
    }

    @ViewBuilder private var details: some View {
        card {
            row("Status", BuddyLogic.statusText(buddy.state, detail: buddy.detail).replacingOccurrences(of: " · ", with: ", "))
            row("Made by", buddy.madeBy)
            row("Can", Self.reach(buddy.tiers))
        }
        if buddy.id != "beepo" {
            if confirmRemove {
                Button { withAnimation(Tok.open) { store.remove(buddy.id) } } label: {
                    Text("Remove \(buddy.name)?").font(BC.text(14, .medium)).foregroundStyle(Tok.notch)
                        .frame(maxWidth: .infinity).frame(height: 40).background(Capsule().fill(Tok.danger))
                }.buttonStyle(.plain)
            } else {
                Button { withAnimation(Tok.hover) { confirmRemove = true } } label: {
                    Text("Remove buddy").font(BC.text(14, .medium)).foregroundStyle(Tok.danger)
                        .frame(maxWidth: .infinity).frame(height: 40).background(Capsule().fill(BC.hover))
                }.buttonStyle(.plain).accessibilityLabel("Remove \(buddy.name)")
            }
            Text("Removing a buddy also removes the tasks it is running and any buddy it made.").font(BC.text(12)).foregroundStyle(Tok.ink3)
        }
    }

    @ViewBuilder private var tasksTab: some View {
        if tasks.isEmpty {
            Text("Nothing running. Switch the box to Task and tell \(buddy.name) what to do; it plans first and waits for your ok.")
                .font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(tasks) { t in
            card {
                Text(t.goal).font(BC.text(14, .medium)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                Text(Self.line(t)).font(BC.text(13)).foregroundStyle(t.state.needsYou ? Tok.warning : Tok.ink2)
                if let note = t.note, t.state.needsYou || t.state == .blocked || t.state == .stopped || t.state == .failed {
                    Text(note).font(BC.text(13)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                }
                TaskActions(store: store, task: t)
            }
        }
    }

    @ViewBuilder private var routinesTab: some View {
        HStack {
            Text("Routines").font(BC.text(14)).foregroundStyle(Tok.ink2)
            Spacer(minLength: 0)
            BCRoundButton(symbol: scheduling ? "minus" : "plus", label: scheduling ? "Close" : "Schedule something", size: 28) { withAnimation(Tok.open) { scheduling.toggle() } }
        }
        if scheduling { card { ScheduleForm(store: store, buddy: buddy.id) { withAnimation(Tok.open) { scheduling = false } } }.transition(.opacity) }
        if routines.isEmpty && !scheduling {
            Text("Nothing scheduled. Press + to run a goal every day, on weekdays or every hour. Each time it comes round, a task is made and waits for your ok.")
                .font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        if !routines.isEmpty {
            TimelineView(.everyMinute) { ctx in
                card {
                    ForEach(routines) { r in
                        HStack(spacing: Tok.s3) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.goal).font(BC.text(14)).foregroundStyle(r.paused ? Tok.ink3 : Tok.ink).lineLimit(2)
                                Text(r.paused ? "Paused" : "\(bcSentence(r.when)), \(BuddyLogic.until(r.next, now: ctx.date))").font(BC.text(13)).foregroundStyle(Tok.ink2)
                            }
                            Spacer(minLength: Tok.s2)
                            Toggle("", isOn: Binding(get: { !r.paused }, set: { on in store.setPaused(r.id, !on) }))
                                .toggleStyle(.switch).labelsHidden().tint(Tok.accent)
                                .accessibilityLabel(r.paused ? "Resume routine" : "Pause routine")
                        }
                        .contextMenu { Button("Remove routine") { withAnimation(Tok.open) { store.removeRoutine(r.id) } } }
                    }
                }
            }
        }
    }

    private static func line(_ t: TaskEntry) -> String {
        var parts = [bcSentence(t.state.label)]
        if let s = t.current { parts.append(s.label) }
        if let p = BuddyLogic.progress(done: t.done, total: t.steps.count), t.state != .done { parts.append(p) }
        if let m = t.maxMoney { parts.append("\(BuddyLogic.money(t.moved, currency: nil)) of \(BuddyLogic.money(m, currency: t.currency))") }
        return parts.joined(separator: " · ")
    }

    private static func reach(_ tiers: [String]) -> String {
        let words = ["observe": "Look", "errands": "Errands", "hands": "Click and type", "sandbox": "Sandbox"]
        return tiers.compactMap { words[$0] }.joined(separator: ", ")
    }
}

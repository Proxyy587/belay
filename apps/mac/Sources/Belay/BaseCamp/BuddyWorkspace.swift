import SwiftUI

// One buddy's workspace: the conversation and, beside it, what the buddy is doing. Shared by Base camp and the per-buddy window.

struct BuddyWorkspace: View {
    @ObservedObject var store: BuddyStore
    let id: String
    @Binding var inspector: Bool
    var openWindow: (String) -> Void
    /// In a window of its own: the window's buttons need room, and "open in a window" makes no sense.
    let standalone: Bool

    var body: some View {
        HStack(spacing: Tok.s2) {
            if let raw = store.buddy(id) {
                let b = store.shown(raw)
                ConversationPanel(store: store, buddy: b, inspector: $inspector, openWindow: openWindow, standalone: standalone)
                if inspector {
                    InspectorPanel(store: store, buddy: b, standalone: standalone)
                        .frame(width: 292)
                        .transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
                }
            } else {
                Text("this buddy is gone").font(Tok.body).foregroundStyle(Tok.ink3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .animation(Tok.open, value: inspector)
    }
}

private extension View {
    /// The one surface Base camp's panels share: a tonal step up from the ground.
    func panel() -> some View {
        self.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RoundedRectangle(cornerRadius: Tok.rCard + 2, style: .continuous).fill(Tok.raised))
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

struct ConversationPanel: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    @Binding var inspector: Bool
    var openWindow: (String) -> Void
    let standalone: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            if let t = store.tasks.filter({ $0.buddy == buddy.id && $0.state.needsYou }).min(by: { $0.state.urgency < $1.state.urgency }) {
                RopeCard(store: store, task: t).padding(.horizontal, Tok.s5).padding(.bottom, Tok.s3)
                    .transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
            }
            thread
            Composer(store: store, buddy: buddy).padding(.horizontal, Tok.s5).padding(.bottom, Tok.s5).padding(.top, Tok.s2)
        }
        .animation(Tok.open, value: store.tasks.map(\.state))
        .panel()
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Conversation with \(buddy.name)")
    }

    private var header: some View {
        HStack(spacing: Tok.s3) {
            BuddyFace(entry: buddy, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(buddy.name).font(Tok.title).foregroundStyle(Tok.ink).lineLimit(1)
                StatusLine(text: BuddyLogic.statusText(buddy.state, detail: buddy.detail), live: buddy.state == .working)
            }
            Text(buddy.job).font(Tok.meta).foregroundStyle(Tok.ink3).lineLimit(1).padding(.leading, Tok.s2)
            Spacer(minLength: Tok.s2)
            if !standalone { IconButton(symbol: "arrow.up.forward.app", label: "Open \(buddy.name) in its own window") { openWindow(buddy.id) }.help("Open in its own window") }
            IconButton(symbol: "sidebar.right", label: inspector ? "Hide details" : "Show details") { withAnimation(Tok.open) { inspector.toggle() } }
                .help("Details  ⌘⌥I")
        }
        .padding(.horizontal, Tok.s5).padding(.top, standalone ? 40 : Tok.s4).padding(.bottom, Tok.s3)
    }

    private var thread: some View {
        let lines = store.thread(buddy.id)
        return ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: Tok.s4) {
                if lines.isEmpty { emptyState }
                ForEach(runs(lines)) { run in
                    VStack(alignment: .leading, spacing: Tok.s1) {
                        HStack(spacing: Tok.s2) {
                            if let f = run.from {
                                BuddyView(id: store.sprite(of: f), size: 18)
                                StatusLine(text: store.buddy(f)?.name ?? f)
                            } else {
                                StatusLine(text: "you")
                            }
                        }
                        ForEach(run.lines) { line in
                            VStack(alignment: .leading, spacing: Tok.s1) {
                                Text(line.text).font(Tok.body).foregroundStyle(run.from == nil ? Tok.ink2 : Tok.ink)
                                    .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                                ForEach(line.steps) { StepRow(label: $0.label) }
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(.horizontal, Tok.s5).padding(.vertical, Tok.s3)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .defaultScrollAnchor(.bottom)
        .frame(maxHeight: .infinity)
    }

    private var emptyState: some View {
        VStack(spacing: Tok.s3) {
            BuddyView(id: buddy.sprite, mood: .sleep, size: 64)
            Text("nothing yet").font(Tok.rowTitle).foregroundStyle(Tok.ink2)
            Text("ask \(buddy.name) something, or switch the box to task to give it a goal.")
                .font(Tok.meta).foregroundStyle(Tok.ink3).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity).padding(.top, 72)
    }
}

/// A tool call, as a row and not as chatter (docs/buddies.md §5).
private struct StepRow: View {
    let label: String
    var body: some View {
        HStack(spacing: Tok.s2) {
            Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3)
            StatusLine(text: label)
        }
        .padding(.leading, 2)
    }
}

/// What the buddy is waiting on you for, pinned above the box: the rope, in the conversation where it belongs.
private struct RopeCard: View {
    @ObservedObject var store: BuddyStore
    let task: TaskEntry
    var body: some View {
        HStack(alignment: .center, spacing: Tok.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(task.goal).font(Tok.rowTitle).foregroundStyle(Tok.ink).lineLimit(2)
                StatusLine(text: task.state == .planOK ? "plan ready" : (task.current?.kind == "payment" ? "your turn to pay" : "needs your ok"))
                if let note = task.note { Text(note).font(Tok.meta).foregroundStyle(Tok.ink2).lineLimit(2).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: Tok.s2)
            TaskActions(store: store, task: task)
        }
        .padding(Tok.s3)
        .background(RoundedRectangle(cornerRadius: Tok.rRow, style: .continuous).fill(Tok.warning.opacity(0.14)))
        .accessibilityElement(children: .contain)
    }
}

// MARK: - Composer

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
            HStack(alignment: .bottom, spacing: Tok.s2) {
                Mode(task: $task)
                TextField(task ? "tell \(buddy.name) what to do" : "ask \(buddy.name)", text: draft, axis: .vertical)
                    .textFieldStyle(.plain).font(Tok.body).foregroundStyle(Tok.ink)
                    .lineLimit(1...6).focused($focused)
                    .onSubmit { if !empty { send(draft) } }
                    .padding(.vertical, 6)
                    .accessibilityLabel(task ? "Task for \(buddy.name)" : "Ask \(buddy.name)")
                if task {
                    TextField("limit", text: $limit)
                        .textFieldStyle(.plain).font(Tok.digits).foregroundStyle(Tok.ink)
                        .multilineTextAlignment(.trailing).frame(width: 56).padding(.vertical, 6)
                        .help("The most this task may spend. Leave empty if it spends nothing.")
                        .accessibilityLabel("Spending limit")
                }
                IconButton(symbol: "arrow.up.circle.fill", label: task ? "Send task" : "Send") { send(draft) }
                    .disabled(empty).opacity(empty ? 0.4 : 1)
            }
            .padding(.leading, Tok.s2).padding(.trailing, 2).padding(.vertical, 3)
            .background(RoundedRectangle(cornerRadius: Tok.rCard, style: .continuous).fill(Tok.hoverFill))
            if let n = store.notice { Text(n).font(Tok.meta).foregroundStyle(Tok.warning).lineLimit(2) }
        }
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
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

/// Ask or Task: a two-part track whose chosen half is a solid ink pill (dusk-feel §2).
private struct Mode: View {
    @Binding var task: Bool
    var body: some View {
        HStack(spacing: 2) {
            seg("ask", on: !task) { task = false }
            seg("task", on: task) { task = true }
        }
        .padding(2).background(Capsule().fill(Tok.raised))
        .help(task ? "Sending a task: the buddy plans it and asks you before it runs" : "Send as a task instead of a message")
    }
    private func seg(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(Tok.hover) { action() } } label: {
            Text(title).font(Tok.font(12, .medium)).foregroundStyle(on ? Tok.notch : Tok.ink2)
                .padding(.horizontal, Tok.s3).frame(height: 24)
                .background(Capsule().fill(on ? Tok.ink : .clear)).contentShape(Capsule())
        }
        .buttonStyle(.plain).accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Inspector

private enum InspectorTab: String, CaseIterable { case tasks, schedule, about }

struct InspectorPanel: View {
    @ObservedObject var store: BuddyStore
    let buddy: BuddyEntry
    let standalone: Bool
    @State private var tab = InspectorTab.tasks
    @State private var scheduling = false
    @State private var confirmRemove = false

    private var tasks: [TaskEntry] { store.tasks.filter { $0.buddy == buddy.id }.sorted { $0.state.urgency < $1.state.urgency } }
    private var routines: [RoutineEntry] { store.routines.filter { $0.buddy == buddy.id } }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            HStack(spacing: Tok.s1) {
                tabChip(.tasks, count: tasks.filter { $0.state.isActive }.count)
                tabChip(.schedule, count: routines.count)
                tabChip(.about, count: 0)
                Spacer(minLength: 0)
                if tab == .schedule {
                    IconButton(symbol: scheduling ? "minus" : "plus", label: scheduling ? "Close" : "Schedule something") { withAnimation(Tok.open) { scheduling.toggle() } }
                }
            }
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: Tok.s3) {
                    switch tab {
                    case .tasks: tasksTab
                    case .schedule: scheduleTab
                    case .about: aboutTab
                    }
                }
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .padding(.bottom, Tok.s2)
            }
        }
        .padding(Tok.s4).padding(.top, standalone ? 28 : 0)
        .panel()
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Details for \(buddy.name)")
    }

    private func tabChip(_ t: InspectorTab, count: Int) -> some View {
        let on = tab == t
        return Button { withAnimation(Tok.hover) { tab = t } } label: {
            HStack(spacing: 5) {
                Text(t.rawValue).font(Tok.font(12, .medium))
                if count > 0 { Text("\(count)").font(Tok.font(11, .medium)).opacity(0.7) }
            }
            .foregroundStyle(on ? Tok.notch : Tok.ink2)
            .padding(.horizontal, Tok.s3).frame(height: 26)
            .background(Capsule().fill(on ? Tok.ink : Tok.hoverFill)).contentShape(Capsule())
        }
        .buttonStyle(.plain).accessibilityLabel(t.rawValue).accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder private var tasksTab: some View {
        if tasks.isEmpty {
            hint("nothing running. switch the box to task and tell \(buddy.name) what to do; it plans first and waits for your ok.")
        }
        ForEach(tasks) { TaskRow(store: store, task: $0, compact: true) }
    }

    @ViewBuilder private var scheduleTab: some View {
        if scheduling { ScheduleForm(store: store, buddy: buddy.id) { withAnimation(Tok.open) { scheduling = false } }.transition(.opacity) }
        if routines.isEmpty && !scheduling {
            hint("nothing scheduled. press + to run a goal every day, on weekdays or every hour. each time it comes round, a task is made and waits for your ok.")
        }
        TimelineView(.everyMinute) { ctx in
            VStack(alignment: .leading, spacing: Tok.s1) { ForEach(routines) { RoutineRow(store: store, routine: $0, now: ctx.date) } }
        }
    }

    @ViewBuilder private var aboutTab: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            BuddyFace(entry: buddy, size: 64)
            VStack(alignment: .leading, spacing: 2) {
                Text(buddy.name).font(Tok.title).foregroundStyle(Tok.ink)
                Text(buddy.job).font(Tok.body).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
            }
            fact("made by", buddy.madeBy)
            fact("can", Self.reach(buddy.tiers))
            if buddy.id != "beepo" {
                Group {
                    if confirmRemove {
                        PillButton(title: "remove \(buddy.name)?") { withAnimation(Tok.open) { store.remove(buddy.id) } }
                    } else {
                        Button { withAnimation(Tok.hover) { confirmRemove = true } } label: {
                            Text("remove").font(Tok.font(12, .medium)).foregroundStyle(Tok.ink2)
                                .padding(.horizontal, Tok.s3).frame(height: 24)
                                .background(Capsule().fill(Tok.hoverFill)).contentShape(Capsule())
                        }
                        .buttonStyle(.plain).accessibilityLabel("Remove \(buddy.name)")
                    }
                }
                .padding(.top, Tok.s2)
                hint("removing a buddy also removes the tasks it is running and any buddy it made.")
            }
        }
    }

    private static func reach(_ tiers: [String]) -> String {
        let words = ["observe": "look", "errands": "run errands", "hands": "click and type, asking first", "sandbox": "work in a sandbox"]
        return tiers.compactMap { words[$0] }.joined(separator: ", ")
    }

    private func fact(_ key: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            StatusLine(text: key)
            Text(value).font(Tok.body).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func hint(_ text: String) -> some View {
        Text(text).font(Tok.meta).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
    }
}

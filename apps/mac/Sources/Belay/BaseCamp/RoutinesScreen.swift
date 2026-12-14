import SwiftUI

// The Routines page (T-08F): pick a buddy, type the goal and the schedule in plain words, see the next run times as you type, press Run now,
// and read what happened while you were away. belayd parses the schedule, runs the goal and records every run; this file only shows it.

/// A run opened from the history: the buddy's chat scrolls to the line where that run began.
@MainActor
final class RunFocus: ObservableObject {
    static let shared = RunFocus()
    struct Point: Equatable { let thread: String; let line: Int }
    @Published var pending: Point?
}

struct RoutinesScreen: View {
    @ObservedObject var nav: CampNav
    @ObservedObject var store: BuddyStore
    @ObservedObject private var core = CoreLink.shared
    @State private var creating = false
    @State private var confirmRemove = false

    private var current: RoutineDTO? { core.routines.first { $0.id == nav.routineId } ?? core.routines.first }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "clock.arrow.circlepath").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text("Routines").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                Button { withAnimation(Tok.open) { creating.toggle() } } label: {
                    HStack(spacing: 6) { Image(systemName: creating ? "xmark" : "plus").font(.system(size: 11, weight: .medium)); Text(creating ? "Cancel" : "New routine").font(BC.text(12, .medium)) }
                        .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                }.buttonStyle(.plain).bcPointer().accessibilityLabel(creating ? "Cancel the new routine" : "New routine")
            }
            .padding(.horizontal, 16).frame(height: 44)
            if core.state != .ready {
                note("The engine isn't running", "Routines need Belay's engine. Open Settings, Agents, to see why.")
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: Tok.s4) {
                        if creating || core.routines.isEmpty { RoutineForm(store: store, done: { withAnimation(Tok.open) { creating = false } }) }
                        if let r = current, !creating { detail(r) }
                    }
                    .frame(maxWidth: 680, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 12).frame(maxWidth: .infinity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { core.loadRoutineRuns() }
    }

    private func note(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 10) {
            Spacer()
            Text(title).font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text(detail).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).frame(maxWidth: 420)
            Spacer(); Spacer()
        }.frame(maxWidth: .infinity)
    }

    // MARK: one routine

    @ViewBuilder private func detail(_ r: RoutineDTO) -> some View {
        let who = store.buddy(r.buddy)
        VStack(alignment: .leading, spacing: Tok.s3) {
            HStack(spacing: 10) {
                BuddyView(id: store.sprite(of: r.buddy), mood: r.paused ? .sleep : .idle, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.goal).font(BC.text(15, .medium)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                    TimelineView(.everyMinute) { ctx in
                        Text("\(who?.name ?? r.buddy) · \(r.when) · " + (r.paused ? "paused" : (r.next.map { "next \(RoutineLogic.when($0, now: ctx.date))" } ?? "no next run")))
                            .font(BC.text(12)).foregroundStyle(Tok.ink2)
                    }
                }
                Spacer(minLength: 0)
            }
            card {
                HStack {
                    Text("Paused").font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: Tok.s3)
                    Toggle("", isOn: Binding(get: { r.paused }, set: { core.pauseRoutine(r.id, paused: $0) })).toggleStyle(.switch).labelsHidden()
                        .accessibilityLabel("Pause this routine")
                }
                choice("Chat", [("continue", "Continue chat"), ("fresh", "Start fresh")], r.mode, sentence: RoutineLogic.modeSentence(r.mode), routine: r.id, key: "mode")
                choice("If a run is still going", [("skip", "Skip"), ("queue", "Queue")], r.overlap, sentence: RoutineLogic.overlapSentence(r.overlap), routine: r.id, key: "overlap")
                RoutineBudgetView(routine: r).id(r.id)
                HStack(spacing: 8) {
                    action("Run now", "play.fill") { core.runRoutineNow(r.id); core.loadRoutineRuns(r.id) }
                    action("Delete", "trash", destructive: true) { confirmRemove = true }
                    Spacer(minLength: 0)
                }
            }
            .confirmationDialog("Delete this routine?", isPresented: $confirmRemove) {
                Button("Delete routine", role: .destructive) { core.removeRoutine(r.id); nav.routineId = nil }
                Button("Keep it", role: .cancel) {}
            } message: { Text("Its past runs stay in the history.") }
            Text("History").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
            history(r)
        }
    }

    @ViewBuilder private func history(_ r: RoutineDTO) -> some View {
        let runs = core.routineRuns[r.id] ?? []
        if runs.isEmpty {
            Text("Nothing has run yet. Press Run now to try it.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.leading, 4)
        } else {
            VStack(spacing: 1) {
                ForEach(runs) { run in RunRow(run: run) { open(run) } }
            }
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
        }
    }

    /// Opens the buddy's chat at the line where this run began.
    private func open(_ run: RoutineRunDTO) {
        RunFocus.shared.pending = RunFocus.Point(thread: run.thread, line: run.lineStart)
        nav.open(.buddy(run.thread))
    }

    // MARK: small pieces

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Tok.s3) { content() }
            .padding(Tok.s4).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
    }

    private func choice(_ title: String, _ items: [(String, String)], _ value: String, sentence: String, routine: String, key: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                BCSegmented(items: items, selection: Binding(get: { value }, set: { [core] v in core.updateRoutine(routine, [key: v]) }))
            }
            Text(sentence).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func action(_ title: String, _ symbol: String, destructive: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 6) { Image(systemName: symbol).font(.system(size: 11, weight: .medium)); Text(title).font(BC.text(12, .medium)) }
                .foregroundStyle(destructive ? Tok.danger : Tok.ink).padding(.horizontal, 12).frame(height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(.plain).bcPointer().accessibilityLabel(title)
    }
}

/// One line of the history: an icon and a word for the result, when it started and how long it took, and what it did.
private struct RunRow: View {
    let run: RoutineRunDTO
    let open: () -> Void
    @State private var hover = false

    var body: some View {
        let result = RunResult.from(run.result)
        let started = RoutineLogic.date(run.startedAt) ?? Date()
        let ended = RoutineLogic.date(run.endedAt)
        let note = RoutineLogic.triggerNote(run.trigger)
        Button(action: open) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: result.symbol).font(.system(size: 14)).foregroundStyle(tone(result)).frame(width: 20).padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(result.label).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                        Text([RoutineLogic.when(started, now: Date()), RoutineLogic.duration(from: started, to: ended), note, run.cost].compactMap { $0 }.joined(separator: " · "))
                            .font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                    }
                    Text(RoutineLogic.detail(result: result, why: run.why, message: run.message)).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(2).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
            .background(hover ? BC.hover : .clear).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer()
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(result.label), \(RoutineLogic.when(started, now: Date())). \(RoutineLogic.detail(result: result, why: run.why, message: run.message)). Opens the chat at this run.")
    }

    private func tone(_ r: RunResult) -> Color {
        switch r {
        case .done: Tok.live
        case .failed: Tok.danger
        case .waiting: Tok.warning
        case .running: Tok.ink2
        case .skipped: Tok.ink3
        }
    }
}

/// Make a routine: buddy, goal, schedule in plain words with the next 3 run times under it, the two switches, then Create.
struct RoutineForm: View {
    @ObservedObject var store: BuddyStore
    var done: () -> Void
    @ObservedObject private var core = CoreLink.shared
    @State private var buddy = ""
    @State private var goal = ""
    @State private var words = ""
    @State private var mode = "continue"
    @State private var overlap = "skip"
    @State private var asking: Task<Void, Never>?

    private var preview: SchedulePreview { RoutineLogic.preview(text: words, reply: core.scheduleReply) }
    private var can: Bool { RoutineLogic.canSave(buddy: buddy, goal: goal, preview: preview) }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s2) {
            Text("New routine").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.leading, 4)
            VStack(alignment: .leading, spacing: Tok.s3) {
                HStack {
                    Text("Buddy").font(BC.text(14)).foregroundStyle(Tok.ink)
                    Spacer(minLength: Tok.s3)
                    BCDropdown(options: store.buddies.map { (value: $0.id, title: $0.name) }, selection: $buddy, width: 200, placeholder: "Pick a buddy")
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Goal").font(BC.text(14)).foregroundStyle(Tok.ink)
                    TextField("What should it do each time?", text: $goal, axis: .vertical).lineLimit(2...5)
                        .textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink)
                        .padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        .accessibilityLabel("Goal")
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("When").font(BC.text(14)).foregroundStyle(Tok.ink)
                    TextField("every 2 minutes, weekdays at 9am, tomorrow at 3pm", text: $words)
                        .textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink)
                        .padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                        .accessibilityLabel("When, in plain words")
                        .onChange(of: words) { _, t in ask(t) }
                    previewView
                }
                VStack(alignment: .leading, spacing: 4) {
                    HStack { Text("Chat").font(BC.text(14)).foregroundStyle(Tok.ink); Spacer(minLength: Tok.s3); BCSegmented(items: [("continue", "Continue chat"), ("fresh", "Start fresh")], selection: $mode) }
                    Text(RoutineLogic.modeSentence(mode)).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 4) {
                    HStack { Text("If a run is still going").font(BC.text(14)).foregroundStyle(Tok.ink); Spacer(minLength: Tok.s3); BCSegmented(items: [("skip", "Skip"), ("queue", "Queue")], selection: $overlap) }
                    Text(RoutineLogic.overlapSentence(overlap)).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    if let why = core.refusal { Text(why).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(2) }
                    Spacer(minLength: 0)
                    Button(action: create) {
                        Text("Create routine").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 30).background(Capsule().fill(Tok.ink))
                    }.buttonStyle(.plain).bcPointer().opacity(can ? 1 : 0.35).disabled(!can)
                }
            }
            .padding(Tok.s4).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        }
        .onAppear { if buddy.isEmpty { buddy = store.current?.id ?? store.buddies.first?.id ?? "" } }
    }

    /// The next 3 run times, or a clear "I don't understand that".
    @ViewBuilder private var previewView: some View {
        switch preview {
        case .empty: EmptyView()
        case .checking: Text("Checking…").font(BC.text(12)).foregroundStyle(Tok.ink3)
        case .unclear(let why):
            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "questionmark.circle").font(.system(size: 12)).foregroundStyle(Tok.warning)
                Text(why).font(BC.text(12)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        case .ok(let next, let say):
            VStack(alignment: .leading, spacing: 2) {
                Text(next.isEmpty ? "Runs \(say)." : "Runs \(say). Next:").font(BC.text(12)).foregroundStyle(Tok.ink2)
                ForEach(Array(next.enumerated()), id: \.offset) { _, d in Text(RoutineLogic.when(d, now: Date())).font(BC.text(12)).foregroundStyle(Tok.ink) }
            }
            .accessibilityElement(children: .combine)
        }
    }

    /// Ask the core after a short pause, so a fast typist sends one question, not one per key.
    private func ask(_ text: String) {
        asking?.cancel()
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        asking = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 250_000_000)
            if !Task.isCancelled { core.parseSchedule(text) }
        }
    }

    private func create() {
        guard can, let schedule = core.scheduleReplySchedule else { return }
        core.createRoutine(buddy: buddy, goal: goal.trimmingCharacters(in: .whitespacesAndNewlines), schedule: schedule, mode: mode, overlap: overlap)
        goal = ""; words = ""
        done()
    }
}

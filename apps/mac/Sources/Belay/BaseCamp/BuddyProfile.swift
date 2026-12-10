import SwiftUI

// A buddy's profile, as dusk bot lays it out: a face, a name, three tabs, and cards. Beside a buddy's own conversation.

// MARK: - Profile

private enum ProfileTab: Hashable { case details, notes, tasks, routines }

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
                BuddyView(id: buddy.sprite, mood: buddy.state == .paused ? .sleep : buddy.state == .done ? .happy : .idle, size: 84,
                          eyeColor: buddy.state == .working ? Tok.live : nil)
                    .padding(.top, 28)
                VStack(spacing: 4) {
                    Text(buddy.name).font(BC.text(17, .semibold)).foregroundStyle(Tok.ink)
                    Text(buddy.job).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                }
                BCSegmented(items: [(.details, "Details"), (.notes, "Notes"), (.tasks, tasks.isEmpty ? "Tasks" : "Tasks \(tasks.count)"), (.routines, "Routines")], selection: $tab)
                VStack(alignment: .leading, spacing: Tok.s3) {
                    switch tab {
                    case .details: details
                    case .notes: NotesTab(buddy: buddy)
                    case .tasks: tasksTab
                    case .routines: routinesTab
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Tok.s4).padding(.bottom, Tok.s5)
        }
        .overlay(alignment: .topTrailing) { BCIconButton(symbol: "xmark", label: "Hide the side panel", size: 26, action: close).padding(10) }
        .frame(maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Profile of \(buddy.name)")
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Tok.s3) { content() }
            .padding(Tok.s4).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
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
                    Text("Remove Crew buddy").font(BC.text(14, .medium)).foregroundStyle(Tok.danger)
                        .frame(maxWidth: .infinity).frame(height: 40).background(Capsule().fill(BC.hover))
                }.buttonStyle(.plain).accessibilityLabel("Remove \(buddy.name)")
            }
            Text("Removing a Crew buddy also removes the tasks it is running and any Crew buddy it made.").font(BC.text(12)).foregroundStyle(Tok.ink3)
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
            BCIconButton(symbol: scheduling ? "minus" : "plus", label: scheduling ? "Close" : "Schedule something", size: 26, round: true) { withAnimation(Tok.open) { scheduling.toggle() } }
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

import SwiftUI

// Making a buddy and watching its tasks (docs/buddies.md §2a, §6a). Nothing here makes anything on its own: a buddy exists
// because you pressed Create, and a task runs only after you approve its plan.

/// A pill that is either on or off.
struct ToggleChip: View {
    let title: String
    let on: Bool
    let help: String
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Text(title).font(Tok.font(12, .medium)).foregroundStyle(on ? Tok.notch : Tok.ink2)
                .padding(.horizontal, Tok.s3).frame(height: 24)
                .background(Capsule().fill(on ? Tok.ink : hover ? Tok.pressedFill : Tok.hoverFill))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer()
        .help(help).accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
    }
}

/// A plain text field on a tonal capsule: the same field everywhere in the buddy cards.
struct BuddyField: View {
    let placeholder: String
    @Binding var text: String
    var onSubmit: () -> Void = {}
    var body: some View {
        TextField(placeholder, text: $text)
            .textFieldStyle(.plain).bcTextCursor().font(Tok.body).foregroundStyle(Tok.ink)
            .onSubmit(onSubmit)
            .padding(.horizontal, Tok.s3)
            .frame(minHeight: Tok.button + 2)
            .background(Capsule().fill(Tok.hoverFill))
            .accessibilityLabel(placeholder)
    }
}

/// The new-buddy form: a face, a name, a job, how far it may reach. The core checks the rules and says why if it can't.
struct NewBuddyForm: View {
    @ObservedObject var store: BuddyStore
    var close: () -> Void
    /// The notch's strip needs its own title and cancel button; Base camp's panel has them already.
    var showsHeader = true
    /// Called just before the buddy is made (Base camp notes who exists, to open the new one).
    var beforeCreate: () -> Void = {}
    @State private var name = ""
    @State private var job = ""
    @State private var face: BuddyID?
    @State private var reach: Set<String> = ["observe"]
    @State private var typed = false

    /// Every one of the 15 characters is on offer, however many buddies there are (ADR 0027): a repeat gets a new name.
    private var chosen: BuddyID { face ?? store.nextCharacter }
    private var valid: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty }

    private let levels: [(key: String, title: String, help: String)] = [
        ("observe", "Look", "Can see your screen and read what's open"),
        ("errands", "Errands", "Can open apps, files and links"),
        ("hands", "Hands", "Can click and type for you, asking first"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            if showsHeader {
                HStack(spacing: Tok.s2) {
                    Text("New Crew buddy").font(Tok.rowTitle).foregroundStyle(Tok.ink)
                    StatusLine(text: "made by you")
                    Spacer(minLength: 0)
                    IconButton(symbol: "xmark", label: "Cancel", action: close)
                }
            }
            if showsHeader {
                ScrollView(.horizontal, showsIndicators: false) { faces }
            } else {
                // Base camp has the room: all 15 at once.
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 40), spacing: Tok.s1)], alignment: .leading, spacing: Tok.s1) { faceButtons }
            }
            HStack(spacing: Tok.s2) {
                BuddyField(placeholder: "Name", text: Binding(get: { name }, set: { name = $0; typed = true }))
                BuddyField(placeholder: "What it does", text: $job, onSubmit: create)
            }
            .onAppear { name = store.suggestedName(for: chosen) }
            .onChange(of: face) { _, _ in if !typed { name = store.suggestedName(for: chosen) } }
            HStack(spacing: Tok.s1) {
                Text("Can").font(Tok.meta).foregroundStyle(Tok.ink3).padding(.trailing, Tok.s1)
                ForEach(levels, id: \.key) { l in
                    ToggleChip(title: l.title, on: reach.contains(l.key), help: l.help) {
                        if reach.contains(l.key) { reach.remove(l.key) } else { reach.insert(l.key) }
                        reach.insert("observe")
                    }
                }
                Spacer(minLength: Tok.s2)
                if let n = store.notice { Text(n).font(Tok.meta).foregroundStyle(Tok.warning).lineLimit(2).multilineTextAlignment(.trailing) }
                PillButton(title: "Create", action: create).opacity(valid ? 1 : 0.4).allowsHitTesting(valid)
            }
        }
    }

    /// Every character in one row that scrolls sideways: a fixed row cut the last faces off at the panel's edge and they could not be reached.
    private var faces: some View { ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: Tok.s1) { faceButtons } } }

    @ViewBuilder private var faceButtons: some View {
        ForEach(BuddyID.allCases) { c in
            Button { withAnimation(Tok.hover) { face = c } } label: {
                BuddyView(id: c, size: 28).padding(5)
                    .background(Circle().fill(chosen == c ? Tok.hoverFill : .clear))
            }
            .buttonStyle(.plain).bcPointer().accessibilityLabel(c.rawValue).accessibilityAddTraits(chosen == c ? .isSelected : [])
        }
    }

    private func create() {
        guard valid else { return }
        beforeCreate()
        store.create(name: name, job: job, character: chosen, reach: TierOrder.keys.filter { reach.contains($0) })
        close()
    }
}

private enum TierOrder { static let keys = ["observe", "errands", "hands", "sandbox"] }

/// The buttons a task can need from you: approve its plan, allow a spend, say you paid, or stop it.
struct TaskActions: View {
    @ObservedObject var store: BuddyStore
    let task: TaskEntry
    /// In Base camp the stop button says so; on the notch an icon is enough.
    var labeled = false
    @ViewBuilder private func stop() -> some View {
        if labeled { PillButton(title: "Stop") { store.act(task.id, "stop") } } else { IconButton(symbol: "stop.fill", label: "Stop task") { store.act(task.id, "stop") } }
    }

    var body: some View {
        switch task.state {
        case .planOK:
            HStack(spacing: Tok.s1) { PillButton(title: "Approve plan") { store.act(task.id, "approve") }; IconButton(symbol: "xmark", label: "Cancel task") { store.act(task.id, "deny") } }
        case .needsYou:
            if task.current?.kind == "payment" {
                HStack(spacing: Tok.s1) { PillButton(title: "I paid") { store.act(task.id, "approve") }; stop() }
            } else {
                HStack(spacing: Tok.s1) { PillButton(title: "Allow") { store.act(task.id, "approve") }; IconButton(symbol: "xmark", label: "Skip this step") { store.act(task.id, "deny") } }
            }
        case .running, .planning, .paused:
            stop()
        default:
            EmptyView()
        }
    }
}

/// One task: who, what, how far, and what it waits for. `compact` puts the buttons under the text (a narrow column).
struct TaskRow: View {
    @ObservedObject var store: BuddyStore
    let task: TaskEntry
    var compact = false

    var body: some View {
        let t = task
        let text = VStack(alignment: .leading, spacing: 2) {
            Text(t.goal).font(Tok.body).foregroundStyle(t.state.isFinished ? Tok.ink3 : Tok.ink).lineLimit(compact ? 2 : 1).truncationMode(.tail)
            StatusLine(text: statusText(t), live: t.state == .running)
            if let note = t.note, t.state.needsYou || t.state == .blocked || t.state == .stopped || t.state == .failed {
                Text(note).font(Tok.meta).foregroundStyle(t.state == .blocked ? Tok.warning : Tok.ink2).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
        }
        HStack(alignment: .top, spacing: Tok.s2) {
            BuddyView(id: store.sprite(of: t.buddy), mood: t.state == .done ? .happy : .idle, size: 22).padding(.top, 2)
            if compact {
                VStack(alignment: .leading, spacing: Tok.s1) { text; TaskActions(store: store, task: t) }
            } else {
                text
                Spacer(minLength: Tok.s2)
                TaskActions(store: store, task: t)
            }
        }
        .frame(maxWidth: .infinity, minHeight: Tok.button, alignment: .topLeading)
    }

    private func statusText(_ t: TaskEntry) -> String {
        var parts = [t.state.label]
        if let step = t.current { parts.append(step.label) }
        if let p = BuddyLogic.progress(done: t.done, total: t.steps.count), t.state != .done { parts.append(p) }
        if t.moved > 0 || t.maxMoney != nil, let max = t.maxMoney {
            parts.append("\(BuddyLogic.money(t.moved, currency: nil)) of \(BuddyLogic.money(max, currency: t.currency))")
        }
        return parts.joined(separator: " · ")
    }
}

/// The Tasks widget: what each buddy is working toward, and what is waiting on you.
struct TasksCard: View {
    @ObservedObject var store: BuddyStore
    let columns: Int

    var body: some View {
        let rows = Array(store.tasks.sorted { $0.state.urgency < $1.state.urgency }.prefix(columns >= 3 ? 4 : columns == 2 ? 3 : 1))
        VStack(alignment: .leading, spacing: Tok.s2) {
            HStack(spacing: Tok.s2) {
                Image(systemName: "checklist").font(Tok.icon).foregroundStyle(Tok.ink2).frame(width: Tok.gutter, height: Tok.gutter)
                Text("Tasks").font(Tok.rowTitle).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s2)
                StatusLine(text: store.taskSummary)
            }
            if columns > 1 { ForEach(rows) { TaskRow(store: store, task: $0) } }
        }
        .card()
    }
}

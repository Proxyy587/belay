import SwiftUI

// Base camp (docs/buddies.md §3, ADR 0027). Left to right:
//   rail          crew, tasks, routines: what the list beside it shows
//   list          every buddy as two lines (name, then what it last said or is waiting on), grouped by what needs you
//   conversation  one buddy at a time, opened as tabs; the profile and its tasks and routines beside it
// Paradev gives the rail, the tabs and the tool rows; dusk bot gives the two-line rows, the name pill over the chat and the
// profile. The A/B rope card, the cast and the grouping by "needs you" are ours.

enum BCSection: String, CaseIterable { case crew, tasks, routines }

struct BaseCampView: View {
    @ObservedObject var store = BuddyStore.shared
    var openWindow: (String) -> Void
    @State private var section = BCSection.crew
    @State private var tabs: [String] = []
    @State private var query = ""
    #if DEBUG
    @State private var creating = CommandLine.arguments.contains("--new-buddy")   // screenshots of the form
    #else
    @State private var creating = false
    #endif
    @State private var inspector = true
    @FocusState private var searching: Bool

    private var openTabs: [String] { tabs.filter { store.buddy($0) != nil } }

    var body: some View {
        HStack(spacing: 0) {
            BCRail(section: $section, store: store)
            BCSidebar(store: store, section: section, query: $query, creating: $creating, searching: $searching, open: open)
                .frame(width: 300)
            VStack(spacing: 0) {
                BCTabBar(store: store, tabs: openTabs, current: creating ? nil : store.selected,
                         select: { open($0) }, close: close, add: { withAnimation(Tok.open) { creating = true } })
                    .frame(height: 48)
                Group {
                    if creating {
                        NewBuddyPanel(store: store) { withAnimation(Tok.open) { creating = false } }
                            .transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
                    } else if let id = store.selected ?? store.buddies.first?.id {
                        BuddyWorkspace(store: store, id: id, inspector: $inspector, openWindow: openWindow, standalone: false)
                            .id(id)
                            .transition(Tok.reduceMotion ? .opacity : AnyTransition(.blurReplace))
                    }
                }
                .animation(Tok.reveal, value: creating)
                .padding(.bottom, Tok.s2).padding(.trailing, Tok.s2)
            }
        }
        .background(BC.ground.ignoresSafeArea())
        .background {
            // Keys: ⌘K finds a buddy, ⌘N makes one, ⌘⌥I shows or hides the profile, ⌘W closes the tab.
            Group {
                Button("") { section = .crew; searching = true }.keyboardShortcut("k", modifiers: .command)
                Button("") { withAnimation(Tok.open) { creating = true } }.keyboardShortcut("n", modifiers: .command)
                Button("") { withAnimation(Tok.open) { inspector.toggle() } }.keyboardShortcut("i", modifiers: [.command, .option])
                Button("") { if let s = store.selected { close(s) } }.keyboardShortcut("w", modifiers: [.command, .shift])
            }
            .opacity(0).allowsHitTesting(false)
        }
        .onAppear { if let s = store.selected, !tabs.contains(s) { tabs = [s] } }
        .onChange(of: store.selected) { _, s in if let s, !tabs.contains(s) { tabs.append(s) } }
        .preferredColorScheme(.dark)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Base camp")
    }

    private func open(_ id: String) {
        withAnimation(Tok.hover) {
            creating = false
            if !tabs.contains(id) { tabs.append(id) }
            store.select(id)
        }
    }

    private func close(_ id: String) {
        withAnimation(Tok.hover) {
            guard tabs.count > 1, let i = tabs.firstIndex(of: id) else { return }
            tabs.remove(at: i)
            if store.selected == id { store.select(tabs[min(i, tabs.count - 1)]) }
        }
    }
}

/// A buddy in a window of its own.
struct BuddyWindowView: View {
    @ObservedObject var store = BuddyStore.shared
    let id: String
    @State private var inspector = true
    var body: some View {
        BuddyWorkspace(store: store, id: id, inspector: $inspector, openWindow: { _ in }, standalone: true)
            .padding(Tok.s2)
            .background(BC.ground.ignoresSafeArea())
            .preferredColorScheme(.dark)
    }
}

// MARK: - Rail

struct BCRail: View {
    @Binding var section: BCSection
    @ObservedObject var store: BuddyStore
    var body: some View {
        VStack(spacing: Tok.s2) {
            item(.crew, "person.2", "Buddies", badge: 0)
            item(.tasks, "checklist", "Tasks", badge: store.needsYouCount)
            item(.routines, "clock.arrow.circlepath", "Routines", badge: 0)
            Spacer(minLength: 0)
            if store.isDemo { Text("demo").font(BC.mono(9)).foregroundStyle(Tok.ink3).padding(.bottom, Tok.s3) }
        }
        .padding(.top, 54)
        .frame(width: 56)
    }

    private func item(_ s: BCSection, _ symbol: String, _ label: String, badge: Int) -> some View {
        let on = section == s
        return Button { withAnimation(Tok.hover) { section = s } } label: {
            Image(systemName: symbol).font(.system(size: 16, weight: .medium)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                .frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? BC.selected : .clear))
                .overlay(alignment: .topTrailing) {
                    if badge > 0 { Circle().fill(Tok.warning).frame(width: 8, height: 8).offset(x: -3, y: 3) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(label).accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - List

extension BuddyStore {
    /// The second line of a buddy's row: what it waits on you for, else what it last said, else what it is doing, else its job.
    func preview(_ e: BuddyEntry) -> (text: String, waiting: Bool) {
        if let t = tasks.first(where: { $0.buddy == e.id && $0.state.needsYou }) { return ("Waiting for you: \(t.note ?? t.goal)", true) }
        if let l = thread(e.id).last(where: { $0.from != nil }) { return (l.text, false) }
        if e.state == .working, let d = e.detail, !d.isEmpty { return (bcSentence(d), false) }
        return (e.job, false)
    }
}

struct BCSidebar: View {
    @ObservedObject var store: BuddyStore
    let section: BCSection
    @Binding var query: String
    @Binding var creating: Bool
    var searching: FocusState<Bool>.Binding
    var open: (String) -> Void

    private struct Group: Identifiable { let title: String; let members: [BuddyEntry]; var id: String { title } }

    private var groups: [Group] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = store.buddies.map { store.shown($0) }
        let all = q.isEmpty ? shown : shown.filter { $0.name.lowercased().contains(q) || $0.job.lowercased().contains(q) }
        let ordered = BuddyLogic.ordered(all, state: \.state)
        let sets: [(String, Set<BuddyRunState>)] = [("Needs you", [.waiting, .error]), ("Working", [.working]), ("Ready", [.idle, .done]), ("Paused", [.paused])]
        return sets.compactMap { title, states in
            let m = ordered.filter { states.contains($0.state) }
            return m.isEmpty ? nil : Group(title: title, members: m)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            HStack(spacing: Tok.s2) {
                HStack(spacing: Tok.s2) {
                    Image(systemName: "magnifyingglass").font(.system(size: 13, weight: .medium)).foregroundStyle(Tok.ink3)
                    TextField("Search", text: $query)
                        .textFieldStyle(.plain).font(BC.text(14)).foregroundStyle(Tok.ink)
                        .focused(searching)
                        .onSubmit { if let first = groups.first?.members.first { open(first.id) } }
                        .onExitCommand { query = ""; searching.wrappedValue = false }
                }
                .padding(.horizontal, 14).frame(height: 36)
                .background(Capsule().fill(BC.field))
                .accessibilityElement(children: .contain)
                BCRoundButton(symbol: "plus", label: "New buddy  ⌘N", size: 36) { withAnimation(Tok.open) { creating = true } }
            }
            .padding(.top, 52).padding(.horizontal, Tok.s3)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: Tok.s4) {
                    switch section {
                    case .crew: crew
                    case .tasks: tasks
                    case .routines: routines
                    }
                }
                .padding(.horizontal, Tok.s2).padding(.bottom, Tok.s4)
            }
            Text("\(store.buddies.count) \(store.buddies.count == 1 ? "buddy" : "buddies")" + (store.buddies.contains { $0.state == .working } ? " · \(store.buddies.filter { $0.state == .working }.count) working" : ""))
                .font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s4).padding(.bottom, Tok.s3)
        }
    }

    @ViewBuilder private var crew: some View {
        ForEach(groups) { g in
            VStack(alignment: .leading, spacing: 2) {
                Text(g.title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s3).padding(.bottom, 4)
                ForEach(g.members) { e in
                    BCCrewRow(entry: e, preview: store.preview(e), selected: store.selected == e.id && !creating) { open(e.id) }
                }
            }
        }
        if groups.isEmpty { Text("No buddy called that").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s3) }
    }

    @ViewBuilder private var tasks: some View {
        let list = store.tasks.sorted { $0.state.urgency < $1.state.urgency }
        if list.isEmpty { Text("No tasks. Switch a buddy's box to Task and give it a goal.").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s3) }
        ForEach(list) { t in
            let e = store.buddy(t.buddy)
            Button { open(t.buddy) } label: {
                HStack(alignment: .top, spacing: Tok.s3) {
                    BuddyView(id: store.sprite(of: t.buddy), mood: t.state == .done ? .happy : .idle, size: 36)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.goal).font(BC.text(14, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                        Text("\(e?.name ?? t.buddy) · \(t.state.label)").font(BC.text(13)).foregroundStyle(t.state.needsYou ? Tok.warning : Tok.ink2).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Tok.s3).padding(.vertical, 8).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var routines: some View {
        if store.routines.isEmpty { Text("Nothing scheduled. Open a buddy and press + under Routines.").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s3) }
        TimelineView(.everyMinute) { ctx in
            VStack(alignment: .leading, spacing: 2) {
                ForEach(store.routines) { r in
                    Button { open(r.buddy) } label: {
                        HStack(alignment: .top, spacing: Tok.s3) {
                            BuddyView(id: store.sprite(of: r.buddy), mood: r.paused ? .sleep : .idle, size: 36)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.goal).font(BC.text(14, .medium)).foregroundStyle(r.paused ? Tok.ink3 : Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                                Text(r.paused ? "\(r.when) · paused" : "\(r.when) · \(BuddyLogic.until(r.next, now: ctx.date))").font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, Tok.s3).padding(.vertical, 8).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

/// Two lines, as dusk bot has them: the name, then what it last said (orange when it waits on you).
private struct BCCrewRow: View {
    let entry: BuddyEntry
    let preview: (text: String, waiting: Bool)
    let selected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tok.s3) {
                BuddyView(id: entry.sprite, mood: entry.state == .paused ? .sleep : entry.state == .done ? .happy : .idle, size: 44,
                          eyeColor: entry.state == .working ? Tok.live : nil)
                    .frame(width: 48, height: 48)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name).font(BC.text(15, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                    Text(preview.text).font(BC.text(13)).foregroundStyle(preview.waiting ? Tok.warning : Tok.ink2).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 0)
                if let dot = entry.state.bcDot { Circle().fill(dot).frame(width: 8, height: 8) }
            }
            .padding(.horizontal, Tok.s3).padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(selected ? BC.selected : hover ? BC.hover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("\(entry.name), \(preview.text)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: - Tabs

/// Open conversations along the top, as Paradev has them: the current one lifted, the rest quiet, a plus to make another.
struct BCTabBar: View {
    @ObservedObject var store: BuddyStore
    let tabs: [String]
    let current: String?
    var select: (String) -> Void
    var close: (String) -> Void
    var add: () -> Void

    var body: some View {
        HStack(spacing: 4) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) { ForEach(tabs, id: \.self) { tab($0) } }
            }
            .fixedSize(horizontal: true, vertical: false)
            .frame(maxWidth: .infinity, alignment: .leading)
            BCRoundButton(symbol: "plus", label: "New buddy  ⌘N", size: 30, filled: false, action: add)
        }
        .padding(.horizontal, Tok.s2)
    }

    private func tab(_ id: String) -> some View {
        let e = store.buddy(id)
        let on = id == current
        return Button { select(id) } label: {
            HStack(spacing: 8) {
                BuddyView(id: e?.sprite ?? .beepo, size: 20)
                Text(e?.name ?? id).font(BC.text(14, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2).lineLimit(1)
                if let s = e, let dot = store.shown(s).state.bcDot { Circle().fill(dot).frame(width: 6, height: 6) }
                if tabs.count > 1 {
                    Button { close(id) } label: {
                        Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).frame(width: 16, height: 16).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).opacity(on ? 1 : 0).accessibilityLabel("Close \(e?.name ?? id)")
                }
            }
            .padding(.horizontal, 12).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(e?.name ?? id).accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The new-buddy form, given the whole panel instead of a strip.
struct NewBuddyPanel: View {
    @ObservedObject var store: BuddyStore
    var close: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s5) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("New buddy").font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
                    Text("A name for one of your agents. It gets its own conversation, and you can make as many as you like.")
                        .font(BC.text(14)).foregroundStyle(Tok.ink2)
                }
                Spacer(minLength: Tok.s3)
                BCRoundButton(symbol: "xmark", label: "Cancel", action: close)
            }
            NewBuddyForm(store: store, close: close, showsHeader: false).frame(maxWidth: 600, alignment: .leading)
            Spacer(minLength: 0)
        }
        .padding(Tok.s6 + 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.panel))
    }
}

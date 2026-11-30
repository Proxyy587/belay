import SwiftUI

// Base camp (docs/buddies.md §3, ADR 0027). Three parts side by side, and nothing on top:
//   crew          every buddy, grouped by what needs you (a queue, not an alphabet)
//   conversation  one buddy's thread, with the approval it is waiting on pinned above the box
//   inspector     tasks, schedule and about, for that buddy
// Surfaces are tones, not boxes (dusk-feel §1): the crew sits on the ground, the two panels are one step up. No borders.

struct BaseCampView: View {
    @ObservedObject var store = BuddyStore.shared
    var openWindow: (String) -> Void
    @State private var query = ""
    #if DEBUG
    @State private var creating = CommandLine.arguments.contains("--new-buddy")   // screenshots of the form
    #else
    @State private var creating = false
    #endif
    @State private var inspector = true
    @FocusState private var searching: Bool

    var body: some View {
        HStack(spacing: 0) {
            CrewSidebar(store: store, query: $query, creating: $creating, searching: $searching)
                .frame(width: 256)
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
            .padding(.top, Tok.s2).padding(.bottom, Tok.s2).padding(.trailing, Tok.s2)
        }
        .background(Tok.notch.ignoresSafeArea())
        .background {
            // Keys: ⌘K finds a buddy, ⌘N makes one, ⌘⌥I shows or hides the inspector.
            Group {
                Button("") { searching = true }.keyboardShortcut("k", modifiers: .command)
                Button("") { withAnimation(Tok.open) { creating = true } }.keyboardShortcut("n", modifiers: .command)
                Button("") { withAnimation(Tok.open) { inspector.toggle() } }.keyboardShortcut("i", modifiers: [.command, .option])
            }
            .opacity(0).allowsHitTesting(false)
        }
        .preferredColorScheme(.dark)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Base camp")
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
            .background(Tok.notch.ignoresSafeArea())
            .preferredColorScheme(.dark)
    }
}

// MARK: - Crew

private struct CrewGroup: Identifiable {
    let title: String
    let members: [BuddyEntry]
    var id: String { title }
}

struct CrewSidebar: View {
    @ObservedObject var store: BuddyStore
    @Binding var query: String
    @Binding var creating: Bool
    var searching: FocusState<Bool>.Binding

    private var groups: [CrewGroup] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = store.buddies.map { store.shown($0) }
        let all = q.isEmpty ? shown : shown.filter { $0.name.lowercased().contains(q) || $0.job.lowercased().contains(q) }
        let ordered = BuddyLogic.ordered(all, state: \.state)
        let sets: [(String, Set<BuddyRunState>)] = [("needs you", [.waiting, .error]), ("working", [.working]), ("ready", [.idle, .done]), ("paused", [.paused])]
        return sets.compactMap { title, states in
            let m = ordered.filter { states.contains($0.state) }
            return m.isEmpty ? nil : CrewGroup(title: title, members: m)
        }
    }

    private var summary: String {
        let n = store.buddies.count
        let working = store.buddies.filter { $0.state == .working }.count
        return "\(n) buddies" + (working > 0 ? " · \(working) working" : "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            // Room for the window's own buttons, then the name of the place.
            HStack(spacing: Tok.s2) {
                Text("base camp").font(Tok.title).foregroundStyle(Tok.ink)
                if store.needsYouCount > 0 {
                    Text("\(store.needsYouCount)").font(Tok.font(11, .semibold)).foregroundStyle(Tok.notch)
                        .padding(.horizontal, 6).frame(height: 16).background(Capsule().fill(Tok.warning))
                        .accessibilityLabel("\(store.needsYouCount) need you")
                }
                Spacer(minLength: 0)
                if store.isDemo { StatusLine(text: "demo") }
            }
            .padding(.top, 44).padding(.horizontal, Tok.s3)

            HStack(spacing: Tok.s2) {
                Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .medium)).foregroundStyle(Tok.ink3)
                TextField("find a buddy", text: $query)
                    .textFieldStyle(.plain).font(Tok.body).foregroundStyle(Tok.ink)
                    .focused(searching)
                    .onSubmit { if let first = groups.first?.members.first { store.select(first.id); creating = false } }
                    .onExitCommand { query = ""; searching.wrappedValue = false }
                Text("⌘K").font(Tok.status).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, Tok.s3).frame(height: 32)
            .background(Capsule().fill(Tok.hoverFill))
            .padding(.horizontal, Tok.s2)
            .accessibilityElement(children: .contain)

            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: Tok.s4) {
                    ForEach(groups) { g in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: Tok.s1) {
                                StatusLine(text: g.title)
                                Text("\(g.members.count)").font(Tok.status).foregroundStyle(Tok.ink3)
                            }
                            .padding(.horizontal, Tok.s3).padding(.bottom, Tok.s1)
                            ForEach(g.members) { e in
                                CrewRow(entry: e, selected: store.selected == e.id && !creating) {
                                    withAnimation(Tok.hover) { creating = false; store.select(e.id) }
                                }
                            }
                        }
                    }
                    if groups.isEmpty {
                        Text("no buddy called that").font(Tok.meta).foregroundStyle(Tok.ink3).padding(.horizontal, Tok.s3)
                    }
                }
                .padding(.bottom, Tok.s2)
            }

            VStack(alignment: .leading, spacing: Tok.s2) {
                Button { withAnimation(Tok.open) { creating = true } } label: {
                    HStack(spacing: Tok.s2) {
                        Image(systemName: "plus").font(.system(size: 12, weight: .semibold))
                        Text("new buddy").font(Tok.rowTitle)
                        Spacer(minLength: 0)
                        Text("⌘N").font(Tok.status).foregroundStyle(Tok.ink3)
                    }
                    .foregroundStyle(Tok.ink)
                    .padding(.horizontal, Tok.s3).frame(height: 34)
                    .background(Capsule().fill(creating ? Tok.pressedFill : Tok.hoverFill))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain).accessibilityLabel("New buddy")
                StatusLine(text: summary).padding(.horizontal, Tok.s3)
            }
            .padding(.horizontal, Tok.s2).padding(.bottom, Tok.s3)
        }
    }
}

private struct CrewRow: View {
    let entry: BuddyEntry
    let selected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tok.s3) {
                BuddyFace(entry: entry, size: 30)
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.name).font(Tok.rowTitle).foregroundStyle(Tok.ink).lineLimit(1)
                    StatusLine(text: BuddyLogic.statusText(entry.state, detail: entry.detail), live: entry.state == .working)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Tok.s3).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: Tok.rRow, style: .continuous).fill(selected ? Tok.hoverFill : hover ? Tok.raised : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Tok.s2)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("\(entry.name), \(entry.state.label)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The new-buddy form, given the whole panel instead of a strip.
struct NewBuddyPanel: View {
    @ObservedObject var store: BuddyStore
    var close: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s5) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("new buddy").font(Tok.title).foregroundStyle(Tok.ink)
                    Text("a name for one of your agents. it gets its own conversation, and you can make as many as you like.")
                        .font(Tok.meta).foregroundStyle(Tok.ink3)
                }
                Spacer(minLength: Tok.s3)
                IconButton(symbol: "xmark", label: "Cancel", action: close)
            }
            NewBuddyForm(store: store, close: close, showsHeader: false).frame(maxWidth: 560, alignment: .leading)
            Spacer(minLength: 0)
        }
        .padding(Tok.s6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Tok.rCard + 2, style: .continuous).fill(Tok.raised))
    }
}

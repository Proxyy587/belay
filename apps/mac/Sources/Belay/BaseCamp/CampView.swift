import SwiftUI

// Base camp: Paradev's workspace shell with the buddy cast in it (docs/workspace-plan.md, ADR 0027).
//   title bar     window buttons, then tabs for what you have open, then a plus for a new workspace
//   rail          Workspaces, Buddies, Tasks, Routines
//   sidebar       the list for that section (workspaces grouped by what needs you, then by project)
//   content       the thing you opened: a workspace (conversation, and beside it its environment, lineage and changes),
//                 a buddy (conversation and profile), or the new-workspace prompt

enum CampTarget: Hashable {
    case workspace(String)
    case buddy(String)
    case new
}

@MainActor
final class CampNav: ObservableObject {
    @Published var tabs: [CampTarget] = []
    @Published var current: CampTarget = .new

    func open(_ t: CampTarget) {
        if t != .new, !tabs.contains(t) { tabs.append(t) }
        current = t
    }

    func close(_ t: CampTarget) {
        guard let i = tabs.firstIndex(of: t) else { return }
        tabs.remove(at: i)
        if current == t { current = tabs.isEmpty ? .new : tabs[min(i, tabs.count - 1)] }
    }
}

enum CampSection: String, CaseIterable { case workspaces, buddies, tasks, routines }

struct CampView: View {
    @ObservedObject var store = BuddyStore.shared
    @ObservedObject var work = WorkspaceStore.shared
    @StateObject private var nav = CampNav()
    @State private var section = CampSection.workspaces
    @State private var sidebar = true
    @State private var query = ""
    @FocusState private var searching: Bool
    var openWindow: (CampTarget) -> Void
    var openSettings: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            CampTitleBar(store: store, work: work, nav: nav, sidebar: $sidebar)
            HStack(spacing: 0) {
                CampRail(section: $section, store: store, openSettings: openSettings)
                if sidebar {
                    CampSidebar(store: store, work: work, nav: nav, section: section, query: $query, searching: $searching)
                        .frame(width: 264)
                        .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.sidebar))
                        .padding(.bottom, 6)
                        .transition(Tok.reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
                }
                TargetScreen(store: store, work: work, nav: nav, target: nav.current, standalone: false, openWindow: openWindow)
                    .id(nav.current)
                    .background(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).fill(BC.content))
                    .overlay(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous))
                    .padding(.leading, sidebar ? 6 : 0).padding(.trailing, 6).padding(.bottom, 6)
            }
        }
        .animation(Tok.open, value: sidebar)
        .background(BC.frame.ignoresSafeArea())
        .background {
            // Keys: ⌘K finds, ⌘N starts a workspace, ⌘\ shows or hides the list, ⌘⇧W closes the tab.
            Group {
                Button("") { section = .workspaces; sidebar = true; searching = true }.keyboardShortcut("k", modifiers: .command)
                Button("") { withAnimation(Tok.hover) { nav.open(.new) } }.keyboardShortcut("n", modifiers: .command)
                Button("") { withAnimation(Tok.open) { sidebar.toggle() } }.keyboardShortcut("\\", modifiers: .command)
                Button("") { nav.close(nav.current) }.keyboardShortcut("w", modifiers: [.command, .shift])
            }
            .opacity(0).allowsHitTesting(false)
        }
        .onAppear {
            work.refresh()
            #if DEBUG
            let a = CommandLine.arguments
            if let i = a.firstIndex(of: "--open-workspace"), i + 1 < a.count { nav.open(.workspace(a[i + 1])) }
            else if let i = a.firstIndex(of: "--buddy"), i + 1 < a.count { nav.open(.buddy(a[i + 1])) }
            else if !a.contains("--new-workspace"), let first = work.workspaces.first(where: { !$0.archived }) { nav.open(.workspace(first.id)) }
            #endif
        }
        .preferredColorScheme(.dark)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Base camp")
    }
}

/// What the content card shows for a target. Shared by Base camp and the per-target windows.
struct TargetScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    let target: CampTarget
    let standalone: Bool
    var openWindow: (CampTarget) -> Void

    var body: some View {
        switch target {
        case .workspace(let id): WorkspaceScreen(store: store, work: work, id: id, standalone: standalone, openWindow: openWindow)
        case .buddy(let id): BuddyScreen(store: store, id: id, standalone: standalone, openWindow: openWindow)
        case .new: NewWorkspaceScreen(store: store, work: work, nav: nav)
        }
    }
}

/// A workspace or buddy in a window of its own.
struct CampWindowView: View {
    @ObservedObject var store = BuddyStore.shared
    @ObservedObject var work = WorkspaceStore.shared
    @StateObject private var nav = CampNav()
    let target: CampTarget
    var body: some View {
        TargetScreen(store: store, work: work, nav: nav, target: target, standalone: true, openWindow: { _ in })
            .background(BC.content)
            .clipShape(RoundedRectangle(cornerRadius: BC.rPanel, style: .continuous))
            .padding(6).padding(.top, 14)
            .background(BC.frame.ignoresSafeArea())
            .preferredColorScheme(.dark)
    }
}

// MARK: - Title bar

struct CampTitleBar: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @Binding var sidebar: Bool

    var body: some View {
        HStack(spacing: 0) {
            // Room for the window's own buttons, then the list toggle.
            HStack(spacing: 4) {
                Spacer().frame(width: 74)
                BCIconButton(symbol: "sidebar.left", label: "Show or hide the list  ⌘\\", size: 28, active: sidebar) { withAnimation(Tok.open) { sidebar.toggle() } }
            }
            .frame(width: BC.railWidth + (sidebar ? 264 + 6 : 0), alignment: .leading)
            HStack(spacing: 4) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) { ForEach(nav.tabs, id: \.self) { tab($0) } }
                }
                .fixedSize(horizontal: true, vertical: false)
                BCIconButton(symbol: "plus", label: "New workspace  ⌘N", size: 28, active: nav.current == .new) { withAnimation(Tok.hover) { nav.open(.new) } }
                Spacer(minLength: 0)
            }
        }
        .frame(height: BC.titleHeight)
    }

    private func tab(_ t: CampTarget) -> some View {
        let info = title(t)
        let on = nav.current == t
        return Button { withAnimation(Tok.hover) { nav.open(t) } } label: {
            HStack(spacing: 7) {
                BuddyView(id: info.face, size: 16)
                Text(info.title).font(BC.text(13, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2).lineLimit(1).frame(maxWidth: 190)
                if let dot = info.dot { Circle().fill(dot).frame(width: 6, height: 6) }
                Button { withAnimation(Tok.hover) { nav.close(t) } } label: {
                    Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3).frame(width: 16, height: 16).contentShape(Rectangle())
                }
                .buttonStyle(.plain).opacity(on ? 1 : 0).accessibilityLabel("Close \(info.title)")
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(info.title).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func title(_ t: CampTarget) -> (title: String, face: BuddyID, dot: Color?) {
        switch t {
        case .workspace(let id):
            guard let w = work.workspace(id) else { return ("Workspace", .beepo, nil) }
            let b = store.buddy(w.buddy).map { store.shown($0) }
            return (w.title, b?.sprite ?? .beepo, b?.state.bcDot)
        case .buddy(let id):
            let b = store.buddy(id).map { store.shown($0) }
            return (b?.name ?? id, b?.sprite ?? .beepo, b?.state.bcDot)
        case .new: return ("New workspace", .beepo, nil)
        }
    }
}

// MARK: - Rail

struct CampRail: View {
    @Binding var section: CampSection
    @ObservedObject var store: BuddyStore
    var openSettings: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            item(.workspaces, "square.stack.3d.up", "Workspaces", badge: false)
            item(.buddies, "person.2", "Buddies", badge: false)
            item(.tasks, "checklist", "Tasks", badge: store.needsYouCount > 0)
            item(.routines, "clock.arrow.circlepath", "Routines", badge: false)
            Spacer(minLength: 0)
            BCIconButton(symbol: "gearshape", label: "Settings", size: 36, action: openSettings)
        }
        .padding(.top, 4).padding(.bottom, Tok.s3)
        .frame(width: BC.railWidth)
    }

    private func item(_ s: CampSection, _ symbol: String, _ label: String, badge: Bool) -> some View {
        let on = section == s
        return Button { withAnimation(Tok.hover) { section = s } } label: {
            Image(systemName: symbol).font(.system(size: 17, weight: .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                .frame(width: 36, height: 36)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? BC.selected : .clear))
                .overlay(alignment: .topTrailing) { if badge { Circle().fill(Tok.warning).frame(width: 7, height: 7).offset(x: -4, y: 4) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(label).accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
    }
}

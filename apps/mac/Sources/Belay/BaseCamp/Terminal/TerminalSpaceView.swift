import SwiftUI

// The Terminal tab of a workspace: a quiet tab strip, and below it the shells of the active tab in splits you can drag. One focused pane (the others a
// little dimmer), no titles on panes, and every control is also a key: ⌘T, ⌘D, ⇧⌘D, ⌘W while a terminal has focus.

struct TerminalSpaceView: View {
    let workspace: String
    @ObservedObject private var space: TerminalSpace
    @ObservedObject private var core = CoreLink.shared

    init(workspace: String) {
        self.workspace = workspace
        _space = ObservedObject(wrappedValue: TerminalSpaces.shared.space(workspace))
    }

    var body: some View {
        VStack(spacing: 0) {
            if !space.layout.tabs.isEmpty { strip }
            content
        }
        .onAppear {
            space.load(); core.loadTerminals()
            #if DEBUG
            // `--terminal-demo tab,right,down,tab`: do those things once, a moment apart, so a screenshot can show the result without clicking.
            if let i = CommandLine.arguments.firstIndex(of: "--terminal-demo"), i + 1 < CommandLine.arguments.count, space.shells.isEmpty {
                for (n, step) in CommandLine.arguments[i + 1].split(separator: ",").enumerated() {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0 + Double(n) * 0.7) {
                        switch step { case "tab": space.newTab(); case "right": space.split(.columns); case "down": space.split(.rows); case "close": if let f = space.layout.focusedLeaf { space.closePane(f) }; case "next": space.perform(.nextTab); default: break }
                    }
                }
            }
            #endif
        }
        .onChange(of: core.terminals) { _, _ in space.reconcile() }
        .onChange(of: core.terminalsListed) { _, _ in space.reconcile() }
        .task(id: workspace) {
            // Only while this tab is on screen: look again every few seconds for shells an agent opened or that ended. Output itself is pushed.
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                core.loadTerminals()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Terminals")
    }

    // MARK: Tab strip

    private var strip: some View {
        HStack(spacing: 2) {
            ForEach(space.layout.tabs) { tab in
                TabChip(title: space.title(of: tab), ended: space.shell(tab.focus)?.exit != nil, on: tab.id == space.layout.activeTab?.id,
                        select: { space.selectTab(tab.id) }, close: { space.closeTab(tab.id) })
            }
            Spacer(minLength: 4)
            action("plus", "New terminal  ⌘T") { space.newTab() }
            action("rectangle.split.2x1", "Split right  ⌘D") { space.split(.columns) }
            action("rectangle.split.1x2", "Split down  ⇧⌘D") { space.split(.rows) }
        }
        .padding(.horizontal, 10).frame(height: 34)
    }

    private func action(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        BCIconButton(symbol: symbol, label: label, size: 24, action: run)
            .opacity(space.canOpen ? 1 : 0.35).allowsHitTesting(space.canOpen)
    }

    // MARK: Body

    @ViewBuilder private var content: some View {
        if !space.loaded {
            Color.clear
        } else if let tab = space.layout.activeTab {
            PaneTree(space: space, tab: tab.id, node: tab.root, path: [], focus: tab.focus, multi: tab.root.leaves.count > 1)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .padding(.horizontal, 8).padding(.bottom, 8)
        } else {
            VStack(spacing: 10) {
                Button { space.newTab() } label: {
                    Text("New terminal").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 14).frame(height: 30)
                        .background(Capsule().fill(BC.field))
                }.buttonStyle(.plain).bcPointer().accessibilityLabel("New terminal")
                Text("Shells keep running if you quit Belay, and are here when you open it again.")
                    .font(BC.text(11)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

private struct TabChip: View {
    let title: String
    let ended: Bool
    let on: Bool
    let select: () -> Void
    let close: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(spacing: 4) {
            Button(action: select) {
                Text(title.count > 16 ? String(title.prefix(15)) + "…" : title).font(BC.text(12, .medium))
                    .foregroundStyle(ended ? Tok.ink3 : on ? Tok.ink : Tok.ink2).lineLimit(1).fixedSize()
            }.buttonStyle(.plain).bcPointer()
            Button(action: close) {
                Image(systemName: "xmark").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tok.ink3).frame(width: 14, height: 14)
            }
            .buttonStyle(.plain).bcPointer().opacity(hover || on ? 1 : 0).accessibilityLabel("Close \(title)")
        }
        .padding(.leading, 11).padding(.trailing, 6).frame(height: 26)
        .background(Capsule().fill(on ? BC.selected : hover ? BC.hover : .clear))
        .contentShape(Capsule())
        .environment(\.colorScheme, .dark)   // a terminal pane is dark in every appearance
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .onTapGesture(perform: select)
        .accessibilityElement(children: .combine).accessibilityLabel(title).accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
    }
}

/// A node of the split tree: one shell, or two nodes with a draggable line between them.
private struct PaneTree: View {
    @ObservedObject var space: TerminalSpace
    let tab: String
    let node: PaneNode
    let path: [Bool]
    let focus: String
    let multi: Bool

    var body: some View {
        switch node {
        case .leaf(let id):
            Pane(space: space, leaf: id, dimmed: multi && focus != id, closable: multi)
        case .split(let axis, let ratio, let a, let b):
            GeometryReader { g in
                let line: CGFloat = 1
                let total = max(1, (axis == .columns ? g.size.width : g.size.height) - line)
                let first = (total * ratio).rounded()
                if axis == .columns {
                    HStack(spacing: 0) {
                        PaneTree(space: space, tab: tab, node: a, path: path + [false], focus: focus, multi: multi).frame(width: first)
                        Divider(axis: axis, total: total, ratio: ratio) { r, done in space.setRatio(r, tab: tab, path: path, commit: done) }
                        PaneTree(space: space, tab: tab, node: b, path: path + [true], focus: focus, multi: multi)
                    }
                } else {
                    VStack(spacing: 0) {
                        PaneTree(space: space, tab: tab, node: a, path: path + [false], focus: focus, multi: multi).frame(height: first)
                        Divider(axis: axis, total: total, ratio: ratio) { r, done in space.setRatio(r, tab: tab, path: path, commit: done) }
                        PaneTree(space: space, tab: tab, node: b, path: path + [true], focus: focus, multi: multi)
                    }
                }
            }
        }
    }
}

/// The line between two panes. It is one point wide and a few points to grab; it takes the accent only while it is hovered or dragged.
private struct Divider: View {
    let axis: SplitAxis
    let total: CGFloat
    let ratio: Double
    let change: (Double, Bool) -> Void
    @State private var start: Double?
    @State private var hover = false
    @State private var pushed = false

    private var cursor: NSCursor { axis == .columns ? .resizeLeftRight : .resizeUpDown }

    var body: some View {
        Rectangle().fill(hover || start != nil ? Tok.accent.opacity(0.65) : BC.line)
            .frame(width: axis == .columns ? 1 : nil, height: axis == .rows ? 1 : nil)
            .overlay(
                Color.clear.frame(width: axis == .columns ? 9 : nil, height: axis == .rows ? 9 : nil).contentShape(Rectangle())
                    .onHover { inside in
                        hover = inside
                        if inside, !pushed { cursor.push(); pushed = true } else if !inside, pushed, start == nil { NSCursor.pop(); pushed = false }
                    }
                    .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                        .onChanged { d in
                            if start == nil { start = ratio }
                            let delta = axis == .columns ? d.translation.width : d.translation.height
                            change(min(0.85, max(0.15, (start ?? ratio) + Double(delta / total))), false)
                        }
                        .onEnded { d in
                            let delta = axis == .columns ? d.translation.width : d.translation.height
                            change(min(0.85, max(0.15, (start ?? ratio) + Double(delta / total))), true)
                            start = nil
                            if pushed, !hover { NSCursor.pop(); pushed = false }
                        })
            )
            .onDisappear { if pushed { NSCursor.pop(); pushed = false } }
            .accessibilityLabel("Resize panes")
    }
}

private struct Pane: View {
    @ObservedObject var space: TerminalSpace
    let leaf: String
    let dimmed: Bool
    let closable: Bool
    @State private var hover = false

    var body: some View {
        Group {
            if let t = space.shell(leaf) {
                TerminalHost(view: space.view(for: leaf), exit: t.exit, dimmed: dimmed, takeFocus: space.focusWanted == leaf, tookFocus: { space.focusWanted = nil })
            } else {
                Color(hex: "#14161A")
            }
        }
        .overlay(alignment: .topTrailing) {
            if closable && hover {
                BCIconButton(symbol: "xmark", label: "Close pane  ⌘W", size: 22) { space.closePane(leaf) }
                    .background(Circle().fill(Color.black.opacity(0.35))).padding(6).transition(.opacity)
            }
        }
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
    }
}

import SwiftUI

// Belay's own menus (replacing the system pop-up menus): one floating list, drawn by the window's root so a scroll view can never
// clip it, in Base camp's tones, with a 120 ms grow from the trigger (dusk-feel §4). Triggers: `BCDropdown` (a value picker in
// Settings), `BCPill` (the small pickers under a prompt), and `BCMenuHost.show` for anything else.

struct BCMenuItem: Identifiable, Equatable {
    let id: String
    var title: String
    var symbol: String? = nil
    var face: BuddyID? = nil
    var detail: String? = nil
    var checked = false
    var destructive = false
    var divider = false
    /// A small label over a group of rows. Not clickable.
    var header = false
    /// Choosing it does not close the menu: the caller shows the menu again with something changed ("Show all").
    var keepsOpen = false
    /// Shown greyed and cannot be chosen; `detail` says why (an agent that is not signed in).
    var disabled = false

    static var line: BCMenuItem { BCMenuItem(id: UUID().uuidString, title: "", divider: true) }
}

@MainActor
final class BCMenuHost: ObservableObject {
    struct Presented {
        let anchor: CGRect
        let items: [BCMenuItem]
        let trailing: Bool
        let minWidth: CGFloat
        let pick: (String) -> Void
    }
    @Published private(set) var presented: Presented?

    /// A panel with its own views (the model picker): placed like a menu, drawn in the same chrome, but it keeps its own state.
    struct PanelPresented { let anchor: CGRect; let width: CGFloat; let trailing: Bool; let content: AnyView }
    @Published private(set) var panel: PanelPresented?
    func showPanel(anchor: CGRect, width: CGFloat, trailing: Bool = false, content: () -> AnyView) {
        tip = nil
        withAnimation(Tok.reveal) { panel = PanelPresented(anchor: anchor, width: width, trailing: trailing, content: content()) }
    }

    /// The hover label showing now, if any. One at a time; only the control that asked can take it away.
    struct Tip: Equatable { let owner: UUID; let anchor: CGRect; let text: String; let edge: Edge }
    @Published private(set) var tip: Tip?

    func showTip(owner: UUID, anchor: CGRect, text: String, edge: Edge) {
        guard presented == nil, panel == nil else { return }   // an open menu is already the answer
        withAnimation(Tok.hover) { tip = Tip(owner: owner, anchor: anchor, text: text, edge: edge) }
    }
    func hideTip(owner: UUID) { if tip?.owner == owner { withAnimation(Tok.hover) { tip = nil } } }

    func show(anchor: CGRect, items: [BCMenuItem], trailing: Bool = false, minWidth: CGFloat = 0, pick: @escaping (String) -> Void) {
        tip = nil
        let next = Presented(anchor: anchor, items: items, trailing: trailing, minWidth: minWidth, pick: pick)
        // A menu already open is replaced where it stands, without growing in again.
        if presented != nil { presented = next } else { withAnimation(Tok.reveal) { presented = next } }
    }

    func dismiss() { withAnimation(Tok.hover) { presented = nil; panel = nil } }
}

/// The root's frame, so a menu knows where there is room.
struct BCRootSpace {
    static let name = "bcroot"
}

extension View {
    /// Reports this view's frame in the window's root space, for a menu to open beside it.
    func bcAnchor(_ frame: Binding<CGRect>) -> some View {
        onGeometryChange(for: CGRect.self) { $0.frame(in: .named(BCRootSpace.name)) } action: { frame.wrappedValue = $0 }
    }

    /// Mount at the root of a window: names the space and draws whatever menu is open on top of everything.
    func bcMenus(_ host: BCMenuHost) -> some View {
        coordinateSpace(name: BCRootSpace.name)
            .environmentObject(host)
            .overlay { BCMenuLayer(host: host) }
    }
}

struct BCMenuLayer: View {
    @ObservedObject var host: BCMenuHost
    /// No dropdown is ever taller than this, whatever the window: a long list scrolls inside it (about ten rows).
    static let maxMenuHeight: CGFloat = 320
    /// A panel (the model picker) may be taller, since it has a search box and a rail, but never the whole window.
    static let maxPanelHeight: CGFloat = 440

    var body: some View {
        GeometryReader { geo in
            if let t = host.tip, host.presented == nil, host.panel == nil { tipView(t, in: geo.size) }
            if let p = host.panel {
                ZStack(alignment: .topLeading) {
                    Color.black.opacity(0.001).contentShape(Rectangle()).onTapGesture { host.dismiss() }
                    panelView(p, in: geo.size)
                }
                .transition(.opacity)
            }
            if let m = host.presented {
                ZStack(alignment: .topLeading) {
                    Color.black.opacity(0.001).contentShape(Rectangle()).onTapGesture { host.dismiss() }
                    menu(m, in: geo.size)
                }
                .transition(.opacity)
            }
        }
        .background { Button("") { host.dismiss() }.keyboardShortcut(.escape, modifiers: []).opacity(0).allowsHitTesting(false) }
    }

    private func tipView(_ t: BCMenuHost.Tip, in size: CGSize) -> some View {
        let w = BCTipPlace.width(t.text)
        let o = BCTipPlace.origin(anchor: t.anchor, size: CGSize(width: w, height: BCTipPlace.height), edge: t.edge, in: size)
        return Text(t.text).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
            .frame(width: w, height: BCTipPlace.height)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Dyn.color(dark: BCLight.menu.dark, light: BCLight.menu.light)))
            .shadow(color: .black.opacity(0.35), radius: 8, y: 3)
            .offset(x: o.x, y: o.y)
            .transition(.opacity).allowsHitTesting(false).accessibilityHidden(true)
    }

    /// Opens above its trigger when there is room above (the box sits low), else below; always inside the window, aligned to the trigger's edge.
    private func panelView(_ p: BCMenuHost.PanelPresented, in size: CGSize) -> some View {
        let above = p.anchor.minY - 6 - 8
        let below = size.height - (p.anchor.maxY + 6) - 8
        let up = above >= min(420, below) || above > below
        let room = min(Self.maxPanelHeight, max(160, up ? above : below))
        let x = max(8, min(p.trailing ? p.anchor.maxX - p.width : p.anchor.minX, size.width - p.width - 8))
        return p.content
            .frame(width: p.width)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.4), radius: 18, y: 8)
            .environment(\.bcPanelRoom, room - 16)
            .frame(width: p.width, height: room, alignment: up ? .bottom : .top)
            .offset(x: x, y: up ? 8 : p.anchor.maxY + 6)
            .transition(Tok.reduceMotion ? .opacity : .scale(scale: 0.97, anchor: up ? .bottomTrailing : .topTrailing).combined(with: .opacity))
            .accessibilityElement(children: .contain)
    }

    private func menu(_ m: BCMenuHost.Presented, in size: CGSize) -> some View {
        let width = max(m.minWidth, m.anchor.width, 190)
        let rows = m.items.reduce(0) { $0 + ($1.divider ? 9 : $1.header ? 26 : 30) }
        let full = CGFloat(rows) + 12
        // A long list (an agent with dozens of models, every voice on the Mac) scrolls inside a fixed height instead of filling the window.
        let height = min(full, Self.maxMenuHeight, max(120, size.height - 40))
        let below = m.anchor.maxY + 6
        let openUp = below + height > size.height - 8 && m.anchor.minY - 6 - height > 8
        let y = openUp ? m.anchor.minY - 6 - height : min(below, max(8, size.height - height - 8))
        let x = m.trailing ? m.anchor.maxX - width : m.anchor.minX
        let list = VStack(alignment: .leading, spacing: 2) {
            ForEach(m.items) { item in
                if item.divider { Rectangle().fill(BC.line).frame(height: 1).padding(.vertical, 4).padding(.horizontal, 6) }
                else if item.header { Text(item.title).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 8).frame(height: 24, alignment: .bottomLeading).accessibilityAddTraits(.isHeader) }
                else { BCMenuRow(item: item) { if item.disabled { return }; if !item.keepsOpen { host.dismiss() }; m.pick(item.id) } }
            }
        }
        return Group {
            if full > height { ScrollView(.vertical, showsIndicators: true) { list }.frame(height: height - 12) } else { list }
        }
        .padding(6)
        .frame(width: width, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .shadow(color: .black.opacity(0.4), radius: 18, y: 8)
        .offset(x: max(8, min(x, size.width - width - 8)), y: y)
        .transition(Tok.reduceMotion ? .opacity : .scale(scale: 0.96, anchor: openUp ? .bottomLeading : .topLeading).combined(with: .opacity))
        .accessibilityElement(children: .contain)
    }
}

private struct BCMenuRow: View {
    let item: BCMenuItem
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                Group {
                    if let face = item.face { BuddyView(id: face, size: 16) }
                    else if let s = item.symbol { Image(systemName: s).font(.system(size: 12)).foregroundStyle(item.destructive ? Tok.danger : Tok.ink2) }
                }
                .frame(width: 18)
                Text(item.title).font(BC.text(13)).foregroundStyle(item.destructive ? Tok.danger : item.disabled ? Tok.ink3 : Tok.ink).lineLimit(1)
                Spacer(minLength: 8)
                if let d = item.detail { Text(d).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
                if item.checked { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tok.ink) }
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover && !item.disabled ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel(item.disabled ? "\(item.title), unavailable: \(item.detail ?? "")" : item.title).accessibilityAddTraits(item.checked ? .isSelected : [])
    }
}

/// A value picker: the current choice and a chevron; opens Belay's menu. Replaces `Picker(.menu)`.
struct BCDropdown<T: Hashable>: View {
    let options: [(value: T, title: String)]
    @Binding var selection: T
    var width: CGFloat = 200
    var placeholder = "Choose"
    /// Options that cannot be picked, with the reason shown beside them. Keyed by option value.
    var unavailable: [T: String] = [:]
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var hover = false
    @FocusState private var focused: Bool

    private var current: String { options.first { $0.value == selection }?.title ?? placeholder }

    private func open() {
        host.show(anchor: frame, items: options.enumerated().map { BCMenuItem(id: String($0.offset), title: $0.element.title, detail: unavailable[$0.element.value], checked: $0.element.value == selection, disabled: unavailable[$0.element.value] != nil) },
                  trailing: true, minWidth: width) { id in if let i = Int(id), options.indices.contains(i) { selection = options[i].value } }
    }

    var body: some View {
        Button { open() } label: {
            HStack(spacing: 8) {
                Text(current).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1)
                Spacer(minLength: 4)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .padding(.horizontal, 10).frame(width: width, height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : BC.field))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .bcAnchor($frame)
        .bcFocusRing(focused)
        .focusable().focused($focused)
        .onKeyPress(.space) { open(); return .handled }
        .onKeyPress(.return) { open(); return .handled }
        .onKeyPress(.downArrow) { open(); return .handled }
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel(current).accessibilityHint("Opens a list of choices")
    }
}

/// The small picker chip under a prompt or beside a button. Replaces `Menu`.
struct BCPill: View {
    var symbol: String? = nil
    let title: String
    var face: BuddyID? = nil
    var items: [BCMenuItem]
    var openUp = false
    let pick: (String) -> Void
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var hover = false

    var body: some View {
        Button { host.show(anchor: frame, items: items, pick: pick) } label: {
            HStack(spacing: 6) {
                if let face { BuddyView(id: face, size: 16) }
                else if let symbol { Image(systemName: symbol).font(.system(size: 12)) }
                Text(title).font(BC.text(12, .medium)).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hover ? BC.selected : BC.hover))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .bcAnchor($frame)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel(title).accessibilityHint("Opens a list of choices")
        #if DEBUG
        .onAppear {
            // `--demo-pill`: open this pill's menu by itself, to check it appears beside its trigger.
            if CommandLine.arguments.contains("--demo-long-menu"), title == "Codeforces" || title == "Ask" {
                // A list far taller than the window, to check the height cap and the scrolling.
                let many = (0..<60).map { BCMenuItem(id: "m\($0)", title: "Choice number \($0 + 1)") }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { host.show(anchor: frame, items: many, pick: { _ in }) }
            }
            if CommandLine.arguments.contains("--demo-pill"), title == "Ask" {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { host.show(anchor: frame, items: items, pick: pick) }
            }
        }
        #endif
    }
}

/// How tall a panel may be where it opened, so its list scrolls instead of leaving the window.
private struct BCPanelRoomKey: EnvironmentKey { static let defaultValue: CGFloat = 400 }
extension EnvironmentValues {
    var bcPanelRoom: CGFloat { get { self[BCPanelRoomKey.self] } set { self[BCPanelRoomKey.self] = newValue } }
}

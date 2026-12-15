import SwiftUI
import AppKit

// Base camp's look, taken from Paradev's desktop app (MIT; read for its numbers, written here in our own code): a dark warm shell,
// 28 pt rows with 13 pt text, a 52 pt rail, a 44 pt title bar, 10 pt corners, fills that are the ink at 7% and 10%. The buddy
// faces, the lettered rope card and the lineage list are ours. The notch keeps its own mono status line; Base camp is plain text.

@MainActor enum BC {
    /// Outer frame: title bar and rail.
    static var frame: Color { Dyn.color(dark: BCLight.frame.dark, light: BCLight.frame.light) }
    static var frameNS: NSColor { Dyn.ns(dark: BCLight.frame.dark, light: BCLight.frame.light) }
    static var sidebar: Color { Dyn.color(dark: BCLight.sidebar.dark, light: BCLight.sidebar.light) }
    static var sidebarNS: NSColor { Dyn.ns(dark: BCLight.sidebar.dark, light: BCLight.sidebar.light) }
    static var content: Color { Dyn.color(dark: BCLight.content.dark, light: BCLight.content.light) }
    static var contentNS: NSColor { Dyn.ns(dark: BCLight.content.dark, light: BCLight.content.light) }
    static var card: Color { Dyn.color(dark: BCLight.card.dark, light: BCLight.card.light) }
    static var cardNS: NSColor { Dyn.ns(dark: BCLight.card.dark, light: BCLight.card.light) }
    static var line: Color { Dyn.color(dark: "#2b2928", light: "#DEDCD8") }
    static var lineNS: NSColor { Dyn.ns(dark: "#2b2928", light: "#DEDCD8") }
    static var hover: Color { Tok.ink.opacity(0.07) }
    static var selected: Color { Tok.ink.opacity(0.10) }
    static var field: Color { Tok.ink.opacity(0.08) }

    static let rRow: CGFloat = 8
    static let rCard: CGFloat = 12
    /// Concentric with the window: a plain titled window (no toolbar) is rounded by about 16 pt on macOS 26 (measured; a toolbar makes it 26),
    /// and the cards sit 6 pt inside it, so their corners are 16 − 6. Any other radius leaves a wedge of frame at the window's corners.
    static let windowRadius: CGFloat = 16
    static let inset: CGFloat = 6
    static let rPanel: CGFloat = windowRadius - inset
    static var rowHeight: CGFloat { AppSettings.shared.campComfortable ? 34 : 28 }
    static let railWidth: CGFloat = 52
    static let titleHeight: CGFloat = 52

    static func text(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { Tok.font(size * CGFloat(AppSettings.shared.campTextScale), weight) }
    static func mono(_ size: CGFloat) -> Font { Tok.font(size * CGFloat(AppSettings.shared.campTextScale), .regular, mono: true) }

    static var add: Color { let p = DiffPalette.from(AppSettings.shared.diffPalette).add; return Dyn.color(dark: p.dark, light: p.light) }
    static var remove: Color { let p = DiffPalette.from(AppSettings.shared.diffPalette).remove; return Dyn.color(dark: p.dark, light: p.light) }
}

/// A short label that appears beside a control after a moment of hovering (the system's own tooltip waits a second and a half).
/// It is drawn by the window's root layer (`BCMenuLayer`), not by the control, so it is always kept inside the window: near an edge it
/// slides along it, and near the bottom it flips above. The label is also the accessibility label.
struct BCTip: ViewModifier {
    let text: String
    var edge: Edge = .bottom
    @EnvironmentObject private var host: BCMenuHost
    @State private var frame: CGRect = .zero
    @State private var owner = UUID()
    @State private var pending: Task<Void, Never>?

    func body(content: Content) -> some View {
        content
            .bcAnchor($frame)
            .onHover { inside in
                pending?.cancel()
                if inside {
                    pending = Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(400))
                        if !Task.isCancelled { host.showTip(owner: owner, anchor: frame, text: text, edge: edge) }
                    }
                } else {
                    host.hideTip(owner: owner)
                }
            }
            .onDisappear { pending?.cancel(); host.hideTip(owner: owner) }
    }
}

/// How a hover label is placed: pure geometry, so it can be checked without a window.
enum BCTipPlace {
    static let height: CGFloat = 24
    static let margin: CGFloat = 8

    /// The label's width for its text: measured, plus its padding.
    @MainActor static func width(_ text: String) -> CGFloat {
        let w = (text as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium)]).width
        return ceil(w) + 20
    }

    /// The top-left corner of a label of `size` for a control at `anchor`, kept inside `bounds`.
    static func origin(anchor: CGRect, size: CGSize, edge: Edge, in bounds: CGSize) -> CGPoint {
        TipGeometry.origin(anchor: anchor, size: size, beside: edge == .trailing, in: bounds)
    }
}

extension View {
    /// A hover label beside the control: `.trailing` for the rail, `.bottom` (default) for the title bar.
    func bcTip(_ text: String, edge: Edge = .bottom) -> some View { modifier(BCTip(text: text, edge: edge)) }
}

/// Hover and pressed feedback for any button whose label draws its own plate or row: a faint ink wash over it, dimmed when disabled.
/// `radius` follows the label's shape (8 for pills and fields, `BC.rRow` for list rows).
struct BCHoverButtonStyle: ButtonStyle {
    var radius: CGFloat = 8
    func makeBody(configuration: Configuration) -> some View { Wash(label: configuration.label, pressed: configuration.isPressed, radius: radius) }
    private struct Wash<L: View>: View {
        let label: L
        let pressed: Bool
        let radius: CGFloat
        @State private var hovering = false
        @Environment(\.isEnabled) private var enabled
        var body: some View {
            label
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).fill(Tok.ink.opacity(pressed ? 0.10 : hovering && enabled ? 0.05 : 0)).allowsHitTesting(false))
                .opacity(enabled ? 1 : 0.4)
                .onHover { h in withAnimation(Tok.hover) { hovering = h } }
                .bcPointer()
        }
    }
}

extension ButtonStyle where Self == BCHoverButtonStyle {
    static var bcPill: BCHoverButtonStyle { BCHoverButtonStyle() }
    static var bcRow: BCHoverButtonStyle { BCHoverButtonStyle(radius: BC.rRow) }
}

/// A round or square icon control with a tonal hover, as the rail and the bars use.
struct BCIconButton: View {
    let symbol: String
    let label: String
    var tip: Edge = .bottom
    var size: CGFloat = 28
    var round = false
    var active = false
    let action: () -> Void
    @State private var hover = false
    @State private var pressed = false
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size * 0.5, weight: .regular)).foregroundStyle(active ? Tok.ink : Tok.ink2)
                .frame(width: size, height: size)
                .background(RoundedRectangle(cornerRadius: round ? size / 2 : 8, style: .continuous).fill(active ? BC.selected : hover ? BC.selected : (round ? BC.field : .clear)))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().pressable(pressed)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .bcTip(label, edge: tip).accessibilityLabel(label)
    }
}

/// The state dot a row carries: orange needs you, green working. Nothing for the rest.
extension BuddyRunState {
    @MainActor var bcDot: Color? {
        switch self {
        case .waiting: Tok.warning
        case .working: Tok.live
        case .error: Tok.danger
        default: nil
        }
    }
}

/// "Read 3 files" gets an eye, "Edited x" a pencil, "Ran bun test" a terminal: tool calls as rows, as Paradev shows them.
nonisolated func bcStepSymbol(_ label: String) -> String {
    let w = label.lowercased().split(separator: " ").first.map(String.init) ?? ""
    switch w {
    case "read", "reading", "opened", "looked": return "eye"
    case "edited", "created", "wrote", "moved", "renamed": return "pencil"
    case "ran", "running", "executed": return "terminal"
    case "searched", "found", "browsed": return "magnifyingglass"
    default: return "chevron.right"
    }
}

nonisolated func bcSentence(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }

/// A capsule track whose chosen segment is a lifted pill (dusk's Details / Computer / Advanced; Paradev's pane tabs).
struct BCSegmented<T: Hashable>: View {
    static func name(_ s: String) -> String { s.hasPrefix("sf:") ? String(s.split(separator: "|").last ?? "") : s }
    let items: [(T, String)]
    @Binding var selection: T
    var pad: CGFloat = 12
    /// Icon tabs share the width equally, so a strip of many never runs past its container and the spacing is even.
    var spread = false
    @State private var hovered: T?
    var body: some View {
        HStack(spacing: spread ? 0 : 2) {
            ForEach(items, id: \.0) { item in
                let on = item.0 == selection
                Button { withAnimation(Tok.hover) { selection = item.0 } } label: {
                    Group {
                        // "sf:symbol|Name" is an icon-only tab: the name is its tooltip and accessibility label.
                        if item.1.hasPrefix("sf:") {
                            Image(systemName: String(item.1.dropFirst(3).split(separator: "|").first ?? "circle")).font(.system(size: 12, weight: .medium))
                        } else {
                            Text(item.1).font(BC.text(12, .medium)).lineLimit(1).fixedSize()
                        }
                    }
                    .foregroundStyle(on ? Tok.ink : Tok.ink2)
                        .padding(.horizontal, spread ? 0 : (item.1.hasPrefix("sf:") ? pad + 2 : pad))
                        .frame(minWidth: spread ? 26 : nil, maxWidth: spread ? .infinity : nil)
                        .frame(height: spread ? 28 : 26)
                        .background(Capsule().fill(on ? BC.selected : hovered == item.0 ? BC.hover : .clear)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().accessibilityLabel(BCSegmented.name(item.1))
                .onHover { inside in withAnimation(Tok.hover) { if inside { hovered = item.0 } else if hovered == item.0 { hovered = nil } } }.accessibilityAddTraits(on ? .isSelected : []).id(item.0)
                .bcTip(BCSegmented.name(item.1))
            }
        }
        // One Tab stop for the whole track; Left and Right choose the neighbour, the way a system segmented control does.
        .bcFocusRing(focused, radius: 14)
        .focusable().focused($focused)
        .onKeyPress(.leftArrow) { move(-1) }
        .onKeyPress(.rightArrow) { move(1) }
    }

    @FocusState private var focused: Bool
    private func move(_ d: Int) -> KeyPress.Result {
        guard let i = items.firstIndex(where: { $0.0 == selection }) else { return .ignored }
        let j = i + d
        guard items.indices.contains(j) else { return .handled }
        withAnimation(Tok.hover) { selection = items[j].0 }
        return .handled
    }
}

/// The round send button. Disabled it is a quiet grey disc with a visible grey arrow (not a faded white one); ready it is the ink disc
/// with a dark arrow. Stop is the same disc with a square.
struct BCSendButton: View {
    var size: CGFloat = 32
    var enabled: Bool
    var stop = false
    var label = "Send"
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            ZStack {
                Circle().fill(stop ? Tok.danger : enabled ? Tok.ink : Tok.ink.opacity(0.12))
                if stop { RoundedRectangle(cornerRadius: 3, style: .continuous).fill(Color.white).frame(width: 11, height: 11) }
                else { Image(systemName: "arrow.up").font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(enabled ? BC.frame : Tok.ink.opacity(0.45)) }
            }
            .frame(width: size, height: size).contentShape(Circle())
        }
        .buttonStyle(.plain).bcPointer().disabled(!enabled && !stop)
        .animation(Tok.hover, value: enabled)
        .bcTip(stop ? "Stop" : label, edge: .bottom).accessibilityLabel(stop ? "Stop" : label)
    }
}

// MARK: - Pointer
// The mouse cursor says what is under it: a hand over what you can press, an I-beam over what you can type in. Belay had hover tints
// but never set the cursor, so nothing felt alive. macOS 15 has pointer styles; macOS 14 pushes and pops a cursor.

private struct CursorFallback: ViewModifier {
    let cursor: NSCursor
    @Environment(\.isEnabled) private var enabled
    @State private var pushed = false
    func body(content: Content) -> some View {
        content
            .onHover { inside in
                if inside, enabled, !pushed { cursor.push(); pushed = true }
                else if !inside, pushed { NSCursor.pop(); pushed = false }
            }
            .onDisappear { if pushed { NSCursor.pop(); pushed = false } }
    }
}

private struct PointerModifier: ViewModifier {
    let text: Bool
    @Environment(\.isEnabled) private var enabled
    @ViewBuilder func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content.pointerStyle(text ? .horizontalText : (enabled ? .link : nil))
        } else {
            content.modifier(CursorFallback(cursor: text ? .iBeam : .pointingHand))
        }
    }
}

extension View {
    /// A hand over something you can press (not over a disabled control).
    func bcPointer() -> some View { modifier(PointerModifier(text: false)) }
    /// An I-beam over somewhere you can type.
    func bcTextCursor() -> some View { modifier(PointerModifier(text: true)) }
}

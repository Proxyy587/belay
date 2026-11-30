import SwiftUI

// Base camp's own look: the shapes and tones Paradev and dusk bot share, in Belay's tokens (docs/design.md §12).
// Surfaces are tones, not boxes. The ground is the notch colour lifted a step; panels, fields and selections are
// ink over it at fixed strengths, so any theme works. Text is sentence case at reading sizes; the mono uppercase
// status line stays on the notch.

@MainActor enum BC {
    static var ground: some View { ZStack { Tok.notch; Tok.ink.opacity(0.045) } }
    static var panel: Color { Tok.ink.opacity(0.055) }
    static var field: Color { Tok.ink.opacity(0.08) }
    static var selected: Color { Tok.ink.opacity(0.09) }
    static var hover: Color { Tok.ink.opacity(0.05) }

    static let rPanel: CGFloat = 20
    static let rRow: CGFloat = 16
    static let rCard: CGFloat = 16

    static func text(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { Tok.font(size, weight) }
    static func mono(_ size: CGFloat) -> Font { Tok.font(size, .regular, mono: true) }
}

/// A round control: search, new, close. Tonal, no border.
struct BCRoundButton: View {
    let symbol: String
    let label: String
    var size: CGFloat = 34
    var filled = true
    let action: () -> Void
    @State private var hover = false
    @State private var pressed = false
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size * 0.42, weight: .medium)).foregroundStyle(Tok.ink)
                .frame(width: size, height: size)
                .background(Circle().fill(filled ? (hover ? BC.selected : BC.field) : (hover ? BC.hover : .clear)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .pressable(pressed)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help(label).accessibilityLabel(label)
    }
}

/// A capsule track whose chosen segment is a lifted pill (dusk's Details / Computer / Advanced).
struct BCSegmented<T: Hashable>: View {
    let items: [(T, String)]
    @Binding var selection: T
    var body: some View {
        HStack(spacing: 2) {
            ForEach(items, id: \.0) { item in
                let on = item.0 == selection
                Button { withAnimation(Tok.hover) { selection = item.0 } } label: {
                    Text(item.1).font(BC.text(13, .medium)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                        .padding(.horizontal, 14).frame(height: 30)
                        .background(Capsule().fill(on ? BC.selected : .clear)).contentShape(Capsule())
                }
                .buttonStyle(.plain).accessibilityLabel(item.1).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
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

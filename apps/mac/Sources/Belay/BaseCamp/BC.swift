import SwiftUI

// Base camp's look, taken from Paradev's desktop app (MIT; read for its numbers, written here in our own code): a dark warm shell,
// 28 pt rows with 13 pt text, a 52 pt rail, a 44 pt title bar, 10 pt corners, fills that are the ink at 7% and 10%. The buddy
// faces, the lettered rope card and the lineage list are ours. The notch keeps its own mono status line; Base camp is plain text.

@MainActor enum BC {
    /// Outer frame: title bar and rail.
    static var frame: Color { Color(hex: "#121110") }
    static var sidebar: Color { Color(hex: "#161514") }
    static var content: Color { Color(hex: "#191817") }
    static var card: Color { Color(hex: "#211f1e") }
    static var line: Color { Color(hex: "#2b2928") }
    static var hover: Color { Tok.ink.opacity(0.07) }
    static var selected: Color { Tok.ink.opacity(0.10) }
    static var field: Color { Tok.ink.opacity(0.08) }

    static let rRow: CGFloat = 8
    static let rCard: CGFloat = 12
    static let rPanel: CGFloat = 10
    static let rowHeight: CGFloat = 28
    static let railWidth: CGFloat = 52
    static let titleHeight: CGFloat = 44

    static func text(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { Tok.font(size, weight) }
    static func mono(_ size: CGFloat) -> Font { Tok.font(size, .regular, mono: true) }

    static var add: Color { Color(hex: "#5fb37f") }
    static var remove: Color { Color(hex: "#e5736b") }
}

/// A round or square icon control with a tonal hover, as the rail and the bars use.
struct BCIconButton: View {
    let symbol: String
    let label: String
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
                .background(RoundedRectangle(cornerRadius: round ? size / 2 : 8, style: .continuous).fill(active ? BC.selected : hover ? BC.hover : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pressable(pressed)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .help(label).accessibilityLabel(label)
    }
}

/// A rounded pill that opens a menu: the pickers under the new-workspace prompt, and the Ask / Task switch.
struct BCPill<Content: View>: View {
    let symbol: String?
    let title: String
    var face: BuddyID? = nil
    @ViewBuilder var menu: Content
    var body: some View {
        Menu { menu } label: {
            HStack(spacing: 6) {
                if let face { BuddyView(id: face, size: 16) }
                else if let symbol { Image(systemName: symbol).font(.system(size: 12)) }
                Text(title).font(BC.text(12, .medium)).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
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
    let items: [(T, String)]
    @Binding var selection: T
    var body: some View {
        HStack(spacing: 2) {
            ForEach(items, id: \.0) { item in
                let on = item.0 == selection
                Button { withAnimation(Tok.hover) { selection = item.0 } } label: {
                    Text(item.1).font(BC.text(12, .medium)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                        .padding(.horizontal, 12).frame(height: 26)
                        .background(Capsule().fill(on ? BC.selected : .clear)).contentShape(Capsule())
                }
                .buttonStyle(.plain).accessibilityLabel(item.1).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

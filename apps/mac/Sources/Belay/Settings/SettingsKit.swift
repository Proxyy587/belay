import SwiftUI

// The pieces every Settings page is built from, in Base camp's own look: grouped cards of rows, a title and a plain sentence on
// the left, the control on the right. No system forms, switches, sliders or pop-up menus.

/// A page: a title, one sentence, and groups.
struct SPage<Content: View>: View {
    let title: String
    var subtitle: String? = nil
    @ViewBuilder var content: Content
    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(title).font(BC.text(26, .semibold)).foregroundStyle(Tok.ink)
                    if let subtitle { Text(subtitle).font(BC.text(14)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
                }
                content
            }
            .frame(maxWidth: 760, alignment: .leading)
            .padding(.horizontal, 28).padding(.top, 24).padding(.bottom, 48)
            .frame(maxWidth: .infinity)
        }
    }
}

/// A card of rows, with an optional title, a reset, and a footer sentence.
struct SGroup<Content: View>: View {
    var title: String? = nil
    var footer: String? = nil
    var onReset: (() -> Void)? = nil
    var isDefault = true
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if title != nil || onReset != nil {
                HStack {
                    if let title { Text(title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2) }
                    Spacer(minLength: 0)
                    if let onReset, !isDefault {
                        Button("Reset", action: onReset).buttonStyle(.plain).font(BC.text(12)).foregroundStyle(Tok.ink2)
                            .accessibilityLabel("Reset \(title ?? "group")")
                    }
                }
                .padding(.horizontal, 4)
            }
            VStack(spacing: 0) { content }
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            if let footer { Text(footer).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 4) }
        }
    }
}

/// One row: what it is on the left, the control on the right. Each row draws a hairline on its top edge; the first one lies on the
/// card's own border, so only the lines between rows show.
struct SRow<Trailing: View>: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            if let symbol { SIcon(symbol: symbol) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(BC.text(14)).foregroundStyle(Tok.ink)
                if let detail { Text(detail).font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 12)
            trailing
        }
        .padding(.horizontal, 16).padding(.vertical, 12).frame(minHeight: 56)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }
}

/// A row's icon: a glyph in a soft tile of its own colour, the way dusk bot's rows carry a little picture. The colour is picked from the
/// symbol's name, so the same setting is always the same colour.
struct SIcon: View {
    let symbol: String
    private static let palette: [Color] = [
        Color(hex: "#b79cf0"), Color(hex: "#e58bb0"), Color(hex: "#6fb3f2"), Color(hex: "#7cc98f"),
        Color(hex: "#f0b25e"), Color(hex: "#e57f6a"), Color(hex: "#6fd0c4"), Color(hex: "#c9a36b"),
    ]
    private var tint: Color {
        let h = symbol.unicodeScalars.reduce(5381) { ($0 &* 33) &+ Int($1.value) }
        return Self.palette[abs(h) % Self.palette.count]
    }
    var body: some View {
        Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(tint)
            .frame(width: 32, height: 32)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(tint.opacity(0.14)))
            .accessibilityHidden(true)
    }
}

/// The ring a focused custom control wears: the accent colour, outside the shape, so keyboard users can see where they are.
private struct BCFocusRing: ViewModifier {
    let on: Bool
    let radius: CGFloat
    func body(content: Content) -> some View {
        content.overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Tok.accent.opacity(on ? 0.9 : 0), lineWidth: 2).padding(-3).allowsHitTesting(false))
    }
}
extension View {
    func bcFocusRing(_ on: Bool, radius: CGFloat = 8) -> some View { modifier(BCFocusRing(on: on, radius: radius)) }
}

/// On or off, as a rounded switch in the accent colour. Takes focus with Tab, flips with Space or Return; VoiceOver sees a switch.
struct BCSwitch: View {
    @Binding var isOn: Bool
    var label = ""
    @FocusState private var focused: Bool
    private func flip() { withAnimation(Tok.hover) { isOn.toggle() } }
    var body: some View {
        ZStack(alignment: isOn ? .trailing : .leading) {
            Capsule().fill(isOn ? Tok.accent : Tok.ink.opacity(0.26))
            Circle().fill(Color.white).padding(2).shadow(color: .black.opacity(0.25), radius: 1, y: 1)
        }
        .frame(width: 42, height: 24).contentShape(Capsule())
        .bcFocusRing(focused, radius: 12)
        .onTapGesture { flip() }
        .focusable().focused($focused)
        .onKeyPress(.space) { flip(); return .handled }
        .onKeyPress(.return) { flip(); return .handled }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label).accessibilityAddTraits(.isButton).accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAction(.default) { flip() }
    }
}

/// A slider that snaps to its step and shows its value, 180 pt wide so every one lines up.
struct BCSlider: View {
    @Binding var value: Double
    let range: ClosedRange<Double>
    var step: Double = 0.01
    var label = ""
    let format: (Double) -> String
    @FocusState private var focused: Bool
    private func press(_ k: SliderKeys.Key, shift: Bool = false) {
        let n = SliderKeys.apply(k, to: value, range: range, step: step, shift: shift)
        if n != value { value = n }
    }
    var body: some View {
        HStack(spacing: 12) {
            GeometryReader { g in
                let frac = (value - range.lowerBound) / (range.upperBound - range.lowerBound)
                ZStack(alignment: .leading) {
                    Capsule().fill(Tok.ink.opacity(0.2)).frame(height: 4)
                    Capsule().fill(Tok.accent).frame(width: max(4, g.size.width * frac), height: 4)
                    Circle().fill(Color.white).frame(width: 16, height: 16).shadow(color: .black.opacity(0.3), radius: 2, y: 1)
                        .offset(x: min(max(0, g.size.width * frac - 8), g.size.width - 16))
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0).onChanged { d in
                    let f = min(1, max(0, d.location.x / max(1, g.size.width)))
                    let raw = range.lowerBound + f * (range.upperBound - range.lowerBound)
                    let snapped = SliderKeys.snap(raw, range: range, step: step)
                    if snapped != value { value = snapped }
                })
            }
            .frame(width: 150, height: 24)
            Text(format(value)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 54, alignment: .trailing)
        }
        .bcFocusRing(focused, radius: 8)
        .focusable().focused($focused)
        // Arrows move one step, Shift ten, Home and End the ends: the same rules VoiceOver's adjust uses (SliderKeys).
        .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow, .home, .end, .pageUp, .pageDown]) { p in
            let k: SliderKeys.Key
            switch p.key {
            case .leftArrow: k = .left
            case .rightArrow: k = .right
            case .upArrow: k = .up
            case .downArrow: k = .down
            case .home: k = .home
            case .end: k = .end
            case .pageUp: k = .pageUp
            default: k = .pageDown
            }
            press(k, shift: p.modifiers.contains(.shift))
            return .handled
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(format(value))
        .accessibilityAdjustableAction { dir in press(dir == .increment ? .right : .left) }
    }
}

// MARK: - Row shorthands

struct SToggle: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    @Binding var isOn: Bool
    var body: some View { SRow(title: title, detail: detail, symbol: symbol) { BCSwitch(isOn: $isOn, label: title) } }
}

struct SSlider: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    @Binding var value: Double
    let range: ClosedRange<Double>
    var step: Double = 0.01
    let format: (Double) -> String
    var body: some View { SRow(title: title, detail: detail, symbol: symbol) { BCSlider(value: $value, range: range, step: step, label: title, format: format) } }
}

struct SChoice<T: Hashable>: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    @Binding var selection: T
    let options: [(value: T, title: String)]
    var width: CGFloat = 200
    var body: some View { SRow(title: title, detail: detail, symbol: symbol) { BCDropdown(options: options, selection: $selection, width: width) } }
}

struct SSegment<T: Hashable>: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    @Binding var selection: T
    let options: [(T, String)]
    var body: some View { SRow(title: title, detail: detail, symbol: symbol) { BCSegmented(items: options, selection: $selection) } }
}

struct SButton: View {
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    let label: String
    var destructive = false
    let action: () -> Void
    var body: some View {
        SRow(title: title, detail: detail, symbol: symbol) {
            Button(action: action) {
                Text(label).font(BC.text(12, .medium)).foregroundStyle(destructive ? Tok.danger : Tok.ink)
                    .padding(.horizontal, 12).frame(height: 28)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

struct SInfo: View {
    let title: String
    let value: String
    var body: some View { SRow(title: title) { Text(value).font(BC.text(13)).foregroundStyle(Tok.ink2).textSelection(.enabled).multilineTextAlignment(.trailing) } }
}

/// A key chip for the shortcuts page.
struct KeyChips: View {
    let keys: [String]
    var body: some View {
        HStack(spacing: 4) {
            ForEach(keys, id: \.self) { k in
                Text(k).font(BC.mono(11)).foregroundStyle(Tok.ink2).frame(minWidth: 22).padding(.horizontal, 6).frame(height: 22)
                    .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.field))
            }
        }
    }
}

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
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
                    if let subtitle { Text(subtitle).font(BC.text(13)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true) }
                }
                content
            }
            .frame(maxWidth: 680, alignment: .leading)
            .padding(.horizontal, 28).padding(.top, 8).padding(.bottom, 40)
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
                    if let title { Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink3) }
                    Spacer(minLength: 0)
                    if let onReset, !isDefault {
                        Button("Reset", action: onReset).buttonStyle(.plain).font(BC.text(12)).foregroundStyle(Tok.ink2)
                            .accessibilityLabel("Reset \(title ?? "group")")
                    }
                }
                .padding(.horizontal, 4)
            }
            VStack(spacing: 0) { content }
                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous))
            if let footer { Text(footer).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 4) }
        }
    }
}

/// One row: what it is on the left, the control on the right. Each row draws a hairline on its top edge; the first one lies on the
/// card's own border, so only the lines between rows show.
struct SRow<Trailing: View>: View {
    let title: String
    var detail: String? = nil
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(BC.text(13)).foregroundStyle(Tok.ink)
                if let detail { Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 12)
            trailing
        }
        .padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 48)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }
}

/// On or off, as a rounded switch in the accent colour.
struct BCSwitch: View {
    @Binding var isOn: Bool
    var body: some View {
        Button { withAnimation(Tok.hover) { isOn.toggle() } } label: {
            ZStack(alignment: isOn ? .trailing : .leading) {
                Capsule().fill(isOn ? Tok.accent : BC.selected)
                Circle().fill(Color.white).padding(2).shadow(color: .black.opacity(0.25), radius: 1, y: 1)
            }
            .frame(width: 38, height: 22).contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isButton).accessibilityValue(isOn ? "On" : "Off")
    }
}

/// A slider that snaps to its step and shows its value, 180 pt wide so every one lines up.
struct BCSlider: View {
    @Binding var value: Double
    let range: ClosedRange<Double>
    var step: Double = 0.01
    let format: (Double) -> String
    var body: some View {
        HStack(spacing: 12) {
            GeometryReader { g in
                let frac = (value - range.lowerBound) / (range.upperBound - range.lowerBound)
                ZStack(alignment: .leading) {
                    Capsule().fill(BC.selected).frame(height: 4)
                    Capsule().fill(Tok.accent).frame(width: max(4, g.size.width * frac), height: 4)
                    Circle().fill(Color.white).frame(width: 16, height: 16).shadow(color: .black.opacity(0.3), radius: 2, y: 1)
                        .offset(x: min(max(0, g.size.width * frac - 8), g.size.width - 16))
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0).onChanged { d in
                    let f = min(1, max(0, d.location.x / max(1, g.size.width)))
                    let raw = range.lowerBound + f * (range.upperBound - range.lowerBound)
                    let snapped = min(range.upperBound, max(range.lowerBound, (raw / step).rounded() * step))
                    if snapped != value { value = snapped }
                })
            }
            .frame(width: 150, height: 24)
            Text(format(value)).font(BC.mono(12)).foregroundStyle(Tok.ink2).frame(width: 54, alignment: .trailing)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityValue(format(value))
        .accessibilityAdjustableAction { dir in
            let n = value + (dir == .increment ? step : -step)
            value = min(range.upperBound, max(range.lowerBound, n))
        }
    }
}

// MARK: - Row shorthands

struct SToggle: View {
    let title: String
    var detail: String? = nil
    @Binding var isOn: Bool
    var body: some View { SRow(title: title, detail: detail) { BCSwitch(isOn: $isOn) } }
}

struct SSlider: View {
    let title: String
    var detail: String? = nil
    @Binding var value: Double
    let range: ClosedRange<Double>
    var step: Double = 0.01
    let format: (Double) -> String
    var body: some View { SRow(title: title, detail: detail) { BCSlider(value: $value, range: range, step: step, format: format) } }
}

struct SChoice<T: Hashable>: View {
    let title: String
    var detail: String? = nil
    @Binding var selection: T
    let options: [(value: T, title: String)]
    var width: CGFloat = 200
    var body: some View { SRow(title: title, detail: detail) { BCDropdown(options: options, selection: $selection, width: width) } }
}

struct SSegment<T: Hashable>: View {
    let title: String
    var detail: String? = nil
    @Binding var selection: T
    let options: [(T, String)]
    var body: some View { SRow(title: title, detail: detail) { BCSegmented(items: options, selection: $selection) } }
}

struct SButton: View {
    let title: String
    var detail: String? = nil
    let label: String
    var destructive = false
    let action: () -> Void
    var body: some View {
        SRow(title: title, detail: detail) {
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

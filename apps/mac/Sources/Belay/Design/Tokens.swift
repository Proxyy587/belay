import AppKit
import SwiftUI

/// Every colour, size, radius, font and animation Belay's UI uses (docs/design.md), resolved from the active theme
/// (ADR 0015). Views never hard-code these. Views that use them sit under `.id(settings.themeRevision)`, so any theme
/// change re-reads every token.
/// A colour that has a dark and a light face and picks by the appearance of the window it is drawn in. The notch is always dark
/// (its panel is pinned to dark aqua), so it never sees the light face; Base camp follows Settings → Home → Appearance.
enum Dyn {
    nonisolated static func rgb(_ hex: String) -> NSColor {
        var s = hex.trimmingCharacters(in: .whitespaces).uppercased()
        if s.hasPrefix("#") { s.removeFirst() }
        let v = UInt64(s, radix: 16) ?? 0xF5F5F3
        return NSColor(srgbRed: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
    }
    nonisolated static func ns(dark: String, light: String) -> NSColor {
        NSColor(name: nil) { ap in ap.bestMatch(from: [.darkAqua, .aqua]) == .aqua ? rgb(light) : rgb(dark) }
    }
    nonisolated static func color(dark: String, light: String) -> Color { Color(nsColor: ns(dark: dark, light: light)) }
    /// The same with an opacity per appearance (secondary and tertiary text need more ink on a light surface).
    nonisolated static func color(dark: String, light: String, darkAlpha: Double, lightAlpha: Double) -> Color {
        Color(nsColor: NSColor(name: nil) { ap in ap.bestMatch(from: [.darkAqua, .aqua]) == .aqua ? rgb(light).withAlphaComponent(lightAlpha) : rgb(dark).withAlphaComponent(darkAlpha) })
    }
    /// The same hue, darker: for a colour that reads on black but must also read on white.
    nonisolated static func darker(_ hex: String, _ k: CGFloat = 0.62) -> String { Contrast.darker(hex, Double(k)) }
}

@MainActor
enum Tok {
    private static var t: Theme { AppSettings.shared.theme }

    // MARK: Colour
    /// The notch's black. In a light Base camp window it is white instead, because it is mostly used as the text on an ink-coloured fill.
    static var notch: Color { Dyn.color(dark: t.backgroundColor, light: "#FFFFFF") }
    static var ink: Color { Dyn.color(dark: t.ink, light: BCLight.ink) }
    static var ink2: Color { Dyn.color(dark: t.ink, light: BCLight.ink, darkAlpha: t.ink2Opacity, lightAlpha: BCLight.ink2Alpha) }
    static var ink3: Color { Dyn.color(dark: t.ink, light: BCLight.ink, darkAlpha: max(t.ink3Opacity, BCLight.darkInk3Floor), lightAlpha: BCLight.ink3Alpha) }
    static var raised: Color { ink.opacity(0.06) }
    static var hoverFill: Color { ink.opacity(0.08) }
    static var pressedFill: Color { ink.opacity(0.12) }
    static var hairline: Color { ink.opacity(0.10) }
    static var live: Color { Dyn.color(dark: t.live, light: Dyn.darker(t.live, 0.5)) }
    static var accent: Color { Color(hex: t.accent) }
    static var warning: Color { Dyn.color(dark: BCLight.warning.dark, light: BCLight.warning.light) }
    static var danger: Color { Dyn.color(dark: BCLight.danger.dark, light: BCLight.danger.light) }
    static var shadow: Double { t.shadow }
    static var isGlass: Bool { t.background == .glass }
    static var glassTint: Double { t.glassTint }

    // MARK: Type
    static func font(_ size: CGFloat, _ weight: Font.Weight = .regular, mono: Bool = false) -> Font {
        let s = size * t.textScale
        let family = mono ? t.monoFont : t.uiFont
        switch family {
        case "System": return .system(size: s, weight: weight)
        case "System Mono": return .system(size: s, weight: weight, design: .monospaced)
        default: return .custom(family, size: s).weight(weight)
        }
    }
    static var title: Font { font(15, .semibold) }
    static var rowTitle: Font { font(13, .medium) }
    static var body: Font { font(13) }
    static var meta: Font { font(12) }
    static var status: Font { font(10, mono: true) }
    static var statusTracking: CGFloat { t.statusTracking }
    static var statusUppercase: Bool { t.statusUppercase }
    /// The clock's time only (docs/widget-hub.md §2): large and glanceable, tabular digits.
    static var display: Font { font(28, .medium, mono: false).monospacedDigit() }
    static var digits: Font { font(12, .medium, mono: true) }
    static var icon: Font { .system(size: 14 * t.textScale, weight: .medium) }
    static var buttonIcon: Font { .system(size: 15 * t.textScale, weight: .medium) }

    // MARK: Shape
    static var rRow: CGFloat { 12 * t.roundness }
    /// Widget cards on the open notch (dusk-feel §3: menus and cards 14).
    static var rCard: CGFloat { 14 * t.roundness }
    static var rThumb: CGFloat { 6 * t.roundness }
    static var rOpenBottom: CGFloat { 24 * t.roundness }
    static var rOpenEar: CGFloat { min(18, 12 * t.roundness) }

    // MARK: Space and layout
    static let s1: CGFloat = 4, s2: CGFloat = 8, s3: CGFloat = 12, s4: CGFloat = 16, s5: CGFloat = 20, s6: CGFloat = 24
    static var rowHeight: CGFloat { t.density.rowHeight }
    /// Width of the page rail down the left of the expanded panel: icon, name and a badge for each page.
    static let rail: CGFloat = 148
    /// Height of the page dots at the bottom of the open panel.
    static let dock: CGFloat = 18
    static var gutter: CGFloat { 20 * t.textScale }
    static var button: CGFloat { 28 * min(1.15, t.textScale) }
    /// Space between an icon button's edge and its glyph. Buttons at a row's edge pull out by this much, so the glyph
    /// (not the invisible hit area) lines up with text and values above and below.
    static var buttonInset: CGFloat { (button - 15 * t.textScale) / 2 }
    /// The open panel's width: the theme's, or when expanded two grid columns (and their gaps) wider plus the page rail, so the
    /// extra room holds more (a third column, every page's name) rather than bigger things (ADR 0023). Capped so the shadow fits.
    static var openWidth: CGFloat {
        let base = CGFloat(t.width)
        guard AppSettings.shared.expanded else { return base }
        return WidgetLayout.expandedWidth(base: base, inner: base - 2 * rOpenEar - 2 * s2, gap: s2, rail: rail, cap: 940)
    }
    /// Album art in the wide Now playing card.
    static let heroArt: CGFloat = 56

    // MARK: Motion (300 ms ceiling at speed 1; blur is subtle and off for reduced motion)
    static var reduceMotion: Bool {
        switch t.motion {
        case .system: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        case .full: false
        case .reduced: true
        }
    }
    static var open: Animation {
        reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.34 / t.speed, dampingFraction: 1 - t.bounce)
    }
    static var close: Animation {
        reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.28 / t.speed, dampingFraction: 1.0)
    }
    /// A page sliding in beside its neighbour: critically damped so it lands without wobble, a touch slower than opening.
    static var slide: Animation {
        reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.42 / t.speed, dampingFraction: 0.92)
    }
    /// Live-activity morph: squash-and-stretch with a touch more bounce than opening (Dynamic Island feel).
    static var jelly: Animation {
        reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.42 / t.speed, dampingFraction: max(0.55, 0.72 - t.bounce))
    }
    static var reveal: Animation { .easeOut(duration: (reduceMotion ? 0.1 : 0.2) / t.speed) }
    static var hover: Animation { .easeOut(duration: 0.12 / t.speed) }
    /// Buddy eyes: a blink closes in 80 ms; looking and waking take the same quick ease. Reduced motion: no animation.
    static var blink: Animation? { reduceMotion ? nil : .easeOut(duration: 0.08 / t.speed) }
    /// Buddy body: hover lift. One hop is 140 ms up and 140 ms down (`hopHalf`).
    static var lift: Animation? { reduceMotion ? nil : .easeOut(duration: 0.2 / t.speed) }
    static var hopHalf: Double { 0.14 / t.speed }
    /// Press down quickly, release with a hair of overshoot (dusk-feel §4). Reduced motion: no scale at all.
    static var pressDown: Animation { .easeOut(duration: 0.12 / t.speed) }
    static var pressUp: Animation { .timingCurve(0.28, 1.4, 0.36, 1, duration: 0.2 / t.speed) }
    static var blur: CGFloat { reduceMotion || !AppSettings.shared.performance.blur ? 0 : CGFloat(t.blur) }

    // MARK: Feel
    /// Haptics mark *hover* moments only (the notch opening under your finger). Never on a click: the trackpad's own
    /// click already gives feedback, and a second buzz feels like a double tap (owner feedback, 2026-11-25).
    static func haptic(_ pattern: NSHapticFeedbackManager.FeedbackPattern = .generic) {
        guard AppSettings.shared.haptics else { return }
        NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
    }
}

/// Status line: mono, small, tracked; uppercase unless the theme says otherwise. Machine status only (docs/design.md §4).
struct StatusLine: View {
    let text: String
    var live = false
    var body: some View {
        Text(Tok.statusUppercase ? text.uppercased() : text)
            .font(Tok.status)
            .tracking(Tok.statusTracking)
            .foregroundStyle(live ? Tok.live : Tok.ink3)
            .lineLimit(1)
            .truncationMode(.tail)
            .blurSwap(on: text)
    }
}

extension View {
    /// Subtle blur-and-fade when `value` changes (track names, wing contents). No-op under reduced motion.
    func blurSwap<V: Hashable>(on value: V) -> some View {
        self.id(value)
            .transition(Tok.reduceMotion ? AnyTransition.opacity : AnyTransition(.blurReplace))
            .animation(Tok.reveal, value: value)
    }

    /// Blur-in reveal for content appearing after the notch opens.
    func blurReveal(_ shown: Bool, delay: Double = 0) -> some View {
        self.opacity(shown ? 1 : 0)
            .blur(radius: shown ? 0 : Tok.blur)
            .scaleEffect(shown ? 1 : 0.97, anchor: .top)
            .animation(shown ? Tok.reveal.delay(delay) : Tok.reveal, value: shown)
    }
}

extension View {
    /// A widget card: one tonal surface, no border, no shadow (dusk-feel §1).
    func card(inset: CGFloat = Tok.s3) -> some View {
        self.padding(inset)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)   // fills the row's height beside a taller neighbour
            .background(RoundedRectangle(cornerRadius: Tok.rCard, style: .continuous).fill(Tok.raised))
    }

    /// Scale-on-press feedback shared by every pressable thing on the notch.
    func pressable(_ pressed: Bool) -> some View {
        self.scaleEffect(pressed && !Tok.reduceMotion ? 0.94 : 1)
            .animation(pressed ? Tok.pressDown : Tok.pressUp, value: pressed)
    }
}

/// Re-renders its content every `seconds`, only while `active` (hidden views don't tick).
/// The schedule's anchor is fixed: `.periodic(from: .now, …)` restarts on every re-render and fires immediately,
/// which turns a 1 s tick into a continuous redraw (measured at 12% CPU).
struct Ticking<Content: View>: View {
    let seconds: TimeInterval
    var active = true
    @ViewBuilder let content: (Date) -> Content
    private static var anchor: Date { Date(timeIntervalSinceReferenceDate: 0) }
    var body: some View {
        if active {
            TimelineView(.periodic(from: Self.anchor, by: seconds)) { ctx in content(ctx.date) }
        } else {
            content(Date())
        }
    }
}

/// A thin progress ring (timer). Track at ink 14%, progress in ink.
struct ProgressRing: View {
    let fraction: Double
    var lineWidth: CGFloat = 3
    var body: some View {
        ZStack {
            Circle().stroke(Tok.ink.opacity(0.14), lineWidth: lineWidth)
            Circle().trim(from: 0, to: max(0.001, min(1, fraction)))
                .stroke(Tok.ink, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .accessibilityHidden(true)
    }
}

/// A small tonal pill that does one thing (timer presets). Mono digits, press scale.
struct Chip: View {
    let title: String
    let label: String
    let action: () -> Void
    @State private var hover = false
    @State private var pressed = false
    var body: some View {
        Button(action: action) {
            Text(title).font(Tok.digits).foregroundStyle(Tok.ink)
                .padding(.horizontal, Tok.s3).frame(height: Tok.button)
                .background(Capsule().fill(hover ? Tok.pressedFill : Tok.hoverFill))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer()
        .pressable(pressed)
        .help(label).accessibilityLabel(label)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in pressed = true }.onEnded { _ in pressed = false })
    }
}

/// The one primary action: a neutral pill that inverts the surface (ink fill, notch-coloured text; dusk-feel §2).
struct PillButton: View {
    let title: String
    let action: () -> Void
    @State private var hover = false
    @State private var pressed = false
    var body: some View {
        Button(action: action) {
            Text(title).font(Tok.font(12, .medium)).foregroundStyle(Tok.notch)
                .padding(.horizontal, Tok.s3).frame(height: 24)
                .background(Capsule().fill(Tok.ink.opacity(hover ? 0.885 : 1)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer()
        .pressable(pressed)
        .accessibilityLabel(title)
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in pressed = true }.onEnded { _ in pressed = false })
    }
}

/// Behind-window blur for the "Glass" surface, masked to the notch shape by the caller.
struct GlassBackground: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let v = NSVisualEffectView()
        v.material = .hudWindow
        v.blendingMode = .behindWindow
        v.state = .active
        v.appearance = NSAppearance(named: .darkAqua)
        return v
    }
    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {}
}

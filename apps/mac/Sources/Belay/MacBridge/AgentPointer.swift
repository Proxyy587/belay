import AppKit
import SwiftUI

// The visible agent pointer (T-43): a small ring with one short label ("click Send") that flies to where an agent is about to click or scroll,
// BEFORE it happens, then fades out after. The same ring is used for the Mac (belayd's `computer.intent`) and for the in-app browser pane
// (PaneDriver finds the element first, then clicks). The idea of a visible cursor comes from Clicky (MIT); this code is Belay's own.
//
// It is only a picture: the panel ignores the mouse completely (clicks go straight through it), never takes focus, and with Reduce Motion it
// just appears and disappears. belayd sends the point already in screen points (see PointerLogic); this only flips it into AppKit space and
// keeps it on a real display, so Retina and second displays are right by construction.

@MainActor
final class AgentPointer: ObservableObject {
    static let shared = AgentPointer()
    @Published private(set) var label = ""
    @Published private(set) var refused = false
    @Published private(set) var pulse = 0

    private static let size = CGSize(width: 140, height: 64)
    private static let ringFromTop: CGFloat = 15
    private var panel: NSPanel?
    private var current: String?
    private var center: CGPoint?   // AppKit points, where the ring is now
    private var fade: Task<Void, Never>?
    private var paneSeq = 0

    /// belayd said what the agent is about to do (screen points).
    func handle(_ i: PointerLogic.Intent) {
        switch PointerLogic.step(i, current: current) {
        case .fly(let p, let label):
            let h = NSScreen.screens.first?.frame.height ?? 0
            fly(to: PointerLogic.appKit(fromScreen: p, primaryHeight: h), id: i.id, label: label)
        case .pulse: pulse += 1
        case .fade(let after, let refused): self.refused = refused; scheduleFade(after: after)
        case .ignore: break
        }
    }

    // MARK: the in-app browser pane

    /// Flies to a point in AppKit screen coordinates (the pane works those out from its web view). Returns the id to finish with.
    func pointAtAppKit(_ p: CGPoint, label: String) -> String {
        paneSeq += 1
        let id = "pane\(paneSeq)"
        fly(to: p, id: id, label: label)
        return id
    }

    func finish(_ id: String, refused: Bool) {
        guard current == id else { return }
        self.refused = refused
        scheduleFade(after: refused ? 0.9 : 0.8)
    }

    func hide() {
        fade?.cancel(); current = nil; center = nil
        guard let p = panel, p.isVisible else { return }
        let reduce = ComputerPrefs.reduceMotion
        NSAnimationContext.runAnimationGroup({ c in c.duration = reduce ? 0 : 0.15; p.animator().alphaValue = 0 }, completionHandler: { MainActor.assumeIsolated { p.orderOut(nil) } })
    }

    // MARK: drawing

    private func fly(to appKit: CGPoint, id: String, label: String) {
        let target = PointerLogic.onDisplay(appKit, displays: NSScreen.screens.map(\.frame))
        let reduce = ComputerPrefs.reduceMotion
        let p = panel ?? makePanel()
        let appearing = !p.isVisible || p.alphaValue < 0.05
        let from = appearing ? PointerLogic.entry(for: target) : (center ?? target)
        current = id
        self.label = label
        refused = false
        fade?.cancel()
        let frame = { (c: CGPoint) in NSRect(origin: PointerLogic.panelOrigin(target: c, size: Self.size, ringFromTop: Self.ringFromTop), size: Self.size) }
        if appearing {
            p.setFrame(frame(reduce ? target : from), display: false)
            p.alphaValue = 0
            p.orderFrontRegardless()
        }
        let seconds = PointerLogic.flight(from: appearing ? nil : from, to: target, reduceMotion: reduce)
        center = target
        NSAnimationContext.runAnimationGroup { c in
            c.duration = seconds
            c.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            p.animator().setFrame(frame(target), display: true)
            p.animator().alphaValue = 1
        }
        // A card can stay open for a long time; the pointer waits with it for a while, then goes.
        scheduleFade(after: PointerLogic.pendingLimit)
    }

    private func scheduleFade(after seconds: TimeInterval) {
        fade?.cancel()
        fade = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.hide()
        }
    }

    private func makePanel() -> NSPanel {
        let p = ComputerPanel(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.wantsKey = false
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
        p.ignoresMouseEvents = true          // click-through: the pointer never takes a click meant for what is under it
        p.level = .statusBar
        p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.contentView = NSHostingView(rootView: AgentPointerView(model: self))
        panel = p
        return p
    }

    /// For the self-check below and tests of the real panel: whether the panel lets clicks through.
    var passesClicksThrough: Bool { panel?.ignoresMouseEvents ?? true }

    #if DEBUG
    /// `--pointer-demo`: flies the pointer through the corners and the middle of every display, so a person (or a screenshot) can check it lands right.
    func demo() {
        var points: [CGPoint] = []
        for s in NSScreen.screens {
            let f = s.frame
            points += [CGPoint(x: f.minX + 80, y: f.maxY - 80), CGPoint(x: f.midX, y: f.midY), CGPoint(x: f.maxX - 80, y: f.minY + 80)]
        }
        Task { @MainActor in
            for (n, p) in points.enumerated() {
                let id = pointAtAppKit(p, label: "click demo \(n + 1)")
                try? await Task.sleep(nanoseconds: 900_000_000)
                pulse += 1
                try? await Task.sleep(nanoseconds: 400_000_000)
                finish(id, refused: false)
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            hide()
        }
    }
    #endif
}

struct AgentPointerView: View {
    @ObservedObject var model: AgentPointer
    @State private var grow = false
    var body: some View {
        let tint = model.refused ? Color(nsColor: .systemRed) : Tok.accent
        VStack(spacing: 4) {
            ZStack {
                Circle().strokeBorder(tint, lineWidth: 2).frame(width: 30, height: 30).scaleEffect(grow ? 1.35 : 1)
                Circle().fill(tint).frame(width: 6, height: 6)
            }
            Text(model.refused ? "Refused" : model.label).font(BC.text(11, .medium)).foregroundStyle(.white).lineLimit(1)
                .padding(.horizontal, 8).frame(height: 18).background(Capsule().fill(Color.black.opacity(0.7)))
        }
        .frame(width: 140, height: 64, alignment: .top)
        .onChange(of: model.pulse) { _, _ in
            guard !ComputerPrefs.reduceMotion else { return }
            withAnimation(.easeOut(duration: 0.14)) { grow = true }
            withAnimation(.easeIn(duration: 0.2).delay(0.14)) { grow = false }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

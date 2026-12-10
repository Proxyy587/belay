import SwiftUI

// F6 and Shift+F6 move focus between the regions of the Base camp window (sidebar, conversation, side panel, message box), and a
// change in what an agent is doing is spoken to VoiceOver, at most once every three seconds (B-013 rules in FocusLogic.swift).
// The rules are pure and tested in scripts/focus-selftest.sh; this file only moves focus and posts the announcement.

@MainActor
final class RegionFocus: ObservableObject {
    static let shared = RegionFocus()
    /// The region asked for last, with a counter so asking for the same region twice still fires.
    @Published private(set) var request: (region: FocusRegion, n: Int)?
    private(set) var showing: Set<FocusRegion> = []
    private var current: FocusRegion?
    private var counter = 0

    func appear(_ r: FocusRegion) { showing.insert(r) }
    func disappear(_ r: FocusRegion) { showing.remove(r); if current == r { current = nil } }

    func move(forward: Bool) {
        guard let next = RegionCycle.next(from: current, forward: forward, available: showing) else { return }
        current = next
        counter += 1
        request = (next, counter)
        Announcer.shared.say(next.spoken, force: true)
    }

    /// Focus was set by a click or Tab inside a region: remember it so F6 goes on from there.
    func entered(_ r: FocusRegion) { current = r }
}

/// Speaks status changes. `force` is for the answer to the user's own key press, which is never held back.
@MainActor
final class Announcer {
    static let shared = Announcer()
    private var gate = AnnounceGate()
    private var timer: Timer?

    func say(_ text: String, force: Bool = false) {
        if force { post(text); return }
        if let now = gate.offer(text, now: Date()) { post(now); return }
        // The change arrived inside the window: say the latest one when it ends, with one single-shot timer (no polling).
        guard timer == nil, let due = gate.dueAt() else { return }
        timer = Timer.scheduledTimer(withTimeInterval: max(0.05, due.timeIntervalSinceNow), repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.timer = nil
                if let t = self.gate.flush(now: Date()) { self.post(t) }
            }
        }
    }

    private func post(_ text: String) {
        guard let app = NSApp else { return }
        NSAccessibility.post(element: app, notification: .announcementRequested,
                             userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    }

    /// Called with each agent's state as it is reported; speaks the changes worth hearing.
    private var last: [String: String] = [:]
    func observe(id: String, name: String, state: String) {
        let old = last[id]
        last[id] = state
        guard old != nil, let phrase = StatusWords.phrase(name: name, from: old, to: state) else { return }
        say(phrase)
    }
}

private struct RegionMark: ViewModifier {
    let region: FocusRegion
    @ObservedObject private var focus = RegionFocus.shared
    @FocusState private var focused: Bool
    func body(content: Content) -> some View {
        content
            .focusable().focusEffectDisabled().focused($focused)
            .onAppear { focus.appear(region) }
            .onDisappear { focus.disappear(region) }
            .onChange(of: focus.request?.n) { _, _ in if focus.request?.region == region { focused = true } }
            .onChange(of: focused) { _, f in if f { focus.entered(region) } }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(region.spoken)
    }
}

extension View {
    /// Marks a part of the window as a region F6 can reach.
    func bcRegion(_ r: FocusRegion) -> some View { modifier(RegionMark(region: r)) }
}

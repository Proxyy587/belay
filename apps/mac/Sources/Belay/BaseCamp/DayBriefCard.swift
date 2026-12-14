import SwiftUI

// "Keep an eye on my day" (N-06): one offer, never made without a yes. Turn it on creates one ordinary routine for a buddy, every day at
// 08:00 on this Mac, that asks for a short brief of the day from what the buddy can reach (calendar widget data, reminders, reports).
// Not now is remembered and the card never returns. It is a normal routine: it shows in Routines, can be paused or deleted, and its plan
// still waits for your OK like any other task (ADR 0026).

@MainActor
enum DayBrief {
    private static let key = "dayBriefAnswer"
    static let goalPrefix = "Keep an eye on my day"
    static let goal = "Keep an eye on my day: look at my reminders and anything on my calendar today, and tell me in a few short lines what matters and what is coming up. Do not send, book or change anything."
    static var answered: Bool { UserDefaults.standard.string(forKey: key) != nil }
    static func answer(_ v: String) { UserDefaults.standard.set(v, forKey: key) }
}

struct DayBriefCard: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var store = BuddyStore.shared
    @State private var gone = false

    private var hasRoutine: Bool { core.routines.contains { $0.goal.hasPrefix(DayBrief.goalPrefix) } }
    private var buddy: BuddyEntry? { store.buddies.first }

    var body: some View {
        if !gone && !DayBrief.answered && !hasRoutine && !OnboardingState.suppressed, let b = buddy {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "sun.max").font(.system(size: 13)).foregroundStyle(Tok.warning)
                    Text("Want \(b.name) to keep an eye on your day?").font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                }
                Text("Every morning at 08:00 it reads your reminders and calendar and tells you what matters. It only reads. You can pause or delete it in Routines.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    pill("Turn it on") {
                        core.createRoutine(buddy: b.id, goal: DayBrief.goal, schedule: ["kind": "daily", "time": "08:00", "days": [Int]()])
                        DayBrief.answer("on"); withAnimation(Tok.open) { gone = true }
                    }
                    pill("Not now") { DayBrief.answer("no"); withAnimation(Tok.open) { gone = true } }
                }
            }
            .padding(14).frame(maxWidth: 460, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BC.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
            .onAppear { core.request("crew.list") }
            .accessibilityElement(children: .contain)
        }
    }

    private func pill(_ t: String, _ a: @escaping () -> Void) -> some View {
        Button(action: a) { Text(t).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.field)) }.buttonStyle(.plain).bcPointer()
    }
}

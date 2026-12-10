import SwiftUI

// First run (N-19): a short welcome over Base camp. It finds the agents already installed on this Mac (by asking the same engine list
// Settings uses; nothing is installed or signed in for you), says in two lines how the rope works, and offers the next step. It shows once
// and can be skipped; Settings → General can bring it back. It never presses a macOS permission prompt.

@MainActor
enum OnboardingState {
    private static let key = "onboardingDone"
    static var done: Bool { get { UserDefaults.standard.bool(forKey: key) } set { UserDefaults.standard.set(newValue, forKey: key) } }
    /// Demo and screenshot runs stay out of the way.
    static var suppressed: Bool { CommandLine.arguments.contains { $0.hasPrefix("--buddies-demo") || $0 == "--no-onboarding" } }
}

struct OnboardingCard: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var work = WorkspaceStore.shared
    var newTask: () -> Void
    var openSettings: () -> Void
    var dismiss: () -> Void

    private var found: [EngineRowDTO] { core.engines.filter { $0.status.installed } }
    private var ready: [EngineRowDTO] { found.filter { $0.status.auth == "signed-in" } }
    private var plan: OnboardingPlan { OnboardingPlan.make(installed: found.count, ready: ready.count, projects: work.projects.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Welcome to Belay").font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
            Text(OnboardingPlan.ropeLine)
                .font(BC.text(14)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)

            VStack(alignment: .leading, spacing: 8) {
                Text("Agents on this Mac").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                if core.engines.isEmpty { Text("Looking…").font(BC.text(13)).foregroundStyle(Tok.ink3) }
                ForEach(found) { e in
                    HStack(spacing: 8) {
                        Circle().fill(dot(e)).frame(width: 8, height: 8)
                        Text(e.status.name).font(BC.text(13, .medium)).foregroundStyle(e.status.installed ? Tok.ink : Tok.ink3)
                        Spacer(minLength: 4)
                        Text(label(e)).font(BC.text(12)).foregroundStyle(Tok.ink3)
                    }
                }
                // Agents that are not here are one quiet line, not a column of "Not installed".
                let missing = core.engines.filter { !$0.status.installed }
                if !missing.isEmpty { Text("Not found: " + missing.map(\.status.name).joined(separator: ", ")).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
                if core.state == .ready && !core.engines.isEmpty && ready.isEmpty {
                    Text(CalmStates.noAgent(installed: found.count, ready: ready.count).line)
                        .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
                if core.state != .ready && core.engines.isEmpty {
                    Text(CalmStates.engineDown(failure: core.startFailure).line).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(14).background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))

            Text("Every Crew buddy starts on Ask: nothing is edited, run or sent outside the folder without a card for you to answer.")
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            Text(OnboardingPlan.hooksLine).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                primary(plan.button) { plan.step == .openAgents ? openSettings() : newTask(); dismiss() }
                Text(plan.hint).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Button { dismiss() } label: { Text("Skip").font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.horizontal, 12).frame(height: 32) }.buttonStyle(.bcPill)
            }
        }
        .padding(24).frame(width: 460, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BC.content))
        .shadow(color: .black.opacity(0.35), radius: 30, y: 12)   // it floats: a shadow, no border
        .onAppear { core.refresh() }
        .accessibilityElement(children: .contain).accessibilityLabel("Welcome to Belay")
    }

    private func dot(_ e: EngineRowDTO) -> Color {
        if !e.status.installed { return Tok.ink3.opacity(0.4) }
        return e.status.auth == "signed-in" ? BC.add : Tok.warning
    }
    private func label(_ e: EngineRowDTO) -> String {
        if !e.status.installed { return "Not installed" }
        return e.status.auth == "signed-in" ? "Ready" : "Installed, sign in with its own app"
    }

    private func primary(_ t: String, _ a: @escaping () -> Void) -> some View {
        Button(action: a) { Text(t).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 16).frame(height: 32).background(Capsule().fill(BC.field)) }.buttonStyle(BCHoverButtonStyle(radius: 16))
    }
}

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

    private var providers: [ProviderSetupDTO] { core.providerSetup }
    private var found: [ProviderSetupDTO] { SetupLogic.found(providers) }
    private var ready: Int { SetupLogic.readyCount(providers) }
    private var plan: OnboardingPlan { OnboardingPlan.make(installed: found.count, ready: ready, projects: work.projects.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Welcome to Belay").font(BC.text(22, .semibold)).foregroundStyle(Tok.ink)
            Text(OnboardingPlan.ropeLine)
                .font(BC.text(14)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)

            Group {
                if found.isEmpty { ScrollView { list }.frame(height: 300) } else { list }
            }
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))

            Text("Every Crew buddy starts on Ask: nothing is edited, run or sent outside the folder without a card for you to answer.")
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            Text(OnboardingPlan.hooksLine).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                if SetupLogic.canContinue(providers) {
                    primary(plan.button) { plan.step == .openAgents ? openSettings() : newTask(); dismiss() }
                    Text(plan.hint).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                } else {
                    primary("Continue") {}.disabled(true)
                    Text("Get one agent to Ready to continue: copy its command, run it in Terminal, then press Test.").font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                }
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

    private var list: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Agents on this Mac").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 4)
            if providers.isEmpty && core.state == .ready { Text("Looking…").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.bottom, 12) }
            // Found ones get a full row. With none found, every provider is listed so the install commands are right here.
            ForEach(found.isEmpty ? providers : found) { p in row(p) }
            let missing = providers.filter { $0.state == "not-installed" }
            if !found.isEmpty && !missing.isEmpty {
                Text("Not found: " + missing.map(\.name).joined(separator: ", ") + ". Settings, Agents has their install commands.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16).padding(.vertical, 10)
            }
            if core.state != .ready && providers.isEmpty {
                Text(CalmStates.engineDown(failure: core.startFailure).line).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16).padding(.bottom, 12)
            }
        }
    }

    private func row(_ p: ProviderSetupDTO) -> some View {
        ProviderSetupRow(provider: p, insight: nil, test: core.providerTests[p.id], testing: core.providerTesting.contains(p.id), onTest: { core.testProvider(p.id) }, divider: false)
    }

    private func primary(_ t: String, _ a: @escaping () -> Void) -> some View {
        Button(action: a) { Text(t).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 16).frame(height: 32).background(Capsule().fill(BC.field)) }.buttonStyle(BCHoverButtonStyle(radius: 16))
    }
}

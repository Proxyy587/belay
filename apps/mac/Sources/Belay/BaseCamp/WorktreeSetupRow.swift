import SwiftUI

// New workspace, "Setup": the one-click worktree (T-41). Two plain choices under the prompt box: run the project's install command, and
// what to do about its env file. The install line shows the exact command belayd found; saying yes here is the ask, and belayd runs
// only that detected command (never text from here). An env file is copied as a file: Belay never opens it.

struct WorktreeSetup: Equatable {
    var install = false
    var env = "none"        // none, placeholder, copy
    var confirmCopy = false
    /// No choice made: the ordinary workspace flow.
    var isDefault: Bool { !install && env == "none" }
}

struct WorktreeSetupRow: View {
    let projectId: String?
    @Binding var setup: WorktreeSetup
    @ObservedObject private var safety = ProjectSafetyStore.shared

    private var plan: WorktreePlanDTO? { projectId.flatMap { safety.plans[$0] } }

    var body: some View {
        if let plan {
            VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                if let i = plan.install {
                    chip("Run \(i.command)", on: setup.install, hint: "Detected from \(i.because). Runs once in the new worktree.") { setup.install.toggle() }
                } else {
                    Text("No install command found").font(BC.text(12)).foregroundStyle(Tok.ink3)
                }
                BCSegmented(items: [("none", "No env file"), ("placeholder", plan.env.example.map { "Copy \($0)" } ?? "No .env.example"), ("copy", "Copy my .env")],
                            selection: Binding(get: { setup.env }, set: { pick($0, plan) }), pad: 10)
                Spacer(minLength: 0)
            }
            .help(envHelp(plan))
            // The project's policy, as one quiet line: what every agent in the new workspace will be refused.
            if let line = projectId.flatMap({ safety.policies[$0]?.line }) {
                Text(line).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).accessibilityLabel(line)
            }
            }
            .onAppear { if let id = projectId { safety.loadPolicy(id) } }
        }
    }

    private func pick(_ v: String, _ plan: WorktreePlanDTO) {
        if v == "placeholder", plan.env.example == nil { return }
        if v == "copy", !plan.env.hasEnv { return }
        setup.env = v
        // Choosing "Copy my .env" is the confirmation: the label says exactly what it does.
        setup.confirmCopy = (v == "copy")
    }

    private func envHelp(_ plan: WorktreePlanDTO) -> String {
        switch setup.env {
        case "copy": return "Copies your project's .env file into the worktree as a file, with real values. Belay never reads it. Keep it out of commits."
        case "placeholder": return "Copies the example file to .env with placeholder values."
        default: return plan.env.hasEnv ? "No env file is added to the new worktree." : "This project has no .env."
        }
    }

    private func chip(_ title: String, on: Bool, hint: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: 12))
                Text(title).font(BC.text(12, .medium)).lineLimit(1)
            }
            .foregroundStyle(on ? Tok.ink : Tok.ink2).padding(.horizontal, 10).frame(height: 28)
            .background(Capsule().fill(on ? BC.selected : BC.hover)).contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer().help(hint).accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
    }
}

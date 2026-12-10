import Foundation

// Empty and error states (B-009): each one is a single calm line and at most one next action. Pure data; views render it and the
// action is carried out by the caller. The list lives in docs/ui-inventory.md. Nothing here runs anything, installs anything or
// presses a macOS prompt: an action that touches System Settings only opens the pane.

enum CalmAction: Equatable {
    case addProject
    case openAgents          // Settings → Agents: see what is installed and signed in
    case retryEngine         // start Belay's engine again
    case openPrivacy(String) // a System Settings privacy pane id, opened by the user's click
    case retry
}

struct CalmLine: Equatable {
    let line: String
    let button: String?
    let action: CalmAction?
}

enum CalmStates {
    /// No project added yet.
    static func noProject() -> CalmLine {
        CalmLine(line: "Add a project and give a Crew buddy its first task.", button: "Add a project", action: .addProject)
    }
    /// A project but no tasks yet.
    static func noTask() -> CalmLine {
        CalmLine(line: "No tasks yet. Press the pencil to give a Crew buddy one, in its own copy of the project.", button: nil, action: nil)
    }
    /// Belay's own engine is not running. `failure` is the reason belayd gave, when it gave one.
    static func engineDown(failure: String?) -> CalmLine {
        let why = (failure ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return CalmLine(line: why.isEmpty ? "Belay's engine isn't running, so agents can't be checked." : why, button: "Try again", action: .retryEngine)
    }
    /// No agent CLI is installed, or none is signed in. Belay installs nothing and signs in to nothing for you.
    static func noAgent(installed: Int, ready: Int) -> CalmLine {
        if installed == 0 { return CalmLine(line: "No agent found on this Mac. Install Claude Code or Codex yourself, then look again.", button: "See agents", action: .openAgents) }
        if ready == 0 { return CalmLine(line: "An agent is installed but not signed in. Sign in with its own app, then look again.", button: "See agents", action: .openAgents) }
        return CalmLine(line: "", button: nil, action: nil)
    }
    /// A network thing could not be reached. `what` is a short noun, for example "GitHub".
    static func offline(_ what: String) -> CalmLine {
        CalmLine(line: "Can't reach \(what) right now. Check your connection.", button: "Try again", action: .retry)
    }
    /// macOS said no. `what` is the thing the user turned off; `pane` is the Privacy pane to open.
    static func denied(_ what: String, pane: String) -> CalmLine {
        CalmLine(line: "\(what) is off for Belay. Turn it on in System Settings, Privacy & Security.", button: "Open System Settings", action: .openPrivacy(pane))
    }
}

/// What the first-run card shows and offers (B-008). Nothing runs unasked: the card only lists what it found, explains hooks, and
/// its one button opens a screen where the user decides.
struct OnboardingPlan: Equatable {
    enum Step: Equatable { case addProject, newTask, openAgents }
    let step: Step
    let button: String
    let hint: String

    static func make(installed: Int, ready: Int, projects: Int) -> OnboardingPlan {
        if ready == 0 {
            return OnboardingPlan(step: .openAgents, button: "See agents",
                                  hint: installed == 0 ? "Install an agent yourself first. Belay installs nothing." : "Sign in with the agent's own app, then come back.")
        }
        if projects == 0 { return OnboardingPlan(step: .addProject, button: "Add a project", hint: "Pick a folder with your code. Nothing starts until you ask.") }
        return OnboardingPlan(step: .newTask, button: "Start a first task", hint: "You write it, you press send. Nothing runs before that.")
    }

    /// How the rope works, and what hooks are. Hooks are never installed from the card.
    static let hooksLine = "Agents you start in Terminal can show up in Belay too. That needs small hook entries in their settings files. Belay shows the exact change first and only adds them when you press install in Settings, Agents."
    static let ropeLine = "Crew buddies work on your projects, each task in its own copy of the code. Anything risky stops at the rope and waits for your yes."
}

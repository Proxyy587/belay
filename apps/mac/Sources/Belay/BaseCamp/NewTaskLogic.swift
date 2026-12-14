import Foundation

// The new-workspace box as plain rules: what to suggest, which project to start in, what the device chip says. The shortest path in the app is
// "type one sentence, press Return", so everything else has a default that was the last thing you used. No UI here, so
// scripts/newtask-selftest.sh can compile it alone.

enum NewTaskLogic {
    struct Suggestion: Equatable, Identifiable {
        let id: String
        /// What the chip says, and what it puts in the box.
        let text: String
        let symbol: String
    }

    /// Three starting points that suit almost any repository. They fill the box (you can still edit before sending).
    static let suggestions: [Suggestion] = [
        Suggestion(id: "tests", text: "Add tests where missing", symbol: "checkmark.seal"),
        Suggestion(id: "bug", text: "Find and fix a bug", symbol: "ladybug"),
        Suggestion(id: "explain", text: "Explain how this project works", symbol: "text.book.closed"),
    ]

    /// The suggestions are only for an empty box: once you type, they get out of the way.
    static func showsSuggestions(prompt: String, racing: Bool) -> Bool {
        !racing && prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The project a new task starts in: the one you used last if it is still there, else the first.
    static func project(last: String?, among ids: [String]) -> String? {
        if let last, ids.contains(last) { return last }
        return ids.first
    }

    /// The one place a task can run today. The chip exists so it is clear where, and so a second device can join it later.
    static let device = "This Mac"
    static let deviceDetail = "Runs here, on your own agent login"

    /// One quiet hint under the box: what Return does now.
    static func hint(canSend: Bool, racing: Bool, hasProject: Bool) -> String {
        if !hasProject { return "Add a project to start" }
        if !canSend { return racing ? "Add at least two agents to race" : "Type a sentence to start" }
        return racing ? "Return starts the race" : "Return starts it"
    }

    /// The line the box shows before typing: names who will do it.
    static func placeholder(agentName: String?) -> String {
        guard let n = agentName, !n.isEmpty else { return "Describe a task for a Crew buddy" }
        return "Describe a task for \(n)"
    }

    private static let key = "newTask.lastProject"
    static func remember(_ project: String, in d: UserDefaults = .standard) { d.set(project, forKey: key) }
    static func recall(in d: UserDefaults = .standard) -> String? { d.string(forKey: key) }
}

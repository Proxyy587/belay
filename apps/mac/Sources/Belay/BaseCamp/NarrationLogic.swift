import Foundation

// What the narration line and the goal-run card say and when they show (B-090). Pure text and rules so they have a self-test; belayd writes the
// narration sentence itself (plain words from the kind of tool, never file contents or output), this only decides what to draw around it.

enum NarrationLogic {
    /// Both surfaces belong to Plain-language mode (Settings → General → Words): with the git words on, the line and the card are hidden.
    /// `gitWords` is that switch; plain mode is its opposite.
    static func plainMode(gitWords: Bool) -> Bool { !gitWords }

    /// The one-line narration under the chat shows only while the agent is working and has said something.
    static func lineVisible(plainMode: Bool, working: Bool, text: String?) -> Bool {
        plainMode && working && !(text ?? "").trimmingCharacters(in: .whitespaces).isEmpty
    }

    /// The goal card shows for a task that is live (planning, running, waiting for you, paused), not one that ended or was never approved to run.
    static func cardVisible(plainMode: Bool, taskState: String) -> Bool {
        plainMode && ["planning", "running", "needs-you", "paused"].contains(taskState)
    }

    /// "2 of 5 steps done", or nothing while there is no plan yet.
    static func stepsLine(done: Int, total: Int) -> String? {
        total == 0 ? nil : "\(done) of \(total) \(total == 1 ? "step" : "steps") done"
    }

    /// "3 left" once at least one step is known.
    static func leftLine(done: Int, total: Int) -> String? {
        guard total > 0 else { return nil }
        let left = max(0, total - done)
        return left == 0 ? "last step done" : "\(left) left"
    }

    /// What the card says it is doing: the live narration when there is one, else the step it is on, else the state in words.
    static func nowLine(narration: String?, step: String?, taskState: String) -> String {
        if let n = narration?.trimmingCharacters(in: .whitespaces), !n.isEmpty { return n }
        if let s = step?.trimmingCharacters(in: .whitespaces), !s.isEmpty { return s }
        switch taskState {
        case "planning": return "making a plan"
        case "needs-you": return "waiting for you"
        case "paused": return "paused"
        default: return "getting started"
        }
    }

    /// Done steps as a fraction for the thin bar, never above 1.
    static func fraction(done: Int, total: Int) -> Double {
        total <= 0 ? 0 : min(1, Double(max(0, done)) / Double(total))
    }
}

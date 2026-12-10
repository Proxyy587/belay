import Foundation

// Waiting messages: what belayd holds while a Crew buddy works (queued, or about to go first) and what it handed back. belayd decides when each
// goes (core/packages/belayd/src/agents/steer.ts); this file only words the chips. Plain Foundation so Tests/QueueSelfTest runs it without the app.

enum MessageQueue {
    /// A short single line for a chip.
    static func preview(_ text: String, max: Int = 60) -> String {
        let one = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        return one.count > max ? String(one.prefix(max)) + "…" : one
    }

    /// The chip's label for each place in the line. The message that cut in (belayd waits for the agent to confirm the cancel) is "Now".
    static func label(index: Int, interrupting: Bool = false) -> String { index == 0 ? (interrupting ? "Now" : "Next") : "Then" }
}

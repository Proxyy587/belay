import Foundation

// Queued messages (N-16, after dusk bot's queue): what you type while a buddy is still working waits above the box and goes, one at a
// time, when the turn ends normally. If you pressed Stop or the turn failed, nothing is sent behind your back: the messages stay until
// you send, or remove, them. Plain Foundation so Tests/QueueSelfTest runs it without the app.

enum MessageQueue {
    /// The most messages that may wait on one chat.
    static let limit = 5

    enum AfterTurn: Equatable { case sendNext, hold }

    /// What happens to the waiting messages when a turn ends. Only a normal end sends the next one.
    static func afterTurn(reason: String?, waiting: Int) -> AfterTurn { reason == "end" && waiting > 0 ? .sendNext : .hold }

    /// Whether another message may join the line.
    static func canQueue(waiting: Int) -> Bool { waiting < limit }

    /// A short single line for a chip.
    static func preview(_ text: String, max: Int = 60) -> String {
        let one = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        return one.count > max ? String(one.prefix(max)) + "…" : one
    }

    /// The chip's label for each place in the line.
    static func label(index: Int) -> String { index == 0 ? "Next" : "Then" }
}

import Foundation

/// Call mode's rules, with no audio or UI in them so the self-test can compile this file alone. A call is a loop:
/// listen, send when you pause, wait for the reply, read it aloud, listen again.
enum CallLogic {
    enum Phase: Equatable { case listening, thinking, speaking }

    /// You are done talking when there are words and nothing new has come in for `quiet` seconds.
    static func shouldSend(text: String, lastChange: Date, now: Date, quiet: TimeInterval = 1.6) -> Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && now.timeIntervalSince(lastChange) >= quiet
    }

    /// The buddy's newest line after the `known` lines that were there when you spoke, or nil if it has not answered yet.
    static func reply(lines: [(fromBuddy: Bool, text: String)], known: Int) -> String? {
        guard lines.count > known else { return nil }
        return lines[known...].last(where: { $0.fromBuddy && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })?.text
    }

    /// Waiting on a reply gives up after this long and goes back to listening.
    static let giveUp: TimeInterval = 180

    /// What to do on each tick.
    enum Step: Equatable { case wait, send, speak(String), listenAgain, giveUp }
    static func step(phase: Phase, heard: String, lastChange: Date, now: Date, quiet: TimeInterval = 1.6, listening: Bool, agentBusy: Bool, speaking: Bool,
                     lines: [(fromBuddy: Bool, text: String)], known: Int, since: Date) -> Step {
        switch phase {
        case .listening:
            if shouldSend(text: heard, lastChange: lastChange, now: now, quiet: quiet) { return .send }
            if !listening { return heard.trimmingCharacters(in: .whitespaces).isEmpty ? .listenAgain : .send }
            return .wait
        case .thinking:
            if now.timeIntervalSince(since) > giveUp { return .giveUp }
            if !agentBusy, let r = reply(lines: lines, known: known) { return .speak(r) }
            return .wait
        case .speaking:
            return speaking ? .wait : .listenAgain
        }
    }
}

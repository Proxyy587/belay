import Foundation

// A very long message (a log, a file pasted whole) goes to the agent as a text file instead of one huge line of chat. It is decided when you
// press send, so ordinary pasting in the box is never touched. Plain Foundation so Tests/PasteSelfTest runs it without the app.

enum PasteLogic {
    /// 32 KiB of text and above becomes a file.
    static let threshold = 32 * 1024
    /// belayd refuses attachments over 8 MB; text past this is left in the message and belayd's own limits apply.
    static let ceiling = 8_000_000

    struct Split: Equatable {
        /// What stays in the chat line (a short pointer when everything moved).
        let text: String
        /// The bytes to attach as `pasted-text.txt`, or nil when the message stays as typed.
        let file: Data?
    }

    static func split(_ text: String) -> Split {
        let bytes = Data(text.utf8)
        guard bytes.count >= threshold, bytes.count <= ceiling else { return Split(text: text, file: nil) }
        return Split(text: "The text is in the attached file pasted-text.txt.", file: bytes)
    }
}

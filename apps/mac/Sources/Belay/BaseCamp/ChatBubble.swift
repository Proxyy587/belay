import Foundation

enum ChatBubble {
    /// One to three emoji and nothing else: drawn large with no bubble round them.
    static func emojiOnly(_ text: String) -> Bool {
        let bare = text.filter { !$0.isWhitespace }
        guard !bare.isEmpty, bare.count <= 3 else { return false }
        return bare.allSatisfy { ch in ch.unicodeScalars.contains { $0.properties.isEmojiPresentation } || (ch.unicodeScalars.first.map { $0.properties.isEmoji && $0.value > 0x238C } ?? false) }
    }
}

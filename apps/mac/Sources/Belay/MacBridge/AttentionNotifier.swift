import AppKit

/// The system sounds Settings offers for a notice, and playing one. The notices themselves come from belayd's notification policy and are
/// drawn by `BelayNotifier`; this used to post its own, which doubled them and ignored quiet hours and mutes.
@MainActor
final class AttentionNotifier {
    static let shared = AttentionNotifier()
    static let sounds = ["Glass", "Ping", "Pop", "Tink", "Hero", "Submarine", "Funk", "Purr"]

    static func play(_ sound: String) { if !sound.isEmpty { NSSound(named: NSSound.Name(sound))?.play() } }
}

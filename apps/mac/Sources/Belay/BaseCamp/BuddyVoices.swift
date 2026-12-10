import AVFoundation
import SwiftUI

/// Each buddy gets its own voice, so a call or a read-aloud sounds like someone. Assignment is pure (BuddyVoiceLogic); this keeps the result on this Mac.
@MainActor
final class BuddyVoices: ObservableObject {
    static let shared = BuddyVoices()
    @Published private(set) var all: [String: BuddyVoice]
    private let key = "buddyVoices"

    private init() {
        if let data = UserDefaults.standard.data(forKey: key), let m = try? JSONDecoder().decode([String: BuddyVoice].self, from: data) { all = m } else { all = [:] }
    }

    /// The installed voices, reduced to what the pure logic needs. The old novelty voices (Bells, Zarvox...) live under "speech.synthesis.voice".
    static func installed() -> [VoiceChoice] {
        AVSpeechSynthesisVoice.speechVoices().map {
            VoiceChoice(id: $0.identifier, name: $0.name, language: $0.language, quality: $0.quality.rawValue,
                        novelty: $0.identifier.contains("speech.synthesis.voice."))
        }
    }

    private var language: String { Locale.current.language.languageCode?.identifier ?? "en" }

    /// Gives a voice to any buddy that lacks one. Safe to call on every roster change.
    func ensure(_ buddies: [String]) {
        let next = BuddyVoiceLogic.assign(buddies: buddies, existing: all, installed: Self.installed(), language: language)
        if next != all { all = next; save() }
    }

    func voice(_ id: String) -> BuddyVoice? { all[id] }

    func set(_ id: String, _ change: (inout BuddyVoice) -> Void) {
        var v = all[id] ?? BuddyVoice()
        change(&v)
        all[id] = v
        save()
    }

    func forget(_ id: String) { if all.removeValue(forKey: id) != nil { save() } }

    /// Voices for the picker: the user's language, real voices, best first.
    func choices() -> [VoiceChoice] { BuddyVoiceLogic.pool(Self.installed(), language: language) }

    private func save() { if let d = try? JSONEncoder().encode(all) { UserDefaults.standard.set(d, forKey: key) } }
}
